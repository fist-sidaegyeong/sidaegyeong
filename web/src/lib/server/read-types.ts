import type {
  CitationLocator,
  EntityKind,
  EvidenceLevel,
  HsoCategory,
  MappingStatus,
  MediaAccessMode,
  MediaType,
  OriginType,
  PlacementScope,
  ReviewStatus,
  SpatialTier,
  Vec3,
} from "../../types/sidaegyeong.ts";

/** DB row shapes matching PR #24 (`supabase/migrations/001_init_schema.sql`). */

export interface DbEntityRow {
  entity_id: string;
  kind: EntityKind;
  category: HsoCategory | null;
  label_ko: string;
  label_en: string | null;
  mapping_status: MappingStatus;
  evidence_tier: "verified_primary" | "curated_only" | "general_context";
  ontology_uri: string | null;
  pr5_uri: string | null;
  era_valid_from: string | null;
  era_valid_to: string | null;
  era_note: string | null;
  publish_ok: boolean;
}

export interface DbRagSourceRow {
  source_id: string;
  title: string;
  archive_name: string;
  catalog_id: string | null;
  public_url: string | null;
  year_label: string | null;
  license_type: string;
  credit_line: string;
  asset_type: string;
  source_origin?: string;
  review_status: ReviewStatus;
  publish_ok: boolean;
  model_ok: boolean;
  use_in_rag: boolean;
  revoked_at: string | null;
}

export interface DbPublicMediaRow {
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

export interface DbPlacementRow {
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
  display_role: "exhibit_prop" | "confirmed_site";
  publish_ok: boolean;
}

export interface DbClaimRow {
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

export interface DbClaimEvidenceRow {
  evidence_id: string;
  claim_id: string;
  source_id: string;
  chunk_id: string | null;
  artifact_version?: string | null;
  unit_id?: string | null;
  support_role: "direct_primary" | "biblio_field" | "contextual" | "contradicts";
  biblio_field: string | null;
  locator_json: CitationLocator;
  excerpt_public: string | null;
  review_status: ReviewStatus;
  publish_ok: boolean;
  model_ok: boolean;
  revoked_at: string | null;
}

export interface DbRagChunkRow {
  chunk_id: string;
  source_id: string;
  is_active: boolean;
  chunk_type?: "primary_text" | "biblio_caption" | "claim_summary";
  chunk_origin_kind?:
    | "primary_text"
    | "biblio_caption"
    | "claim_summary"
    | "unverified_legacy";
  artifact_id?: string | null;
  artifact_version?: string | null;
  unit_id?: string | null;
  char_start?: number | null;
  char_end?: number | null;
}

export interface DbRelationSummaryRow {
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

/**
 * Supports BOTH:
 * - PR #24 seed shape: `{ claim_id, statement_ko, source_id }`
 * - PR #25 generated shape: `{ claim_id, ..., source_ids: string[], citations: [{ source_id }] }`
 */
export interface DbCardFactJson {
  claim_id?: string;
  claim_type?: string;
  statement_ko?: string;
  source_id?: string;
  source_ids?: string[];
  citations?: Array<{ source_id?: string }>;
}

/**
 * Supports BOTH:
 * - PR #24 seed shape: `{ statement_ko, evidence_level }` (no source_id)
 * - PR #25 generated shape: `{ claim_id, statement_ko, source_ids: string[] }`
 */
export interface DbCardNoteJson {
  claim_id?: string;
  statement_ko?: string;
  evidence_level?: string;
  source_id?: string;
  source_ids?: string[];
}

export interface DbEntityCardRow {
  entity_id: string;
  card_version: number;
  summary_ko: string;
  verified_facts_json: DbCardFactJson[];
  curated_notes_json: DbCardNoteJson[];
  source_ids: string[];
  built_from_batch_id: string | null;
  generated_at: string;
}

export interface R2SignerConfig {
  accountId: string;
  bucketName: string;
  publicBaseUrl: string;
  accessKeyId: string;
  secretAccessKey: string;
  signedUrlTtlSeconds?: number;
}
