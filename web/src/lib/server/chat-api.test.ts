import assert from "node:assert/strict";
import test from "node:test";
import type { ChatResponse } from "../../types/sidaegyeong.ts";
import { handlePostChat } from "./chat-service.ts";
import type {
  ChatRepository,
  ChatServiceDeps,
  DbRelationRow,
  GeminiChatClient,
  MatchedRagChunk,
  StructuredLlmOutput,
} from "./chat-types.ts";
import type {
  DbClaimEvidenceRow,
  DbClaimRow,
  DbEntityCardRow,
  DbEntityRow,
  DbPlacementRow,
  DbPublicMediaRow,
  DbRagChunkRow,
  DbRagSourceRow,
} from "./read-types.ts";

const SRC_NIM = "src_emuseum_ps0100202500100000100000";

function createFakeChatRepo(options?: {
  modelOk?: boolean;
  revokedAtResponseTime?: boolean;
  includeClaims?: boolean;
  matchedChunks?: MatchedRagChunk[];
}): ChatRepository {
  const modelOk = options?.modelOk ?? true;
  const revokedAtResponseTime = options?.revokedAtResponseTime ?? false;
  const includeClaims = options?.includeClaims ?? true;

  const entities: DbEntityRow[] = [
    {
      entity_id: "item_book_nim",
      kind: "item",
      category: "Publication",
      label_ko: "님의 침묵",
      label_en: "The Silence of Love",
      mapping_status: "confirmed",
      evidence_tier: "verified_primary",
      ontology_uri: "http://sidaegyeong.org/ontology#item_book_nim",
      pr5_uri: null,
      era_valid_from: "1926-05-20",
      era_valid_to: "1926-12-31",
      era_note: null,
      publish_ok: true,
    },
    {
      entity_id: "place_bookstore",
      kind: "place",
      category: null,
      label_ko: "경성 서점",
      label_en: "Gyeongseong Bookstore",
      mapping_status: "confirmed",
      evidence_tier: "curated_only",
      ontology_uri: null,
      pr5_uri: null,
      era_valid_from: null,
      era_valid_to: null,
      era_note: null,
      publish_ok: true,
    },
  ];

  const placements: DbPlacementRow[] = [
    {
      placement_id: "item_book_nim__i_01",
      entity_id: "item_book_nim",
      scene_id: "seoul_danseongsa_1926_10_01",
      scene_date: "1926-10-01",
      place_id: "place_bookstore",
      era_variant: "1926-10",
      spatial_tier: "tier_1_enterable",
      placement_scope: "interior",
      position_json: { x: 0.4, y: 0.85, z: -0.2 },
      rotation_json: { x: 0, y: 0, z: 0 },
      scale_json: { x: 1, y: 1, z: 1 },
      interactive: true,
      display_role: "exhibit_prop",
      selectable_node_names: ["item_book_nim__i_01"],
      interaction_functions: ["inspect", "chat"],
      glb_media_id: null,
      publish_ok: true,
    },
  ];

  const sources: DbRagSourceRow[] = [
    {
      source_id: SRC_NIM,
      archive_name: "대한민국역사박물관",
      title: "님의 침묵 (초판본)",
      catalog_id: "PS0100202500100000100000",
      year_label: "1926",
      public_url: "https://www.emuseum.go.kr/detail?id=PS0100202500100000100000",
      license_type: "KOGL-1",
      credit_line: "대한민국역사박물관 (공공누리 제1유형)",
      asset_type: "biblio",
      review_status: "approved",
      publish_ok: true,
      model_ok: modelOk,
      use_in_rag: modelOk,
      revoked_at: null,
    },
  ];

  const claims: DbClaimRow[] = includeClaims
    ? [
        {
          claim_id: "cl_nim_author_01",
          entity_id: "item_book_nim",
          claim_type: "author_biblio",
          statement_ko:
            "시집 『님의 침묵』은 한용운이 지어 1926년 5월 20일 회동서관에서 발행한 초판본이다.",
          structured_value_json: { author: "한용운", publisher: "회동서관" },
          origin_type: "raw_fact",
          evidence_level: "verified_primary",
          place_scope_id: null,
          scene_date_scope: null,
          review_status: "approved",
          publish_ok: true,
          model_ok: modelOk,
          revoked_at: null,
        },
      ]
    : [];

  const evidence: DbClaimEvidenceRow[] = includeClaims
    ? [
        {
          evidence_id: "ev_nim_author_01",
          claim_id: "cl_nim_author_01",
          source_id: SRC_NIM,
          chunk_id: "chk_nim_01",
          support_role: "biblio_field",
          biblio_field: "저자/발행사항",
          locator_json: { field: "저자/발행사항" },
          excerpt_public: "한용운 저, 회동서관, 1926",
          review_status: "approved",
          publish_ok: true,
          model_ok: modelOk,
          revoked_at: null,
        },
      ]
    : [];

  const chunks: DbRagChunkRow[] = [
    {
      chunk_id: "chk_nim_01",
      source_id: SRC_NIM,
      is_active: true,
    },
  ];

  const relations: DbRelationRow[] = [
    {
      relation_id: "rel_nim_author",
      subject_id: "item_book_nim",
      predicate: "authored_by",
      object_id: "actor_han_yongun",
      scene_date_from: "1926-05-20",
      scene_date_to: null,
      origin_type: "raw_fact",
      confidence: 1.0,
      claim_id: "cl_nim_author_01",
      publish_ok: true,
      revoked_at: null,
    },
  ];

  const cards: DbEntityCardRow[] = [
    {
      entity_id: "item_book_nim",
      card_version: 1,
      summary_ko: "님의 침묵",
      verified_facts_json: [],
      curated_notes_json: [],
      source_ids: includeClaims ? [SRC_NIM] : [],
      built_from_batch_id: "batch_pilot",
      generated_at: "2026-04-12T00:00:00.000Z",
    },
  ];

  return {
    async getApprovedChunksCount() {
      return 1;
    },
    async listPublishedPlacements() {
      return placements;
    },
    async getEntitiesByIds(ids) {
      return entities.filter((e) => ids.includes(e.entity_id));
    },
    async getEntityById(id) {
      return entities.find((e) => e.entity_id === id) ?? null;
    },
    async getPlacementById(id) {
      return placements.find((p) => p.placement_id === id) ?? null;
    },
    async getEntityCard(id) {
      return cards.find((c) => c.entity_id === id) ?? null;
    },
    async getClaimsByEntityId(id) {
      return claims.filter((c) => c.entity_id === id);
    },
    async getEvidenceByClaimIds(ids) {
      return evidence.filter((e) => ids.includes(e.claim_id));
    },
    async getSourcesByIds(ids) {
      return sources.filter((s) => ids.includes(s.source_id));
    },
    async getChunksByIds(ids) {
      return chunks.filter((c) => ids.includes(c.chunk_id));
    },
    async getMediaByEntityId(): Promise<DbPublicMediaRow[]> {
      return [];
    },
    async getMediaByIds(): Promise<DbPublicMediaRow[]> {
      return [];
    },
    async listRelationsByEntityId() {
      return relations;
    },
    async matchRagChunks() {
      return (
        options?.matchedChunks ?? [
          {
            chunk_id: "chk_nim_01",
            source_id: SRC_NIM,
            entity_ids: ["item_book_nim"],
            claim_ids: ["cl_nim_author_01"],
            chunk_type: "biblio_caption",
            content: "한용운 저, 님의 침묵, 1926년 5월 20일 회동서관 초판 발행.",
            locator_json: { field: "서지" },
            archive_name: "대한민국역사박물관",
            source_title: "님의 침묵 (초판본)",
            year_label: "1926",
            credit_line: "대한민국역사박물관 (공공누리 제1유형)",
            public_url: "https://www.emuseum.go.kr/detail?id=PS0100202500100000100000",
            similarity: 0.88,
          },
        ]
      );
    },
    async getActiveSourceIds(ids) {
      if (revokedAtResponseTime) return new Set();
      return new Set(ids.filter((id) => sources.some((s) => s.source_id === id)));
    },
  };
}

function createDeps(
  repo: ChatRepository,
  geminiClient: GeminiChatClient | null,
): ChatServiceDeps {
  return {
    repository: repo,
    readDeps: {
      repository: repo,
      r2Config: null,
      geminiConfigured: geminiClient !== null,
      defaultSceneDate: "1926-10-01",
    },
    geminiClient,
  };
}

test("1. rejects invalid entity_id or mismatched placement_id with 400", async () => {
  const repo = createFakeChatRepo();
  const res = await handlePostChat(createDeps(repo, null), {
    entity_id: "item_book_nim",
    placement_id: "item_other__i_01",
    scene_date: "1926-10-01",
    question: "이 책은 누가 썼나요?",
  });
  assert.equal(res.status, 400);
});

test("2. Question A with model_ok=false answers via card_direct_no_llm without calling Gemini", async () => {
  let geminiCalled = false;
  const mockGemini: GeminiChatClient = {
    async embedQuery() {
      geminiCalled = true;
      return [0.1];
    },
    async generateGroundedAnswer() {
      geminiCalled = true;
      return { segments: [] };
    },
  };

  const repo = createFakeChatRepo({ modelOk: false });
  const res = await handlePostChat(createDeps(repo, mockGemini), {
    entity_id: "item_book_nim",
    placement_id: "item_book_nim__i_01",
    place_id: "place_bookstore",
    scene_date: "1926-10-01",
    question: "이 책은 누가 썼나요?",
  });

  assert.equal(res.status, 200);
  const body = res.body as ChatResponse;
  assert.equal(body.mode, "card_direct_no_llm");
  assert.equal(body.llm_called, false);
  assert.equal(geminiCalled, false);
  assert.equal(body.archive_answer.length, 1);
  assert.equal(body.archive_answer[0].ui_badge, "sidaegyeong_insight");
  assert.equal(body.archive_answer[0].citations[0].source_id, SRC_NIM);
});

test("3. Question A with model_ok=true uses grounded_rag and returns verified citation", async () => {
  const mockGemini: GeminiChatClient = {
    async embedQuery() {
      return new Array(768).fill(0.01);
    },
    async generateGroundedAnswer(): Promise<StructuredLlmOutput> {
      return {
        segments: [
          {
            text: "『님의 침묵』은 한용운이 지어 1926년 5월 20일 회동서관에서 초판 발행한 시집입니다.",
            claim_id: "cl_nim_author_01",
            source_ids: [SRC_NIM],
            kind: "archive",
          },
        ],
      };
    },
  };

  const repo = createFakeChatRepo({ modelOk: true });
  const res = await handlePostChat(createDeps(repo, mockGemini), {
    entity_id: "item_book_nim",
    placement_id: "item_book_nim__i_01",
    place_id: "place_bookstore",
    scene_date: "1926-10-01",
    question: "이 책은 누가 썼나요?",
  });

  assert.equal(res.status, 200);
  const body = res.body as ChatResponse;
  assert.equal(body.mode, "grounded_rag");
  assert.equal(body.rag_used, true);
  assert.equal(body.llm_called, true);
  assert.equal(body.rejected_citations_count, 0);
  assert.equal(body.archive_answer[0].ui_badge, "sidaegyeong_insight");
  assert.equal(body.archive_answer[0].citations[0].source_id, SRC_NIM);
});

test("4. Question B (sold at bookstore?) returns insufficient_evidence and excludes irrelevant author source", async () => {
  let geminiCalled = false;
  const mockGemini: GeminiChatClient = {
    async embedQuery() {
      geminiCalled = true;
      return [0.1];
    },
    async generateGroundedAnswer() {
      geminiCalled = true;
      return { segments: [] };
    },
  };

  const repo = createFakeChatRepo({ modelOk: true });
  const res = await handlePostChat(createDeps(repo, mockGemini), {
    entity_id: "item_book_nim",
    placement_id: "item_book_nim__i_01",
    place_id: "place_bookstore",
    scene_date: "1926-10-01",
    question: "1926년 이 책방에서 실제로 팔았나요?",
  });

  assert.equal(res.status, 200);
  const body = res.body as ChatResponse;
  assert.equal(body.mode, "insufficient_evidence");
  assert.equal(body.llm_called, false);
  assert.equal(geminiCalled, false);
  assert.equal(body.archive_answer.length, 0);
  assert.equal(body.general_context.length, 1);
  assert.equal(body.general_context[0].ui_badge, "gemini_tmi");
  assert.match(
    body.general_context[0].text,
    /1926년 이 책방에서 실제로 판매했다는 직접 기록은 확인하지 못했습니다/,
  );
  assert.deepEqual(body.excluded_irrelevant_sources, [SRC_NIM]);
});

test("5. strips fabricated citations and rejects uncited archive segments", async () => {
  const mockGemini: GeminiChatClient = {
    async embedQuery() {
      return [0.1];
    },
    async generateGroundedAnswer(): Promise<StructuredLlmOutput> {
      return {
        segments: [
          {
            text: "가짜 출처로 주장하는 내용입니다.",
            claim_id: "cl_nim_author_01",
            source_ids: ["src_fake_fabricated_999"],
            kind: "archive",
          },
        ],
      };
    },
  };

  const repo = createFakeChatRepo({ modelOk: true });
  const res = await handlePostChat(createDeps(repo, mockGemini), {
    entity_id: "item_book_nim",
    scene_date: "1926-10-01",
    question: "이 책의 역사적 의의를 알려줘",
  });

  assert.equal(res.status, 200);
  const body = res.body as ChatResponse;
  assert.equal(body.archive_answer.length, 0);
  assert.equal(body.mode, "insufficient_evidence");
  assert.equal(body.rejected_citations_count, 1);
});

test("6. strips citations revoked in-flight from body, citations, and fallback_card", async () => {
  const mockGemini: GeminiChatClient = {
    async embedQuery() {
      return [0.1];
    },
    async generateGroundedAnswer(): Promise<StructuredLlmOutput> {
      return {
        segments: [
          {
            text: "한용운이 지은 시집입니다.",
            claim_id: "cl_nim_author_01",
            source_ids: [SRC_NIM],
            kind: "archive",
          },
        ],
      };
    },
  };

  const repo = createFakeChatRepo({ modelOk: true, revokedAtResponseTime: true });
  const res = await handlePostChat(createDeps(repo, mockGemini), {
    entity_id: "item_book_nim",
    scene_date: "1926-10-01",
    question: "이 책은 누가 썼나요?",
  });

  assert.equal(res.status, 200);
  const body = res.body as ChatResponse;
  assert.equal(body.archive_answer.length, 0);
  assert.equal(body.mode, "insufficient_evidence");
  assert.equal(body.rejected_citations_count, 1);
  // Revoked source must not remain in fallback_card either
  assert.equal(body.fallback_card?.facts.length, 0);
});

test("7. returns zero_approved_chunks without calling generateGroundedAnswer when no chunks or claims exist", async () => {
  let generateCalled = false;
  const mockGemini: GeminiChatClient = {
    async embedQuery() {
      return [0.1];
    },
    async generateGroundedAnswer() {
      generateCalled = true;
      return { segments: [] };
    },
  };

  const repo = createFakeChatRepo({
    includeClaims: false,
    matchedChunks: [],
  });
  const res = await handlePostChat(createDeps(repo, mockGemini), {
    entity_id: "item_book_nim",
    scene_date: "1926-10-01",
    question: "이 책에 대해 알려줘",
  });

  assert.equal(res.status, 200);
  const body = res.body as ChatResponse;
  assert.equal(body.mode, "zero_approved_chunks");
  assert.equal(body.llm_called, false);
  assert.equal(generateCalled, false);
});

test("8. degrades gracefully to saved card when Gemini throws", async () => {
  const failingGemini: GeminiChatClient = {
    async embedQuery() {
      throw new Error("Gemini 503");
    },
    async generateGroundedAnswer() {
      throw new Error("Gemini 503");
    },
  };

  const repo = createFakeChatRepo({ modelOk: true });
  const res = await handlePostChat(createDeps(repo, failingGemini), {
    entity_id: "item_book_nim",
    scene_date: "1926-10-01",
    question: "이 책은 누가 썼나요?",
  });

  assert.equal(res.status, 200);
  const body = res.body as ChatResponse;
  assert.equal(body.mode, "degraded_llm_unavailable");
  assert.equal(body.llm_called, false);
  assert.ok(body.fallback_card);
  assert.equal(body.archive_answer.length, 1);
});

test("9. rejects price question without direct price claim and excludes irrelevant author source", async () => {
  const repo = createFakeChatRepo({ modelOk: true });
  const res = await handlePostChat(createDeps(repo, null), {
    entity_id: "item_book_nim",
    scene_date: "1926-10-01",
    question: "이 책 가격이 얼마인가요?",
  });
  assert.equal(res.status, 200);
  const body = res.body as ChatResponse;
  assert.equal(body.mode, "insufficient_evidence");
  assert.equal(body.archive_answer.length, 0);
  assert.deepEqual(body.excluded_irrelevant_sources, [SRC_NIM]);
});

test("10. blocks invalid claim_id + real source_id combination from becoming verified_primary", async () => {
  const mockGemini: GeminiChatClient = {
    async embedQuery() {
      return [0.1];
    },
    async generateGroundedAnswer(): Promise<StructuredLlmOutput> {
      return {
        segments: [
          {
            text: "정가는 1원 50전입니다.",
            claim_id: "cl_nonexistent_price_999",
            source_ids: [SRC_NIM],
            kind: "archive",
          },
        ],
      };
    },
  };

  const repo = createFakeChatRepo({ modelOk: true });
  const res = await handlePostChat(createDeps(repo, mockGemini), {
    entity_id: "item_book_nim",
    scene_date: "1926-10-01",
    question: "이 책에 대해 알려줘",
  });
  assert.equal(res.status, 200);
  const body = res.body as ChatResponse;
  assert.equal(body.archive_answer.length, 0);
  assert.equal(body.mode, "insufficient_evidence");
  assert.equal(body.rejected_citations_count >= 1, true);
});

test("11. excludes higher-scoring chunk from unrelated entity and strips assistant history before LLM", async () => {
  let receivedChunkEntities: string[][] = [];
  let receivedHistoryRoles: string[] = [];
  const mockGemini: GeminiChatClient = {
    async embedQuery() {
      return [0.1];
    },
    async generateGroundedAnswer(input): Promise<StructuredLlmOutput> {
      receivedChunkEntities = input.chunks.map((c) => c.entity_ids);
      receivedHistoryRoles = (input.history ?? []).map((h) => h.role);
      return {
        segments: [
          {
            text: "한용운이 지었습니다.",
            claim_id: "cl_nim_author_01",
            source_ids: [SRC_NIM],
            kind: "archive",
          },
        ],
      };
    },
  };

  const repo = createFakeChatRepo({
    modelOk: true,
    matchedChunks: [
      {
        chunk_id: "chk_other_entity_high",
        source_id: "src_other_unrelated",
        entity_ids: ["item_other_book"],
        claim_ids: [],
        chunk_type: "primary_text",
        content: "다른 물건의 높은 점수 구절",
        locator_json: {},
        archive_name: "다른 기관",
        source_title: "다른 자료",
        year_label: "1920",
        credit_line: "다른 기관",
        public_url: null,
        similarity: 0.99,
      },
      {
        chunk_id: "chk_nim_01",
        source_id: SRC_NIM,
        entity_ids: ["item_book_nim"],
        claim_ids: ["cl_nim_author_01"],
        chunk_type: "biblio_caption",
        content: "한용운 저, 님의 침묵",
        locator_json: {},
        archive_name: "대한민국역사박물관",
        source_title: "님의 침묵",
        year_label: "1926",
        credit_line: "대한민국역사박물관",
        public_url: null,
        similarity: 0.75,
      },
    ],
  });

  const res = await handlePostChat(createDeps(repo, mockGemini), {
    entity_id: "item_book_nim",
    scene_date: "1926-10-01",
    question: "이 책은 누가 썼나요?",
    history: [
      { role: "user", content: "이전 질문" },
      { role: "assistant", content: "검증되지 않은 이전 답변 문자열" },
    ],
  });

  assert.equal(res.status, 200);
  assert.deepEqual(receivedChunkEntities, [["item_book_nim"]]);
  assert.deepEqual(receivedHistoryRoles, ["user"]);
});
