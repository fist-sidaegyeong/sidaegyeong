import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getReadApiDepsFromEnv } from "./read-env.ts";
import {
  createR2PresignedGetUrl,
  isSafePublicHttpsUrl,
  isSafeR2Key,
} from "./r2-signer.ts";
import {
  extractReferencedCardSourceIds,
  handleGetEntityCard,
  handleGetHealth,
  handleGetWorldManifest,
  type ReadApiDeps,
} from "./read-service.ts";
import {
  buildSupabaseReadHeaders,
  SupabaseReadRepository,
  type ReadRepository,
} from "./read-store.ts";
import { buildPublicCdnUrl } from "./r2-signer.ts";
import type { DbRelationRow } from "./chat-types.ts";
import type {
  DbClaimEvidenceRow,
  DbClaimRow,
  DbEntityCardRow,
  DbEntityRow,
  DbPlacementRow,
  DbPublicMediaRow,
  DbRagChunkRow,
  DbRagSourceRow,
  R2SignerConfig,
} from "./read-types.ts";
import type {
  ApiErrorResponse,
  EntityCardResponse,
  WorldManifestResponse,
} from "../../types/sidaegyeong.ts";

interface MockDb {
  entities: DbEntityRow[];
  placements: DbPlacementRow[];
  claims: DbClaimRow[];
  claim_evidence: DbClaimEvidenceRow[];
  rag_sources: DbRagSourceRow[];
  rag_chunks: DbRagChunkRow[];
  public_media: DbPublicMediaRow[];
  entity_cards: DbEntityCardRow[];
  relations?: DbRelationRow[];
  approvedChunksCount?: number;
  throwOnRead?: boolean;
}

class InMemoryReadRepository implements ReadRepository {
  readonly db: MockDb;
  constructor(db: MockDb) {
    this.db = db;
  }

  private guard(): void {
    if (this.db.throwOnRead) {
      throw new Error("Simulated DB outage");
    }
  }

  async getApprovedChunksCount(): Promise<number> {
    this.guard();
    if (this.db.approvedChunksCount !== undefined) {
      return this.db.approvedChunksCount;
    }
    const activeSources = new Set(
      this.db.rag_sources
        .filter(
          (s) =>
            s.review_status === "approved" &&
            s.publish_ok &&
            s.model_ok &&
            s.use_in_rag &&
            !s.revoked_at,
        )
        .map((s) => s.source_id),
    );
    return this.db.rag_chunks.filter(
      (c) => c.is_active && activeSources.has(c.source_id),
    ).length;
  }

  async listPublishedPlacements(
    sceneId: string,
    sceneDate: string,
    placeId?: string,
  ): Promise<DbPlacementRow[]> {
    this.guard();
    return this.db.placements.filter(
      (p) =>
        p.scene_id === sceneId &&
        p.scene_date === sceneDate &&
        p.publish_ok &&
        (placeId ? p.place_id === placeId : true),
    );
  }

  async getEntitiesByIds(entityIds: readonly string[]): Promise<DbEntityRow[]> {
    this.guard();
    const set = new Set(entityIds);
    return this.db.entities.filter((e) => set.has(e.entity_id));
  }

  async getEntityById(entityId: string): Promise<DbEntityRow | null> {
    this.guard();
    return this.db.entities.find((e) => e.entity_id === entityId) ?? null;
  }

  async getPlacementById(placementId: string): Promise<DbPlacementRow | null> {
    this.guard();
    return (
      this.db.placements.find((p) => p.placement_id === placementId) ?? null
    );
  }

  async getEntityCard(entityId: string): Promise<DbEntityCardRow | null> {
    this.guard();
    return this.db.entity_cards.find((c) => c.entity_id === entityId) ?? null;
  }

  async getClaimsByEntityId(entityId: string): Promise<DbClaimRow[]> {
    this.guard();
    return this.db.claims.filter((c) => c.entity_id === entityId);
  }

  async getEvidenceByClaimIds(
    claimIds: readonly string[],
  ): Promise<DbClaimEvidenceRow[]> {
    this.guard();
    const set = new Set(claimIds);
    return this.db.claim_evidence.filter((e) => set.has(e.claim_id));
  }

  async getSourcesByIds(sourceIds: readonly string[]): Promise<DbRagSourceRow[]> {
    this.guard();
    const set = new Set(sourceIds);
    return this.db.rag_sources.filter((s) => set.has(s.source_id));
  }

  async getChunksByIds(chunkIds: readonly string[]): Promise<DbRagChunkRow[]> {
    this.guard();
    const set = new Set(chunkIds);
    return this.db.rag_chunks.filter((c) => set.has(c.chunk_id));
  }

  async getMediaByEntityId(entityId: string): Promise<DbPublicMediaRow[]> {
    this.guard();
    return this.db.public_media.filter((m) => m.entity_id === entityId);
  }

  async getMediaByIds(mediaIds: readonly string[]): Promise<DbPublicMediaRow[]> {
    this.guard();
    const set = new Set(mediaIds);
    return this.db.public_media.filter((m) => set.has(m.media_id));
  }

  async listPublishedCutscenes(): Promise<DbPublicMediaRow[]> {
    this.guard();
    return this.db.public_media.filter(
      (m) => m.media_type === "cutscene" && m.publish_ok && !m.revoked_at,
    );
  }

  async listRelationsByEntityId(entityId: string): Promise<DbRelationRow[]> {
    this.guard();
    return (this.db.relations ?? []).filter(
      (r) =>
        r.publish_ok &&
        !r.revoked_at &&
        (r.subject_id === entityId || r.object_id === entityId),
    );
  }
}

const TEST_R2_CONFIG: R2SignerConfig = {
  accountId: "testacct123",
  bucketName: "sidaegyeong-media",
  publicBaseUrl: "https://cdn.sidaegyeong.test",
  accessKeyId: "AKIA_TEST_KEY",
  secretAccessKey: "TEST_SECRET_DO_NOT_LEAK",
  signedUrlTtlSeconds: 300,
};

function createBaseMockDb(): MockDb {
  return {
    entities: [
      {
        entity_id: "place_bookstore",
        kind: "place",
        category: null,
        label_ko: "책방 (대(태)□서림)",
        label_en: "Jongno Bookstore",
        mapping_status: "confirmed",
        evidence_tier: "curated_only",
        ontology_uri: "https://w3id.org/hso/resource/place/place_bookstore",
        pr5_uri: null,
        era_valid_from: "1924-01-01",
        era_valid_to: "1927-12-31",
        era_note: null,
        publish_ok: true,
      },
      {
        entity_id: "item_book_nim",
        kind: "item",
        category: "Publication",
        label_ko: "한용운 시집 『님의 침묵』 (1926년 5월)",
        label_en: "The Silence of Love (1926)",
        mapping_status: "pending_review",
        evidence_tier: "curated_only",
        ontology_uri: "https://w3id.org/hso/resource/object/obj_nimui_chimmuk",
        pr5_uri: "https://w3id.org/hso/resource/object/obj_nimui_chimmuk",
        era_valid_from: "1926-05-20",
        era_valid_to: null,
        era_note: null,
        publish_ok: true,
      },
      {
        entity_id: "item_street_pole",
        kind: "item",
        category: "Equipment",
        label_ko: "목제 전신주",
        label_en: null,
        mapping_status: "pending_review",
        evidence_tier: "curated_only",
        ontology_uri: null,
        pr5_uri: null,
        era_valid_from: null,
        era_valid_to: null,
        era_note: null,
        publish_ok: true,
      },
      {
        entity_id: "item_private_draft",
        kind: "item",
        category: "EverydayItem",
        label_ko: "비공개 초안",
        label_en: null,
        mapping_status: "pending_review",
        evidence_tier: "curated_only",
        ontology_uri: null,
        pr5_uri: null,
        era_valid_from: null,
        era_valid_to: null,
        era_note: null,
        publish_ok: false,
      },
    ],
    placements: [
      {
        placement_id: "item_book_nim__i_01",
        entity_id: "item_book_nim",
        place_id: "place_bookstore",
        scene_id: "seoul_danseongsa_1926_10_01",
        scene_date: "1926-10-01",
        era_variant: "1926",
        spatial_tier: "tier_1_enterable",
        placement_scope: "interior",
        position_json: { x: 0, y: 0.85, z: 0 },
        rotation_json: { x: 0, y: 0, z: 0 },
        scale_json: { x: 1, y: 1, z: 1 },
        glb_media_id: "media_glb_item_book_nim_v1",
        selectable_node_names: [
          "item_book_nim__i_01__p_cover",
          "item_book_nim__i_01__p_spine",
          "item_book_nim__i_01__p_pages",
        ],
        interaction_functions: ["show_info", "open_source"],
        interactive: true,
        display_role: "exhibit_prop",
        publish_ok: true,
      },
      {
        placement_id: "item_book_nim__i_02",
        entity_id: "item_book_nim",
        place_id: "place_bookstore",
        scene_id: "seoul_danseongsa_1926_10_01",
        scene_date: "1926-10-01",
        era_variant: "1926",
        spatial_tier: "tier_1_enterable",
        placement_scope: "interior",
        position_json: { x: 1.8, y: 1.35, z: -1.2 },
        rotation_json: { x: 0, y: 90, z: 0 },
        scale_json: { x: 1, y: 1, z: 1 },
        glb_media_id: "media_glb_item_book_nim_v1",
        selectable_node_names: [
          "item_book_nim__i_02__p_cover",
          "item_book_nim__i_02__p_spine",
          "item_book_nim__i_02__p_pages",
        ],
        interaction_functions: ["show_info", "open_source"],
        interactive: true,
        display_role: "exhibit_prop",
        publish_ok: true,
      },
      {
        placement_id: "item_street_pole__i_01",
        entity_id: "item_street_pole",
        place_id: null,
        scene_id: "seoul_danseongsa_1926_10_01",
        scene_date: "1926-10-01",
        era_variant: "1926",
        spatial_tier: "tier_2_exterior_interactive",
        placement_scope: "public_street",
        position_json: { x: -4, y: 0, z: 2 },
        rotation_json: { x: 0, y: 0, z: 0 },
        scale_json: { x: 1, y: 1, z: 1 },
        glb_media_id: null,
        selectable_node_names: ["item_street_pole__i_01__p_body"],
        interaction_functions: ["show_info"],
        interactive: true,
        display_role: "exhibit_prop",
        publish_ok: true,
      },
      {
        placement_id: "item_private_draft__i_01",
        entity_id: "item_private_draft",
        place_id: "place_bookstore",
        scene_id: "seoul_danseongsa_1926_10_01",
        scene_date: "1926-10-01",
        era_variant: "1926",
        spatial_tier: "tier_1_enterable",
        placement_scope: "interior",
        position_json: { x: 0, y: 0, z: 0 },
        rotation_json: { x: 0, y: 0, z: 0 },
        scale_json: { x: 1, y: 1, z: 1 },
        glb_media_id: null,
        selectable_node_names: [],
        interaction_functions: [],
        interactive: false,
        display_role: "exhibit_prop",
        publish_ok: false,
      },
    ],
    rag_sources: [
      {
        source_id: "src_emuseum_ps0100202500100000100000",
        title: "님의 침묵",
        archive_name: "대한민국역사박물관",
        catalog_id: "PS0100202500100000100000",
        public_url:
          "https://www.emuseum.go.kr/detail?relicId=PS0100202500100000100000",
        year_label: "1926",
        license_type: "display_only_no_ai",
        credit_line: "대한민국역사박물관 소장품 정보 (서지 공개 전용)",
        asset_type: "biblio",
        review_status: "approved",
        publish_ok: true,
        model_ok: false,
        use_in_rag: false,
        revoked_at: null,
      },
      {
        source_id: "src_second_approved",
        title: "두 번째 승인 출처",
        archive_name: "테스트 아카이브",
        catalog_id: "TEST-002",
        public_url: "https://example.org/source/2",
        year_label: "1926",
        license_type: "public_biblio_noncommercial_edu",
        credit_line: "테스트 아카이브 2",
        asset_type: "text",
        review_status: "approved",
        publish_ok: true,
        model_ok: true,
        use_in_rag: true,
        revoked_at: null,
      },
      {
        source_id: "src_pending_sample",
        title: "보류 표본",
        archive_name: "테스트",
        catalog_id: "PENDING-001",
        public_url: null,
        year_label: "1926",
        license_type: "unverified",
        credit_line: "보류",
        asset_type: "text",
        review_status: "pending_review",
        publish_ok: false,
        model_ok: false,
        use_in_rag: false,
        revoked_at: null,
      },
    ],
    rag_chunks: [
      {
        chunk_id: "chk_src_second_approved_p01_z01_01",
        source_id: "src_second_approved",
        is_active: true,
      },
    ],
    public_media: [
      {
        media_id: "media_glb_item_book_nim_v1",
        entity_id: "item_book_nim",
        source_id: null,
        media_type: "glb",
        r2_key: "glb/item_book_nim.v1.glb",
        asset_version: "v1",
        access_mode: "public_cdn",
        caption: "파일럿 3D 모형",
        credit_line: "시대경 3D 팀",
        sort_order: 0,
        publish_ok: true,
        revoked_at: null,
      },
      {
        media_id: "media_photo_second_source",
        entity_id: "item_book_nim",
        source_id: "src_second_approved",
        media_type: "photo",
        r2_key: "media/src_second_approved/cover.v1.webp",
        asset_version: "v1",
        access_mode: "signed_url",
        caption: "두 번째 출처 사진",
        credit_line: "테스트 아카이브 2",
        sort_order: 1,
        publish_ok: true,
        revoked_at: null,
      },
      {
        media_id: "media_bad_traversal",
        entity_id: "item_book_nim",
        source_id: null,
        media_type: "photo",
        r2_key: "../secrets/private.png",
        asset_version: "v1",
        access_mode: "signed_url",
        caption: "차단 대상",
        credit_line: "차단",
        sort_order: 2,
        publish_ok: true,
        revoked_at: null,
      },
    ],
    claims: [
      {
        claim_id: "cl_nim_author_01",
        entity_id: "item_book_nim",
        claim_type: "author",
        statement_ko: "이 시집의 작가는 한용운입니다.",
        structured_value_json: { author: "한용운" },
        scene_date_scope: null,
        place_scope_id: null,
        origin_type: "raw_fact",
        evidence_level: "verified_primary",
        review_status: "approved",
        publish_ok: true,
        model_ok: false,
        revoked_at: null,
      },
      {
        claim_id: "cl_nim_second_fact",
        entity_id: "item_book_nim",
        claim_type: "publication_note",
        statement_ko: "두 번째 출처 기반 검증 문장입니다.",
        structured_value_json: null,
        scene_date_scope: null,
        place_scope_id: null,
        origin_type: "raw_fact",
        evidence_level: "verified_primary",
        review_status: "approved",
        publish_ok: true,
        model_ok: true,
        revoked_at: null,
      },
      {
        claim_id: "cl_nim_contradicted",
        entity_id: "item_book_nim",
        claim_type: "sold_at_place",
        statement_ko: "반박 근거만 있는 판매 주장 (노출 금지)",
        structured_value_json: null,
        scene_date_scope: null,
        place_scope_id: null,
        origin_type: "raw_fact",
        evidence_level: "verified_primary",
        review_status: "approved",
        publish_ok: true,
        model_ok: true,
        revoked_at: null,
      },
      {
        claim_id: "cl_nim_inferred_primary",
        entity_id: "item_book_nim",
        claim_type: "context",
        statement_ko: "추론 결과는 verified_primary가 될 수 없습니다.",
        structured_value_json: null,
        scene_date_scope: null,
        place_scope_id: null,
        origin_type: "inferred_owl",
        evidence_level: "verified_primary",
        review_status: "approved",
        publish_ok: true,
        model_ok: true,
        revoked_at: null,
      },
    ],
    claim_evidence: [
      {
        evidence_id: "ev_nim_author_emuseum",
        claim_id: "cl_nim_author_01",
        source_id: "src_emuseum_ps0100202500100000100000",
        chunk_id: null,
        support_role: "biblio_field",
        biblio_field: "작가",
        locator_json: {
          field: "작가",
          url: "https://www.emuseum.go.kr/detail?relicId=PS0100202500100000100000",
        },
        excerpt_public: "작가: 한용운",
        review_status: "approved",
        publish_ok: true,
        model_ok: false,
        revoked_at: null,
      },
      {
        evidence_id: "ev_nim_second_fact",
        claim_id: "cl_nim_second_fact",
        source_id: "src_second_approved",
        chunk_id: "chk_src_second_approved_p01_z01_01",
        support_role: "direct_primary",
        biblio_field: null,
        locator_json: { page: 1, url: "javascript:alert(1)" },
        excerpt_public: "검증 본문",
        review_status: "approved",
        publish_ok: true,
        model_ok: true,
        revoked_at: null,
      },
      {
        evidence_id: "ev_nim_contradicts",
        claim_id: "cl_nim_contradicted",
        source_id: "src_second_approved",
        chunk_id: null,
        support_role: "contradicts",
        biblio_field: null,
        locator_json: {},
        excerpt_public: null,
        review_status: "approved",
        publish_ok: true,
        model_ok: true,
        revoked_at: null,
      },
      {
        evidence_id: "ev_nim_inferred_ctx",
        claim_id: "cl_nim_inferred_primary",
        source_id: "src_second_approved",
        chunk_id: null,
        support_role: "contextual",
        biblio_field: null,
        locator_json: {},
        excerpt_public: null,
        review_status: "approved",
        publish_ok: true,
        model_ok: true,
        revoked_at: null,
      },
    ],
    entity_cards: [
      {
        entity_id: "item_book_nim",
        card_version: 1,
        summary_ko: "두 번째 출처 포함 사전 요약(철회 시 노출 금지)",
        verified_facts_json: [
          // PR #24 seed shape
          {
            claim_id: "cl_nim_author_01",
            statement_ko: "이 시집의 작가는 한용운입니다.",
            source_id: "src_emuseum_ps0100202500100000100000",
          },
          // PR #25 generated shape
          {
            claim_id: "cl_nim_second_fact",
            statement_ko: "두 번째 출처 기반 검증 문장입니다.",
            source_ids: ["src_second_approved"],
            citations: [{ source_id: "src_second_approved" }],
          },
        ],
        curated_notes_json: [
          // Untied note (PR #24 seed shape)
          {
            statement_ko: "책방 중앙 평대 배치는 전시 연출입니다.",
            evidence_level: "curated_or_estimated",
          },
          // Source-tracked note (PR #25 shape)
          {
            statement_ko: "두 번째 출처에만 묶인 큐레이션 메모",
            source_ids: ["src_second_approved"],
          },
        ],
        source_ids: [
          "src_emuseum_ps0100202500100000100000",
          "src_second_approved",
        ],
        built_from_batch_id: "batch_test_001",
        generated_at: "2026-12-28T09:00:00.000Z",
      },
    ],
  };
}

function makeDeps(db: MockDb | null, r2Config: R2SignerConfig | null = TEST_R2_CONFIG): ReadApiDeps {
  return {
    repository: db ? new InMemoryReadRepository(db) : null,
    r2Config,
    geminiConfigured: false,
    now: () => new Date("2026-12-28T09:00:00.000Z"),
  };
}

describe("PR 4/8 read-only APIs (health, manifest, entities)", () => {
  it("never uses SUPABASE_SERVICE_INGEST_KEY in getReadApiDepsFromEnv", () => {
    const deps = getReadApiDepsFromEnv({
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SERVICE_INGEST_KEY: "ingest-only-key-should-be-ignored",
    });
    assert.equal(deps.repository, null);
    assert.equal(deps.geminiConfigured, false);
  });

  it("handles /api/health truthfully for unconfigured, healthy, and failing DB", async () => {
    const unconf = await handleGetHealth(makeDeps(null));
    assert.equal(unconf.status, 200);
    assert.equal(unconf.body.ok, false);
    assert.equal(unconf.body.supabase_configured, false);
    assert.equal(unconf.body.approved_chunks_count, null);
    assert.equal(unconf.headers["Cache-Control"], "private, no-store");

    const db = createBaseMockDb();
    const healthy = await handleGetHealth(makeDeps(db));
    assert.equal(healthy.status, 200);
    assert.equal(healthy.body.ok, true);
    assert.equal(healthy.body.approved_chunks_count, 1);

    db.throwOnRead = true;
    const failed = await handleGetHealth(makeDeps(db));
    assert.equal(failed.status, 503);
    assert.equal(failed.body.ok, false);
    assert.equal(failed.body.approved_chunks_count, null);
  });

  it("returns published multi-placements in /api/world/manifest and rejects bad params", async () => {
    const db = createBaseMockDb();
    const deps = makeDeps(db);

    const badDate = await handleGetWorldManifest(deps, {
      scene_date: "1926-02-30",
    });
    assert.equal(badDate.status, 400);
    assert.equal(
      (badDate.body as ApiErrorResponse).error,
      "INVALID_ENTITY_OR_PLACEMENT",
    );

    const badPlace = await handleGetWorldManifest(deps, {
      place_id: "obj_bad",
    });
    assert.equal(badPlace.status, 400);

    const unconf = await handleGetWorldManifest(makeDeps(null), {});
    assert.equal(unconf.status, 503);

    const res = await handleGetWorldManifest(deps, {
      scene_date: "1926-10-01",
    });
    assert.equal(res.status, 200);
    assert.equal(res.headers["Cache-Control"], "private, no-store");

    const body = res.body as WorldManifestResponse;
    assert.equal(body.placements.length, 3); // __i_01, __i_02, street pole (private draft excluded)
    const copies = body.placements.filter((p) => p.entity_id === "item_book_nim");
    assert.deepEqual(
      copies.map((c) => c.placement_id),
      ["item_book_nim__i_01", "item_book_nim__i_02"],
    );
    assert.notDeepEqual(copies[0].position, copies[1].position);
    assert.equal(
      copies[0].glb_url,
      "https://cdn.sidaegyeong.test/glb/item_book_nim.v1.glb",
    );
    assert.equal(copies[0].has_glb, true);
    const pole = body.placements.find((p) => p.entity_id === "item_street_pole")!;
    assert.equal(pole.place_id, null);
  });

  it("enforces 400, 403, and 404 responses on /api/entities/[id]", async () => {
    const db = createBaseMockDb();
    const deps = makeDeps(db);

    assert.equal((await handleGetEntityCard(deps, "Bad_ID", {})).status, 400);
    assert.equal(
      (await handleGetEntityCard(deps, "src_emuseum_001", {})).status,
      400,
    );
    assert.equal(
      (
        await handleGetEntityCard(deps, "item_book_nim", {
          placement_id: "place_bookstore__i_01",
        })
      ).status,
      400,
    );
    assert.equal(
      (
        await handleGetEntityCard(deps, "item_book_nim", {
          placement_id: "item_book_nim__i_01",
          scene_date: "1927-01-01",
        })
      ).status,
      400,
    );
    assert.equal(
      (await handleGetEntityCard(deps, "item_nonexistent", {})).status,
      404,
    );
    assert.equal(
      (await handleGetEntityCard(deps, "item_private_draft", {})).status,
      403,
    );
  });

  it("serves display-only (model_ok=false) biblio cards with zero Gemini calls and supports 2 copies", async () => {
    const originalFetch = globalThis.fetch;
    let geminiCalls = 0;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("generativelanguage.googleapis.com")) {
        geminiCalls++;
      }
      throw new Error(`Unexpected external fetch: ${url}`);
    }) as typeof fetch;

    try {
      const db = createBaseMockDb();
      const deps = makeDeps(db);

      const res1 = await handleGetEntityCard(deps, "item_book_nim", {
        placement_id: "item_book_nim__i_01",
        scene_date: "1926-10-01",
      });
      const res2 = await handleGetEntityCard(deps, "item_book_nim", {
        placement_id: "item_book_nim__i_02",
        scene_date: "1926-10-01",
      });

      assert.equal(res1.status, 200);
      assert.equal(res2.status, 200);
      assert.equal(res1.headers["Cache-Control"], "private, no-store");

      const card1 = res1.body as EntityCardResponse;
      const card2 = res2.body as EntityCardResponse;
      assert.equal(card1.placement_id, "item_book_nim__i_01");
      assert.equal(card2.placement_id, "item_book_nim__i_02");
      assert.equal(card1.card_mode, "saved_card_no_llm");
      assert.deepEqual(card1.facts, card2.facts);

      // Display-only biblio source (model_ok=false) IS present with citation.
      const authorFact = card1.facts.find((f) => f.claim_id === "cl_nim_author_01");
      assert.ok(authorFact);
      assert.equal(authorFact.evidence_level, "verified_primary");
      assert.equal(
        authorFact.citations[0].source_id,
        "src_emuseum_ps0100202500100000100000",
      );

      // No bookstore sales claim invented from author fact; contradicts excluded.
      assert.equal(
        card1.facts.some((f) => f.claim_type === "sold_at_place"),
        false,
      );
      assert.equal(
        card1.facts.some((f) => f.claim_id === "cl_nim_contradicted"),
        false,
      );
      // inferred_owl downgraded out of verified_primary facts.
      assert.equal(
        card1.facts.some((f) => f.claim_id === "cl_nim_inferred_primary"),
        false,
      );

      // javascript: URL stripped from locator; safe https URL preserved.
      const secondFact = card1.facts.find((f) => f.claim_id === "cl_nim_second_fact")!;
      assert.equal(
        secondFact.citations[0].locator.url,
        "https://example.org/source/2",
      );

      // Signed URL generated cleanly with no secret leaked; traversal key omitted.
      const signedMedia = card1.media.find(
        (m) => m.media_id === "media_photo_second_source",
      );
      assert.ok(signedMedia);
      assert.ok(signedMedia.url.includes("X-Amz-Signature="));
      assert.ok(signedMedia.url.includes("X-Amz-Expires=300"));
      assert.equal(signedMedia.url.includes("TEST_SECRET_DO_NOT_LEAK"), false);
      assert.equal(
        card1.media.some((m) => m.media_id === "media_bad_traversal"),
        false,
      );

      assert.equal(geminiCalls, 0);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("removes revoked source completely from facts, summary, notes, citations, and media", async () => {
    const db = createBaseMockDb();
    // Verify dual-format source extraction (PR #24 + PR #25)
    assert.deepEqual(extractReferencedCardSourceIds(db.entity_cards[0]), [
      "src_emuseum_ps0100202500100000100000",
      "src_second_approved",
    ]);

    // Revoke ONLY the second source
    const second = db.rag_sources.find(
      (s) => s.source_id === "src_second_approved",
    )!;
    second.revoked_at = "2026-12-28T09:30:00.000Z";
    second.publish_ok = false;

    const res = await handleGetEntityCard(makeDeps(db), "item_book_nim", {
      placement_id: "item_book_nim__i_01",
      scene_date: "1926-10-01",
    });
    assert.equal(res.status, 200);
    const body = res.body as EntityCardResponse;
    const serialized = JSON.stringify(body);

    // Zero remnants of revoked source anywhere in response
    assert.equal(serialized.includes("src_second_approved"), false);
    assert.equal(serialized.includes("cl_nim_second_fact"), false);
    assert.equal(serialized.includes("사전 요약"), false);
    assert.equal(serialized.includes("두 번째 출처에만 묶인 큐레이션 메모"), false);
    assert.equal(serialized.includes("media_photo_second_source"), false);
    // Untied PR #24 note also dropped fail-closed when card has a revoked source
    assert.equal(serialized.includes("책방 중앙 평대 배치는 전시 연출입니다."), false);
    // Surviving approved display-only biblio fact stays intact
    assert.equal(body.facts.length, 1);
    assert.equal(body.facts[0].claim_id, "cl_nim_author_01");

    // Revoke the remaining source too -> 403 (with unlinked GLB removed from test)
    db.rag_sources[0].revoked_at = "2026-12-28T09:35:00.000Z";
    db.public_media = db.public_media.filter((m) => m.source_id !== null);
    const allRevoked = await handleGetEntityCard(makeDeps(db), "item_book_nim", {});
    assert.equal(allRevoked.status, 403);
    assert.equal(
      (allRevoked.body as ApiErrorResponse).error,
      "SOURCE_NOT_PUBLIC_OR_REVOKED",
    );
  });

  it("drops evidence referencing a deactivated rag_chunk and omits signed media when R2 creds missing", async () => {
    const db = createBaseMockDb();
    db.rag_chunks[0].is_active = false;

    const res = await handleGetEntityCard(
      makeDeps(db, null),
      "item_book_nim",
      {},
    );
    assert.equal(res.status, 200);
    const card = res.body as EntityCardResponse;
    assert.equal(
      card.facts.some((f) => f.claim_id === "cl_nim_second_fact"),
      false,
    );
    assert.equal(
      card.media.some((m) => m.access_mode === "signed_url"),
      false,
    );
  });

  it("validates safe HTTPS URLs, R2 keys, and presigned URL TTL bounds", async () => {
    assert.equal(isSafePublicHttpsUrl("https://www.emuseum.go.kr/a"), true);
    assert.equal(isSafePublicHttpsUrl("http://www.emuseum.go.kr/a"), false);
    assert.equal(isSafePublicHttpsUrl("javascript:alert(1)"), false);
    assert.equal(isSafePublicHttpsUrl("https://user:pass@example.com"), false);
    assert.equal(isSafeR2Key("glb/item_book_nim.v1.glb"), true);
    assert.equal(isSafeR2Key("../secret"), false);
    assert.equal(isSafeR2Key("/leading/slash"), false);

    const signed = await createR2PresignedGetUrl(
      { ...TEST_R2_CONFIG, signedUrlTtlSeconds: 99999 },
      "media/sample.webp",
      new Date("2026-12-28T09:00:00.000Z"),
    );
    assert.ok(signed);
    assert.ok(signed.includes("X-Amz-Expires=300"));
    assert.equal(
      buildPublicCdnUrl("https://media.example.com", "glb/item_book_nim.v1.glb"),
      null,
    );
  });

  it("sends sb_secret_ only in apikey header (never Bearer) and rejects sb_publishable_", async () => {
    const readKey = "sb_secret_synthetic_read_only_key";
    const headers = buildSupabaseReadHeaders(readKey);
    assert.equal(headers.apikey === readKey, true);
    assert.equal("Authorization" in headers, false);

    assert.throws(
      () =>
        new SupabaseReadRepository({
          supabaseUrl: "https://proj.supabase.co",
          serviceReadKey: "sb_publishable_wrong_key",
        }),
      /SUPABASE_SERVICE_READ_KEY/,
    );

    const publishableDeps = getReadApiDepsFromEnv({
      SUPABASE_URL: "https://proj.supabase.co",
      SUPABASE_SERVICE_READ_KEY: "sb_publishable_wrong_key",
    });
    assert.equal(publishableDeps.repository, null);

    let capturedUrl = "";
    let hasApiKey = false;
    let hasAuthHeader = false;
    const store = new SupabaseReadRepository({
      supabaseUrl: "https://proj.supabase.co/rest/v1/",
      serviceReadKey: readKey,
      fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
        capturedUrl = typeof input === "string" ? input : input.toString();
        const hdrs = (init?.headers ?? {}) as Record<string, string>;
        hasApiKey = hdrs.apikey === readKey;
        hasAuthHeader = "Authorization" in hdrs || "authorization" in hdrs;
        return new Response("[]", {
          status: 200,
          headers: { "content-range": "0-0/0" },
        });
      }) as typeof fetch,
    });
    const count = await store.getApprovedChunksCount();
    assert.equal(count, 0);
    assert.equal(capturedUrl.includes("/rest/v1/rest/v1"), false);
    assert.equal(hasApiKey, true);
    assert.equal(hasAuthHeader, false);
  });

  it("populates cutscenes[] from published cutscene media and strips revoked claim_id notes", async () => {
    const db = createBaseMockDb();
    db.public_media.push({
      media_id: "media_cutscene_zone_horizon_ggc_v1",
      entity_id: "zone_horizon_ggc",
      source_id: null,
      media_type: "cutscene",
      r2_key: "cutscene/zone_horizon_ggc.v1.mp4",
      asset_version: "v1",
      access_mode: "public_cdn",
      caption: "그 터의 백 년 (경복궁 광화문 · 조선총독부 청사 타임랩스)",
      credit_line: "시대경 3D 팀",
      sort_order: 0,
      publish_ok: true,
      revoked_at: null,
    });
    const manifestRes = await handleGetWorldManifest(makeDeps(db), {
      scene_date: "1926-10-01",
    });
    assert.equal(manifestRes.status, 200);
    const manifest = manifestRes.body as WorldManifestResponse;
    assert.equal(manifest.cutscenes.length, 1);
    assert.equal(
      manifest.cutscenes[0].cutscene_id,
      "media_cutscene_zone_horizon_ggc_v1",
    );
    assert.equal(manifest.cutscenes[0].trigger_entity_id, "zone_horizon_ggc");
    assert.equal(
      manifest.cutscenes[0].url,
      "https://cdn.sidaegyeong.test/cutscene/zone_horizon_ggc.v1.mp4",
    );

    // Cached card note referencing a revoked claim_id must NOT leak
    db.entity_cards[0].curated_notes_json.push({
      claim_id: "cl_revoked_claim_99",
      statement_ko: "철회된 주장 기반 캐시 메모 (노출 금지)",
      evidence_level: "curated_or_estimated",
    });
    const cardRes = await handleGetEntityCard(makeDeps(db), "item_book_nim", {});
    assert.equal(cardRes.status, 200);
    assert.equal(
      JSON.stringify(cardRes.body).includes("철회된 주장 기반 캐시 메모"),
      false,
    );
  });

  it("handles v2 public_cdn GLB assembly: slash dedup, duplicate path/format/inactive rejection, and signed_url separation", async () => {
    // 1) Slash deduplication with synthetic R2 public base URL
    assert.equal(
      buildPublicCdnUrl(
        "https://pub-synthetic.r2.dev///",
        "glb/item_book_nim.v1.glb",
      ),
      "https://pub-synthetic.r2.dev/glb/item_book_nim.v1.glb",
    );
    // 2) Duplicate path prefix rejected
    assert.equal(
      buildPublicCdnUrl(
        "https://pub-synthetic.r2.dev/glb",
        "glb/item_book_nim.v1.glb",
      ),
      null,
    );
    // 3) Double slash in object key rejected
    assert.equal(isSafeR2Key("glb//item_book_nim.v1.glb"), false);
    // 4) Missing R2_PUBLIC_BASE_URL returns has_glb=false (never falls back to example.com)
    const dbMissingBase = createBaseMockDb();
    const resMissingBase = await handleGetWorldManifest(
      makeDeps(dbMissingBase, { ...TEST_R2_CONFIG, publicBaseUrl: "" }),
      { scene_date: "1926-10-01" },
    );
    assert.equal(resMissingBase.status, 200);
    const copiesMissing = (
      resMissingBase.body as WorldManifestResponse
    ).placements.filter((p) => p.entity_id === "item_book_nim");
    assert.equal(copiesMissing.length, 2);
    assert.equal(copiesMissing[0].has_glb, false);
    assert.equal(copiesMissing[0].glb_url, null);

    // 5) Wrong file extension (.png tagged as glb) rejected
    const dbBadExt = createBaseMockDb();
    dbBadExt.public_media[0].r2_key = "glb/item_book_nim.v1.png";
    const resBadExt = await handleGetWorldManifest(makeDeps(dbBadExt), {
      scene_date: "1926-10-01",
    });
    const copiesBadExt = (
      resBadExt.body as WorldManifestResponse
    ).placements.filter((p) => p.entity_id === "item_book_nim");
    assert.equal(copiesBadExt[0].has_glb, false);
    assert.equal(copiesBadExt[0].glb_url, null);

    // 6) Inactive/revoked GLB excluded
    const dbInactive = createBaseMockDb();
    dbInactive.public_media[0].publish_ok = false;
    const resInactive = await handleGetWorldManifest(makeDeps(dbInactive), {
      scene_date: "1926-10-01",
    });
    const copiesInactive = (
      resInactive.body as WorldManifestResponse
    ).placements.filter((p) => p.entity_id === "item_book_nim");
    assert.equal(copiesInactive[0].has_glb, false);
    assert.equal(copiesInactive[0].glb_url, null);

    // 7) signed_url asset never falls back to publicBaseUrl when signing creds are missing
    const dbSigned = createBaseMockDb();
    dbSigned.public_media[0].access_mode = "signed_url";
    const resSignedNoCreds = await handleGetWorldManifest(
      makeDeps(dbSigned, {
        accountId: "",
        bucketName: "",
        publicBaseUrl: "https://pub-synthetic.r2.dev",
        accessKeyId: "",
        secretAccessKey: "",
        signedUrlTtlSeconds: 300,
      }),
      { scene_date: "1926-10-01" },
    );
    const copiesSignedNoCreds = (
      resSignedNoCreds.body as WorldManifestResponse
    ).placements.filter((p) => p.entity_id === "item_book_nim");
    assert.equal(copiesSignedNoCreds[0].has_glb, false);
    assert.equal(copiesSignedNoCreds[0].glb_url, null);
  });

  it("derives 0-LLM curated recommended_qa scoped to active sources and place_id, excluding revoked/other-place claims", async () => {
    const db = createBaseMockDb();
    // Make author claim model_ok=true too, and add a place-scoped claim for another place.
    db.rag_sources[0].model_ok = true;
    db.rag_sources[0].use_in_rag = true;
    db.claims[0].model_ok = true;
    db.claim_evidence[0].model_ok = true;
    db.claims.push({
      claim_id: "cl_nim_other_place",
      entity_id: "item_book_nim",
      claim_type: "context",
      statement_ko: "다른 장소 전용 설명 (책방에 재사용 금지)",
      structured_value_json: null,
      scene_date_scope: null,
      place_scope_id: "place_tavern",
      origin_type: "raw_fact",
      evidence_level: "verified_primary",
      review_status: "approved",
      publish_ok: true,
      model_ok: true,
      revoked_at: null,
    });
    db.claim_evidence.push({
      evidence_id: "ev_nim_other_place",
      claim_id: "cl_nim_other_place",
      source_id: "src_second_approved",
      chunk_id: null,
      support_role: "direct_primary",
      biblio_field: null,
      locator_json: {},
      excerpt_public: "다른 장소 출처",
      review_status: "approved",
      publish_ok: true,
      model_ok: true,
      revoked_at: null,
    });

    const resBookstore = await handleGetEntityCard(
      makeDeps(db),
      "item_book_nim",
      {
        placement_id: "item_book_nim__i_01",
        place_id: "place_bookstore",
        scene_date: "1926-10-01",
      },
    );
    assert.equal(resBookstore.status, 200);
    const card = resBookstore.body as EntityCardResponse;
    assert.ok(Array.isArray(card.recommended_qa));
    assert.equal(
      card.recommended_qa!.some((q) => q.question.includes("누가 썼")),
      true,
    );
    // Other-place claim must NOT leak into bookstore recommended_qa
    assert.equal(
      JSON.stringify(card.recommended_qa).includes("다른 장소 전용 설명"),
      false,
    );
    // Excerpt public must be preserved on citations
    assert.equal(card.facts[0].citations[0].excerpt_public, "작가: 한용운");

    // Revoking src_emuseum immediately removes author QA
    db.rag_sources[0].revoked_at = "2026-12-28T10:00:00.000Z";
    const resAfterRevoke = await handleGetEntityCard(
      makeDeps(db),
      "item_book_nim",
      {
        placement_id: "item_book_nim__i_01",
        place_id: "place_bookstore",
        scene_date: "1926-10-01",
      },
    );
    assert.equal(resAfterRevoke.status, 200);
    const cardAfterRevoke = resAfterRevoke.body as EntityCardResponse;
    assert.equal(
      JSON.stringify(cardAfterRevoke.recommended_qa).includes(
        "src_emuseum_ps0100202500100000100000",
      ),
      false,
    );
  });

  it("sets inspectable=true only when placement has a live public card and flips to false when unmapped or revoked", async () => {
    const db = createBaseMockDb();
    const res = await handleGetWorldManifest(makeDeps(db), {
      scene_id: "seoul_danseongsa_1926_10_01",
      scene_date: "1926-10-01",
    });
    assert.equal(res.status, 200);
    const body = res.body as WorldManifestResponse;
    const nim01 = body.placements.find(
      (p) => p.placement_id === "item_book_nim__i_01",
    );
    const nim02 = body.placements.find(
      (p) => p.placement_id === "item_book_nim__i_02",
    );
    const streetPole = body.placements.find(
      (p) => p.placement_id === "item_street_pole__i_01",
    );

    assert.ok(nim01 && nim02);
    assert.equal(nim01.has_public_card, true);
    assert.equal(nim01.inspectable, true);
    assert.equal(nim02.has_public_card, true);
    assert.equal(nim02.inspectable, true);
    // Street pole has no approved card/claims/display media -> not inspectable
    if (streetPole) {
      assert.equal(streetPole.has_public_card, false);
      assert.equal(streetPole.inspectable, false);
    }

    // Revoking all backing sources for item_book_nim must immediately disable inspectable in manifest
    for (const src of db.rag_sources) {
      src.revoked_at = "2026-12-29T04:00:00.000Z";
    }
    const revokedRes = await handleGetWorldManifest(makeDeps(db), {
      scene_id: "seoul_danseongsa_1926_10_01",
      scene_date: "1926-10-01",
    });
    assert.equal(revokedRes.status, 200);
    const revokedBody = revokedRes.body as WorldManifestResponse;
    const revokedNim = revokedBody.placements.find(
      (p) => p.placement_id === "item_book_nim__i_01",
    );
    assert.ok(revokedNim);
    assert.equal(revokedNim.has_public_card, false);
    assert.equal(revokedNim.inspectable, false);
  });

  it("exposes bidirectional permitted relations with citations, deduplicates, and drops unauthorized/revoked endpoints without leaking IDs", async () => {
    const db = createBaseMockDb();
    db.entities.push(
      {
        entity_id: "actor_han_yongun",
        kind: "actor",
        category: null,
        label_ko: "한용운",
        label_en: "Han Yong-un",
        mapping_status: "confirmed",
        evidence_tier: "verified_primary",
        ontology_uri: null,
        pr5_uri: null,
        era_valid_from: "1879-08-29",
        era_valid_to: "1944-06-29",
        era_note: null,
        publish_ok: true,
      },
      {
        entity_id: "actor_private_unapproved",
        kind: "actor",
        category: null,
        label_ko: "비공개 인물",
        label_en: null,
        mapping_status: "pending_review",
        evidence_tier: "curated_only",
        ontology_uri: null,
        pr5_uri: null,
        era_valid_from: null,
        era_valid_to: null,
        era_note: null,
        publish_ok: false,
      },
      {
        entity_id: "actor_rejected_entity",
        kind: "actor",
        category: null,
        label_ko: "반려 인물",
        label_en: null,
        mapping_status: "rejected",
        evidence_tier: "curated_only",
        ontology_uri: null,
        pr5_uri: null,
        era_valid_from: null,
        era_valid_to: null,
        era_note: null,
        publish_ok: true,
      },
      {
        entity_id: "actor_future_1930",
        kind: "actor",
        category: null,
        label_ko: "1930년대 이후 인물",
        label_en: null,
        mapping_status: "confirmed",
        evidence_tier: "curated_only",
        ontology_uri: null,
        pr5_uri: null,
        era_valid_from: "1930-01-01",
        era_valid_to: null,
        era_note: null,
        publish_ok: true,
      },
    );
    db.entity_cards.push({
      entity_id: "actor_han_yongun",
      card_version: 1,
      summary_ko: "독립운동가이자 승려·시인으로 1926년 시집 『님의 침묵』을 펴냈습니다.",
      verified_facts_json: [],
      curated_notes_json: [],
      source_ids: ["src_emuseum_ps0100202500100000100000"],
      built_from_batch_id: "batch_test",
      generated_at: "2026-12-28T09:00:00.000Z",
    });
    db.relations = [
      // Incoming permitted relation (actor_han_yongun -> created -> item_book_nim)
      {
        relation_id: "rel_han_created_nim",
        subject_id: "actor_han_yongun",
        predicate: "created",
        object_id: "item_book_nim",
        scene_date_from: "1926-01-01",
        scene_date_to: null,
        origin_type: "raw_fact",
        confidence: 1.0,
        claim_id: "cl_nim_author_01",
        publish_ok: true,
        revoked_at: null,
      },
      // Exact duplicate (subject, predicate, object) should be deduplicated
      {
        relation_id: "rel_han_created_nim_dup",
        subject_id: "actor_han_yongun",
        predicate: "created",
        object_id: "item_book_nim",
        scene_date_from: "1926-01-01",
        scene_date_to: null,
        origin_type: "raw_fact",
        confidence: 1.0,
        claim_id: "cl_nim_author_01",
        publish_ok: true,
        revoked_at: null,
      },
      // Outgoing permitted exhibition relation (distinct from sold_at_place)
      {
        relation_id: "rel_nim_displayed_bookstore",
        subject_id: "item_book_nim",
        predicate: "displayed_in",
        object_id: "place_bookstore",
        scene_date_from: "1926-10-01",
        scene_date_to: "1926-10-01",
        origin_type: "curated",
        confidence: 1.0,
        claim_id: null,
        publish_ok: true,
        revoked_at: null,
      },
      // Unauthorized endpoint (publish_ok=false) -> MUST NOT appear or leak ID
      {
        relation_id: "rel_private_leak",
        subject_id: "actor_private_unapproved",
        predicate: "created",
        object_id: "item_book_nim",
        scene_date_from: null,
        scene_date_to: null,
        origin_type: "raw_fact",
        confidence: 1.0,
        claim_id: "cl_nim_author_01",
        publish_ok: true,
        revoked_at: null,
      },
      // Rejected endpoint -> MUST NOT appear
      {
        relation_id: "rel_rejected_leak",
        subject_id: "actor_rejected_entity",
        predicate: "created",
        object_id: "item_book_nim",
        scene_date_from: null,
        scene_date_to: null,
        origin_type: "raw_fact",
        confidence: 1.0,
        claim_id: "cl_nim_author_01",
        publish_ok: true,
        revoked_at: null,
      },
      // Out-of-date endpoint (era_valid_from=1930-01-01 > 1926-10-01) -> MUST NOT appear
      {
        relation_id: "rel_future_leak",
        subject_id: "actor_future_1930",
        predicate: "created",
        object_id: "item_book_nim",
        scene_date_from: null,
        scene_date_to: null,
        origin_type: "raw_fact",
        confidence: 1.0,
        claim_id: "cl_nim_author_01",
        publish_ok: true,
        revoked_at: null,
      },
      // Revoked claim_id -> MUST NOT appear
      {
        relation_id: "rel_revoked_claim",
        subject_id: "item_book_nim",
        predicate: "sold_at_place",
        object_id: "place_bookstore",
        scene_date_from: null,
        scene_date_to: null,
        origin_type: "raw_fact",
        confidence: 1.0,
        claim_id: "cl_missing_or_revoked",
        publish_ok: true,
        revoked_at: null,
      },
    ];

    const res = await handleGetEntityCard(makeDeps(db), "item_book_nim", {
      placement_id: "item_book_nim__i_01",
      place_id: "place_bookstore",
      scene_date: "1926-10-01",
    });
    assert.equal(res.status, 200);
    const card = res.body as EntityCardResponse;
    const serialized = JSON.stringify(card);

    // Zero leakage of private/rejected/future endpoints or revoked claim relation
    assert.equal(serialized.includes("actor_private_unapproved"), false);
    assert.equal(serialized.includes("actor_rejected_entity"), false);
    assert.equal(serialized.includes("actor_future_1930"), false);
    assert.equal(serialized.includes("rel_revoked_claim"), false);

    // Exactly 2 deduplicated permitted relations remain
    const rels = card.relations ?? [];
    assert.equal(rels.length, 2);
    const authorRel = rels.find((r) => r.predicate === "created")!;
    assert.equal(authorRel.direction, "incoming");
    assert.equal(authorRel.related_entity_id, "actor_han_yongun");
    assert.equal(authorRel.subject_label_ko, "한용운");
    assert.equal(authorRel.related_kind, "actor");
    assert.equal(authorRel.claim_id, "cl_nim_author_01");
    assert.equal(authorRel.citations?.[0]?.source_id, "src_emuseum_ps0100202500100000100000");
    assert.ok(authorRel.related_summary_ko?.includes("한용운") || authorRel.related_summary_ko?.includes("독립운동가"));

    const displayRel = rels.find((r) => r.predicate === "displayed_in")!;
    assert.equal(displayRel.direction, "outgoing");
    assert.equal(displayRel.related_entity_id, "place_bookstore");
    assert.equal(displayRel.evidence_level, "curated_or_estimated");
  });

  it("caps unverified month/day labels to 1926년, keeps qa_curated source_ids empty, and tailors i_01 vs i_02 placement notes", async () => {
    const db = createBaseMockDb();
    const manifestRes = await handleGetWorldManifest(makeDeps(db), {
      scene_date: "1926-10-01",
    });
    assert.equal(manifestRes.status, 200);
    const manifest = manifestRes.body as WorldManifestResponse;
    const m1 = manifest.placements.find((p) => p.placement_id === "item_book_nim__i_01")!;
    assert.equal(m1.label_ko.includes("1926년 5월"), false);
    assert.equal(m1.label_ko.includes("1926년"), true);

    const res1 = await handleGetEntityCard(makeDeps(db), "item_book_nim", {
      placement_id: "item_book_nim__i_01",
      place_id: "place_bookstore",
      scene_date: "1926-10-01",
    });
    const res2 = await handleGetEntityCard(makeDeps(db), "item_book_nim", {
      placement_id: "item_book_nim__i_02",
      place_id: "place_bookstore",
      scene_date: "1926-10-01",
    });
    const card1 = res1.body as EntityCardResponse;
    const card2 = res2.body as EntityCardResponse;

    // Unverified month/day capped to 1926년
    assert.equal(card1.label_ko.includes("1926년 5월"), false);
    assert.equal(card1.label_ko.includes("1926년"), true);

    // Distinct placement notes for i_01 (평대) vs i_02 (서가)
    assert.ok(card1.curated_notes.some((n) => n.statement_ko.includes("중앙 평대")));
    assert.ok(card2.curated_notes.some((n) => n.statement_ko.includes("서가 진열대")));
    assert.equal(
      card2.curated_notes.some((n) => n.statement_ko.includes("책방 중앙 평대")),
      false,
    );

    // Curated Q&A must NEVER borrow unrelated author source_ids
    const curatedQas = (card1.recommended_qa ?? []).filter((q) =>
      q.qa_id.startsWith("qa_curated_"),
    );
    assert.ok(curatedQas.length >= 1);
    for (const qa of curatedQas) {
      assert.deepEqual(qa.source_ids, []);
      assert.deepEqual(qa.citations, []);
    }
  });
});
