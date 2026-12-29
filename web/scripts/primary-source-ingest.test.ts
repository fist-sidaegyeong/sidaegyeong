import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

import {
  buildPrimaryChunkId,
  InMemoryPrimarySourceRepo,
  runPrimarySourceIngest,
  type PrimarySourceBundle,
} from "./lib/primary-source-ingest.ts";
import { InMemoryArtifactStorage } from "./lib/storage-artifacts.ts";
import type { EmbeddingProvider } from "./lib/embeddings.ts";
import { verifyAndFilterLlmSegments } from "../src/lib/server/citation-guard.ts";
import type {
  GroundedClaimBundle,
  MatchedRagChunk,
} from "../src/lib/server/chat-types.ts";

class CountingMockEmbedder implements EmbeddingProvider {
  readonly model = "gemini-embedding-001";
  calls = 0;

  async embed(): Promise<number[]> {
    this.calls += 1;
    return Array.from({ length: 768 }, (_, i) => (i === 0 ? 0.5 : 0.01));
  }
}

function makeTempFile(dir: string, name: string, body: string): string {
  const filePath = join(dir, name);
  writeFileSync(filePath, body, "utf8");
  return filePath;
}

test("1. Idempotent double-ingest performs 0 uploads, 0 new rows, and 0 embedding calls on rerun", async () => {
  const dir = mkdtempSync(join(tmpdir(), "sidaegyeong-primary-idem-"));
  try {
    const filePath = makeTempFile(dir, "nl_1926_10_03_p5.jpg", "fake-original-scan-v1");
    const repo = new InMemoryPrimarySourceRepo();
    const storage = new InMemoryArtifactStorage();
    const embedder = new CountingMockEmbedder();

    const bundle: PrimarySourceBundle = {
      batch_id: "test_batch_idem",
      artifacts: [
        {
          artifact_id: "art_test_arirang_v1",
          source_id: "src_test_arirang",
          artifact_version: "v1",
          archive_slug: "nl_newspaper",
          local_file_path: filePath,
          mime_type: "image/jpeg",
          edition_label: "매일신보 1926-10-03 5면",
          title: "매일신보 1926년 10월 3일 5면",
          archive_name: "국립중앙도서관 대한민국 신문 아카이브",
          catalog_id: "NL-TEST-19261003-P5",
          public_url: "https://nl.go.kr/newspaper/test-1",
          year_label: "1926",
          license_type: "copyright_expired_nl_credit",
          credit_line: "이미지 출처: 국립중앙도서관",
          rights: {
            storage_ok: true,
            ocr_ok: true,
            index_ok: true,
            model_ok: true,
            excerpt_ok: true,
            original_public_ok: false,
            basis: "저작권 만료(1926)",
          },
          review_status: "approved",
          units: [
            {
              unit_id: "unit_test_arirang_v1",
              page_label: "5면",
              article_title: "아리랑 宣傳紙 押收",
              section_column: "9단",
              paragraph_no: 1,
              raw_text: "팡후레ㅅ도 일만매 압수",
              verified_text: "팡후레ㅅ도 일만매 압수",
              search_text: "아리랑 선전지 팡후레ㅅ도 1만매 압수 단성사",
              transcription_coverage: "partial",
              entity_ids: ["item_arirang_flyer", "place_danseongsa"],
              claim_ids: ["cl_test_arirang_1"],
            },
          ],
        },
      ],
    };

    const first = await runPrimarySourceIngest(bundle, {
      mode: "apply",
      repo,
      storage,
      embedder,
      nowIso: "2026-12-29T00:00:00.000Z",
    });

    assert.equal(first.artifacts_uploaded, 1);
    assert.equal(first.units_written, 1);
    assert.equal(first.chunks_written, 1);
    assert.equal(first.embedding_calls, 1);
    assert.equal(embedder.calls, 1);
    assert.equal(storage.uploadCalls, 1);

    const second = await runPrimarySourceIngest(bundle, {
      mode: "apply",
      repo,
      storage,
      embedder,
      nowIso: "2026-12-29T00:05:00.000Z",
    });

    assert.equal(second.artifacts_uploaded, 0);
    assert.equal(second.artifacts_reused, 1);
    assert.equal(second.sources_written, 0);
    assert.equal(second.units_written, 0);
    assert.equal(second.chunks_written, 0);
    assert.equal(second.embedding_calls, 0);
    assert.equal(embedder.calls, 1);
    assert.equal(storage.uploadCalls, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("2. Revoking v1 of a 2-version source blocks v1 while keeping v2 active without redirecting v1 to v2", async () => {
  const dir = mkdtempSync(join(tmpdir(), "sidaegyeong-primary-ver-"));
  try {
    const fileV1 = makeTempFile(dir, "page5_v1.jpg", "scan-bytes-edition-v1");
    const fileV2 = makeTempFile(dir, "page5_v2.jpg", "scan-bytes-edition-v2-repaired");
    const repo = new InMemoryPrimarySourceRepo();
    const storage = new InMemoryArtifactStorage();
    const embedder = new CountingMockEmbedder();

    const makeBundle = (ver: "v1" | "v2", filePath: string, text: string): PrimarySourceBundle => ({
      batch_id: `test_batch_${ver}`,
      artifacts: [
        {
          artifact_id: `art_shared_${ver}`,
          source_id: "src_shared_newspaper",
          artifact_version: ver,
          archive_slug: "nl_newspaper",
          local_file_path: filePath,
          mime_type: "image/jpeg",
          edition_label: `매일신보 1926-10-03 5면 (${ver})`,
          title: "매일신보 1926년 10월 3일 5면",
          archive_name: "국립중앙도서관",
          catalog_id: "NL-SHARED-P5",
          public_url: "https://nl.go.kr/newspaper/shared",
          year_label: "1926",
          license_type: "copyright_expired_nl_credit",
          credit_line: "이미지 출처: 국립중앙도서관",
          rights: {
            storage_ok: true,
            ocr_ok: true,
            index_ok: true,
            model_ok: true,
            excerpt_ok: true,
            original_public_ok: false,
            basis: "저작권 만료",
          },
          review_status: "approved",
          units: [
            {
              unit_id: `unit_shared_${ver}`,
              page_label: "5면",
              article_title: "아리랑 선전지",
              section_column: "9단",
              paragraph_no: 1,
              raw_text: text,
              verified_text: text,
              search_text: text,
              transcription_coverage: "partial",
              entity_ids: ["item_arirang_flyer"],
              claim_ids: [`cl_shared_${ver}`],
            },
          ],
        },
      ],
      claim_evidence: [
        {
          evidence_id: `ev_shared_${ver}`,
          claim_id: `cl_shared_${ver}`,
          source_id: "src_shared_newspaper",
          chunk_id: buildPrimaryChunkId("src_shared_newspaper", ver, `unit_shared_${ver}`),
          artifact_version: ver,
          unit_id: `unit_shared_${ver}`,
          excerpt_public: text,
          locator_json: { page: "5면", region: "9단" },
          support_role: "direct_primary",
          biblio_field: null,
          review_status: "approved",
          publish_ok: true,
          model_ok: true,
        },
      ],
    });

    await runPrimarySourceIngest(makeBundle("v1", fileV1, "v1 전사: 1만 매 압수"), {
      mode: "apply",
      repo,
      storage,
      embedder,
    });
    await runPrimarySourceIngest(makeBundle("v2", fileV2, "v2 정정 전사: 1만 5천 매 압수"), {
      mode: "apply",
      repo,
      storage,
      embedder,
    });

    // Distinct non-overwriting Storage objects for v1 and v2
    assert.equal(storage.objects.size, 2);
    assert.equal(repo.artifacts.size, 2);
    assert.equal(repo.chunks.size, 2);

    const revResult = await repo.revokeArtifactVersion(
      "src_shared_newspaper",
      "v1",
      "superseded_ocr_defect",
      "2026-12-29T01:00:00.000Z",
    );

    assert.equal(revResult.revoked_artifacts, 1);
    assert.equal(revResult.revoked_units, 1);
    assert.equal(revResult.deactivated_chunks, 1);
    assert.equal(revResult.blocked_evidence, 1);

    const chkV1Id = buildPrimaryChunkId("src_shared_newspaper", "v1", "unit_shared_v1");
    const chkV2Id = buildPrimaryChunkId("src_shared_newspaper", "v2", "unit_shared_v2");
    assert.equal(repo.chunks.get(chkV1Id)?.is_active, false);
    assert.equal(repo.chunks.get(chkV2Id)?.is_active, true);
    assert.equal(repo.evidence.get("ev_shared_v1")?.publish_ok, false);
    assert.equal(repo.evidence.get("ev_shared_v2")?.publish_ok, true);

    // Citation guard: v1 chunk dropped when revoked, v2 chunk preserved with v2 lineage
    const v1Chunk: MatchedRagChunk = {
      chunk_id: chkV1Id,
      source_id: "src_shared_newspaper",
      entity_ids: ["item_arirang_flyer"],
      claim_ids: ["cl_shared_v1"],
      chunk_type: "primary_text",
      chunk_origin_kind: "primary_text",
      artifact_id: "art_shared_v1",
      artifact_version: "v1",
      unit_id: "unit_shared_v1",
      edition_label: "매일신보 1926-10-03 5면 (v1)",
      page_label: "5면",
      section_column: "9단",
      article_title: "아리랑 선전지",
      content: "v1 전사: 1만 매 압수",
      locator_json: { page: "5면", region: "9단" },
      similarity: 0.92,
      source_title: "매일신보 1926년 10월 3일 5면",
      archive_name: "국립중앙도서관",
      year_label: "1926",
      public_url: "https://nl.go.kr/newspaper/shared",
      credit_line: "이미지 출처: 국립중앙도서관",
    };
    const v2Chunk: MatchedRagChunk = {
      ...v1Chunk,
      chunk_id: chkV2Id,
      claim_ids: ["cl_shared_v2"],
      artifact_id: "art_shared_v2",
      artifact_version: "v2",
      unit_id: "unit_shared_v2",
      edition_label: "매일신보 1926-10-03 5면 (v2)",
      content: "v2 정정 전사: 1만 5천 매 압수",
    };

    const guarded = verifyAndFilterLlmSegments({
      output: {
        segments: [
          { kind: "archive", claim_id: null, source_ids: ["src_shared_newspaper"], text: "v2 근거 문장" },
        ],
      },
      claims: [],
      chunks: [v1Chunk, v2Chunk],
      activeSourceIds: new Set(["src_shared_newspaper"]),
      activeChunkIds: new Set([chkV2Id]), // v1 revoked
    });

    assert.equal(guarded.archive_answer.length, 1);
    assert.equal(guarded.archive_answer[0].citations[0].artifact_version, "v2");
    assert.equal(guarded.archive_answer[0].citations[0].chunk_id, chkV2Id);
    assert.equal(guarded.archive_answer[0].citations[0].evidence_basis, "primary_text");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("3. Rights gates block storage_ok=false (link-only) and model_ok=false from RAG chunks & embeddings", async () => {
  const dir = mkdtempSync(join(tmpdir(), "sidaegyeong-primary-rights-"));
  try {
    const f1 = makeTempFile(dir, "link_only.jpg", "restricted-bytes");
    const f2 = makeTempFile(dir, "no_model.jpg", "storage-ok-no-model-bytes");
    const repo = new InMemoryPrimarySourceRepo();
    const storage = new InMemoryArtifactStorage();
    const embedder = new CountingMockEmbedder();

    const bundle: PrimarySourceBundle = {
      batch_id: "test_batch_rights",
      artifacts: [
        {
          artifact_id: "art_link_only",
          source_id: "src_link_only",
          artifact_version: "v1",
          archive_slug: "restricted",
          local_file_path: f1,
          mime_type: "image/jpeg",
          edition_label: "링크 전용",
          title: "제한 자료",
          archive_name: "제한 기관",
          catalog_id: "RES-1",
          public_url: "https://example.com/restricted",
          year_label: "1926",
          license_type: "link_only",
          credit_line: "제한",
          rights: {
            storage_ok: false,
            ocr_ok: false,
            index_ok: false,
            model_ok: false,
            excerpt_ok: false,
            original_public_ok: false,
            basis: "링크 전용",
          },
          review_status: "approved",
          units: [],
        },
        {
          artifact_id: "art_no_model",
          source_id: "src_no_model",
          artifact_version: "v1",
          archive_slug: "kogl4",
          local_file_path: f2,
          mime_type: "image/jpeg",
          edition_label: "모델 금지",
          title: "KOGL-4 자료",
          archive_name: "박물관",
          catalog_id: "KOGL4-1",
          public_url: "https://example.com/kogl4",
          year_label: "1926",
          license_type: "kogl_type_4",
          credit_line: "KOGL-4",
          rights: {
            storage_ok: true,
            ocr_ok: true,
            index_ok: true,
            model_ok: false,
            excerpt_ok: false,
            original_public_ok: false,
            basis: "상업적 이용 및 변경 금지",
          },
          review_status: "approved",
          units: [
            {
              unit_id: "unit_no_model",
              page_label: "1면",
              article_title: "테스트",
              paragraph_no: 1,
              raw_text: "원문 텍스트",
              verified_text: "원문 텍스트",
              search_text: "원문 텍스트",
              transcription_coverage: "partial",
              entity_ids: ["item_book_nim"],
            },
          ],
        },
      ],
    };

    const res = await runPrimarySourceIngest(bundle, {
      mode: "apply",
      repo,
      storage,
      embedder,
    });

    assert.equal(repo.artifacts.has("art_link_only"), false);
    assert.equal(repo.artifacts.has("art_no_model"), true);
    assert.equal(repo.chunks.size, 0);
    assert.equal(res.chunks_written, 0);
    assert.equal(res.embedding_calls, 0);
    assert.equal(embedder.calls, 0);
    assert.ok(res.skipped.length >= 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("4. Failure between Storage upload and DB commit leaves 0 active searchable chunks or evidence", async () => {
  const dir = mkdtempSync(join(tmpdir(), "sidaegyeong-primary-fail-"));
  try {
    const f = makeTempFile(dir, "fail_after_upload.jpg", "valid-bytes");
    const repo = new InMemoryPrimarySourceRepo();
    const storage = new InMemoryArtifactStorage();
    const embedder = new CountingMockEmbedder();

    const bundle: PrimarySourceBundle = {
      batch_id: "test_batch_fail",
      artifacts: [
        {
          artifact_id: "art_fail_1",
          source_id: "src_fail_1",
          artifact_version: "v1",
          archive_slug: "nl_newspaper",
          local_file_path: f,
          mime_type: "image/jpeg",
          edition_label: "테스트",
          title: "테스트",
          archive_name: "국립중앙도서관",
          catalog_id: "FAIL-1",
          public_url: "https://nl.go.kr/fail",
          year_label: "1926",
          license_type: "copyright_expired_nl_credit",
          credit_line: "이미지 출처: 국립중앙도서관",
          rights: {
            storage_ok: true,
            ocr_ok: true,
            index_ok: true,
            model_ok: true,
            excerpt_ok: true,
            original_public_ok: false,
            basis: "저작권 만료",
          },
          review_status: "approved",
          units: [
            {
              unit_id: "unit_fail_1",
              page_label: "1면",
              article_title: "실패 테스트",
              paragraph_no: 1,
              raw_text: "본문",
              verified_text: "본문",
              search_text: "본문",
              transcription_coverage: "partial",
              entity_ids: ["item_book_nim"],
            },
          ],
        },
      ],
    };

    await assert.rejects(
      () =>
        runPrimarySourceIngest(bundle, {
          mode: "apply",
          repo,
          storage,
          embedder,
          failBeforeDbCommit: () => {
            throw new Error("Simulated DB commit failure after Storage upload");
          },
        }),
      /Simulated DB commit failure/,
    );

    assert.equal(storage.objects.size, 1);
    assert.equal(repo.sources.size, 0);
    assert.equal(repo.artifacts.size, 0);
    assert.equal(repo.chunks.size, 0);
    assert.equal(repo.evidence.size, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("5. Primary-text vs legacy chunk_excerpt separation & primary-text ablation drops ungrounded answer", () => {
  const legacyChunk: MatchedRagChunk = {
    chunk_id: "chk_legacy_summary_01",
    source_id: "src_legacy_01",
    entity_ids: ["item_arirang_flyer"],
    claim_ids: [],
    chunk_type: "claim_summary",
    chunk_origin_kind: "claim_summary",
    artifact_id: null,
    artifact_version: null,
    unit_id: null,
    content: "요약 청크: 단성사 앞 선전지",
    locator_json: { field: "summary" },
    similarity: 0.78,
    source_title: "레거시 요약",
    archive_name: "테스트",
    year_label: "1926",
    public_url: "https://example.com/legacy",
    credit_line: "테스트",
  };

  const primaryChunk: MatchedRagChunk = {
    chunk_id: "chk_primary_01",
    source_id: "src_primary_01",
    entity_ids: ["item_arirang_flyer"],
    claim_ids: [],
    chunk_type: "primary_text",
    chunk_origin_kind: "primary_text",
    artifact_id: "art_primary_01",
    artifact_version: "v1",
    unit_id: "unit_primary_01",
    edition_label: "매일신보 1926-10-03 제6755호 5면",
    page_label: "5면",
    section_column: "9단",
    article_title: "아리랑 宣傳紙 押收",
    content: "단성사에서 배부할 아리랑 선전 팡후레ㅅ도 일만매를 종로서에서 압수하였다.",
    locator_json: { page: "5면", region: "9단" },
    similarity: 0.91,
    source_title: "매일신보 1926년 10월 3일 5면",
    archive_name: "국립중앙도서관",
    year_label: "1926",
    public_url: "https://nl.go.kr/newspaper/primary",
    credit_line: "이미지 출처: 국립중앙도서관",
  };

  const claims: GroundedClaimBundle[] = [];

  // With primary_text chunk present -> evidence_basis is strictly "primary_text"
  const withPrimary = verifyAndFilterLlmSegments({
    output: {
      segments: [
        { kind: "archive", claim_id: null, source_ids: ["src_primary_01"], text: "팡후레ㅅ도 1만 매가 압수되었습니다." },
        { kind: "archive", claim_id: null, source_ids: ["src_legacy_01"], text: "요약 설명입니다." },
      ],
    },
    claims,
    chunks: [legacyChunk, primaryChunk],
    activeSourceIds: new Set(["src_primary_01", "src_legacy_01"]),
    activeChunkIds: new Set(["chk_primary_01", "chk_legacy_summary_01"]),
  });

  assert.equal(withPrimary.archive_answer.length, 2);
  assert.equal(withPrimary.archive_answer[0].citations[0].evidence_basis, "primary_text");
  assert.equal(withPrimary.archive_answer[1].citations[0].evidence_basis, "chunk_excerpt");

  // Ablation: remove primary_text chunk -> segment citing src_primary_01 is dropped
  const ablated = verifyAndFilterLlmSegments({
    output: {
      segments: [
        { kind: "archive", claim_id: null, source_ids: ["src_primary_01"], text: "팡후레ㅅ도 1만 매가 압수되었습니다." },
      ],
    },
    claims,
    chunks: [legacyChunk],
    activeSourceIds: new Set(["src_legacy_01"]),
    activeChunkIds: new Set(["chk_legacy_summary_01"]),
  });

  assert.equal(ablated.archive_answer.length, 0);
  assert.ok(ablated.rejected_citations_count >= 1);
});
