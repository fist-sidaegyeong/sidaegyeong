import type {
  DbClaimEvidenceRow,
  DbClaimRow,
  DbEntityCardRow,
  DbEntityRow,
  DbPlacementRow,
  DbPublicMediaRow,
  DbRagChunkRow,
  DbRagSourceRow,
  DbRelationSummaryRow,
} from "./read-types.ts";

/**
 * Read-only repository boundary for server APIs (PR 4/8).
 * Production uses `SupabaseReadRepository` with `SUPABASE_SERVICE_READ_KEY` ONLY.
 * Never imports or references `SUPABASE_SERVICE_INGEST_KEY` or `GEMINI_API_KEY`.
 */
export interface ReadRepository {
  getApprovedChunksCount(): Promise<number>;
  listPublishedPlacements(
    sceneId: string,
    sceneDate: string,
    placeId?: string,
  ): Promise<DbPlacementRow[]>;
  getEntitiesByIds(entityIds: readonly string[]): Promise<DbEntityRow[]>;
  getEntityById(entityId: string): Promise<DbEntityRow | null>;
  getPlacementById(placementId: string): Promise<DbPlacementRow | null>;
  getEntityCard(entityId: string): Promise<DbEntityCardRow | null>;
  getClaimsByEntityId(entityId: string): Promise<DbClaimRow[]>;
  getEvidenceByClaimIds(claimIds: readonly string[]): Promise<DbClaimEvidenceRow[]>;
  getSourcesByIds(sourceIds: readonly string[]): Promise<DbRagSourceRow[]>;
  getChunksByIds(chunkIds: readonly string[]): Promise<DbRagChunkRow[]>;
  getMediaByEntityId(entityId: string): Promise<DbPublicMediaRow[]>;
  getMediaByIds(mediaIds: readonly string[]): Promise<DbPublicMediaRow[]>;
  listPublishedCutscenes?(): Promise<DbPublicMediaRow[]>;
  listRelationsByEntityId?(
    entityId: string,
    limit?: number,
  ): Promise<DbRelationSummaryRow[]>;
}

function uniqueSorted(ids: readonly string[]): string[] {
  return Array.from(new Set(ids.filter((id) => id.trim().length > 0))).sort();
}

function formatInFilter(values: readonly string[]): string {
  return `(${values.map((v) => `"${v.replace(/"/g, "")}"`).join(",")})`;
}

const LEGACY_JWT_REGEX = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;

/**
 * Builds Supabase PostgREST auth headers for read-only server calls.
 * - New `sb_secret_*` keys: sent ONLY in `apikey` (never duplicated in `Authorization: Bearer`).
 * - Legacy JWT keys (only if explicitly provided): sent in `apikey` + `Authorization: Bearer`.
 */
export function buildSupabaseReadHeaders(
  readKey: string,
  extra?: Record<string, string>,
): Record<string, string> {
  const key = readKey.trim();
  const headers: Record<string, string> = {
    Accept: "application/json",
    apikey: key,
    ...(extra ?? {}),
  };
  if (!key.startsWith("sb_secret_") && LEGACY_JWT_REGEX.test(key)) {
    headers.Authorization = `Bearer ${key}`;
  }
  return headers;
}

/**
 * Supabase PostgREST read-only repository.
 * Authenticates strictly with `SUPABASE_SERVICE_READ_KEY` (rejects publishable keys).
 */
export class SupabaseReadRepository implements ReadRepository {
  private readonly baseUrl: string;
  private readonly readKey: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: {
    supabaseUrl: string;
    serviceReadKey: string;
    fetchImpl?: typeof fetch;
  }) {
    const trimmedUrl = (options.supabaseUrl ?? "").trim();
    if (!trimmedUrl || !trimmedUrl.startsWith("https://")) {
      throw new Error("SUPABASE_URL must be an https:// URL.");
    }
    const trimmedKey = (options.serviceReadKey ?? "").trim();
    if (trimmedKey.length === 0) {
      throw new Error("SUPABASE_SERVICE_READ_KEY is required.");
    }
    if (trimmedKey.startsWith("sb_publishable_")) {
      throw new Error(
        "SUPABASE_SERVICE_READ_KEY must be a server secret key (sb_secret_*), not a publishable key.",
      );
    }
    this.baseUrl = trimmedUrl.replace(/\/rest\/v1\/?$/, "").replace(/\/+$/, "");
    this.readKey = trimmedKey;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  private headers(prefer?: string): Record<string, string> {
    return buildSupabaseReadHeaders(
      this.readKey,
      prefer ? { Prefer: prefer } : undefined,
    );
  }

  private async select<T>(table: string, query: string): Promise<T[]> {
    const url = `${this.baseUrl}/rest/v1/${table}?${query}`;
    const res = await this.fetchImpl(url, {
      method: "GET",
      headers: this.headers(),
      cache: "no-store",
    });
    if (!res.ok) {
      throw new Error(`Supabase read ${table} failed (${res.status}).`);
    }
    return (await res.json()) as T[];
  }

  async getApprovedChunksCount(): Promise<number> {
    // Inner-join rag_sources so revoked or disallowed sources are never counted.
    const url =
      `${this.baseUrl}/rest/v1/rag_chunks` +
      `?select=chunk_id,rag_sources!inner(source_id)` +
      `&is_active=eq.true` +
      `&embedding=not.is.null` +
      `&rag_sources.review_status=eq.approved` +
      `&rag_sources.publish_ok=eq.true` +
      `&rag_sources.model_ok=eq.true` +
      `&rag_sources.use_in_rag=eq.true` +
      `&rag_sources.revoked_at=is.null` +
      `&limit=1`;
    const res = await this.fetchImpl(url, {
      method: "GET",
      headers: this.headers("count=exact"),
      cache: "no-store",
    });
    if (!res.ok) {
      throw new Error(`Supabase chunk count failed (${res.status}).`);
    }
    const contentRange = res.headers.get("content-range") ?? "";
    const match = /\/(\d+)$/.exec(contentRange);
    if (match) {
      return Number.parseInt(match[1], 10);
    }
    const rows = (await res.json()) as unknown[];
    return rows.length;
  }

  async listPublishedPlacements(
    sceneId: string,
    sceneDate: string,
    placeId?: string,
  ): Promise<DbPlacementRow[]> {
    let query =
      `select=placement_id,entity_id,place_id,scene_id,scene_date,era_variant,spatial_tier,placement_scope,position_json,rotation_json,scale_json,glb_media_id,selectable_node_names,interaction_functions,interactive,display_role,publish_ok` +
      `&scene_id=eq.${encodeURIComponent(sceneId)}` +
      `&scene_date=eq.${encodeURIComponent(sceneDate)}` +
      `&publish_ok=eq.true` +
      `&order=placement_id.asc`;
    if (placeId) {
      query += `&place_id=eq.${encodeURIComponent(placeId)}`;
    }
    return this.select<DbPlacementRow>("placements", query);
  }

  async getEntitiesByIds(entityIds: readonly string[]): Promise<DbEntityRow[]> {
    const ids = uniqueSorted(entityIds);
    if (ids.length === 0) return [];
    const query =
      `select=entity_id,kind,category,label_ko,label_en,mapping_status,evidence_tier,ontology_uri,pr5_uri,era_valid_from,era_valid_to,era_note,publish_ok` +
      `&entity_id=in.${encodeURIComponent(formatInFilter(ids))}`;
    return this.select<DbEntityRow>("entities", query);
  }

  async getEntityById(entityId: string): Promise<DbEntityRow | null> {
    const rows = await this.getEntitiesByIds([entityId]);
    return rows[0] ?? null;
  }

  async getPlacementById(placementId: string): Promise<DbPlacementRow | null> {
    const rows = await this.select<DbPlacementRow>(
      "placements",
      `select=placement_id,entity_id,place_id,scene_id,scene_date,era_variant,spatial_tier,placement_scope,position_json,rotation_json,scale_json,glb_media_id,selectable_node_names,interaction_functions,interactive,display_role,publish_ok` +
        `&placement_id=eq.${encodeURIComponent(placementId)}&limit=1`,
    );
    return rows[0] ?? null;
  }

  async getEntityCard(entityId: string): Promise<DbEntityCardRow | null> {
    const rows = await this.select<DbEntityCardRow>(
      "entity_cards",
      `select=entity_id,card_version,summary_ko,verified_facts_json,curated_notes_json,source_ids,built_from_batch_id,generated_at` +
        `&entity_id=eq.${encodeURIComponent(entityId)}&limit=1`,
    );
    return rows[0] ?? null;
  }

  async getClaimsByEntityId(entityId: string): Promise<DbClaimRow[]> {
    return this.select<DbClaimRow>(
      "claims",
      `select=claim_id,entity_id,claim_type,statement_ko,structured_value_json,scene_date_scope,place_scope_id,origin_type,evidence_level,review_status,publish_ok,model_ok,revoked_at` +
        `&entity_id=eq.${encodeURIComponent(entityId)}&order=claim_id.asc`,
    );
  }

  async getEvidenceByClaimIds(
    claimIds: readonly string[],
  ): Promise<DbClaimEvidenceRow[]> {
    const ids = uniqueSorted(claimIds);
    if (ids.length === 0) return [];
    return this.select<DbClaimEvidenceRow>(
      "claim_evidence",
      `select=evidence_id,claim_id,source_id,chunk_id,artifact_version,unit_id,support_role,biblio_field,locator_json,excerpt_public,review_status,publish_ok,model_ok,revoked_at` +
        `&claim_id=in.${encodeURIComponent(formatInFilter(ids))}&order=evidence_id.asc`,
    );
  }

  async getSourcesByIds(sourceIds: readonly string[]): Promise<DbRagSourceRow[]> {
    const ids = uniqueSorted(sourceIds);
    if (ids.length === 0) return [];
    return this.select<DbRagSourceRow>(
      "rag_sources",
      `select=source_id,title,archive_name,catalog_id,public_url,year_label,license_type,credit_line,asset_type,review_status,publish_ok,model_ok,use_in_rag,revoked_at` +
        `&source_id=in.${encodeURIComponent(formatInFilter(ids))}`,
    );
  }

  async getChunksByIds(chunkIds: readonly string[]): Promise<DbRagChunkRow[]> {
    const ids = uniqueSorted(chunkIds);
    if (ids.length === 0) return [];
    return this.select<DbRagChunkRow>(
      "rag_chunks",
      `select=chunk_id,source_id,is_active,chunk_type,chunk_origin_kind,artifact_id,artifact_version,unit_id,char_start,char_end` +
        `&chunk_id=in.${encodeURIComponent(formatInFilter(ids))}`,
    );
  }

  async getMediaByEntityId(entityId: string): Promise<DbPublicMediaRow[]> {
    return this.select<DbPublicMediaRow>(
      "public_media",
      `select=media_id,entity_id,source_id,media_type,r2_key,asset_version,access_mode,caption,credit_line,sort_order,publish_ok,revoked_at` +
        `&entity_id=eq.${encodeURIComponent(entityId)}&order=sort_order.asc,media_id.asc`,
    );
  }

  async getMediaByIds(mediaIds: readonly string[]): Promise<DbPublicMediaRow[]> {
    const ids = uniqueSorted(mediaIds);
    if (ids.length === 0) return [];
    return this.select<DbPublicMediaRow>(
      "public_media",
      `select=media_id,entity_id,source_id,media_type,r2_key,asset_version,access_mode,caption,credit_line,sort_order,publish_ok,revoked_at` +
        `&media_id=in.${encodeURIComponent(formatInFilter(ids))}`,
    );
  }

  async listPublishedCutscenes(): Promise<DbPublicMediaRow[]> {
    return this.select<DbPublicMediaRow>(
      "public_media",
      `select=media_id,entity_id,source_id,media_type,r2_key,asset_version,access_mode,caption,credit_line,sort_order,publish_ok,revoked_at` +
        `&media_type=eq.cutscene&publish_ok=eq.true&revoked_at=is.null&order=sort_order.asc,media_id.asc`,
    );
  }

  async listRelationsByEntityId(
    entityId: string,
    limit = 15,
  ): Promise<DbRelationSummaryRow[]> {
    const encoded = encodeURIComponent(entityId);
    return this.select<DbRelationSummaryRow>(
      "relations",
      `select=relation_id,subject_id,predicate,object_id,scene_date_from,scene_date_to,origin_type,confidence,claim_id,publish_ok,revoked_at` +
        `&or=(subject_id.eq.${encoded},object_id.eq.${encoded})` +
        `&publish_ok=eq.true&revoked_at=is.null&limit=${Math.max(1, Math.min(limit, 30))}`,
    );
  }
}
