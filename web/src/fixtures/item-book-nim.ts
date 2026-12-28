import {
  DEFAULT_SCENE_DATE,
  DEFAULT_SCENE_ID,
  ID_REGISTRY_SCHEMA_VERSION,
  type ChatResponse,
  type EntityCardResponse,
  type WorldManifestResponse,
} from "../types/sidaegyeong.ts";

/**
 * Pilot Vertical Slice fixtures for `item_book_nim` (『님의 침묵』) inside `place_bookstore`.
 * Matches the actual uploaded `item_book_nim.glb` node hierarchy (`item_book_nim__i_01`
 * with child meshes `__p_cover`, `__p_spine`, `__p_pages`).
 *
 * Used for parallel frontend development (PR 7, PR 8) before live Supabase/Gemini wiring.
 */

export const PILOT_BOOK_MANIFEST_FIXTURE: WorldManifestResponse = {
  schema_version: ID_REGISTRY_SCHEMA_VERSION,
  scene_id: DEFAULT_SCENE_ID,
  scene_date: DEFAULT_SCENE_DATE,
  coordinate_system: "+X=East, +Y=Up, +Z=South (1 unit = 1m)",
  placements: [
    {
      entity_id: "item_book_nim",
      placement_id: "item_book_nim__i_01",
      place_id: "place_bookstore",
      kind: "item",
      label_ko: "한용운 시집 『님의 침묵』 (1926년 5월)",
      scene_date: DEFAULT_SCENE_DATE,
      era_variant: "1926",
      position: { x: 0, y: 0.85, z: 0 },
      rotation: { x: 0, y: 0, z: 0 },
      scale: { x: 1, y: 1, z: 1 },
      interactive: true,
      display_role: "exhibit_prop",
      selectable_node_names: [
        "item_book_nim__i_01__p_cover",
        "item_book_nim__i_01__p_spine",
        "item_book_nim__i_01__p_pages",
      ],
      glb_url: null,
      has_glb: false,
    },
  ],
  cutscenes: [],
};

export const PILOT_BOOK_CARD_FIXTURE: EntityCardResponse = {
  entity_id: "item_book_nim",
  placement_id: "item_book_nim__i_01",
  place_id: "place_bookstore",
  scene_date: DEFAULT_SCENE_DATE,
  mapping_status: "pending_review",
  label_ko: "한용운 시집 『님의 침묵』 (1926년 5월)",
  card_mode: "saved_card_no_llm",
  ontology_uri: "https://w3id.org/hso/resource/object/obj_nimui_chimmuk",
  facts: [
    {
      claim_id: "cl_nim_author_01",
      claim_type: "author",
      statement_ko: "이 시집의 작가는 한용운입니다.",
      origin_type: "raw_fact",
      evidence_level: "verified_primary",
      ui_badge: "sidaegyeong_insight",
      citations: [
        {
          source_id: "src_emuseum_ps0100202500100000100000",
          archive_name: "대한민국역사박물관",
          title: "님의 침묵",
          year_label: "1926",
          locator: {
            field: "작가",
            url: "https://www.emuseum.go.kr/detail?relicId=PS0100202500100000100000",
          },
          credit_line: "대한민국역사박물관 소장품 정보 (e뮤지엄)",
        },
      ],
    },
  ],
  curated_notes: [
    {
      statement_ko:
        "책방 중앙 평대 배치는 1926년 5월 발행 시점을 반영한 전시 연출이며, 해당 책방의 실제 판매 기록과는 구분됩니다.",
      evidence_level: "curated_or_estimated",
      ui_badge: "sidaegyeong_insight",
    },
  ],
  media: [],
};

/** Question A ("이 책은 누가 썼나요?") — grounded answer with verified citation. */
export const PILOT_CHAT_Q_AUTHOR_FIXTURE: ChatResponse = {
  mode: "grounded_rag",
  rag_used: true,
  llm_called: true,
  entity_id: "item_book_nim",
  placement_id: "item_book_nim__i_01",
  place_id: "place_bookstore",
  scene_date: DEFAULT_SCENE_DATE,
  archive_answer: [
    {
      text: "승인된 소장품 서지 기록에 따르면 『님의 침묵』의 작가는 한용운입니다.",
      claim_id: "cl_nim_author_01",
      evidence_level: "verified_primary",
      ui_badge: "sidaegyeong_insight",
      citations: [
        {
          source_id: "src_emuseum_ps0100202500100000100000",
          archive_name: "대한민국역사박물관",
          title: "님의 침묵",
          year_label: "1926",
          locator: {
            field: "작가",
            url: "https://www.emuseum.go.kr/detail?relicId=PS0100202500100000100000",
          },
          credit_line: "대한민국역사박물관 소장품 정보 (e뮤지엄)",
        },
      ],
    },
  ],
  general_context: [],
  rejected_citations_count: 0,
};

/** Question B ("1926년 이 책방에서 실제로 팔았나요?") — direct evidence missing, irrelevant citations excluded. */
export const PILOT_CHAT_Q_SOLD_FIXTURE: ChatResponse = {
  mode: "insufficient_evidence",
  rag_used: true,
  llm_called: false,
  entity_id: "item_book_nim",
  placement_id: "item_book_nim__i_01",
  place_id: "place_bookstore",
  scene_date: DEFAULT_SCENE_DATE,
  archive_answer: [],
  general_context: [
    {
      text: "1926년 이 책방에서 『님의 침묵』을 실제로 판매했다는 직접 기록은 확인하지 못했습니다. 3D 공간의 배치는 1926년 5월 발행 시점을 반영한 전시 연출이며, 작가·발행 서지 기록만으로 특정 서점의 판매 사실을 단정할 수 없습니다.",
      claim_id: null,
      evidence_level: "general_context",
      ui_badge: "gemini_tmi",
      citations: [],
    },
  ],
  rejected_citations_count: 0,
  excluded_irrelevant_sources: ["src_emuseum_ps0100202500100000100000"],
};

/** Fallback fixture when Gemini is unavailable (preserves valid saved card & citations). */
export const PILOT_CHAT_DEGRADED_FIXTURE: ChatResponse = {
  mode: "degraded_llm_unavailable",
  rag_used: false,
  llm_called: false,
  entity_id: "item_book_nim",
  placement_id: "item_book_nim__i_01",
  place_id: "place_bookstore",
  scene_date: DEFAULT_SCENE_DATE,
  archive_answer: [],
  general_context: [
    {
      text: "현재 AI 질문 응답 서비스가 지연되고 있어 저장된 사료 카드와 출처를 먼저 안내합니다.",
      claim_id: null,
      evidence_level: "general_context",
      ui_badge: "gemini_tmi",
      citations: [],
    },
  ],
  rejected_citations_count: 0,
  fallback_card: PILOT_BOOK_CARD_FIXTURE,
};
