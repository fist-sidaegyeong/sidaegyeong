/**
 * Sidaegyeong shared domain & API types (PR #8 v1.1 + Implementation Plan v2).
 * Both the 3D frontend (R3F) and Vercel API routes import these exact field names.
 */

export const DEFAULT_SCENE_ID = "seoul_danseongsa_1926_10_01" as const;
export const DEFAULT_SCENE_DATE = "1926-10-01" as const;
export const ID_REGISTRY_SCHEMA_VERSION = "sidaegyeong-id-registry-1.1" as const;
export const HSO_BLUEPRINT_VERSION = "HSO-Blueprint-3.0" as const;

export type EntityKind = "place" | "item" | "bg" | "infra" | "zone" | "actor";

/** HSO-AX v3 (PR #22) 7 official object categories. */
export type HsoCategory =
  | "Furniture"
  | "Publication"
  | "FoodAndUtensil"
  | "EverydayItem"
  | "Equipment"
  | "Vehicle"
  | "AbsentObjectSlot";

/** HSO-AX v3 (PR #22) 4-level spatial framing tier. */
export type SpatialTier =
  | "tier_1_enterable"
  | "tier_2_exterior_interactive"
  | "tier_3_background_infill"
  | "horizon_zone";

/** HSO-AX v3 (PR #22) 3 placement scopes (`public_street` allows `place_id: null`). */
export type PlacementScope =
  | "interior"
  | "storefront_exterior"
  | "public_street";

export type DiurnalPhase = "day" | "evening";

export interface SeasonalDiurnalContext {
  season_band?: string;
  sunset_local_time?: string;
  diurnal_phase?: DiurnalPhase;
  surface_wetness?: string;
}

export type IdPrefix =
  | "place_"
  | "item_"
  | "bg_"
  | "infra_"
  | "zone_"
  | "actor_"
  | "src_";

export type MappingStatus = "confirmed" | "pending_review" | "rejected";

/** Internal PR #8 3-tier evidence classification for strict server verification. */
export type EvidenceLevel =
  | "verified_primary"
  | "curated_or_estimated"
  | "general_context";

/**
 * Simplified 2-badge UI classification displayed to visitors:
 * - `sidaegyeong_insight`: Verified/curated from Sidaegyeong archive & KG with citations
 * - `gemini_tmi`: Unverified-notice + historical context/TMI from Gemini (no fabricated archive citations)
 */
export type UiBadge = "sidaegyeong_insight" | "gemini_tmi";

export type OriginType = "raw_fact" | "inferred_owl" | "curated";

export type ReviewStatus = "approved" | "pending_review" | "rejected";

export type AssetType =
  | "text"
  | "biblio"
  | "image"
  | "video"
  | "glb"
  | "map"
  | "ontology_fact";

export type MediaType = "glb" | "photo" | "cutscene" | "map";

export type MediaAccessMode = "signed_url" | "public_cdn";

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/** Required 5 keys on glTF root/placement node `extras` (PR #8 v1.1). */
export interface GlbNodeExtras {
  entity_id: string;
  placement_id: string;
  place_id: string | null;
  era_variant: string;
  interactive: boolean;
}

export interface CitationLocator {
  page?: number | string;
  paragraph?: number;
  region?: string;
  field?: string;
  section_column?: string;
  article_title?: string;
  edition_label?: string;
  artifact_version?: string;
  unit_id?: string;
  char_start?: number;
  char_end?: number;
  url?: string;
}

export type ChunkOriginKind =
  | "primary_text"
  | "biblio_caption"
  | "claim_summary"
  | "unverified_legacy";

export type EvidenceBasis =
  | "primary_text"
  | "direct_primary"
  | "biblio_field"
  | "chunk_excerpt";

export interface CitationRecord {
  source_id: string;
  archive_name: string;
  title?: string;
  year_label?: string;
  excerpt_public?: string;
  locator: CitationLocator;
  credit_line: string;
  claim_id?: string;
  evidence_id?: string;
  chunk_id?: string;
  artifact_version?: string;
  unit_id?: string;
  edition_label?: string;
  chunk_origin_kind?: ChunkOriginKind;
  support_role?: "direct_primary" | "biblio_field" | "contextual";
  evidence_basis?: EvidenceBasis;
}

export interface EntityRelationRecord {
  relation_id: string;
  subject_id: string;
  predicate: string;
  object_id: string;
  direction?: "outgoing" | "incoming";
  subject_label_ko?: string;
  object_label_ko?: string;
  related_entity_id: string;
  related_label_ko: string;
  related_kind?: EntityKind;
  related_summary_ko?: string | null;
  origin_type: OriginType;
  claim_id?: string | null;
  evidence_level?: EvidenceLevel;
  citations?: CitationRecord[];
}

export interface CuratedQaItem {
  qa_id: string;
  question: string;
  answer_ko: string;
  evidence_level: EvidenceLevel;
  ui_badge: UiBadge;
  place_scope_id: string | null;
  source_ids: string[];
  citations: CitationRecord[];
}

export interface EntityFactRecord {
  claim_id: string;
  claim_type: string;
  statement_ko: string;
  origin_type: OriginType;
  evidence_level: EvidenceLevel;
  ui_badge: UiBadge;
  citations: CitationRecord[];
}

export interface CuratedNoteRecord {
  statement_ko: string;
  evidence_level: "curated_or_estimated";
  ui_badge: "sidaegyeong_insight";
}

export interface PublicMediaRecord {
  media_id: string;
  media_type: MediaType;
  url: string;
  asset_version: string;
  access_mode: MediaAccessMode;
  caption?: string;
  credit_line: string;
}

/** Placement entry returned by GET /api/world/manifest. */
export interface WorldPlacementItem {
  entity_id: string;
  placement_id: string;
  place_id: string | null;
  kind: EntityKind;
  category?: HsoCategory;
  spatial_tier?: SpatialTier;
  placement_scope?: PlacementScope;
  label_ko: string;
  scene_date: string;
  era_variant: string;
  /** World position in Three.js coordinates (+X=East, +Y=Up, +Z=South, meters). */
  position: Vec3;
  /** Euler rotation in degrees (matches `placements.rotation_json`; R3F converts to radians). */
  rotation: Vec3;
  /** Scale multiplier (default `{x:1, y:1, z:1}`). */
  scale: Vec3;
  interactive: boolean;
  /** True iff server verified at least one live, non-revoked public card fact, curated note, or display media. */
  has_public_card?: boolean;
  /** True iff BOTH `interactive === true` AND `has_public_card === true`; client uses this single flag to allow hover/click/modal/chat. */
  inspectable?: boolean;
  display_role: "exhibit_prop" | "confirmed_site";
  selectable_node_names: string[];
  interaction_functions?: string[];
  glb_url: string | null;
  has_glb: boolean;
}

export interface CutsceneManifestItem {
  cutscene_id: string;
  trigger_entity_id: string | null;
  title_ko: string;
  url: string;
}

/** Response for GET /api/world/manifest */
export interface WorldManifestResponse {
  schema_version: string;
  blueprint_version?: string;
  scene_id: string;
  scene_date: string;
  coordinate_system: "+X=East, +Y=Up, +Z=South (1 unit = 1m)";
  seasonal_diurnal_context?: SeasonalDiurnalContext;
  placements: WorldPlacementItem[];
  excluded_items?: string[];
  cutscenes: CutsceneManifestItem[];
}

/** Response for GET /api/entities/[id] */
export interface EntityCardResponse {
  entity_id: string;
  placement_id: string | null;
  place_id: string | null;
  scene_date: string;
  mapping_status: MappingStatus;
  label_ko: string;
  summary_ko?: string | null;
  era_valid_from?: string | null;
  era_valid_to?: string | null;
  card_mode: "saved_card_no_llm";
  ontology_uri: string | null;
  facts: EntityFactRecord[];
  curated_notes: CuratedNoteRecord[];
  relations?: EntityRelationRecord[];
  recommended_qa?: CuratedQaItem[];
  media: PublicMediaRecord[];
}

export type RetrievalScope = "direct" | "era_expanded";

/** Request body for POST /api/chat */
export interface ChatRequest {
  entity_id: string;
  placement_id?: string | null;
  place_id?: string | null;
  scene_date: string;
  question: string;
  retrieval_scope?: RetrievalScope;
  history?: Array<{
    role: "user" | "assistant";
    content: string;
  }>;
}

export type ChatMode =
  | "card_direct_no_llm"
  | "grounded_rag"
  | "insufficient_evidence"
  | "zero_approved_chunks"
  | "degraded_llm_unavailable";

export type ChatStatusReason =
  | "grounded"
  | "uningested_data"
  | "retrieval_error"
  | "insufficient_direct_evidence"
  | "model_error"
  | "model_restricted";

export interface ChatAnswerSegment {
  text: string;
  claim_id: string | null;
  evidence_level: EvidenceLevel;
  ui_badge: UiBadge;
  citations: CitationRecord[];
}

/** Response body for POST /api/chat */
export interface ChatResponse {
  mode: ChatMode;
  status_reason?: ChatStatusReason;
  retrieval_scope?: RetrievalScope;
  rag_used: boolean;
  llm_called: boolean;
  approved_chunks_used?: number;
  evidence_basis?: EvidenceBasis | "mixed" | "none";
  entity_id: string;
  placement_id: string | null;
  place_id: string | null;
  scene_date: string;
  archive_answer: ChatAnswerSegment[];
  general_context: ChatAnswerSegment[];
  rejected_citations_count: number;
  excluded_irrelevant_sources?: string[];
  fallback_card?: EntityCardResponse;
}

/** Response for GET /api/health */
export interface HealthResponse {
  ok: boolean;
  schema_version: string;
  scene_date: string;
  supabase_configured: boolean;
  r2_configured: boolean;
  gemini_configured: boolean;
  approved_chunks_count: number | null;
}

export interface ApiErrorResponse {
  error:
    | "INVALID_ENTITY_OR_PLACEMENT"
    | "ENTITY_NOT_FOUND"
    | "SOURCE_NOT_PUBLIC_OR_REVOKED"
    | "INVALID_REQUEST"
    | "INTERNAL_ERROR";
  detail: string;
  fallback_available?: boolean;
}
