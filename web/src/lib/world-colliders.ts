/**
 * 1926-10-01 Jongno Building Collision Footprints (2D Oriented Bounding Boxes).
 *
 * Exact local [minX, maxX, minZ, maxZ] extents extracted directly from the `__collider`
 * meshes of all 37 `WORLD_BUILDING_ASSETS` GLBs + Tier-3 fenced lots.
 *
 * Behavior:
 * - Outdoor exploration (`activePlaceId === null`): every building OBB is a solid obstacle
 *   with smooth wall-sliding along its rotated local axes.
 * - Indoor exploration (`activePlaceId !== null`):
 *   - For enclosed enterable buildings whose camera starts inside the footprint
 *     (`place_bookstore`, `place_pawnshop`, `place_hanok_modest`, `place_hanok_intellectual`),
 *     the active building OBB becomes an interior wall containment boundary so the visitor can
 *     walk freely inside without clipping through interior walls.
 *   - For `place_danseongsa`, interior exploration allows walking cleanly between the lobby
 *     threshold and auditorium while keeping the visitor inside the outer perimeter walls.
 *   - Open-air `place_night_market` and exterior-threshold buildings remain solid obstacles.
 */

import {
  WORLD_BUILDING_ASSETS,
  type WorldModelAsset,
} from "./world-scene-catalog.ts";

export interface BuildingObb2D {
  id: string;
  centerX: number;
  centerZ: number;
  cos: number;
  sin: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  /** True when the active building's interior camera starts inside this box and should be contained inside it. */
  containWhenActive: boolean;
  /** Optional expanded interior containment box (e.g. Danseongsa foyer + auditorium). */
  activeInteriorBox?: readonly [number, number, number, number];
}

/** Exact [minX, maxX, minZ, maxZ] local Three.js collider footprints from `web/public/models/*.v1.glb`. */
export const BUILDING_LOCAL_COLLIDER_BOUNDS: Readonly<
  Record<string, readonly [number, number, number, number]>
> = {
  place_bookstore: [-3.4, 3.4, -3.4, 3.4],
  place_danseongsa: [-10.8, 10.8, -6.9, 9.3],
  place_seolleongtang: [-3.86, 3.86, -4.26, 4.26],
  place_seonsuljip: [-3.26, 3.26, -3.66, 3.66],
  place_night_market: [-16, 16, -1.4, 1.4],
  place_pawnshop: [-3.9, 3.9, -6.1, 1.1],
  place_hanok_modest: [-5.45, 5.55, -4.9, 4.7],
  place_hanok_intellectual: [-8.5, 8.5, -7, 7.4],
  place_myeongwolgwan: [-8.5, 8.5, -8.5, 8.5],
  place_yeolbinru: [-11, 11, -5.25, 5.25],
  place_gugilgwan: [-11, 11, -7.5, 7.5],
  place_geumseongjong_shop: [-9.25, 9.25, -3.8, 3.8],
  place_police_box_se: [-5.5, 5.5, -3.8, 3.8],
  place_police_box_nw: [-8, 8, -6, 6],
  place_seongdang_clinic: [-11, 11, -6, 6],
  place_oseong_auto: [-8, 8, -4.75, 4.75],
  place_gyeonggang_auto: [-9, 9, -4.75, 4.75],
  place_gyeong_auto_15: [-8.5, 8.5, -4.75, 4.75],
  place_jinheung_shop: [-9, 9, -6, 6],
  place_lumber_shop: [-11, 11, -7, 7],
  place_unnamed_shop_02: [-8, 8, -5.75, 5.75],
  place_unnamed_shop_03: [-9.5, 9.5, -5.75, 5.75],
  place_unnamed_shop_17: [-11, 11, -6, 6],
  place_unnamed_shop_21: [-14, 14, -7.5, 7.5],
  place_unnamed_shop_28: [-11, 11, -7, 7],
  place_boksu_dye: [-4.75, 4.75, -5.25, 5.25],
  place_hanseong_tailor: [-9, 9, -6, 6],
  place_jeongok_goods: [-5, 5, -5.25, 5.25],
  place_jisin_shoes: [-10, 10, -6, 6],
  place_samsan_shoes: [-12, 12, -6, 6],
  place_yusin_goods: [-10, 10, -6, 6],
  place_dongyang_dyeing: [-19, 19, -13, 13],
  place_gwangmunsa_print: [-7.25, 7.25, -6.25, 6.25],
  place_gyeongseong_soap: [-7.25, 7.25, -9.5, 9.5],
  place_heungmundang_print: [-11, 11, -5.25, 5.25],
  place_jongno_credit_union: [-9, 9, -4.75, 4.75],
  place_jungang_print: [-19, 19, -10, 10],
};

const ENCLOSED_INTERIOR_IDS = new Set([
  "place_bookstore",
  "place_danseongsa",
  "place_pawnshop",
  "place_hanok_modest",
  "place_hanok_intellectual",
]);

function buildObbForAsset(asset: WorldModelAsset): BuildingObb2D | null {
  const bounds = BUILDING_LOCAL_COLLIDER_BOUNDS[asset.id];
  if (!bounds) return null;
  const rad = (asset.rotationYDeg * Math.PI) / 180;
  return {
    id: asset.id,
    centerX: asset.position[0],
    centerZ: asset.position[2],
    cos: Math.cos(rad),
    sin: Math.sin(rad),
    minX: bounds[0],
    maxX: bounds[1],
    minZ: bounds[2],
    maxZ: bounds[3],
    containWhenActive: ENCLOSED_INTERIOR_IDS.has(asset.id),
    ...(asset.id === "place_danseongsa"
      ? { activeInteriorBox: [-10.8, 10.8, -6.9, 16.5] as const }
      : {}),
  };
}

/** Static fenced vacant-lot colliders embedded inside `world_bg_nw` and `world_bg_sw`. */
const EXTRA_ZONE_COLLIDERS: readonly BuildingObb2D[] = [
  {
    id: "zone_empty_donuidong",
    centerX: -85,
    centerZ: -135.5,
    cos: 1,
    sin: 0,
    minX: -19.5,
    maxX: 19.5,
    minZ: -14.2,
    maxZ: 14.2,
    containWhenActive: false,
  },
  {
    id: "zone_empty_gwansudong_temple",
    centerX: -82,
    centerZ: 140.5,
    cos: 1,
    sin: 0,
    minX: -16.6,
    maxX: 16.6,
    minZ: -9.2,
    maxZ: 9.2,
    containWhenActive: false,
  },
];

export const WORLD_BUILDING_COLLIDERS: readonly BuildingObb2D[] = [
  ...WORLD_BUILDING_ASSETS.map(buildObbForAsset).filter(
    (obb): obb is BuildingObb2D => obb !== null,
  ),
  ...EXTRA_ZONE_COLLIDERS,
];

function worldToLocalXZ(
  obb: BuildingObb2D,
  wx: number,
  wz: number,
): [number, number] {
  const dx = wx - obb.centerX;
  const dz = wz - obb.centerZ;
  // Inverse of localToWorldPoint:
  // wx = cx + lx*cos + lz*sin
  // wz = cz - lx*sin + lz*cos
  const lx = dx * obb.cos - dz * obb.sin;
  const lz = dx * obb.sin + dz * obb.cos;
  return [lx, lz];
}

function localToWorldXZ(
  obb: BuildingObb2D,
  lx: number,
  lz: number,
): [number, number] {
  const wx = obb.centerX + lx * obb.cos + lz * obb.sin;
  const wz = obb.centerZ - lx * obb.sin + lz * obb.cos;
  return [wx, wz];
}

export const DEFAULT_PLAYER_RADIUS_M = 0.55;
const INTERIOR_WALL_MARGIN_M = 0.45;

/**
 * Resolves a desired horizontal pedestrian position `(nextX, nextZ)` against all Jongno
 * building OBBs with smooth wall-sliding. Never lets the player walk through solid buildings.
 */
export function resolveJongnoBuildingCollision(
  nextX: number,
  nextZ: number,
  activePlaceId: string | null,
  playerRadiusM: number = DEFAULT_PLAYER_RADIUS_M,
): [number, number] {
  let x = nextX;
  let z = nextZ;

  // Iterate 3 times so corners where two adjacent buildings meet settle cleanly without jitter.
  for (let pass = 0; pass < 3; pass += 1) {
    let adjusted = false;

    for (const obb of WORLD_BUILDING_COLLIDERS) {
      if (activePlaceId && obb.id === activePlaceId && obb.containWhenActive) {
        // Keep the visitor smoothly inside the active enterable building's walls
        const box = obb.activeInteriorBox ?? [
          obb.minX,
          obb.maxX,
          obb.minZ,
          obb.maxZ,
        ];
        const [lx, lz] = worldToLocalXZ(obb, x, z);
        const minX = box[0] + INTERIOR_WALL_MARGIN_M;
        const maxX = box[1] - INTERIOR_WALL_MARGIN_M;
        const minZ = box[2] + INTERIOR_WALL_MARGIN_M;
        const maxZ = box[3] - INTERIOR_WALL_MARGIN_M;
        const clampedX = Math.max(minX, Math.min(maxX, lx));
        const clampedZ = Math.max(minZ, Math.min(maxZ, lz));
        if (clampedX !== lx || clampedZ !== lz) {
          [x, z] = localToWorldXZ(obb, clampedX, clampedZ);
          adjusted = true;
        }
        continue;
      }

      // Solid exterior obstacle: push out along the shortest penetration axis in building local space
      const [lx, lz] = worldToLocalXZ(obb, x, z);
      const minX = obb.minX - playerRadiusM;
      const maxX = obb.maxX + playerRadiusM;
      const minZ = obb.minZ - playerRadiusM;
      const maxZ = obb.maxZ + playerRadiusM;

      if (lx > minX && lx < maxX && lz > minZ && lz < maxZ) {
        const penLeft = lx - minX;
        const penRight = maxX - lx;
        const penFront = lz - minZ;
        const penBack = maxZ - lz;
        const minPen = Math.min(penLeft, penRight, penFront, penBack);

        let pushedX = lx;
        let pushedZ = lz;
        if (minPen === penLeft) {
          pushedX = minX;
        } else if (minPen === penRight) {
          pushedX = maxX;
        } else if (minPen === penFront) {
          pushedZ = minZ;
        } else {
          pushedZ = maxZ;
        }
        [x, z] = localToWorldXZ(obb, pushedX, pushedZ);
        adjusted = true;
      }
    }

    if (!adjusted) break;
  }

  return [x, z];
}

/** Returns true if world coordinate `(wx, wz)` is inside any solid building obstacle. */
export function isInsideSolidBuilding(
  wx: number,
  wz: number,
  activePlaceId: string | null = null,
  playerRadiusM: number = DEFAULT_PLAYER_RADIUS_M,
): boolean {
  for (const obb of WORLD_BUILDING_COLLIDERS) {
    if (activePlaceId && obb.id === activePlaceId && obb.containWhenActive) {
      continue;
    }
    const [lx, lz] = worldToLocalXZ(obb, wx, wz);
    if (
      lx > obb.minX - playerRadiusM &&
      lx < obb.maxX + playerRadiusM &&
      lz > obb.minZ - playerRadiusM &&
      lz < obb.maxZ + playerRadiusM
    ) {
      return true;
    }
  }
  return false;
}
