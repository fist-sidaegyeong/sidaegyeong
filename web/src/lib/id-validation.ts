import type {
  EvidenceLevel,
  GlbNodeExtras,
  IdPrefix,
  UiBadge,
} from "../types/sidaegyeong.ts";

/** PR #8 v1.1 canonical base ID regex: lowercase ASCII + digits + single underscore. */
export const CANONICAL_ID_REGEX = /^[a-z][a-z0-9_]*$/;

/** PR #8 v1.1 role delimiters allowed only outside the base ID. */
export const ROLE_DELIMITERS = ["__v_", "__i_", "__p_", "__m_"] as const;

export const VALID_ID_PREFIXES: readonly IdPrefix[] = [
  "place_",
  "item_",
  "bg_",
  "infra_",
  "zone_",
  "actor_",
  "src_",
] as const;

const SCENE_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

/** Validates a canonical PR #8 base ID (e.g., `item_book_nim`, `place_bookstore`). */
export function isValidCanonicalId(id: string): boolean {
  if (!CANONICAL_ID_REGEX.test(id)) return false;
  if (id.includes("__")) return false;
  return VALID_ID_PREFIXES.some((prefix) => id.startsWith(prefix));
}

/** Validates a placement ID (`<entity_id>`, optional `__v_<variant>`, optional `__i_<slug>`). */
export function isValidPlacementId(placementId: string): boolean {
  if (!placementId || placementId.includes(".")) return false;
  const match = placementId.match(
    /^([a-z][a-z0-9_]*?)(?:__v_([a-z0-9][a-z0-9_]*?))?(?:__i_([a-z0-9][a-z0-9_]*))?$/,
  );
  if (!match) return false;
  const [, baseId, variantSlug, instanceSlug] = match;
  if (!isValidCanonicalId(baseId)) return false;
  if (variantSlug && variantSlug.includes("__")) return false;
  if (instanceSlug && instanceSlug.includes("__")) return false;
  return true;
}

/** Validates ISO date string (YYYY-MM-DD), e.g., `1926-10-01`. */
export function isValidSceneDate(sceneDate: string): boolean {
  if (!SCENE_DATE_REGEX.test(sceneDate)) return false;
  const [year, month, day] = sceneDate.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

/** Maps internal 3-tier `evidence_level` to the 2-badge visitor UI (`시대경 Insight` vs `Gemini TMI`). */
export function toUiBadge(evidenceLevel: EvidenceLevel): UiBadge {
  return evidenceLevel === "general_context"
    ? "gemini_tmi"
    : "sidaegyeong_insight";
}

export interface NodeLike {
  name?: string | null;
  userData?: Record<string, unknown> | null;
  extras?: Record<string, unknown> | null;
  parent?: NodeLike | null;
}

export interface ResolvedGlbSelection {
  entity_id: string;
  placement_id: string;
  place_id: string | null;
  era_variant: string | null;
  interactive: boolean;
  clicked_node_name: string;
  resolved_via: "extras_parent_walk" | "name_fallback";
}

function readNodeExtras(node: NodeLike): Partial<GlbNodeExtras> | null {
  const raw = node.extras ?? node.userData;
  if (!raw || typeof raw !== "object") return null;
  const candidateEntityId =
    typeof raw.entity_id === "string" && isValidCanonicalId(raw.entity_id)
      ? raw.entity_id
      : typeof raw.id === "string" && isValidCanonicalId(raw.id)
        ? raw.id
        : null;
  if (!candidateEntityId) {
    return null;
  }
  return {
    entity_id: candidateEntityId,
    placement_id:
      typeof raw.placement_id === "string" && raw.placement_id.trim()
        ? raw.placement_id.trim()
        : candidateEntityId,
    place_id: typeof raw.place_id === "string" ? raw.place_id : null,
    era_variant:
      typeof raw.era_variant === "string" ? raw.era_variant : undefined,
    interactive: typeof raw.interactive === "boolean" ? raw.interactive : true,
  };
}

/**
 * Resolves a clicked 3D mesh node (e.g., `item_book_nim__i_01__p_cover` with `extras: null`)
 * to its canonical `entity_id` and `placement_id` following PR #8 v1.1:
 * 1. Walk ancestors for `extras.entity_id` (or Three.js `userData.entity_id`).
 * 2. Fallback: strip trailing `.001` and parse `<entity_id>(__i_<inst>)?(__p_<part>)?`.
 */
export function resolveGlbNodeSelection(
  node: NodeLike | null | undefined,
): ResolvedGlbSelection | null {
  if (!node) return null;
  const clickedName = typeof node.name === "string" ? node.name : "";

  let cursor: NodeLike | null | undefined = node;
  while (cursor) {
    const extras = readNodeExtras(cursor);
    if (extras && extras.entity_id) {
      return {
        entity_id: extras.entity_id,
        placement_id: extras.placement_id ?? extras.entity_id,
        place_id: extras.place_id ?? null,
        era_variant: extras.era_variant ?? null,
        interactive: extras.interactive ?? true,
        clicked_node_name: clickedName,
        resolved_via: "extras_parent_walk",
      };
    }
    cursor = cursor.parent;
  }

  // Name fallback when extras are absent
  const stripped = clickedName.replace(/\.\d+$/, "");
  const withoutPartOrMeta = stripped.split(/__(?:p|m)_/)[0];
  const baseEntityId = withoutPartOrMeta.split("__")[0];
  if (!isValidCanonicalId(baseEntityId)) return null;

  const placementId = isValidPlacementId(withoutPartOrMeta)
    ? withoutPartOrMeta
    : baseEntityId;

  return {
    entity_id: baseEntityId,
    placement_id: placementId,
    place_id: null,
    era_variant: null,
    interactive: true,
    clicked_node_name: clickedName,
    resolved_via: "name_fallback",
  };
}
