import type { EntityCardResponse } from "../types/sidaegyeong.ts";
import rawCatalog from "./world-archive-catalog.json" with { type: "json" };

interface RawArchiveCatalog {
  schema_version: string;
  scene_date: string;
  entity_count: number;
  placement_count: number;
  placement_to_entity: Record<string, string>;
  entities: Record<string, EntityCardResponse>;
}

const CATALOG = rawCatalog as unknown as RawArchiveCatalog;

export const ARCHIVE_CATALOG_SCHEMA_VERSION = CATALOG.schema_version;

export const ARCHIVE_CATALOG_ENTITY_IDS: ReadonlySet<string> = new Set(
  Object.keys(CATALOG.entities),
);

export const ARCHIVE_CATALOG_PLACEMENT_IDS: ReadonlySet<string> = new Set([
  ...Object.keys(CATALOG.entities),
  ...Object.keys(CATALOG.placement_to_entity),
]);

/**
 * Resolves either a canonical `entity_id` or a `placement_id` (e.g.
 * `item_book_nim__i_01`, `item_ttukbaegi_01`, `item_samsan_foot_chart__i_01`)
 * to its canonical `entity_id` in the verified Git archive catalog.
 */
export function resolveArchiveEntityId(idOrPlacement: string): string | null {
  const trimmed = idOrPlacement.trim();
  if (!trimmed) return null;
  if (trimmed in CATALOG.entities) {
    return trimmed;
  }
  const directMapped = CATALOG.placement_to_entity[trimmed];
  if (directMapped && directMapped in CATALOG.entities) {
    return directMapped;
  }
  const stripped = trimmed
    .replace(/\.\d+$/, "")
    .split(/__(?:p|m|i|v)_/)[0]
    .replace(/_\d{2}$/, "");
  if (stripped in CATALOG.entities) {
    return stripped;
  }
  return null;
}

export function hasStaticArchiveCard(entityIdOrPlacementId: string): boolean {
  return resolveArchiveEntityId(entityIdOrPlacementId) !== null;
}

export function getArchiveItemLabel(
  entityIdOrPlacementId: string,
): string | null {
  const eid = resolveArchiveEntityId(entityIdOrPlacementId);
  if (!eid) return null;
  return CATALOG.entities[eid]?.label_ko ?? null;
}

/**
 * Returns a verified static archive `EntityCardResponse` assembled from
 * repository sources (`world/id_registry.json`, `world/detail-plans/*.md`,
 * `resources/`, and `supabase/seeds/001_pilot_item_book_nim.sql`).
 * Used when live Supabase is not configured locally (HTTP 503) or when an
 * embedded 3D item has not yet been seeded in Supabase (HTTP 404).
 * Never overrides HTTP 403 / revoked placements.
 */
export function getStaticArchiveEntityCard(params: {
  entity_id: string;
  placement_id?: string | null;
  place_id?: string | null;
  scene_date?: string | null;
}): EntityCardResponse | null {
  const eid =
    resolveArchiveEntityId(params.entity_id) ??
    (params.placement_id ? resolveArchiveEntityId(params.placement_id) : null);
  if (!eid) return null;
  const base = CATALOG.entities[eid];
  if (!base) return null;
  return {
    ...base,
    placement_id: params.placement_id?.trim() || base.placement_id,
    place_id: params.place_id ?? base.place_id,
    scene_date: params.scene_date?.trim() || base.scene_date,
  };
}
