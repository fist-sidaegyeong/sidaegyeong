import {
  DEFAULT_SCENE_DATE,
  DEFAULT_SCENE_ID,
  type EntityKind,
  type HsoCategory,
  type IdRegistryFile,
  type IngestEntityInput,
  type IngestPlacementInput,
  type MappingStatus,
  type PlacementScope,
  type SidaegyeongIngestBundle,
  type SpatialTier,
  type Vec3,
  type WorldAdapterOutput,
} from "./types.ts";
import { HSO_CATEGORIES, isValidEntityId, isValidPlacementId } from "./validators.ts";

const LEGACY_SUBPART_MAP: Record<string, string> = {
  __body: "__p_body",
  __roof: "__p_roof",
  __signboard: "__p_signboard",
  __collider: "__m_collider",
  __focus: "__m_focus",
  __spawn: "__m_spawn",
};

const VALID_TIERS = new Set<SpatialTier>([
  "tier_1_enterable",
  "tier_2_exterior_interactive",
  "tier_3_background_infill",
  "horizon_zone",
]);

const VALID_SCOPES = new Set<PlacementScope>([
  "interior",
  "storefront_exterior",
  "public_street",
]);

/** Explicit PR #22 -> PR #23/#24 alias map (ONLY verified equivalent aliases). */
const PLACEMENT_SCOPE_ALIAS_MAP: Record<string, PlacementScope> = {
  exterior_facade: "storefront_exterior",
};

const VALID_STATUSES = new Set<MappingStatus>([
  "confirmed",
  "pending_review",
  "rejected",
]);

/** Normalizes legacy Stage 9 v1.0 subpart suffixes (`__body`) to v1.1 (`__p_body`). */
export function normalizeSubpartName(nodeName: string): string {
  const stripped = nodeName.trim().replace(/\.\d+$/, "");
  for (const [legacy, modern] of Object.entries(LEGACY_SUBPART_MAP)) {
    if (stripped.endsWith(legacy)) {
      return stripped.slice(0, -legacy.length) + modern;
    }
  }
  return stripped;
}

function asVec3(raw: unknown, fallback: Vec3): Vec3 {
  if (!raw || typeof raw !== "object") return fallback;
  const obj = raw as Record<string, unknown>;
  const x = typeof obj.x === "number" && Number.isFinite(obj.x) ? obj.x : fallback.x;
  const y = typeof obj.y === "number" && Number.isFinite(obj.y) ? obj.y : fallback.y;
  const z = typeof obj.z === "number" && Number.isFinite(obj.z) ? obj.z : fallback.z;
  return { x, y, z };
}

function buildRegistryIndex(
  registry?: IdRegistryFile,
): Map<string, Record<string, unknown>> {
  const index = new Map<string, Record<string, unknown>>();
  if (!registry) return index;
  const sections: Array<Array<Record<string, unknown>> | undefined> = [
    registry.places,
    registry.items,
    registry.infra,
    registry.zones,
    registry.actors,
  ];
  for (const list of sections) {
    if (!Array.isArray(list)) continue;
    for (const entry of list) {
      if (typeof entry.canonical_id === "string" && entry.canonical_id) {
        index.set(entry.canonical_id, entry);
      }
    }
  }
  return index;
}

export interface WorldAdapterConversionResult {
  bundle: SidaegyeongIngestBundle;
  excluded_ids: string[];
  warnings: string[];
}

/**
 * Converts PR #22 Stage 9 `WorldAdapter` JSON output into a PR 3/8 ingest bundle.
 * Fail-closed guarantees:
 * - Preserves `world/id_registry.json` v1.1 `mapping_status` (`pending_review` stays `pending_review`).
 * - Never auto-promotes `obj_*` -> `item_*` to `confirmed`.
 * - Defaults `publish_ok: false` unless explicitly set to `true` in a curated bundle.
 * - Normalizes legacy `__body`/`__roof`/`__signboard` subpart names to v1.1 `__p_*`.
 */
export function convertWorldAdapterToBundle(
  adapter: WorldAdapterOutput,
  batchId: string,
  registry?: IdRegistryFile,
): WorldAdapterConversionResult {
  const warnings: string[] = [];
  const registryIndex = buildRegistryIndex(registry);
  const sceneId =
    typeof adapter.scene_id === "string" && adapter.scene_id.trim()
      ? adapter.scene_id.trim()
      : DEFAULT_SCENE_ID;
  const sceneDate =
    typeof adapter.scene_date === "string" && adapter.scene_date.trim()
      ? adapter.scene_date.trim()
      : DEFAULT_SCENE_DATE;

  const excludedIds = new Set<string>();
  for (const ex of adapter.excluded_items ?? []) {
    if (typeof ex === "string") {
      excludedIds.add(ex);
    } else if (ex && typeof ex === "object") {
      const cid = ex.canonical_id ?? ex.entity_id ?? ex.id;
      if (typeof cid === "string") excludedIds.add(cid);
    }
  }

  const entities: IngestEntityInput[] = [];
  const placements: IngestPlacementInput[] = [];

  const sectionKinds: Array<{
    rows: Array<Record<string, unknown>> | undefined;
    kind: EntityKind;
  }> = [
    { rows: adapter.places, kind: "place" },
    { rows: adapter.zones, kind: "zone" },
    { rows: adapter.infra, kind: "infra" },
    { rows: adapter.actors, kind: "actor" },
    { rows: adapter.items, kind: "item" },
  ];

  for (const { rows, kind } of sectionKinds) {
    if (!Array.isArray(rows)) continue;
    for (const row of rows) {
      const rawId = row.canonical_id ?? row.entity_id;
      if (typeof rawId !== "string" || !isValidEntityId(rawId)) {
        warnings.push(`Skipped Stage 9 ${kind} with invalid canonical_id: ${String(rawId)}`);
        continue;
      }
      if (excludedIds.has(rawId)) {
        warnings.push(`Excluded Stage 9 ${kind} '${rawId}' listed in excluded_items.`);
        continue;
      }

      const regEntry = registryIndex.get(rawId);
      const rawMapping = regEntry?.mapping_status ?? row.mapping_status;
      let mappingStatus: MappingStatus = "pending_review";
      if (
        typeof rawMapping === "string" &&
        VALID_STATUSES.has(rawMapping as MappingStatus)
      ) {
        mappingStatus = rawMapping as MappingStatus;
      }
      // Never auto-confirm items matched only by obj_* prefix without registry confirmation.
      if (
        kind === "item" &&
        !regEntry &&
        typeof row.pr5_id === "string" &&
        row.pr5_id.startsWith("obj_") &&
        mappingStatus === "confirmed"
      ) {
        mappingStatus = "pending_review";
        warnings.push(
          `Downgraded unverified obj_* mapping '${rawId}' to pending_review (no registry confirmation).`,
        );
      }

      const rawCategory = regEntry?.category ?? row.category;
      const category: HsoCategory | null =
        typeof rawCategory === "string" &&
        (HSO_CATEGORIES as readonly string[]).includes(rawCategory)
          ? (rawCategory as HsoCategory)
          : null;

      const labelKo =
        typeof row.label_ko === "string" && row.label_ko.trim()
          ? row.label_ko.trim()
          : typeof regEntry?.label_ko === "string" && regEntry.label_ko.trim()
            ? regEntry.label_ko.trim()
            : rawId;

      const pr5Uri =
        typeof regEntry?.pr5_uri === "string"
          ? regEntry.pr5_uri
          : typeof row.pr5_uri === "string" && row.pr5_uri.trim()
            ? row.pr5_uri.trim()
            : null;

      entities.push({
        entity_id: rawId,
        kind,
        category,
        label_ko: labelKo,
        label_en:
          typeof row.label_en === "string" ? row.label_en : null,
        mapping_status: mappingStatus,
        evidence_tier: "curated_only",
        ontology_uri: null,
        pr5_uri: pr5Uri,
        era_note:
          typeof regEntry?.era_note === "string"
            ? regEntry.era_note
            : typeof row.era_note === "string"
              ? row.era_note
              : null,
        // Raw Stage 9 exports never self-publish; require explicit approval in ingest bundle.
        publish_ok: false,
      });

      const placementId =
        typeof row.placement_id === "string" && isValidPlacementId(row.placement_id)
          ? row.placement_id
          : rawId;

      const rawPlaceId =
        row.place_id === null || row.place_id === undefined
          ? null
          : typeof row.place_id === "string" && row.place_id.trim()
            ? row.place_id.trim()
            : null;

      const rawTier = row.spatial_tier;
      const spatialTier: SpatialTier | null =
        typeof rawTier === "string" && VALID_TIERS.has(rawTier as SpatialTier)
          ? (rawTier as SpatialTier)
          : null;

      const rawScope = row.placement_scope;
      let placementScope: PlacementScope | null = null;
      if (rawScope !== null && rawScope !== undefined && rawScope !== "") {
        if (typeof rawScope === "string" && VALID_SCOPES.has(rawScope as PlacementScope)) {
          placementScope = rawScope as PlacementScope;
        } else if (
          typeof rawScope === "string" &&
          Object.prototype.hasOwnProperty.call(PLACEMENT_SCOPE_ALIAS_MAP, rawScope)
        ) {
          placementScope = PLACEMENT_SCOPE_ALIAS_MAP[rawScope];
        } else {
          warnings.push(
            `HOLD_UNSUPPORTED_PLACEMENT_SCOPE: Skipped placement '${placementId}' due to unsupported placement_scope '${String(rawScope)}'.`,
          );
          continue;
        }
      }

      const rawNodes = Array.isArray(row.selectable_node_names)
        ? row.selectable_node_names
        : [];
      const selectableNodes = rawNodes
        .filter((n): n is string => typeof n === "string" && n.trim().length > 0)
        .map(normalizeSubpartName);

      const rawFuncs = Array.isArray(row.interaction_functions)
        ? row.interaction_functions.filter((f): f is string => typeof f === "string")
        : [];

      placements.push({
        placement_id: placementId,
        entity_id: rawId,
        place_id: kind === "place" || kind === "zone" ? null : rawPlaceId,
        scene_id: sceneId,
        scene_date: sceneDate,
        era_variant:
          typeof row.default_era_variant === "string" && row.default_era_variant.trim()
            ? row.default_era_variant.trim()
            : typeof row.era_variant === "string" && row.era_variant.trim()
              ? row.era_variant.trim()
              : "1926",
        spatial_tier: spatialTier,
        placement_scope: placementScope,
        position_json: asVec3(row.position_threejs ?? row.position_json, {
          x: 0,
          y: 0,
          z: 0,
        }),
        rotation_json: asVec3(row.rotation_json, { x: 0, y: 0, z: 0 }),
        scale_json: asVec3(row.scale_json, { x: 1, y: 1, z: 1 }),
        glb_media_id: null,
        selectable_node_names: selectableNodes,
        interaction_functions: rawFuncs,
        interactive: typeof row.interactive === "boolean" ? row.interactive : true,
        display_role: "exhibit_prop",
        publish_ok: false,
      });
    }
  }

  return {
    bundle: {
      batch_id: batchId,
      graph_version:
        typeof adapter.blueprint_version === "string"
          ? adapter.blueprint_version
          : undefined,
      scene_id: sceneId,
      scene_date: sceneDate,
      entities,
      placements,
    },
    excluded_ids: Array.from(excludedIds).sort(),
    warnings,
  };
}
