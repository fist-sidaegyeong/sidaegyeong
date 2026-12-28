import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { execFileSync } from "node:child_process";
import { buildChunkId, chunkApprovedSource } from "./lib/chunker.ts";
import type { EmbeddingProvider } from "./lib/embeddings.ts";
import { evaluateSourceGates } from "./lib/governance.ts";
import { runIngestPipeline, runRevokePipeline } from "./lib/pipeline.ts";
import { LocalJsonStore } from "./lib/store.ts";
import type {
  RagChunkRow,
  RagSourceRow,
  SidaegyeongIngestBundle,
  WorldAdapterOutput,
} from "./lib/types.ts";
import {
  deriveSourceId,
  isValidChunkId,
  isValidSourceId,
} from "./lib/validators.ts";
import { convertWorldAdapterToBundle } from "./lib/world-adapter-import.ts";

const FIXTURE_PATH = new URL(
  "./fixtures/pilot-bundle.synthetic.json",
  import.meta.url,
);

function loadSyntheticBundle(): SidaegyeongIngestBundle {
  return JSON.parse(readFileSync(FIXTURE_PATH, "utf8")) as SidaegyeongIngestBundle;
}

class SpyEmbeddingProvider implements EmbeddingProvider {
  readonly model = "mock-embed-768";
  readonly calledSources: string[] = [];
  readonly calledChunkIds: string[] = [];

  async embed(chunk: RagChunkRow, source: RagSourceRow): Promise<number[]> {
    this.calledSources.push(source.source_id);
    this.calledChunkIds.push(chunk.chunk_id);
    return Array.from({ length: 768 }, (_, i) => (i === 0 ? 0.5 : 0));
  }
}

describe("PR 3/8 Ingest Filter, Chunker, Idempotency & Revocation", () => {
  it("separates lowercase source_id from uppercase original catalog_id", async () => {
    const derived = deriveSourceId("emuseum", "PS0100202500100000100000");
    assert.equal(derived, "src_emuseum_ps0100202500100000100000");
    assert.equal(isValidSourceId(derived), true);
    assert.equal(isValidSourceId("src_emuseum_PS0100202500100000100000"), false);
    assert.equal(isValidSourceId("src__double"), false);

    const store = new LocalJsonStore();
    const bundle = loadSyntheticBundle();
    await runIngestPipeline(bundle, {
      mode: "local_state",
      store,
      nowIso: "2026-12-28T09:00:00.000Z",
    });

    const src = store.snapshot.rag_sources.src_emuseum_ps0100202500100000100000;
    assert.ok(src);
    assert.equal(src.source_id, "src_emuseum_ps0100202500100000100000");
    assert.equal(src.catalog_id, "PS0100202500100000100000");
  });

  it("fails closed on missing, non-boolean, pending, revoked, or PII permissions", () => {
    const missing = evaluateSourceGates({
      source_id: "src_missing",
      title: "Missing flags",
      archive_name: "Test",
      credit_line: "Test",
      asset_type: "text",
    });
    assert.equal(missing.allow_publish, false);
    assert.equal(missing.allow_model, false);
    assert.equal(missing.allow_rag_chunk, false);
    assert.equal(missing.allow_embed, false);

    const stringTrue = evaluateSourceGates({
      source_id: "src_truthy",
      title: "Truthy flags",
      archive_name: "Test",
      credit_line: "Test",
      asset_type: "text",
      license_type: "public_biblio_noncommercial_edu",
      review_status: "approved",
      publish_ok: "true",
      model_ok: 1,
      use_in_rag: true,
    });
    assert.equal(stringTrue.allow_publish, false);
    assert.equal(stringTrue.allow_model, false);
    assert.equal(stringTrue.allow_rag_chunk, false);

    const contradictory = evaluateSourceGates({
      source_id: "src_model_false_rag_true",
      title: "Contradictory",
      archive_name: "Test",
      credit_line: "Test",
      asset_type: "text",
      license_type: "display_only_no_ai",
      review_status: "approved",
      publish_ok: true,
      model_ok: false,
      use_in_rag: true,
    });
    assert.equal(contradictory.allow_publish, true);
    assert.equal(contradictory.allow_model, false);
    assert.equal(contradictory.allow_rag_chunk, false);
    assert.equal(contradictory.allow_embed, false);

    const pii = evaluateSourceGates({
      source_id: "src_pii",
      title: "PII",
      archive_name: "Test",
      credit_line: "Test",
      asset_type: "text",
      license_type: "public_biblio_noncommercial_edu",
      review_status: "approved",
      publish_ok: true,
      model_ok: true,
      use_in_rag: true,
      exposes_pii: true,
    });
    assert.equal(pii.allow_publish, false);
    assert.equal(pii.allow_model, false);
    assert.equal(pii.allow_embed, false);
  });

  it("blocks embedding & chunking for model_ok=false and use_in_rag=false sources", async () => {
    const store = new LocalJsonStore();
    const embedder = new SpyEmbeddingProvider();
    const bundle = loadSyntheticBundle();

    const report = await runIngestPipeline(bundle, {
      mode: "local_state",
      store,
      embedder,
      nowIso: "2026-12-28T09:00:00.000Z",
    });

    // Only the approved + publish_ok + model_ok + use_in_rag source may be embedded.
    assert.deepEqual(embedder.calledSources, [
      "src_emuseum_ps0100202500100000100000",
    ]);
    assert.equal(report.embedding_calls, 1);
    assert.equal(
      store.snapshot.rag_sources.src_biblio_only_sample.model_ok,
      false,
    );
    assert.equal(
      store.snapshot.rag_sources.src_biblio_only_sample.use_in_rag,
      false,
    );
    assert.equal(
      store.snapshot.rag_sources.src_model_no_rag_sample.model_ok,
      true,
    );
    assert.equal(
      store.snapshot.rag_sources.src_model_no_rag_sample.use_in_rag,
      false,
    );

    // Rejected sources must never enter rag_sources or rag_chunks.
    assert.equal(store.snapshot.rag_sources.src_missing_perms_sample, undefined);
    assert.equal(store.snapshot.rag_sources.src_pending_sample, undefined);
    assert.equal(store.snapshot.rag_sources.src_revoked_sample, undefined);
    assert.equal(store.snapshot.rag_sources.src_pii_sample, undefined);

    const chunkSources = Object.values(store.snapshot.rag_chunks).map(
      (c) => c.source_id,
    );
    assert.deepEqual(chunkSources, ["src_emuseum_ps0100202500100000100000"]);

    // inferred_owl claiming verified_primary must be rejected.
    assert.equal(store.snapshot.claims.cl_nim_bad_inferred_primary, undefined);
    assert.ok(
      report.rejected.some(
        (r) =>
          r.id === "cl_nim_bad_inferred_primary" &&
          r.code === "INVALID_ORIGIN_EVIDENCE_LEVEL",
      ),
    );

    // Evidence pointing to pending source must be rejected.
    assert.equal(store.snapshot.claim_evidence.ev_nim_blocked_pending, undefined);

    // Multi-placement with valid selectable nodes + public_street null place_id succeed.
    assert.ok(store.snapshot.placements.item_book_nim__i_01);
    assert.ok(store.snapshot.placements.item_book_nim__i_02);
    assert.equal(
      store.snapshot.placements.item_street_wood_pole__i_01.place_id,
      null,
    );
  });

  it("produces deterministic, source-scoped chunk IDs across splits", () => {
    const source: RagSourceRow = {
      source_id: "src_test_doc_01",
      title: "Test Doc",
      archive_name: "Test Archive",
      catalog_id: "CAT-01",
      public_url: "https://example.org/doc/1",
      year_label: "1926",
      license_type: "public_biblio_noncommercial_edu",
      credit_line: "Test Archive",
      asset_type: "text",
      source_origin: "d1",
      review_status: "approved",
      publish_ok: true,
      model_ok: true,
      use_in_rag: true,
      content_sha256: null,
      export_batch_id: "b1",
      revoked_at: null,
      revoked_reason: null,
    };

    const longContent =
      "첫 번째 문장입니다. ".repeat(12) +
      "\n\n" +
      "두 번째 문단 문장입니다. ".repeat(12);
    const regions = [
      { page: 2, zone: "Z-Article 1", content: longContent, entity_ids: ["item_book_nim"] },
      { page: 1, zone: "title", content: "짧은 제목 영역입니다." },
    ];

    const first = chunkApprovedSource(source, regions, { maxChars: 120, overlapChars: 20 });
    const second = chunkApprovedSource(source, [...regions].reverse(), {
      maxChars: 120,
      overlapChars: 20,
    });

    assert.deepEqual(
      first.map((c) => c.chunk_id),
      second.map((c) => c.chunk_id),
    );
    assert.ok(first.length >= 3);
    assert.equal(first[0].chunk_id, buildChunkId("src_test_doc_01", 1, "title", 1));
    for (const chunk of first) {
      assert.equal(isValidChunkId(chunk.chunk_id), true);
      assert.equal(chunk.source_id, "src_test_doc_01");
      assert.ok(chunk.chunk_id.startsWith("chk_src_test_doc_01_"));
    }

    // Refuse chunking when model_ok is false.
    assert.throws(() =>
      chunkApprovedSource({ ...source, model_ok: false }, regions),
    );
  });

  it("is idempotent on duplicate re-run and rejects sha256 content conflicts", async () => {
    const store = new LocalJsonStore();
    const embedder = new SpyEmbeddingProvider();
    const bundle = loadSyntheticBundle();

    const run1 = await runIngestPipeline(bundle, {
      mode: "local_state",
      store,
      embedder,
      nowIso: "2026-12-28T09:00:00.000Z",
    });
    const run2 = await runIngestPipeline(bundle, {
      mode: "local_state",
      store,
      embedder,
      nowIso: "2026-12-28T09:05:00.000Z",
    });

    assert.equal(run1.counts.entities.inserted, 3);
    assert.equal(run1.counts.rag_chunks.inserted, 1);
    assert.equal(run1.counts.entity_cards.updated, 3);
    assert.equal(run2.counts.entities.inserted, 0);
    assert.equal(run2.counts.entities.unchanged, 3);
    assert.equal(run2.counts.rag_sources.unchanged, 3);
    assert.equal(run2.counts.rag_chunks.unchanged, 1);
    assert.equal(run2.counts.placements.unchanged, 3);
    assert.equal(run2.counts.entity_cards.updated, 0);
    assert.equal(store.snapshot.entity_cards.item_book_nim.card_version, 1);
    assert.equal(Object.keys(store.snapshot.rag_chunks).length, 1);

    // Mutate content under the same source_id -> must fail with hash conflict.
    const modified = loadSyntheticBundle();
    modified.rag_sources![0].regions![0].content =
      "동일 source_id에 대해 변경된 본문입니다. 덮어쓰기 차단 대상.";
    const run3 = await runIngestPipeline(modified, {
      mode: "local_state",
      store,
      nowIso: "2026-12-28T09:10:00.000Z",
    });
    assert.ok(
      run3.rejected.some(
        (r) =>
          r.id === "src_emuseum_ps0100202500100000100000" &&
          r.code === "SOURCE_CONTENT_HASH_CONFLICT",
      ),
    );
  });

  it("revokes sources atomically, rebuilds cards, reports R2 keys, and blocks resurrection", async () => {
    const store = new LocalJsonStore();
    const bundle = loadSyntheticBundle();

    await runIngestPipeline(bundle, {
      mode: "local_state",
      store,
      nowIso: "2026-12-28T09:00:00.000Z",
    });

    // Before revocation: entity card contains cl_nim_author_01 & approved source_id.
    const beforeCard = store.snapshot.entity_cards.item_book_nim;
    assert.ok(beforeCard);
    assert.equal(beforeCard.verified_facts_json.length, 1);
    assert.ok(beforeCard.source_ids.includes("src_emuseum_ps0100202500100000100000"));

    const revokeReport = await runRevokePipeline({
      mode: "local_state",
      store,
      sourceId: "src_emuseum_ps0100202500100000100000",
      reason: "rights_withdrawal_test",
      nowIso: "2026-12-28T09:30:00.000Z",
    });

    assert.equal(revokeReport.source_found, true);
    assert.equal(revokeReport.deactivated_chunks, 1);
    assert.equal(revokeReport.blocked_media, 1);
    assert.equal(revokeReport.blocked_evidence, 1);
    assert.deepEqual(revokeReport.rebuilt_entity_cards, ["item_book_nim"]);
    assert.deepEqual(revokeReport.orphaned_claim_ids, ["cl_nim_author_01"]);
    assert.deepEqual(revokeReport.r2_keys_to_delete, [
      "media/src_emuseum_ps0100202500100000100000/cover.v1.webp",
    ]);

    const src = store.snapshot.rag_sources.src_emuseum_ps0100202500100000100000;
    assert.equal(src.publish_ok, false);
    assert.equal(src.model_ok, false);
    assert.equal(src.use_in_rag, false);
    assert.ok(src.revoked_at);

    const chunk =
      store.snapshot.rag_chunks.chk_src_emuseum_ps0100202500100000100000_p01_z01_01;
    assert.equal(chunk.is_active, false);

    const media = store.snapshot.public_media.media_photo_nim_approved;
    assert.equal(media.publish_ok, false);
    assert.ok(media.revoked_at);

    const afterCard = store.snapshot.entity_cards.item_book_nim;
    assert.equal(afterCard.verified_facts_json.length, 0);
    assert.equal(
      afterCard.source_ids.includes("src_emuseum_ps0100202500100000100000"),
      false,
    );
    // Non-revoked biblio-only source note remains intact.
    assert.equal(afterCard.curated_notes_json.length, 1);

    // Re-running ingest MUST NOT resurrect a revoked source.
    const embedder = new SpyEmbeddingProvider();
    const rerun = await runIngestPipeline(bundle, {
      mode: "local_state",
      store,
      embedder,
      nowIso: "2026-12-28T09:40:00.000Z",
    });
    assert.equal(embedder.calledSources.length, 0);
    assert.ok(
      rerun.rejected.some(
        (r) =>
          r.id === "src_emuseum_ps0100202500100000100000" &&
          r.code === "REVOKED_NO_RESURRECTION",
      ),
    );
  });

  it("rejects mismatched placement selectable_node_names", async () => {
    const store = new LocalJsonStore();
    const bundle = loadSyntheticBundle();
    // Simulate PR #24 seed bug where __i_02 lists __i_01 node names.
    bundle.placements![1].selectable_node_names = [
      "item_book_nim__i_01__p_cover",
    ];

    const report = await runIngestPipeline(bundle, {
      mode: "local_state",
      store,
      nowIso: "2026-12-28T09:00:00.000Z",
    });
    assert.equal(store.snapshot.placements.item_book_nim__i_02, undefined);
    assert.ok(
      report.rejected.some(
        (r) =>
          r.id === "item_book_nim__i_02" &&
          r.code === "INVALID_SELECTABLE_NODES",
      ),
    );
  });

  it("converts Stage 9 WorldAdapter output without auto-confirming obj_* mappings", () => {
    const adapter: WorldAdapterOutput = {
      blueprint_version: "HSO-Blueprint-3.0",
      scene_id: "seoul_danseongsa_1926_10_01",
      scene_date: "1926-10-01",
      places: [
        {
          canonical_id: "place_bookstore",
          label_ko: "책방",
          spatial_tier: "tier_1_enterable",
          selectable_node_names: ["place_bookstore__body"],
          mapping_status: "confirmed",
        },
      ],
      items: [
        {
          canonical_id: "item_book_nim",
          place_id: "place_bookstore",
          category: "Publication",
          pr5_id: "obj_nimui_chimmuk",
          mapping_status: "confirmed",
          selectable_node_names: ["item_book_nim__p_cover"],
        },
      ],
      excluded_items: ["item_excluded_sample"],
    };

    const registry = {
      items: [
        {
          canonical_id: "item_book_nim",
          category: "Publication",
          mapping_status: "pending_review",
          pr5_uri: "https://w3id.org/hso/resource/object/obj_nimui_chimmuk",
        },
      ],
    };

    const converted = convertWorldAdapterToBundle(adapter, "batch_s9", registry);
    const place = converted.bundle.entities!.find(
      (e) => e.entity_id === "place_bookstore",
    )!;
    const book = converted.bundle.entities!.find(
      (e) => e.entity_id === "item_book_nim",
    )!;
    assert.equal(place.publish_ok, false);
    assert.equal(book.publish_ok, false);
    assert.equal(book.mapping_status, "pending_review");
    assert.deepEqual(converted.bundle.placements![0].selectable_node_names, [
      "place_bookstore__p_body",
    ]);
  });

  it("executes ingest.ts and revoke.ts CLI entrypoints end-to-end against local state", () => {
    const dir = mkdtempSync(join(tmpdir(), "sidaegyeong-pr3-"));
    const stateFile = join(dir, "state.json");
    try {
      const ingestOut = execFileSync(
        process.execPath,
        [
          "--experimental-strip-types",
          "web/scripts/ingest.ts",
          "--input",
          "web/scripts/fixtures/pilot-bundle.synthetic.json",
          "--local-state",
          stateFile,
        ],
        { encoding: "utf8" },
      );
      const ingestReport = JSON.parse(ingestOut);
      assert.equal(ingestReport.mode, "local_state");
      assert.equal(ingestReport.embedding_calls, 0);
      assert.equal(ingestReport.counts.rag_chunks.inserted, 1);

      // Dry-run revoke must not modify local state.
      const dryRevokeOut = execFileSync(
        process.execPath,
        [
          "--experimental-strip-types",
          "web/scripts/revoke.ts",
          "--source-id",
          "src_emuseum_ps0100202500100000100000",
          "--reason",
          "dry_run_preview",
          "--local-state",
          stateFile,
          "--dry-run",
        ],
        { encoding: "utf8" },
      );
      const dryRevokeReport = JSON.parse(dryRevokeOut);
      assert.equal(dryRevokeReport.mode, "dry_run");
      assert.equal(dryRevokeReport.deactivated_chunks, 1);

      const stateAfterDry = JSON.parse(readFileSync(stateFile, "utf8"));
      assert.equal(
        stateAfterDry.rag_sources.src_emuseum_ps0100202500100000100000.revoked_at,
        null,
      );

      // Real local revoke persists.
      const revokeOut = execFileSync(
        process.execPath,
        [
          "--experimental-strip-types",
          "web/scripts/revoke.ts",
          "--source-id",
          "src_emuseum_ps0100202500100000100000",
          "--reason",
          "local_e2e_revoke",
          "--local-state",
          stateFile,
        ],
        { encoding: "utf8" },
      );
      const revokeReport = JSON.parse(revokeOut);
      assert.equal(revokeReport.mode, "local_state");
      assert.equal(revokeReport.deactivated_chunks, 1);
      assert.equal(revokeReport.blocked_media, 1);
      assert.equal(revokeReport.blocked_evidence, 1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("PR #25 hardening: sb_secret headers, vector preservation, scope alias, and CLI guards", () => {
  it("sends sb_secret_ ONLY in apikey header (no Authorization Bearer) and rejects sb_publishable_", async () => {
    const { SupabaseRestStore, buildSupabaseSecretHeaders } = await import("./lib/store.ts");
    const synthKey = "sb_secret_synthetic_ingest_only";
    const hdrs = buildSupabaseSecretHeaders(synthKey);
    assert.equal(hdrs.apikey === synthKey, true);
    assert.equal("Authorization" in hdrs, false);

    assert.throws(
      () =>
        new SupabaseRestStore({
          supabaseUrl: "https://example.supabase.co",
          serviceIngestKey: "sb_publishable_wrong_key",
        }),
      /SUPABASE_SERVICE_INGEST_KEY/,
    );

    let capturedHasAuth = false;
    let capturedApiKeyMatches = false;
    let capturedUrlCountRestV1 = 0;

    const fakeFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      capturedUrlCountRestV1 = (url.match(/\/rest\/v1/g) ?? []).length;
      const h = (init?.headers ?? {}) as Record<string, string>;
      capturedHasAuth = "Authorization" in h;
      capturedApiKeyMatches = h.apikey === synthKey;
      return new Response(JSON.stringify([]), { status: 200 });
    };

    const restStore = new SupabaseRestStore({
      supabaseUrl: "https://example.supabase.co/rest/v1/",
      serviceIngestKey: synthKey,
      fetchImpl: fakeFetch,
    });
    await restStore.getEntity("item_book_nim");
    assert.equal(capturedApiKeyMatches, true);
    assert.equal(capturedHasAuth, false);
    assert.equal(capturedUrlCountRestV1, 1);
  });

  it("preserves existing 768d vector on unchanged re-ingest with none, and invalidates on model/content change", async () => {
    const { NoopEmbeddingProvider } = await import("./lib/embeddings.ts");
    const { DEFAULT_EMBEDDING_MODEL, EMBEDDING_DIMENSIONS } = await import("./lib/types.ts");
    assert.equal(DEFAULT_EMBEDDING_MODEL, "gemini-embedding-001");

    const unitVec = new Array<number>(EMBEDDING_DIMENSIONS).fill(0);
    unitVec[0] = 1;

    let synthCalls = 0;
    const synthEmbedder = {
      model: DEFAULT_EMBEDDING_MODEL,
      async embed() {
        synthCalls++;
        return unitVec;
      },
    };

    const bundle = loadSyntheticBundle();
    const store = new LocalJsonStore();

    // Run 1: embed with synthetic 768d vector
    const r1 = await runIngestPipeline(bundle, {
      mode: "local_state",
      store,
      embedder: synthEmbedder,
    });
    assert.equal(r1.embedding_calls, 1);
    assert.equal(synthCalls, 1);
    const chunkId = Object.keys(store.snapshot.rag_chunks)[0];
    assert.equal(store.snapshot.rag_chunks[chunkId].embedding?.length, EMBEDDING_DIMENSIONS);

    // Run 2: re-ingest unchanged bundle with NoopEmbeddingProvider ('none') -> vector preserved!
    const r2 = await runIngestPipeline(bundle, {
      mode: "local_state",
      store,
      embedder: new NoopEmbeddingProvider(),
    });
    assert.equal(r2.embedding_calls, 0);
    assert.equal(store.snapshot.rag_chunks[chunkId].embedding?.length, EMBEDDING_DIMENSIONS);
    assert.equal(store.snapshot.rag_chunks[chunkId].is_active, true);

    // Run 3: model changed with NoopEmbeddingProvider -> stale vector cleared & chunk deactivated
    const r3 = await runIngestPipeline(bundle, {
      mode: "local_state",
      store,
      embedder: new NoopEmbeddingProvider("gemini-embedding-alt-test"),
    });
    assert.equal(r3.embedding_calls, 0);
    assert.equal(store.snapshot.rag_chunks[chunkId].embedding, null);
    assert.equal(store.snapshot.rag_chunks[chunkId].is_active, false);
  });

  it("maps exterior_facade -> storefront_exterior and holds unsupported placement_scope", async () => {
    const { convertWorldAdapterToBundle } = await import("./lib/world-adapter-import.ts");
    const converted = convertWorldAdapterToBundle(
      {
        scene_id: "seoul_danseongsa_1926_10_01",
        scene_date: "1926-10-01",
        items: [
          {
            canonical_id: "item_sign_a",
            label_ko: "간판 A",
            placement_scope: "exterior_facade",
          },
          {
            canonical_id: "item_sign_b",
            label_ko: "간판 B",
            placement_scope: "unknown_rooftop_zone",
          },
        ],
      },
      "batch_scope_test",
    );
    assert.equal(converted.bundle.placements?.length, 1);
    assert.equal(converted.bundle.placements?.[0].placement_scope, "storefront_exterior");
    assert.equal(
      converted.warnings.some((w) => w.includes("HOLD_UNSUPPORTED_PLACEMENT_SCOPE")),
      true,
    );
  });

  it("rejects contradictory --apply + --local-state CLI flags before I/O", () => {
    assert.throws(() => {
      execFileSync(
        process.execPath,
        [
          "--experimental-strip-types",
          "web/scripts/ingest.ts",
          "--input",
          "web/scripts/fixtures/pilot-bundle.synthetic.json",
          "--apply",
          "--local-state",
          "/tmp/should-not-write.json",
        ],
        { encoding: "utf8", stdio: "pipe" },
      );
    });
  });
});
