/**
 * Schema-aligned types for Sidaegyeong PR 3/8 ingest & revoke CLI.
 * Matches PR #24 (`supabase/migrations/001_init_schema.sql`),
 * PR #23 (`web/src/types/sidaegyeong.ts`), PR #8 (v1.1), and PR #22 (`HSO-Blueprint-3.0`).
 */

export const DEFAULT_SCENE_ID = "seoul_danseongsa_1926_10_01" as const;
export const DEFAULT_SCENE_DATE = "1926-10-01" as const;
export const DEFAULT_EMBEDDING_MODEL = "gemini-embedding-001" as const;
export const EMBEDDING_DIMENSIONS = 768 as const;

export type EntityKind = "place" | "item" | "bg" | "infra" | "zone" | "actor";

export type HsoCategory =
  | "Furniture"
  | "Publication"
  | "FoodAndUtensil"
  | "EverydayItem"
  | "Equipment"
  | "Vehicle"
  | "AbsentObjectSlot";

export type SpatialTier =
  | "tier_1_enterable"
  | "tier_2_exterior_interactive"
  | "tier_3_background_infill"
  | "horizon_zone";

export type PlacementScope =
  | "interior"
  | "storefront_exterior"
  | "public_street";

export type DisplayRole = "exhibit_prop" | "confirmed_site";
export type MappingStatus = "confirmed" | "pending_review" | "rejected";
export type EvidenceTier =
  | "verified_primary"
  | "curated_only"
  | "general_context";
export type EvidenceLevel =
  | "verified_primary"
  | "curated_or_estimated"
  | "general_context";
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
export type SourceOrigin =
  | "github"
  | "drive"
  | "d1"
  | "emuseum"
  | "ontology_ax";
export type MediaType = "glb" | "photo" | "cutscene" | "map";
export type MediaAccessMode = "signed_url" | "public_cdn";
export type ChunkType = "primary_text" | "biblio_caption" | "claim_summary";
export type SupportRole =
  | "direct_primary"
  | "biblio_field"
  | "contextual"
  | "contradicts";

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface LocatorJson {
  page?: number | string;
  zone?: string;
  part?: number;
  region?: string;
  field?: string;
  char_start?: number;
  char_end?: number;
  url?: string;
}

export interface EntityRow {
  entity_id: string;
  kind: EntityKind;
  category: HsoCategory | null;
  label_ko: string;
  label_en: string | null;
  mapping_status: MappingStatus;
  evidence_tier: EvidenceTier;
  ontology_uri: string | null;
  pr5_uri: string | null;
  era_valid_from: string | null;
  era_valid_to: string | null;
  era_note: string | null;
  publish_ok: boolean;
}

export interface RagSourceRow {
  source_id: string;
  title: string;
  archive_name: string;
  catalog_id: string | null;
  public_url: string | null;
  year_label: string | null;
  license_type: string;
  credit_line: string;
  asset_type: AssetType;
  source_origin: SourceOrigin;
  review_status: ReviewStatus;
  publish_ok: boolean;
  model_ok: boolean;
  use_in_rag: boolean;
  content_sha256: string | null;
  export_batch_id: string | null;
  revoked_at: string | null;
  revoked_reason: string | null;
}

export interface PublicMediaRow {
  media_id: string;
  entity_id: string | null;
  source_id: string | null;
  media_type: MediaType;
  r2_key: string;
  asset_version: string;
  access_mode: MediaAccessMode;
  caption: string | null;
  credit_line: string;
  sort_order: number;
  publish_ok: boolean;
  revoked_at: string | null;
}

export interface PlacementRow {
  placement_id: string;
  entity_id: string;
  place_id: string | null;
  scene_id: string;
  scene_date: string;
  era_variant: string;
  spatial_tier: SpatialTier | null;
  placement_scope: PlacementScope | null;
  position_json: Vec3;
  rotation_json: Vec3;
  scale_json: Vec3;
  glb_media_id: string | null;
  selectable_node_names: string[];
  interaction_functions: string[];
  interactive: boolean;
  display_role: DisplayRole;
  publish_ok: boolean;
}

export interface ClaimRow {
  claim_id: string;
  entity_id: string;
  claim_type: string;
  statement_ko: string;
  structured_value_json: Record<string, unknown> | null;
  scene_date_scope: string | null;
  place_scope_id: string | null;
  origin_type: OriginType;
  evidence_level: EvidenceLevel;
  review_status: ReviewStatus;
  publish_ok: boolean;
  model_ok: boolean;
  revoked_at: string | null;
}

export interface RelationRow {
  relation_id: string;
  subject_id: string;
  predicate: string;
  object_id: string;
  scene_date_from: string | null;
  scene_date_to: string | null;
  origin_type: OriginType;
  confidence: number | null;
  claim_id: string | null;
  publish_ok: boolean;
  revoked_at: string | null;
}

export interface RagChunkRow {
  chunk_id: string;
  source_id: string;
  entity_ids: string[];
  claim_ids: string[];
  chunk_type: ChunkType;
  content: string;
  content_sha256?: string | null;
  locator_json: LocatorJson;
  embedding: number[] | null;
  embedding_model: string;
  is_active: boolean;
}

export interface ClaimEvidenceRow {
  evidence_id: string;
  claim_id: string;
  source_id: string;
  chunk_id: string | null;
  support_role: SupportRole;
  biblio_field: string | null;
  locator_json: LocatorJson;
  excerpt_public: string | null;
  review_status: ReviewStatus;
  publish_ok: boolean;
  model_ok: boolean;
  revoked_at: string | null;
}

export interface EntityCardVerifiedFact {
  claim_id: string;
  claim_type: string;
  statement_ko: string;
  origin_type: OriginType;
  evidence_level: "verified_primary";
  source_ids: string[];
  citations: Array<{
    evidence_id: string;
    source_id: string;
    archive_name: string;
    biblio_field: string | null;
    locator_json: LocatorJson;
    credit_line: string;
    public_url: string | null;
  }>;
}

export interface EntityCardCuratedNote {
  claim_id: string;
  claim_type: string;
  statement_ko: string;
  origin_type: OriginType;
  evidence_level: "curated_or_estimated";
  source_ids: string[];
}

export interface EntityCardRow {
  entity_id: string;
  card_version: number;
  summary_ko: string;
  verified_facts_json: EntityCardVerifiedFact[];
  curated_notes_json: EntityCardCuratedNote[];
  source_ids: string[];
  built_from_batch_id: string | null;
  generated_at: string;
}

/** Input document region to be chunked deterministically per (source_id, page, zone, part). */
export interface IngestSourceRegionInput {
  page: number;
  zone: string;
  content: string;
  chunk_type?: ChunkType;
  entity_ids?: string[];
  claim_ids?: string[];
  field?: string;
  url?: string;
}

/** Untrusted/raw governance fields accepted in input bundles (evaluated fail-closed). */
export interface IngestSourceInput {
  source_id: string;
  title: string;
  archive_name: string;
  /** Original catalog/native identifier preserved verbatim (may contain uppercase). */
  catalog_id?: string | null;
  public_url?: string | null;
  year_label?: string | null;
  edition?: string | null;
  license_type?: string;
  rights_basis?: string | null;
  credit_line: string;
  asset_type: AssetType;
  source_origin?: SourceOrigin;
  review_status?: string | null;
  publish_ok?: unknown;
  model_ok?: unknown;
  use_in_rag?: unknown;
  exposes_pii?: unknown;
  content_sha256?: string | null;
  export_batch_id?: string | null;
  revoked_at?: string | null;
  revoked_reason?: string | null;
  regions?: IngestSourceRegionInput[];
}

export interface IngestEntityInput {
  entity_id: string;
  kind: EntityKind;
  category?: HsoCategory | null;
  label_ko: string;
  label_en?: string | null;
  mapping_status?: MappingStatus;
  evidence_tier?: EvidenceTier;
  ontology_uri?: string | null;
  pr5_id?: string | null;
  pr5_uri?: string | null;
  era_valid_from?: string | null;
  era_valid_to?: string | null;
  era_note?: string | null;
  summary_ko?: string | null;
  publish_ok?: unknown;
  revoked_at?: string | null;
}

export interface IngestPlacementInput {
  placement_id: string;
  entity_id: string;
  place_id?: string | null;
  scene_id?: string;
  scene_date?: string;
  era_variant?: string;
  spatial_tier?: SpatialTier | null;
  placement_scope?: PlacementScope | null;
  position_json?: Vec3;
  rotation_json?: Vec3;
  scale_json?: Vec3;
  glb_media_id?: string | null;
  selectable_node_names?: string[];
  interaction_functions?: string[];
  interactive?: boolean;
  display_role?: DisplayRole;
  publish_ok?: unknown;
}

export interface IngestClaimInput {
  claim_id: string;
  entity_id: string;
  claim_type: string;
  statement_ko: string;
  structured_value_json?: Record<string, unknown> | null;
  scene_date_scope?: string | null;
  place_scope_id?: string | null;
  origin_type: OriginType;
  evidence_level: EvidenceLevel;
  review_status?: string | null;
  publish_ok?: unknown;
  model_ok?: unknown;
  exposes_pii?: unknown;
  revoked_at?: string | null;
}

export interface IngestRelationInput {
  relation_id: string;
  subject_id: string;
  predicate: string;
  object_id: string;
  scene_date_from?: string | null;
  scene_date_to?: string | null;
  origin_type: OriginType;
  confidence?: number | null;
  claim_id?: string | null;
  publish_ok?: unknown;
  revoked_at?: string | null;
}

export interface IngestEvidenceInput {
  evidence_id: string;
  claim_id: string;
  source_id: string;
  chunk_id?: string | null;
  support_role?: SupportRole;
  biblio_field?: string | null;
  locator_json?: LocatorJson;
  excerpt_public?: string | null;
  review_status?: string | null;
  publish_ok?: unknown;
  model_ok?: unknown;
  revoked_at?: string | null;
}

export interface IngestMediaInput {
  media_id: string;
  entity_id?: string | null;
  source_id?: string | null;
  media_type: MediaType;
  r2_key: string;
  asset_version?: string;
  access_mode?: MediaAccessMode;
  caption?: string | null;
  credit_line: string;
  sort_order?: number;
  publish_ok?: unknown;
  revoked_at?: string | null;
}

export interface SidaegyeongIngestBundle {
  batch_id: string;
  graph_version?: string;
  scene_id?: string;
  scene_date?: string;
  entities?: IngestEntityInput[];
  rag_sources?: IngestSourceInput[];
  public_media?: IngestMediaInput[];
  placements?: IngestPlacementInput[];
  claims?: IngestClaimInput[];
  relations?: IngestRelationInput[];
  claim_evidence?: IngestEvidenceInput[];
}

export interface RejectedRecord {
  table: string;
  id: string;
  code: string;
  reason: string;
}

export interface TableCounts {
  inserted: number;
  updated: number;
  unchanged: number;
  skipped: number;
  rejected: number;
}

export interface IngestReport {
  mode: "dry_run" | "local_state" | "supabase_apply";
  batch_id: string;
  graph_version: string | null;
  started_at: string;
  finished_at: string;
  counts: Record<
    | "entities"
    | "rag_sources"
    | "public_media"
    | "placements"
    | "claims"
    | "relations"
    | "rag_chunks"
    | "claim_evidence"
    | "entity_cards",
    TableCounts
  >;
  embedding_calls: number;
  embedded_chunks: number;
  blocked_model_sources: string[];
  blocked_rag_sources: string[];
  rejected: RejectedRecord[];
  warnings: string[];
}

export interface RevokeReport {
  mode: "dry_run" | "local_state" | "supabase_apply";
  source_id: string;
  reason: string;
  revoked_at: string;
  source_found: boolean;
  deactivated_chunks: number;
  blocked_media: number;
  blocked_evidence: number;
  rebuilt_entity_cards: string[];
  orphaned_claim_ids: string[];
  affected_relation_ids: string[];
  r2_keys_to_delete: string[];
  r2_deleted: boolean;
  warnings: string[];
}

export interface DatabaseSnapshot {
  entities: Record<string, EntityRow>;
  rag_sources: Record<string, RagSourceRow>;
  public_media: Record<string, PublicMediaRow>;
  placements: Record<string, PlacementRow>;
  claims: Record<string, ClaimRow>;
  relations: Record<string, RelationRow>;
  rag_chunks: Record<string, RagChunkRow>;
  claim_evidence: Record<string, ClaimEvidenceRow>;
  entity_cards: Record<string, EntityCardRow>;
}

/** Partial Stage 9 WorldAdapter JSON shape (PR #22). */
export interface WorldAdapterOutput {
  schema_version?: string;
  blueprint_version?: string;
  scene_id?: string;
  scene_date?: string;
  places?: Array<Record<string, unknown>>;
  items?: Array<Record<string, unknown>>;
  infra?: Array<Record<string, unknown>>;
  zones?: Array<Record<string, unknown>>;
  actors?: Array<Record<string, unknown>>;
  excluded_items?: Array<string | Record<string, unknown>>;
}

export interface IdRegistryFile {
  meta?: {
    schema_version?: string;
  };
  places?: Array<Record<string, unknown>>;
  items?: Array<Record<string, unknown>>;
  infra?: Array<Record<string, unknown>>;
  zones?: Array<Record<string, unknown>>;
  actors?: Array<Record<string, unknown>>;
}
