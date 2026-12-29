import {
  DEFAULT_SCENE_DATE,
  DEFAULT_SCENE_ID,
  HSO_BLUEPRINT_VERSION,
  ID_REGISTRY_SCHEMA_VERSION,
  type ApiErrorResponse,
  type CitationLocator,
  type CitationRecord,
  type CuratedNoteRecord,
  type CuratedQaItem,
  type CutsceneManifestItem,
  type EntityCardResponse,
  type EntityFactRecord,
  type EntityRelationRecord,
  type EvidenceBasis,
  type EvidenceLevel,
  type HealthResponse,
  type PublicMediaRecord,
  type WorldManifestResponse,
  type WorldPlacementItem,
} from "../../types/sidaegyeong.ts";
import {
  isValidCanonicalId,
  isValidPlacementId,
  isValidSceneDate,
  toUiBadge,
} from "../id-validation.ts";
import {
  isR2SigningConfigured,
  isSafePublicHttpsUrl,
  isSafeR2Key,
  resolveMediaUrl,
} from "./r2-signer.ts";
import type { ReadRepository } from "./read-store.ts";
import type {
  DbClaimEvidenceRow,
  DbClaimRow,
  DbEntityCardRow,
  DbEntityRow,
  DbRagChunkRow,
  DbRagSourceRow,
  R2SignerConfig,
} from "./read-types.ts";

export const NO_STORE_HEADERS = {
  "Cache-Control": "private, no-store",
} as const;

export interface ApiResult<T> {
  status: number;
  body: T;
  headers: Record<string, string>;
}

export interface ReadApiDeps {
  repository: ReadRepository | null;
  r2Config: R2SignerConfig | null;
  geminiConfigured: boolean;
  defaultSceneId?: string;
  defaultSceneDate?: string;
  now?: () => Date;
}

function isEntityIdNotSource(id: string): boolean {
  return isValidCanonicalId(id) && !id.startsWith("src_");
}

function isNotRevoked(revokedAt: string | null | undefined): boolean {
  return revokedAt === null || revokedAt === undefined || revokedAt === "";
}

/**
 * Checks public display eligibility for a source (`model_ok` is intentionally NOT required here;
 * display-only `publish_ok=true, model_ok=false` sources ARE valid on cards with zero LLM calls).
 */
export function isSourceActiveForPublicRead(
  source: DbRagSourceRow | undefined,
): source is DbRagSourceRow {
  if (!source) return false;
  return (
    source.review_status === "approved" &&
    source.publish_ok === true &&
    isNotRevoked(source.revoked_at)
  );
}

function isEvidenceActiveForPublicRead(
  ev: DbClaimEvidenceRow,
  sourceMap: Map<string, DbRagSourceRow>,
  chunkMap: Map<string, DbRagChunkRow>,
): boolean {
  if (
    ev.review_status !== "approved" ||
    ev.publish_ok !== true ||
    !isNotRevoked(ev.revoked_at)
  ) {
    return false;
  }
  if (ev.support_role === "contradicts") {
    return false;
  }
  if (!isSourceActiveForPublicRead(sourceMap.get(ev.source_id))) {
    return false;
  }
  if (ev.chunk_id) {
    const chunk = chunkMap.get(ev.chunk_id);
    if (!chunk || !chunk.is_active || chunk.source_id !== ev.source_id) {
      return false;
    }
  }
  return true;
}

function isClaimActiveForPublicRead(claim: DbClaimRow): boolean {
  return (
    claim.review_status === "approved" &&
    claim.publish_ok === true &&
    isNotRevoked(claim.revoked_at)
  );
}

/**
 * Checks whether verified public claims directly confirm a publication month/day
 * (not merely a year_label on a biblio source).
 */
export function hasVerifiedPublicationMonthOrDay(
  claims: readonly Pick<DbClaimRow, "claim_type" | "statement_ko">[],
): boolean {
  return claims.some(
    (c) =>
      (c.claim_type === "publication_date" ||
        c.claim_type === "published_at") &&
      /(?:\d{4}년\s*\d{1,2}월|\d{4}-\d{2})/.test(c.statement_ko),
  );
}

/**
 * Caps unverified month/day mentions (e.g. "1926년 5월", "1926년 5월 20일", "1926-05-20")
 * down to the confirmed year ("1926년") when no verified publication-date claim backs month/day.
 */
export function sanitizeUnverifiedMonthDayText(
  text: string,
  hasVerifiedMonthDay: boolean,
): string {
  if (hasVerifiedMonthDay || !text) return text;
  return text
    .replace(/(\d{4})년\s*\d{1,2}월(?:\s*\d{1,2}일)?/g, "$1년")
    .replace(/(\d{4})-\d{2}-\d{2}/g, "$1년");
}

function tailorCuratedNoteForPlacement(
  statementKo: string,
  placementId: string | null,
): string {
  if (!placementId) return statementKo;
  if (placementId === "item_book_nim__i_02") {
    return statementKo.replace(/책방\s*중앙\s*평대/g, "책방 서가 진열대");
  }
  return statementKo;
}

function inferEvidenceBasis(
  ev: DbClaimEvidenceRow,
  chunk?: DbRagChunkRow,
): EvidenceBasis {
  if (ev.support_role === "biblio_field") return "biblio_field";
  if (
    ev.chunk_id &&
    chunk?.chunk_origin_kind === "primary_text" &&
    chunk.artifact_id &&
    chunk.unit_id
  ) {
    return "primary_text";
  }
  if (ev.chunk_id) return "chunk_excerpt";
  return "direct_primary";
}

function buildCitationFromEvidence(
  ev: DbClaimEvidenceRow,
  src: DbRagSourceRow,
  claimId: string,
  chunk?: DbRagChunkRow,
): CitationRecord {
  const artifactVersion = ev.artifact_version ?? chunk?.artifact_version ?? undefined;
  const unitId = ev.unit_id ?? chunk?.unit_id ?? undefined;
  const baseLocator = sanitizeLocator(ev.locator_json, src.public_url);
  return {
    source_id: src.source_id,
    archive_name: src.archive_name,
    title: src.title,
    ...(src.year_label ? { year_label: src.year_label } : {}),
    ...(ev.excerpt_public ? { excerpt_public: ev.excerpt_public } : {}),
    locator: {
      ...baseLocator,
      ...(artifactVersion ? { artifact_version: artifactVersion } : {}),
      ...(unitId ? { unit_id: unitId } : {}),
      ...(chunk?.char_start != null && baseLocator.char_start === undefined
        ? { char_start: chunk.char_start }
        : {}),
      ...(chunk?.char_end != null && baseLocator.char_end === undefined
        ? { char_end: chunk.char_end }
        : {}),
    },
    credit_line: src.credit_line,
    claim_id: claimId,
    evidence_id: ev.evidence_id,
    ...(ev.chunk_id ? { chunk_id: ev.chunk_id } : {}),
    ...(artifactVersion ? { artifact_version: artifactVersion } : {}),
    ...(unitId ? { unit_id: unitId } : {}),
    ...(chunk?.chunk_origin_kind
      ? { chunk_origin_kind: chunk.chunk_origin_kind }
      : {}),
    support_role:
      ev.support_role === "contradicts" ? "contextual" : ev.support_role,
    evidence_basis: inferEvidenceBasis(ev, chunk),
  };
}

function sanitizeLocator(
  rawLocator: CitationLocator | null | undefined,
  fallbackUrl: string | null | undefined,
): CitationLocator {
  const out: CitationLocator = {};
  if (rawLocator && typeof rawLocator === "object") {
    if (
      typeof rawLocator.page === "number" ||
      typeof rawLocator.page === "string"
    ) {
      out.page = rawLocator.page;
    }
    if (typeof rawLocator.paragraph === "number") {
      out.paragraph = rawLocator.paragraph;
    }
    if (typeof rawLocator.region === "string") {
      out.region = rawLocator.region;
    }
    if (typeof rawLocator.field === "string") {
      out.field = rawLocator.field;
    }
    if (typeof rawLocator.char_start === "number") {
      out.char_start = rawLocator.char_start;
    }
    if (typeof rawLocator.char_end === "number") {
      out.char_end = rawLocator.char_end;
    }
    if (isSafePublicHttpsUrl(rawLocator.url)) {
      out.url = rawLocator.url;
    }
  }
  if (!out.url && isSafePublicHttpsUrl(fallbackUrl)) {
    out.url = fallbackUrl;
  }
  return out;
}

/**
 * Extracts all `source_id` references from BOTH:
 * - PR #24 seed shape (`source_ids[]`, `verified_facts_json[].source_id`)
 * - PR #25 generated shape (`verified_facts_json[].source_ids[]`, `citations[].source_id`, `curated_notes_json[].source_ids[]`)
 */
export function extractReferencedCardSourceIds(
  card: DbEntityCardRow | null,
): string[] {
  if (!card) return [];
  const ids = new Set<string>();
  for (const sid of card.source_ids ?? []) {
    if (typeof sid === "string" && sid.trim()) ids.add(sid.trim());
  }
  for (const fact of card.verified_facts_json ?? []) {
    if (typeof fact.source_id === "string" && fact.source_id.trim()) {
      ids.add(fact.source_id.trim());
    }
    for (const sid of fact.source_ids ?? []) {
      if (typeof sid === "string" && sid.trim()) ids.add(sid.trim());
    }
    for (const cit of fact.citations ?? []) {
      if (typeof cit.source_id === "string" && cit.source_id.trim()) {
        ids.add(cit.source_id.trim());
      }
    }
  }
  for (const note of card.curated_notes_json ?? []) {
    if (typeof note.source_id === "string" && note.source_id.trim()) {
      ids.add(note.source_id.trim());
    }
    for (const sid of note.source_ids ?? []) {
      if (typeof sid === "string" && sid.trim()) ids.add(sid.trim());
    }
  }
  return Array.from(ids).sort();
}

function isEntityDateValid(entity: DbEntityRow, sceneDate: string): boolean {
  if (entity.era_valid_from && sceneDate < entity.era_valid_from) return false;
  if (entity.era_valid_to && sceneDate > entity.era_valid_to) return false;
  return true;
}

function isClaimDateAndPlaceValid(
  claim: DbClaimRow,
  sceneDate: string,
  effectivePlaceId: string | null,
): boolean {
  if (claim.scene_date_scope && claim.scene_date_scope !== sceneDate) {
    return false;
  }
  if (
    claim.place_scope_id &&
    effectivePlaceId &&
    claim.place_scope_id !== effectivePlaceId
  ) {
    return false;
  }
  if (claim.place_scope_id && !effectivePlaceId) {
    return false;
  }
  return true;
}

function errorResponse(
  status: number,
  error: ApiErrorResponse["error"],
  detail: string,
  fallbackAvailable?: boolean,
): ApiResult<ApiErrorResponse> {
  return {
    status,
    body: {
      error,
      detail,
      ...(fallbackAvailable !== undefined
        ? { fallback_available: fallbackAvailable }
        : {}),
    },
    headers: { ...NO_STORE_HEADERS },
  };
}

/**
 * GET /api/health
 * Never fakes `ok: true` or chunk counts when Supabase is unconfigured or unreachable.
 * Never calls Gemini or reads ingest keys.
 */
export async function handleGetHealth(
  deps: ReadApiDeps,
): Promise<ApiResult<HealthResponse>> {
  const sceneDate = deps.defaultSceneDate ?? DEFAULT_SCENE_DATE;
  const supabaseConfigured = deps.repository !== null;
  const r2Configured = isR2SigningConfigured(deps.r2Config);

  if (!deps.repository) {
    return {
      status: 200,
      body: {
        ok: false,
        schema_version: ID_REGISTRY_SCHEMA_VERSION,
        scene_date: sceneDate,
        supabase_configured: false,
        r2_configured: r2Configured,
        gemini_configured: deps.geminiConfigured,
        approved_chunks_count: null,
      },
      headers: { ...NO_STORE_HEADERS },
    };
  }

  try {
    const count = await deps.repository.getApprovedChunksCount();
    return {
      status: 200,
      body: {
        ok: true,
        schema_version: ID_REGISTRY_SCHEMA_VERSION,
        scene_date: sceneDate,
        supabase_configured: true,
        r2_configured: r2Configured,
        gemini_configured: deps.geminiConfigured,
        approved_chunks_count: count,
      },
      headers: { ...NO_STORE_HEADERS },
    };
  } catch {
    return {
      status: 503,
      body: {
        ok: false,
        schema_version: ID_REGISTRY_SCHEMA_VERSION,
        scene_date: sceneDate,
        supabase_configured: true,
        r2_configured: r2Configured,
        gemini_configured: deps.geminiConfigured,
        approved_chunks_count: null,
      },
      headers: { ...NO_STORE_HEADERS },
    };
  }
}

export interface ManifestQuery {
  scene_id?: string | null;
  scene_date?: string | null;
  place_id?: string | null;
}

/**
 * GET /api/world/manifest
 * Returns ONLY published, non-rejected entities/placements (preserving multi-placement copies).
 * Never substitutes fixture data when DB is unconfigured or empty.
 */
export async function handleGetWorldManifest(
  deps: ReadApiDeps,
  query: ManifestQuery,
): Promise<ApiResult<WorldManifestResponse | ApiErrorResponse>> {
  const sceneId = query.scene_id?.trim() || deps.defaultSceneId || DEFAULT_SCENE_ID;
  const sceneDate = query.scene_date?.trim() || deps.defaultSceneDate || DEFAULT_SCENE_DATE;
  const placeFilter = query.place_id?.trim() || undefined;

  if (!isValidSceneDate(sceneDate)) {
    return errorResponse(
      400,
      "INVALID_ENTITY_OR_PLACEMENT",
      `Invalid scene_date '${sceneDate}'. Expected YYYY-MM-DD.`,
    );
  }
  if (placeFilter && !isEntityIdNotSource(placeFilter)) {
    return errorResponse(
      400,
      "INVALID_ENTITY_OR_PLACEMENT",
      `Invalid place_id '${placeFilter}'.`,
    );
  }

  if (!deps.repository) {
    return errorResponse(
      503,
      "INTERNAL_ERROR",
      "Read-only database is not configured.",
    );
  }

  const now = deps.now ? deps.now() : new Date();

  try {
    const rawPlacements = await deps.repository.listPublishedPlacements(
      sceneId,
      sceneDate,
      placeFilter,
    );

    const entityIds = new Set<string>();
    const placementEntityIds = new Set<string>();
    const mediaIds = new Set<string>();
    for (const p of rawPlacements) {
      entityIds.add(p.entity_id);
      placementEntityIds.add(p.entity_id);
      if (p.place_id) entityIds.add(p.place_id);
      if (p.glb_media_id) mediaIds.add(p.glb_media_id);
    }

    const placementEntityIdList = Array.from(placementEntityIds).sort();

    // Stage 1: Fetch entities, GLB media, cutscenes, and per-entity card/claim/media metadata in parallel
    // so `/api/world/manifest` determines selectable targets in ONE server-side shot (zero per-hover API calls).
    const [
      entities,
      mediaRows,
      rawCutscenes,
      entityCardEntries,
      entityClaimsEntries,
      entityMediaEntries,
    ] = await Promise.all([
      deps.repository.getEntitiesByIds(Array.from(entityIds)),
      deps.repository.getMediaByIds(Array.from(mediaIds)),
      deps.repository.listPublishedCutscenes
        ? deps.repository.listPublishedCutscenes()
        : Promise.resolve([]),
      Promise.all(
        placementEntityIdList.map(async (eid) => [
          eid,
          await deps.repository!.getEntityCard(eid),
        ] as const),
      ),
      Promise.all(
        placementEntityIdList.map(async (eid) => [
          eid,
          await deps.repository!.getClaimsByEntityId(eid),
        ] as const),
      ),
      Promise.all(
        placementEntityIdList.map(async (eid) => [
          eid,
          await deps.repository!.getMediaByEntityId(eid),
        ] as const),
      ),
    ]);

    const entityMap = new Map(entities.map((e) => [e.entity_id, e]));
    const cardMap = new Map(entityCardEntries);
    const claimsMap = new Map(entityClaimsEntries);
    const entityMediaMap = new Map(entityMediaEntries);

    const allClaimIds: string[] = [];
    for (const [, claimList] of entityClaimsEntries) {
      for (const c of claimList) allClaimIds.push(c.claim_id);
    }
    const allEvidenceRows = await deps.repository.getEvidenceByClaimIds(allClaimIds);

    const allSourceIds = new Set<string>();
    for (const m of mediaRows) {
      if (m.source_id) allSourceIds.add(m.source_id);
    }
    for (const c of rawCutscenes) {
      if (c.source_id) allSourceIds.add(c.source_id);
    }
    for (const [, card] of entityCardEntries) {
      for (const sid of extractReferencedCardSourceIds(card)) {
        allSourceIds.add(sid);
      }
    }
    for (const ev of allEvidenceRows) {
      allSourceIds.add(ev.source_id);
    }
    for (const [, mList] of entityMediaEntries) {
      for (const m of mList) {
        if (m.source_id) allSourceIds.add(m.source_id);
      }
    }

    const allChunkIds = allEvidenceRows
      .map((ev) => ev.chunk_id)
      .filter((cid): cid is string => typeof cid === "string" && cid.length > 0);

    const [allSources, allChunks] = await Promise.all([
      deps.repository.getSourcesByIds(Array.from(allSourceIds)),
      deps.repository.getChunksByIds(allChunkIds),
    ]);

    const sourceMap = new Map(allSources.map((s) => [s.source_id, s]));
    const chunkMap = new Map(allChunks.map((c) => [c.chunk_id, c]));
    const mediaMap = new Map(mediaRows.map((m) => [m.media_id, m]));

    const validEvidenceByClaim = new Map<string, DbClaimEvidenceRow[]>();
    for (const ev of allEvidenceRows) {
      if (!isEvidenceActiveForPublicRead(ev, sourceMap, chunkMap)) continue;
      const list = validEvidenceByClaim.get(ev.claim_id) ?? [];
      list.push(ev);
      validEvidenceByClaim.set(ev.claim_id, list);
    }

    const hasPublicCardForPlacement = (
      entityId: string,
      placeId: string | null,
    ): boolean => {
      const card = cardMap.get(entityId) ?? null;
      const claims = claimsMap.get(entityId) ?? [];
      const entityMedia = entityMediaMap.get(entityId) ?? [];

      const cardSourceIds = extractReferencedCardSourceIds(card);
      const cardHasTaintedSource = cardSourceIds.some(
        (sid) => !isSourceActiveForPublicRead(sourceMap.get(sid)),
      );

      let validClaimsCount = 0;
      for (const claim of claims) {
        if (!isClaimActiveForPublicRead(claim)) continue;
        if (!isClaimDateAndPlaceValid(claim, sceneDate, placeId)) continue;
        const validEvidence = validEvidenceByClaim.get(claim.claim_id) ?? [];
        if (validEvidence.length > 0) {
          validClaimsCount += 1;
        }
      }

      let validNotesCount = 0;
      if (card) {
        for (const note of card.curated_notes_json ?? []) {
          if (typeof note.statement_ko !== "string" || !note.statement_ko.trim()) {
            continue;
          }
          if (note.claim_id) continue;
          const noteSources = [
            ...(typeof note.source_id === "string" && note.source_id.trim()
              ? [note.source_id.trim()]
              : []),
            ...(Array.isArray(note.source_ids)
              ? note.source_ids.filter(
                  (sid): sid is string =>
                    typeof sid === "string" && sid.trim().length > 0,
                )
              : []),
          ];
          if (noteSources.length === 0) {
            if (cardHasTaintedSource) continue;
          } else if (
            !noteSources.every((sid) =>
              isSourceActiveForPublicRead(sourceMap.get(sid)),
            )
          ) {
            continue;
          }
          validNotesCount += 1;
        }
      }

      let validDisplayMediaCount = 0;
      for (const m of entityMedia) {
        if (m.media_type !== "photo" && m.media_type !== "map") continue;
        if (m.publish_ok !== true || !isNotRevoked(m.revoked_at)) continue;
        if (!isSafeR2Key(m.r2_key)) continue;
        if (
          m.access_mode === "signed_url" &&
          !isR2SigningConfigured(deps.r2Config)
        ) {
          continue;
        }
        if (
          m.source_id !== null &&
          !isSourceActiveForPublicRead(sourceMap.get(m.source_id))
        ) {
          continue;
        }
        validDisplayMediaCount += 1;
      }

      return (
        validClaimsCount > 0 ||
        validNotesCount > 0 ||
        validDisplayMediaCount > 0
      );
    };

    const placements: WorldPlacementItem[] = [];
    for (const row of rawPlacements) {
      if (row.publish_ok !== true) continue;
      if (!isEntityIdNotSource(row.entity_id) || !isValidPlacementId(row.placement_id)) {
        continue;
      }
      if (row.placement_id.split("__i_")[0] !== row.entity_id) continue;
      if (row.scene_date !== sceneDate) continue;

      const entity = entityMap.get(row.entity_id);
      if (!entity || entity.publish_ok !== true || entity.mapping_status === "rejected") {
        continue;
      }
      if (!isEntityDateValid(entity, sceneDate)) continue;

      // Require referenced place entity to exist and be published when place_id is non-null.
      if (row.place_id !== null) {
        const place = entityMap.get(row.place_id);
        if (!place || place.publish_ok !== true || place.mapping_status === "rejected") {
          continue;
        }
      }

      let glbUrl: string | null = null;
      if (row.glb_media_id) {
        const media = mediaMap.get(row.glb_media_id);
        if (
          media &&
          media.media_type === "glb" &&
          media.r2_key.toLowerCase().endsWith(".glb") &&
          media.publish_ok === true &&
          isNotRevoked(media.revoked_at) &&
          (media.source_id === null ||
            isSourceActiveForPublicRead(sourceMap.get(media.source_id)))
        ) {
          glbUrl = await resolveMediaUrl(media, deps.r2Config, now);
        }
      }

      const hasPublicCard = hasPublicCardForPlacement(row.entity_id, row.place_id);
      const inspectable = row.interactive === true && hasPublicCard;
      const entityPublicClaims = (claimsMap.get(row.entity_id) ?? []).filter(
        (c) =>
          isClaimActiveForPublicRead(c) &&
          isClaimDateAndPlaceValid(c, sceneDate, row.place_id) &&
          (validEvidenceByClaim.get(c.claim_id)?.length ?? 0) > 0,
      );
      const safeLabelKo = sanitizeUnverifiedMonthDayText(
        entity.label_ko,
        hasVerifiedPublicationMonthOrDay(entityPublicClaims),
      );

      placements.push({
        entity_id: row.entity_id,
        placement_id: row.placement_id,
        place_id: row.place_id,
        kind: entity.kind,
        ...(entity.category ? { category: entity.category } : {}),
        ...(row.spatial_tier ? { spatial_tier: row.spatial_tier } : {}),
        ...(row.placement_scope ? { placement_scope: row.placement_scope } : {}),
        label_ko: safeLabelKo,
        scene_date: row.scene_date,
        era_variant: row.era_variant,
        position: row.position_json,
        rotation: row.rotation_json,
        scale: row.scale_json,
        interactive: row.interactive,
        has_public_card: hasPublicCard,
        inspectable,
        display_role: row.display_role,
        selectable_node_names: [...(row.selectable_node_names ?? [])],
        interaction_functions: [...(row.interaction_functions ?? [])],
        glb_url: glbUrl,
        has_glb: glbUrl !== null,
      });
    }

    const cutscenes: CutsceneManifestItem[] = [];
    for (const cMedia of rawCutscenes) {
      if (
        cMedia.media_type !== "cutscene" ||
        cMedia.publish_ok !== true ||
        !isNotRevoked(cMedia.revoked_at)
      ) {
        continue;
      }
      if (
        cMedia.source_id !== null &&
        !isSourceActiveForPublicRead(sourceMap.get(cMedia.source_id))
      ) {
        continue;
      }
      const url = await resolveMediaUrl(cMedia, deps.r2Config, now);
      if (!url) continue;
      cutscenes.push({
        cutscene_id: cMedia.media_id,
        trigger_entity_id: cMedia.entity_id,
        title_ko: cMedia.caption?.trim() || cMedia.media_id,
        url,
      });
    }

    return {
      status: 200,
      body: {
        schema_version: ID_REGISTRY_SCHEMA_VERSION,
        blueprint_version: HSO_BLUEPRINT_VERSION,
        scene_id: sceneId,
        scene_date: sceneDate,
        coordinate_system: "+X=East, +Y=Up, +Z=South (1 unit = 1m)",
        placements,
        cutscenes,
      },
      headers: { ...NO_STORE_HEADERS },
    };
  } catch {
    return errorResponse(500, "INTERNAL_ERROR", "Failed to load world manifest.");
  }
}

export interface EntityCardQuery {
  placement_id?: string | null;
  place_id?: string | null;
  scene_date?: string | null;
}

/**
 * GET /api/entities/[id]
 * Re-verifies every fact, citation, note, summary, and media item against live `claims`,
 * `claim_evidence`, `rag_sources`, and `rag_chunks` rows so revoked/pending/private data
 * never leaks from pre-computed `entity_cards` (PR #24 seed OR PR #25 generated shape).
 * Zero LLM / Gemini calls.
 */
export async function handleGetEntityCard(
  deps: ReadApiDeps,
  rawEntityId: string,
  query: EntityCardQuery,
): Promise<ApiResult<EntityCardResponse | ApiErrorResponse>> {
  const entityId = rawEntityId.trim();
  const sceneDate = query.scene_date?.trim() || deps.defaultSceneDate || DEFAULT_SCENE_DATE;
  const placementId = query.placement_id?.trim() || null;
  const requestedPlaceId = query.place_id?.trim() || null;

  if (!isEntityIdNotSource(entityId)) {
    return errorResponse(
      400,
      "INVALID_ENTITY_OR_PLACEMENT",
      `Invalid entity_id '${entityId}'.`,
    );
  }
  if (!isValidSceneDate(sceneDate)) {
    return errorResponse(
      400,
      "INVALID_ENTITY_OR_PLACEMENT",
      `Invalid scene_date '${sceneDate}'. Expected YYYY-MM-DD.`,
    );
  }
  if (placementId !== null) {
    if (!isValidPlacementId(placementId)) {
      return errorResponse(
        400,
        "INVALID_ENTITY_OR_PLACEMENT",
        `Invalid placement_id '${placementId}'.`,
      );
    }
    if (placementId.split("__i_")[0] !== entityId) {
      return errorResponse(
        400,
        "INVALID_ENTITY_OR_PLACEMENT",
        "placement_id does not belong to entity_id.",
      );
    }
  }
  if (requestedPlaceId !== null && !isEntityIdNotSource(requestedPlaceId)) {
    return errorResponse(
      400,
      "INVALID_ENTITY_OR_PLACEMENT",
      `Invalid place_id '${requestedPlaceId}'.`,
    );
  }

  if (!deps.repository) {
    return errorResponse(
      503,
      "INTERNAL_ERROR",
      "Read-only database is not configured.",
    );
  }

  const now = deps.now ? deps.now() : new Date();

  try {
    // Stage 1: Fetch entity, optional placement, card, claims, media, and relations in a single parallel roundtrip.
    // All 404/403/400 validation guards below execute before any downstream data is used.
    const [entity, placement, card, claims, mediaRows, rawRelations] =
      await Promise.all([
        deps.repository.getEntityById(entityId),
        placementId !== null
          ? deps.repository.getPlacementById(placementId)
          : Promise.resolve(null),
        deps.repository.getEntityCard(entityId),
        deps.repository.getClaimsByEntityId(entityId),
        deps.repository.getMediaByEntityId(entityId),
        deps.repository.listRelationsByEntityId
          ? deps.repository.listRelationsByEntityId(entityId, 15)
          : Promise.resolve([]),
      ]);

    if (!entity) {
      return errorResponse(404, "ENTITY_NOT_FOUND", `Entity '${entityId}' not found.`);
    }
    if (entity.publish_ok !== true || entity.mapping_status === "rejected") {
      return errorResponse(
        403,
        "SOURCE_NOT_PUBLIC_OR_REVOKED",
        "Entity is not approved for public display.",
        false,
      );
    }
    if (!isEntityDateValid(entity, sceneDate)) {
      return errorResponse(
        403,
        "SOURCE_NOT_PUBLIC_OR_REVOKED",
        `Entity is not valid for scene_date '${sceneDate}'.`,
        false,
      );
    }

    let effectivePlaceId: string | null = requestedPlaceId;
    if (placementId !== null) {
      if (!placement) {
        return errorResponse(
          404,
          "ENTITY_NOT_FOUND",
          `Placement '${placementId}' not found.`,
        );
      }
      if (placement.entity_id !== entityId) {
        return errorResponse(
          400,
          "INVALID_ENTITY_OR_PLACEMENT",
          "placement_id does not belong to entity_id.",
        );
      }
      if (placement.publish_ok !== true) {
        return errorResponse(
          403,
          "SOURCE_NOT_PUBLIC_OR_REVOKED",
          "Placement is not published.",
          false,
        );
      }
      if (placement.scene_date !== sceneDate) {
        return errorResponse(
          400,
          "INVALID_ENTITY_OR_PLACEMENT",
          `Placement scene_date '${placement.scene_date}' does not match requested '${sceneDate}'.`,
        );
      }
      if (
        requestedPlaceId !== null &&
        placement.place_id !== null &&
        placement.place_id !== requestedPlaceId
      ) {
        return errorResponse(
          400,
          "INVALID_ENTITY_OR_PLACEMENT",
          "Requested place_id does not match placement place_id.",
        );
      }
      effectivePlaceId = placement.place_id;
    }

    const activeRelationsRaw = rawRelations.filter(
      (r) =>
        r.publish_ok === true &&
        isNotRevoked(r.revoked_at) &&
        (!r.scene_date_from || sceneDate >= r.scene_date_from) &&
        (!r.scene_date_to || sceneDate <= r.scene_date_to),
    );
    const relatedIds = Array.from(
      new Set(
        activeRelationsRaw.map((r) =>
          r.subject_id === entityId ? r.object_id : r.subject_id,
        ),
      ),
    );
    const relationClaimIds = Array.from(
      new Set(
        activeRelationsRaw
          .map((r) => r.claim_id)
          .filter((cid): cid is string => typeof cid === "string" && cid.trim().length > 0),
      ),
    );

    // Stage 2: Fetch claim evidence, related entity rows, and claims/cards for permitted related entities in parallel.
    const [relatedEntities, relatedCardsEntries, relatedEntityClaimsEntries] =
      await Promise.all([
        relatedIds.length > 0
          ? deps.repository.getEntitiesByIds(relatedIds)
          : Promise.resolve([]),
        relatedIds.length > 0
          ? Promise.all(
              relatedIds.map(
                async (rid) =>
                  [rid, await deps.repository!.getEntityCard(rid)] as const,
              ),
            )
          : Promise.resolve([]),
        relationClaimIds.length > 0 && relatedIds.length > 0
          ? Promise.all(
              relatedIds.map((rid) => deps.repository!.getClaimsByEntityId(rid)),
            )
          : Promise.resolve([]),
      ]);

    // Merge entity claims with any relation-referenced claims from related entities for strict verification.
    const claimById = new Map<string, DbClaimRow>();
    for (const c of claims) claimById.set(c.claim_id, c);
    for (const relClaimList of relatedEntityClaimsEntries) {
      for (const c of relClaimList) {
        if (!claimById.has(c.claim_id)) claimById.set(c.claim_id, c);
      }
    }

    const allRelevantClaimIds = Array.from(claimById.keys());
    const evidenceRows = await deps.repository.getEvidenceByClaimIds(
      allRelevantClaimIds,
    );

    const relatedCardMap = new Map(relatedCardsEntries);
    const allSourceIds = new Set<string>(extractReferencedCardSourceIds(card));
    for (const [, rCard] of relatedCardsEntries) {
      for (const sid of extractReferencedCardSourceIds(rCard)) {
        allSourceIds.add(sid);
      }
    }
    for (const ev of evidenceRows) allSourceIds.add(ev.source_id);
    for (const m of mediaRows) {
      if (m.source_id) allSourceIds.add(m.source_id);
    }

    const chunkIds = evidenceRows
      .map((ev) => ev.chunk_id)
      .filter((cid): cid is string => typeof cid === "string" && cid.length > 0);

    const [sources, chunks] = await Promise.all([
      deps.repository.getSourcesByIds(Array.from(allSourceIds)),
      deps.repository.getChunksByIds(chunkIds),
    ]);

    const sourceMap = new Map(sources.map((s) => [s.source_id, s]));
    const chunkMap = new Map(chunks.map((c) => [c.chunk_id, c]));

    // Track whether the pre-computed card references any currently invalid/revoked source.
    const cardSourceIds = extractReferencedCardSourceIds(card);
    const cardHasTaintedSource = cardSourceIds.some(
      (sid) => !isSourceActiveForPublicRead(sourceMap.get(sid)),
    );

    const evidenceByClaim = new Map<string, DbClaimEvidenceRow[]>();
    for (const ev of evidenceRows) {
      if (!isEvidenceActiveForPublicRead(ev, sourceMap, chunkMap)) continue;
      const list = evidenceByClaim.get(ev.claim_id) ?? [];
      list.push(ev);
      evidenceByClaim.set(ev.claim_id, list);
    }

    const facts: EntityFactRecord[] = [];
    const curatedNotes: CuratedNoteRecord[] = [];
    const activeClaimIds = new Set<string>();
    const modelEligibleFacts: EntityFactRecord[] = [];
    const verifiedClaimBundleMap = new Map<
      string,
      { evidence_level: EvidenceLevel; citations: CitationRecord[] }
    >();

    // Index all verified claims (including relation-backed claims on related entities)
    for (const claim of claimById.values()) {
      if (!isClaimActiveForPublicRead(claim)) continue;
      if (!isClaimDateAndPlaceValid(claim, sceneDate, effectivePlaceId)) continue;
      const validEvidence = evidenceByClaim.get(claim.claim_id) ?? [];
      if (validEvidence.length === 0) continue;

      const hasPrimarySupport = validEvidence.some(
        (ev) =>
          ev.support_role === "direct_primary" ||
          ev.support_role === "biblio_field",
      );
      const effectiveLevel: EvidenceLevel =
        claim.evidence_level === "verified_primary" &&
        claim.origin_type === "raw_fact" &&
        hasPrimarySupport
          ? "verified_primary"
          : "curated_or_estimated";

      const relevantEvidence =
        effectiveLevel === "verified_primary"
          ? validEvidence.filter(
              (ev) =>
                ev.support_role === "direct_primary" ||
                ev.support_role === "biblio_field",
            )
          : validEvidence;

      const citations = relevantEvidence.map((ev) =>
        buildCitationFromEvidence(
          ev,
          sourceMap.get(ev.source_id)!,
          claim.claim_id,
          ev.chunk_id ? chunkMap.get(ev.chunk_id) : undefined,
        ),
      );
      verifiedClaimBundleMap.set(claim.claim_id, {
        evidence_level: effectiveLevel,
        citations,
      });
    }

    for (const claim of claims) {
      if (!isClaimActiveForPublicRead(claim)) continue;
      if (!isClaimDateAndPlaceValid(claim, sceneDate, effectivePlaceId)) continue;

      const validEvidence = evidenceByClaim.get(claim.claim_id) ?? [];
      if (validEvidence.length === 0) continue;

      const hasPrimarySupport = validEvidence.some(
        (ev) =>
          ev.support_role === "direct_primary" ||
          ev.support_role === "biblio_field",
      );

      if (
        claim.evidence_level === "verified_primary" &&
        claim.origin_type === "raw_fact" &&
        hasPrimarySupport
      ) {
        const primaryEvidence = validEvidence.filter(
          (ev) =>
            ev.support_role === "direct_primary" ||
            ev.support_role === "biblio_field",
        );
        const citations: CitationRecord[] = primaryEvidence.map((ev) =>
          buildCitationFromEvidence(
            ev,
            sourceMap.get(ev.source_id)!,
            claim.claim_id,
            ev.chunk_id ? chunkMap.get(ev.chunk_id) : undefined,
          ),
        );

        const factRecord: EntityFactRecord = {
          claim_id: claim.claim_id,
          claim_type: claim.claim_type,
          statement_ko: claim.statement_ko,
          origin_type: claim.origin_type,
          evidence_level: "verified_primary",
          ui_badge: toUiBadge("verified_primary"),
          citations,
        };
        facts.push(factRecord);
        activeClaimIds.add(claim.claim_id);

        const isModelEligible =
          claim.model_ok === true &&
          primaryEvidence.every((ev) => {
            const src = sourceMap.get(ev.source_id);
            return Boolean(ev.model_ok && src?.model_ok && src?.use_in_rag);
          });
        if (isModelEligible) {
          modelEligibleFacts.push(factRecord);
        }
      } else if (
        claim.evidence_level === "curated_or_estimated" ||
        (claim.evidence_level === "verified_primary" &&
          (claim.origin_type !== "raw_fact" || !hasPrimarySupport))
      ) {
        // Never allow inferred/curated/contextual statements to masquerade as verified_primary.
        curatedNotes.push({
          statement_ko: claim.statement_ko,
          evidence_level: "curated_or_estimated",
          ui_badge: "sidaegyeong_insight",
        });
        activeClaimIds.add(claim.claim_id);
      }
    }

    const hasVerifiedMonthDay = hasVerifiedPublicationMonthOrDay(
      facts.map((f) => ({
        claim_type: f.claim_type,
        statement_ko: f.statement_ko,
      })),
    );

    // PR #24 seed shape stores untied exhibition notes in entity_cards.curated_notes_json.
    // - Notes with explicit source_id(s) are kept only if ALL referenced sources remain active.
    // - Untied notes (no source_id) are dropped fail-closed whenever any card source is revoked/invalid.
    if (card) {
      for (const note of card.curated_notes_json ?? []) {
        if (typeof note.statement_ko !== "string" || !note.statement_ko.trim()) {
          continue;
        }
        if (note.claim_id) {
          continue;
        }
        const noteSources = [
          ...(typeof note.source_id === "string" && note.source_id.trim()
            ? [note.source_id.trim()]
            : []),
          ...(Array.isArray(note.source_ids)
            ? note.source_ids.filter(
                (sid): sid is string =>
                  typeof sid === "string" && sid.trim().length > 0,
              )
            : []),
        ];
        if (noteSources.length === 0) {
          if (cardHasTaintedSource) continue;
        } else if (
          !noteSources.every((sid) =>
            isSourceActiveForPublicRead(sourceMap.get(sid)),
          )
        ) {
          continue;
        }

        const sanitizedNote = tailorCuratedNoteForPlacement(
          sanitizeUnverifiedMonthDayText(
            note.statement_ko.trim(),
            hasVerifiedMonthDay,
          ),
          placementId,
        );

        curatedNotes.push({
          statement_ko: sanitizedNote,
          evidence_level: "curated_or_estimated",
          ui_badge: "sidaegyeong_insight",
        });
      }
    }

    // Media filtering: exclude unpublished, revoked, or source-revoked items.
    const media: PublicMediaRecord[] = [];
    for (const m of mediaRows) {
      if (m.publish_ok !== true || !isNotRevoked(m.revoked_at)) continue;
      if (m.source_id !== null && !isSourceActiveForPublicRead(sourceMap.get(m.source_id))) {
        continue;
      }
      const url = await resolveMediaUrl(m, deps.r2Config, now);
      if (!url) continue;
      media.push({
        media_id: m.media_id,
        media_type: m.media_type,
        url,
        asset_version: m.asset_version,
        access_mode: m.access_mode,
        ...(m.caption
          ? {
              caption: sanitizeUnverifiedMonthDayText(
                m.caption,
                hasVerifiedMonthDay,
              ),
            }
          : {}),
        credit_line: m.credit_line,
      });
    }

    // If the entity previously referenced sources/claims and NOTHING valid remains, return 403.
    const hadAnySourcesOrClaims =
      cardSourceIds.length > 0 || claims.length > 0;
    const hasAnyRemainingContent =
      facts.length > 0 || curatedNotes.length > 0 || media.length > 0;

    if (hadAnySourcesOrClaims && !hasAnyRemainingContent) {
      return errorResponse(
        403,
        "SOURCE_NOT_PUBLIC_OR_REVOKED",
        "All backing sources or claims for this entity are pending, unpublished, or revoked.",
        false,
      );
    }

    const safeEntityLabelKo = sanitizeUnverifiedMonthDayText(
      entity.label_ko,
      hasVerifiedMonthDay,
    );

    // Resolve verified active KG relations with strict BOTH-endpoint permission check,
    // claim/source re-verification, direction preservation, and deduplication.
    const permittedRelatedMap = new Map(
      relatedEntities
        .filter(
          (e) =>
            e.publish_ok === true &&
            e.mapping_status !== "rejected" &&
            isEntityDateValid(e, sceneDate),
        )
        .map((e) => [e.entity_id, e]),
    );

    const dedupedRelations = new Map<string, EntityRelationRecord>();
    for (const r of activeRelationsRaw) {
      const isOutgoing = r.subject_id === entityId;
      const relatedId = isOutgoing ? r.object_id : r.subject_id;
      const relatedEntity = permittedRelatedMap.get(relatedId);
      // Fail-closed: NEVER expose a relation whose other endpoint is unpublished, rejected, or date-invalid.
      if (!relatedEntity) continue;

      // If relation references a claim_id, that claim MUST be live, public, and have active evidence.
      let relationCitations: CitationRecord[] = [];
      let relationEvidenceLevel: EvidenceLevel =
        r.origin_type === "raw_fact" ? "verified_primary" : "curated_or_estimated";

      if (r.claim_id) {
        const verifiedClaim = verifiedClaimBundleMap.get(r.claim_id);
        if (!verifiedClaim || verifiedClaim.citations.length === 0) {
          continue;
        }
        relationCitations = verifiedClaim.citations;
        relationEvidenceLevel = verifiedClaim.evidence_level;
      } else {
        // Without a claim_id, curated/inferred relations stay curated_or_estimated with zero citations.
        relationEvidenceLevel = "curated_or_estimated";
      }

      const relatedCard = relatedCardMap.get(relatedId) ?? null;
      const relatedCardSources = extractReferencedCardSourceIds(relatedCard);
      const relatedCardTainted = relatedCardSources.some(
        (sid) => !isSourceActiveForPublicRead(sourceMap.get(sid)),
      );
      const safeRelatedSummaryKo =
        relatedCard?.summary_ko && !relatedCardTainted
          ? sanitizeUnverifiedMonthDayText(relatedCard.summary_ko, false)
          : null;

      const dedupKey = `${r.subject_id}::${r.predicate}::${r.object_id}`;
      const candidate: EntityRelationRecord = {
        relation_id: r.relation_id,
        subject_id: r.subject_id,
        predicate: r.predicate,
        object_id: r.object_id,
        direction: isOutgoing ? "outgoing" : "incoming",
        subject_label_ko: isOutgoing ? safeEntityLabelKo : relatedEntity.label_ko,
        object_label_ko: isOutgoing ? relatedEntity.label_ko : safeEntityLabelKo,
        related_entity_id: relatedId,
        related_label_ko: relatedEntity.label_ko,
        related_kind: relatedEntity.kind,
        related_summary_ko: safeRelatedSummaryKo,
        origin_type: r.origin_type,
        claim_id: r.claim_id,
        evidence_level: relationEvidenceLevel,
        citations: relationCitations,
      };

      const existing = dedupedRelations.get(dedupKey);
      if (
        !existing ||
        ((candidate.citations?.length ?? 0) > (existing.citations?.length ?? 0))
      ) {
        dedupedRelations.set(dedupKey, candidate);
      }
    }
    const relations: EntityRelationRecord[] = Array.from(
      dedupedRelations.values(),
    );

    // Build pre-verified curated Q&A strictly from live, non-revoked, model_ok=true records (0 LLM calls).
    // Place-scoped notes are pinned to `effectivePlaceId` and NEVER borrow unrelated author `source_ids`.
    const recommendedQa: CuratedQaItem[] = [];
    for (const fact of modelEligibleFacts) {
      if (fact.claim_type === "author") {
        recommendedQa.push({
          qa_id: `qa_${fact.claim_id}`,
          question: "이 책은 누가 썼나요?",
          answer_ko: fact.statement_ko,
          evidence_level: fact.evidence_level,
          ui_badge: fact.ui_badge,
          place_scope_id: null,
          source_ids: fact.citations.map((c) => c.source_id),
          citations: fact.citations,
        });
      } else if (
        fact.claim_type === "publication_date" ||
        fact.claim_type === "published_at"
      ) {
        recommendedQa.push({
          qa_id: `qa_${fact.claim_id}`,
          question: "이 책은 언제 발행되었나요?",
          answer_ko: fact.statement_ko,
          evidence_level: fact.evidence_level,
          ui_badge: fact.ui_badge,
          place_scope_id: null,
          source_ids: fact.citations.map((c) => c.source_id),
          citations: fact.citations,
        });
      }
    }
    if (
      effectivePlaceId &&
      curatedNotes.length > 0 &&
      !cardHasTaintedSource &&
      modelEligibleFacts.length > 0
    ) {
      const firstNote = curatedNotes[0];
      recommendedQa.push({
        qa_id: `qa_curated_${entityId}_${effectivePlaceId}`,
        question: "이 장소에 왜 배치되어 있나요?",
        answer_ko: firstNote.statement_ko,
        evidence_level: "curated_or_estimated",
        ui_badge: "sidaegyeong_insight",
        place_scope_id: effectivePlaceId,
        // Exhibition curation notes have no direct primary sale citation: never attach unrelated author source_ids!
        source_ids: [],
        citations: [],
      });
    }

    // Always use neutral sanitized `label_ko`; only expose sanitized `summary_ko` when backing sources are untainted.
    const safeSummaryKo =
      card?.summary_ko && !cardHasTaintedSource && facts.length > 0
        ? sanitizeUnverifiedMonthDayText(card.summary_ko, hasVerifiedMonthDay)
        : null;

    return {
      status: 200,
      body: {
        entity_id: entity.entity_id,
        placement_id: placementId,
        place_id: effectivePlaceId,
        scene_date: sceneDate,
        mapping_status: entity.mapping_status,
        label_ko: safeEntityLabelKo,
        summary_ko: safeSummaryKo,
        era_valid_from: entity.era_valid_from,
        era_valid_to: entity.era_valid_to,
        card_mode: "saved_card_no_llm",
        ontology_uri: entity.ontology_uri,
        facts,
        curated_notes: curatedNotes,
        relations,
        recommended_qa: recommendedQa,
        media,
      },
      headers: { ...NO_STORE_HEADERS },
    };
  } catch {
    return errorResponse(500, "INTERNAL_ERROR", "Failed to load entity card.");
  }
}
