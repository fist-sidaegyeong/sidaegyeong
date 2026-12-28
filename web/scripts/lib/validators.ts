import type {
  EntityKind,
  EvidenceLevel,
  HsoCategory,
  OriginType,
} from "./types.ts";

/** PR #8 v1.1 base ID grammar: lowercase ASCII + digits + single underscore. */
export const CANONICAL_ID_REGEX = /^[a-z][a-z0-9_]*$/;

/** PR #24 SQL CHECK: `source_id ~ '^src_[a-z0-9_]+$' AND source_id NOT LIKE '%__%'`. */
export const SOURCE_ID_REGEX = /^src_[a-z0-9_]+$/;

/** PR #24 SQL CHECK: `placement_id ~ '^[a-z][a-z0-9_]*(__i_[a-z0-9_]+)?$'`. */
export const PLACEMENT_ID_REGEX = /^[a-z][a-z0-9_]*(__i_[a-z0-9_]+)?$/;

/** PR #8 v1.1 chunk ID grammar: `chk_<source_id>_p<page>_<zone>_<part>`. */
export const CHUNK_ID_REGEX = /^chk_src_[a-z0-9_]+_p[0-9]{2,}_[a-z0-9]+(?:_[a-z0-9]+)*_[0-9]{2,}$/;

/** SHA-256 lowercase hex digest (matches schema561 CHECK). */
export const SHA256_HEX_REGEX = /^[0-9a-f]{64}$/;

/** ISO date string YYYY-MM-DD. */
export const SCENE_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

export const ENTITY_KINDS: readonly EntityKind[] = [
  "place",
  "item",
  "bg",
  "infra",
  "zone",
  "actor",
] as const;

export const HSO_CATEGORIES: readonly HsoCategory[] = [
  "Furniture",
  "Publication",
  "FoodAndUtensil",
  "EverydayItem",
  "Equipment",
  "Vehicle",
  "AbsentObjectSlot",
] as const;

export function isValidEntityId(id: string): boolean {
  if (!id || id.includes("__")) return false;
  if (!CANONICAL_ID_REGEX.test(id)) return false;
  return ENTITY_KINDS.some((kind) => id.startsWith(`${kind}_`));
}

export function isValidKindMatch(entityId: string, kind: EntityKind): boolean {
  return isValidEntityId(entityId) && entityId.startsWith(`${kind}_`);
}

export function isValidSourceId(sourceId: string): boolean {
  if (!sourceId || sourceId.includes("__")) return false;
  return SOURCE_ID_REGEX.test(sourceId);
}

export function isValidPlacementId(placementId: string): boolean {
  if (!placementId || placementId.includes(".")) return false;
  if (!PLACEMENT_ID_REGEX.test(placementId)) return false;
  const base = placementId.split("__i_")[0];
  return isValidEntityId(base);
}

/**
 * Ensures `placement_id` belongs to `entity_id` (either identical or `<entity_id>__i_<instance>`).
 */
export function doesPlacementMatchEntity(
  placementId: string,
  entityId: string,
): boolean {
  if (!isValidPlacementId(placementId) || !isValidEntityId(entityId)) {
    return false;
  }
  const base = placementId.split("__i_")[0];
  return base === entityId;
}

/**
 * Validates glTF selectable node names for a placement:
 * - No Blender duplicate suffix (`.001`)
 * - No empty strings
 * - Must start with the placement's `placement_id` (or its base `entity_id` for single-instance GLBs)
 */
export function validateSelectableNodeNames(
  nodeNames: readonly string[],
  placementId: string,
  entityId: string,
): { ok: boolean; errors: string[] } {
  const errors: string[] = [];
  for (const name of nodeNames) {
    if (!name || typeof name !== "string") {
      errors.push("Empty selectable node name.");
      continue;
    }
    if (name.includes(".")) {
      errors.push(`Node name '${name}' contains forbidden '.' suffix.`);
    }
    const base = name.split(/__(?:p|m|v)_/)[0];
    if (base !== placementId && base !== entityId) {
      errors.push(
        `Node name '${name}' does not match placement_id '${placementId}' (got prefix '${base}').`,
      );
    }
  }
  return { ok: errors.length === 0, errors };
}

export function isValidChunkId(chunkId: string): boolean {
  if (!chunkId || chunkId.includes("__")) return false;
  return CHUNK_ID_REGEX.test(chunkId);
}

export function isValidSceneDate(sceneDate: string): boolean {
  if (!SCENE_DATE_REGEX.test(sceneDate)) return false;
  const [year, month, day] = sceneDate.split("-").map(Number);
  const d = new Date(Date.UTC(year, month - 1, day));
  return (
    d.getUTCFullYear() === year &&
    d.getUTCMonth() === month - 1 &&
    d.getUTCDate() === day
  );
}

export function isValidHttpsUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export function isValidSha256(hash: string): boolean {
  return SHA256_HEX_REGEX.test(hash);
}

/**
 * Ensures `origin_type` and `evidence_level` follow Plan v2 §3.1:
 * OWL-inferred (`inferred_owl`) or `curated` statements must NEVER be labeled `verified_primary`.
 */
export function isValidOriginEvidencePair(
  originType: OriginType,
  evidenceLevel: EvidenceLevel,
): boolean {
  if (
    (originType === "inferred_owl" || originType === "curated") &&
    evidenceLevel === "verified_primary"
  ) {
    return false;
  }
  return true;
}

/**
 * Sanitizes a catalog/native ID into a lowercase PR #24-compatible `source_id`
 * while reminding callers to preserve the original value verbatim in `catalog_id`.
 */
export function deriveSourceId(
  archiveSlug: string,
  catalogId: string,
): string {
  const cleanArchive = archiveSlug
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  const cleanCatalog = catalogId
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  const combined = `src_${cleanArchive || "archive"}_${cleanCatalog || "unknown"}`
    .replace(/_+/g, "_")
    .replace(/_+$/g, "");
  return combined;
}

export function sanitizeZoneToken(rawZone: string): string {
  const token = rawZone
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_+|_+$/g, "");
  if (!token) return "z01";
  // Guard against double underscore (already collapsed above) and keep compact.
  return token;
}

export function normalizePageNumber(page: number): string {
  if (!Number.isInteger(page) || page <= 0) {
    throw new Error(`Invalid page number '${page}': must be a positive integer.`);
  }
  return String(page).padStart(2, "0");
}

export function normalizePartNumber(part: number): string {
  if (!Number.isInteger(part) || part <= 0) {
    throw new Error(`Invalid part number '${part}': must be a positive integer.`);
  }
  return String(part).padStart(2, "0");
}
