/**
 * 1926-10-01 Jongno (Danseongsa Intersection) 3D World Asset Catalog.
 * Derived directly from `world/models/*.v1.json`, GLB binary node headers, and `world/id_registry.json`.
 *
 * Coordinate convention:
 * - Blender: +X=East, +Y=North, +Z=Up, rot_deg = CCW around +Z
 * - Three.js (glTF +Y Up): +X=East, +Y=Up, +Z=South
 * - Position mapping: [center_m[0], 0, -center_m[1]]
 * - Rotation mapping: [0, (rot_deg * Math.PI) / 180, 0]
 */

import type { CutsceneManifestItem } from "../types/sidaegyeong.ts";
import { withAssetVersion } from "./world-asset-versions.ts";

export type Vec3Tuple = readonly [number, number, number];

export type WorldAssetTier = "terrain" | "background" | "tier_1" | "tier_2";

export type WorldAssetLoadStage = "first_view" | "deferred";

export type WorldZoneId = "jongno" | "ggc";

export interface WorldModelAsset {
  id: string;
  entity_id: string;
  label_ko: string;
  url: string;
  tier: WorldAssetTier;
  /** True for assets required before emitting `world:firstFrame` for Jongno entry. */
  coreRequired: boolean;
  /** Explicit progressive loading stage: first-view models load immediately; deferred models wait until first frame. */
  loadStage: WorldAssetLoadStage;
  /** Lower rank loads earlier within the same stage (before dynamic camera/quick-nav boosts). */
  priorityRank: number;
  /** Strictly honors GLB `extras.enterable` / `world/id_registry.json`; exterior-only buildings never force interior entry. */
  enterable: boolean;
  /** True for standalone landmark zone heroes (e.g. GGC plaza) that trigger interaction on click. */
  interactiveZone?: boolean;
  position: Vec3Tuple;
  rotationYDeg: number;
  spawnLocal?: Vec3Tuple | null;
  focusLocal?: Vec3Tuple | null;
  interiorCameraLocal?: Vec3Tuple;
  interiorTargetLocal?: Vec3Tuple;
  exteriorCameraLocal?: Vec3Tuple;
  exteriorTargetLocal?: Vec3Tuple;
}

type RawWorldModelAsset = Omit<WorldModelAsset, "loadStage" | "priorityRank">;

/**
 * First-view Stage 0 assets (~5.78 MB raw):
 * - Terrain + movement bounds (`world_terrain`)
 * - Front hero bookstore (`place_bookstore`) & required landmark (`place_danseongsa`)
 * - Mountain & Donhwamun horizon (`world_horizon`; GGC silhouette omitted from Jongno intersection sightline)
 * - Visible SE/NE background quadrants (`world_bg_se`, `world_bg_ne`)
 * - Visible & immediate roadside exteriors framing the street around the bookstore
 *   so there is no empty street or pop-in on entry.
 */
export const FIRST_VIEW_ASSET_ORDER: readonly string[] = [
  "world_terrain",
  "place_bookstore",
  "place_danseongsa",
  "world_horizon",
  "world_bg_se",
  "world_bg_ne",
  "place_dongyang_dyeing",
  "place_geumseongjong_shop",
  "place_unnamed_shop_03",
  "place_heungmundang_print",
  "place_jungang_print",
] as const;

export const FIRST_VIEW_ASSET_IDS: ReadonlySet<string> = new Set(
  FIRST_VIEW_ASSET_ORDER,
);

/**
 * Multi-MB off-camera exteriors (each ~3.1-4.2 MB; myeongwolgwan + gugilgwan + yeolbinru = ~10.4 MB)
 * are strictly deferred behind lightweight nearby street buildings unless the camera turns toward
 * them or the visitor clicks their quick-nav destination button.
 */
export const HEAVY_DEFERRED_ASSET_IDS: ReadonlySet<string> = new Set([
  "place_myeongwolgwan",
  "place_gugilgwan",
  "place_yeolbinru",
  "place_boksu_dye",
  "place_hanseong_tailor",
  "place_jeongok_goods",
  "place_jisin_shoes",
  "place_samsan_shoes",
  "place_yusin_goods",
]);

function decorateWorldAsset(raw: RawWorldModelAsset, idx: number): WorldModelAsset {
  const firstViewIdx = FIRST_VIEW_ASSET_ORDER.indexOf(raw.id);
  const isFirstView = firstViewIdx !== -1;
  let priorityRank: number;
  if (isFirstView) {
    priorityRank = firstViewIdx + 1;
  } else if (raw.tier === "background") {
    priorityRank = 20 + idx;
  } else if (HEAVY_DEFERRED_ASSET_IDS.has(raw.id)) {
    priorityRank = 80 + idx;
  } else if (raw.tier === "tier_2") {
    priorityRank = 30 + idx;
  } else {
    priorityRank = 50 + idx;
  }

  return {
    ...raw,
    url: withAssetVersion(raw.url),
    coreRequired: isFirstView,
    loadStage: isFirstView ? "first_view" : "deferred",
    priorityRank,
  };
}

export interface EmbeddedItemCatalogEntry {
  entity_id: string;
  placement_id: string;
  place_id: string;
  label_ko: string;
  localPosition: Vec3Tuple;
}

export const DRACO_DECODER_PATH = "/draco/";

/** Convert Blender [x, y] meters to Three.js [x, 0, -y] meters. */
export function blenderCenterToThree(center: readonly [number, number]): Vec3Tuple {
  return [center[0], 0, -center[1]];
}

/** Transform a local-space point on a building into Three.js world coordinates. */
export function localToWorldPoint(
  asset: Pick<WorldModelAsset, "position" | "rotationYDeg">,
  local: Vec3Tuple,
): Vec3Tuple {
  const rad = (asset.rotationYDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const wx = asset.position[0] + local[0] * cos + local[2] * sin;
  const wy = asset.position[1] + local[1];
  const wz = asset.position[2] - local[0] * sin + local[2] * cos;
  return [wx, wy, wz];
}

export interface CameraPreset {
  id: string;
  zone: WorldZoneId;
  label_ko: string;
  place_id: string | null;
  enterable: boolean;
  position: Vec3Tuple;
  target: Vec3Tuple;
  minDistance: number;
  maxDistance: number;
  /** Grounded pedestrian height clamp (prevents drone/aerial flight). */
  minCameraY: number;
  maxCameraY: number;
  /** Grounded polar angle limits (min >= ~70deg prevents overhead bird's-eye drone shot). */
  minPolarAngle: number;
  maxPolarAngle: number;
  minTargetY: number;
  maxTargetY: number;
}

/** Average 1926 standing adult eye level (adult actors are 1.54-1.73m tall; eyes sit at ~0.915 * height ~= 1.55m). */
export const FIRST_PERSON_EYE_HEIGHT_M = 1.55;

/** Shared pedestrian camera bounds locking outdoor eye height to human pedestrian level (1.55m) while allowing pitch look-up/down. */
export const GROUNDED_OUTDOOR_CAMERA_BOUNDS = {
  minCameraY: 1.5,
  maxCameraY: 1.6,
  minPolarAngle: 1.24,
  maxPolarAngle: Math.PI / 2 + 0.44,
  minTargetY: -4.0,
  maxTargetY: 28.0,
} as const;

export const GROUNDED_INDOOR_CAMERA_BOUNDS = {
  minCameraY: 1.48,
  maxCameraY: 1.92,
  minPolarAngle: 1.15,
  maxPolarAngle: Math.PI / 2 + 0.34,
  minTargetY: -2.0,
  maxTargetY: 8.0,
} as const;

export const GROUNDED_GGC_PLAZA_CAMERA_BOUNDS = {
  minCameraY: 1.5,
  maxCameraY: 1.6,
  minPolarAngle: 1.24,
  maxPolarAngle: Math.PI / 2 + 0.46,
  minTargetY: -2.0,
  maxTargetY: 32.0,
} as const;

/**
 * Base terrain & Tier 3 backgrounds (loaded at world origin [0, 0, 0];
 * GGC silhouette is omitted from the Jongno intersection world).
 */
const RAW_WORLD_BASE_ASSETS: readonly RawWorldModelAsset[] = [
  {
    id: "world_terrain",
    entity_id: "world_terrain",
    label_ko: "종로 · 단성사 네거리 300m 공용 지형",
    url: "/models/world_terrain.v1.glb",
    tier: "terrain",
    coreRequired: true,
    enterable: false,
    position: [0, 0, 0],
    rotationYDeg: 0,
    spawnLocal: [0, 0, 16],
    focusLocal: [0, 2, -4],
  },
  {
    id: "world_bg_se",
    entity_id: "world_bg_se",
    label_ko: "남동 분면 배경 (장사동·책방 주변)",
    url: "/models/world_bg_se.v1.glb",
    tier: "background",
    coreRequired: true,
    enterable: false,
    position: [0, 0, 0],
    rotationYDeg: 0,
  },
  {
    id: "world_bg_ne",
    entity_id: "world_bg_ne",
    label_ko: "북동 분면 배경 (단성사 주변)",
    url: "/models/world_bg_ne.v1.glb",
    tier: "background",
    coreRequired: true,
    enterable: false,
    position: [0, 0, 0],
    rotationYDeg: 0,
  },
  {
    id: "world_bg_nw",
    entity_id: "world_bg_nw",
    label_ko: "북서 분면 배경 (돈의동 한옥)",
    url: "/models/world_bg_nw.v1.glb",
    tier: "background",
    coreRequired: false,
    enterable: false,
    position: [0, 0, 0],
    rotationYDeg: 0,
  },
  {
    id: "world_bg_sw",
    entity_id: "world_bg_sw",
    label_ko: "남서 분면 배경 (관수동 일대)",
    url: "/models/world_bg_sw.v1.glb",
    tier: "background",
    coreRequired: false,
    enterable: false,
    position: [0, 0, 0],
    rotationYDeg: 0,
  },
  {
    id: "world_horizon",
    entity_id: "world_horizon",
    label_ko: "돈화문 · 360° 산능선 원경",
    url: "/models/world_horizon.v1.glb",
    tier: "background",
    coreRequired: true,
    enterable: false,
    position: [0, 0, 0],
    rotationYDeg: 0,
  },
];

/**
 * Tier 1 enterable hero places (8 buildings, `enterable: true`) +
 * Tier 2 exterior-only places (29 buildings, `enterable: false`; includes PR #45–46 Tier-2 additions).
 */
const RAW_WORLD_BUILDING_ASSETS: readonly RawWorldModelAsset[] = [
  // --- Tier 1 Enterable Hero Places ---
  {
    id: "place_bookstore",
    entity_id: "place_bookstore",
    label_ko: "책방 (대(태)□서림)",
    url: "/models/place_bookstore.v1.glb",
    tier: "tier_1",
    coreRequired: true,
    enterable: true,
    position: blenderCenterToThree([76.0, -15.4]),
    rotationYDeg: 3.0,
    spawnLocal: [0, 0.08, -2.85],
    focusLocal: [0, 1.75, -1.2],
    // Inside north entrance looking directly at the central display table & 『님의 침묵』 ([0.12, 0.91, -0.52])
    interiorCameraLocal: [-0.22, 1.56, -2.02],
    interiorTargetLocal: [0.08, 0.96, -0.52],
    exteriorCameraLocal: [-7.5, 3.6, -13.5],
    exteriorTargetLocal: [0, 2.2, 0],
  },
  {
    id: "place_danseongsa",
    entity_id: "place_danseongsa",
    label_ko: "단성사 (團成社)",
    url: "/models/place_danseongsa.v1.glb",
    tier: "tier_1",
    coreRequired: true,
    enterable: true,
    position: blenderCenterToThree([21.0, 57.5]),
    rotationYDeg: 4.0,
    spawnLocal: [0, 0.34, 8.2],
    focusLocal: [0, 4.2, 8.5],
    interiorCameraLocal: [0, 1.89, 14.5],
    interiorTargetLocal: [0, 2.8, 1.0],
    exteriorCameraLocal: [-6.0, 1.55, 22.0],
    exteriorTargetLocal: [0, 4.0, 4.0],
  },
  {
    id: "place_seolleongtang",
    entity_id: "place_seolleongtang",
    label_ko: "설렁탕집",
    url: "/models/place_seolleongtang.v1.glb",
    tier: "tier_1",
    coreRequired: false,
    enterable: true,
    position: blenderCenterToThree([-28.5, 45.0]),
    rotationYDeg: 13.0,
    spawnLocal: [5.8, 0, -0.6],
    focusLocal: [1.2, 1.15, 0.3],
    interiorCameraLocal: [4.2, 1.65, -0.45],
    interiorTargetLocal: [0.6, 1.05, 0.2],
    exteriorCameraLocal: [11.5, 3.4, 2.5],
    exteriorTargetLocal: [0, 1.8, 0],
  },
  {
    id: "place_seonsuljip",
    entity_id: "place_seonsuljip",
    label_ko: "선술집",
    url: "/models/place_seonsuljip.v1.glb",
    tier: "tier_1",
    coreRequired: false,
    enterable: true,
    position: blenderCenterToThree([-32.0, 60.5]),
    rotationYDeg: 13.0,
    spawnLocal: [5.2, 0, -1.1],
    focusLocal: [0.4, 1.15, -0.3],
    interiorCameraLocal: [3.9, 1.65, -0.85],
    interiorTargetLocal: [0.2, 1.05, -0.2],
    exteriorCameraLocal: [11.0, 3.2, 2.0],
    exteriorTargetLocal: [0, 1.8, 0],
  },
  {
    id: "place_night_market",
    entity_id: "place_night_market",
    label_ko: "종로 야시장 노점",
    url: "/models/place_night_market.v1.glb",
    tier: "tier_1",
    coreRequired: false,
    enterable: true,
    position: blenderCenterToThree([-46.0, -13.9]),
    rotationYDeg: 3.0,
    spawnLocal: [0, 0, 2.2],
    focusLocal: [0, 0.55, 0.2],
    interiorCameraLocal: [0, 1.85, 4.2],
    interiorTargetLocal: [0, 0.85, 0],
    exteriorCameraLocal: [0, 3.2, -9.0],
    exteriorTargetLocal: [0, 1.0, 0],
  },
  {
    id: "place_pawnshop",
    entity_id: "place_pawnshop",
    label_ko: "전당포",
    url: "/models/place_pawnshop.v1.glb",
    tier: "tier_1",
    coreRequired: false,
    enterable: true,
    position: blenderCenterToThree([-29.0, -43.5]),
    rotationYDeg: 3.0,
    spawnLocal: [0, 0, -7.6],
    focusLocal: [0, 1.45, -3.2],
    interiorCameraLocal: [0, 1.75, -5.8],
    interiorTargetLocal: [0, 1.35, -2.4],
    exteriorCameraLocal: [4.5, 3.5, -13.0],
    exteriorTargetLocal: [0, 1.8, 0],
  },
  {
    id: "place_hanok_modest",
    entity_id: "place_hanok_modest",
    label_ko: "서민 한옥 (돈의동)",
    url: "/models/place_hanok_modest.v1.glb",
    tier: "tier_1",
    coreRequired: false,
    enterable: true,
    position: blenderCenterToThree([-104.0, 76.5]),
    rotationYDeg: 6.0,
    spawnLocal: [6.3, 0, -0.15],
    focusLocal: [0, 1.5, -1.6],
    interiorCameraLocal: [4.8, 1.75, -0.2],
    interiorTargetLocal: [0, 1.35, -1.2],
    exteriorCameraLocal: [12.0, 3.8, 2.0],
    exteriorTargetLocal: [0, 1.6, 0],
  },
  {
    id: "place_hanok_intellectual",
    entity_id: "place_hanok_intellectual",
    label_ko: "지식인의 집 (한옥)",
    url: "/models/place_hanok_intellectual.v1.glb",
    tier: "tier_1",
    coreRequired: false,
    enterable: true,
    position: blenderCenterToThree([-84.0, 74.0]),
    rotationYDeg: 6.0,
    spawnLocal: [2, 0, 8.3],
    focusLocal: [5.8, 1.6, -4.6],
    interiorCameraLocal: [2.0, 1.9, 6.2],
    interiorTargetLocal: [3.2, 1.45, -2.0],
    exteriorCameraLocal: [5.0, 4.2, 15.0],
    exteriorTargetLocal: [0, 1.8, 0],
  },

  // --- Tier 2 Exterior-Only Buildings (`enterable: false`) ---
  {
    id: "place_myeongwolgwan",
    entity_id: "place_myeongwolgwan",
    label_ko: "명월관 본점 (외관)",
    url: "/models/place_myeongwolgwan.v1.glb",
    tier: "tier_2",
    coreRequired: false,
    enterable: false,
    position: blenderCenterToThree([-54.5, 41.5]),
    rotationYDeg: 3.0,
    focusLocal: [11.5, 2.6, 1.8],
    exteriorCameraLocal: [21.0, 4.2, 5.0],
    exteriorTargetLocal: [4.0, 2.4, 0.5],
  },
  {
    id: "place_yeolbinru",
    entity_id: "place_yeolbinru",
    label_ko: "열빈루 (외관)",
    url: "/models/place_yeolbinru.v1.glb",
    tier: "tier_2",
    coreRequired: false,
    enterable: false,
    position: blenderCenterToThree([-58.5, 93.8]),
    rotationYDeg: -12.0,
    focusLocal: [9.5, 3.8, 11.5],
    exteriorCameraLocal: [18.0, 5.0, 18.0],
    exteriorTargetLocal: [2.0, 3.2, 2.0],
  },
  {
    id: "place_gugilgwan",
    entity_id: "place_gugilgwan",
    label_ko: "국일관 (외관)",
    url: "/models/place_gugilgwan.v1.glb",
    tier: "tier_2",
    coreRequired: false,
    enterable: false,
    position: blenderCenterToThree([-85.0, -138.0]),
    rotationYDeg: 3.0,
    focusLocal: [3.2, 3.2, -13.5],
    exteriorCameraLocal: [6.0, 5.2, -23.0],
    exteriorTargetLocal: [0, 3.0, -3.0],
  },
  {
    id: "place_geumseongjong_shop",
    entity_id: "place_geumseongjong_shop",
    label_ko: "금성종 상점 (외관)",
    url: "/models/place_geumseongjong_shop.v1.glb",
    tier: "tier_2",
    coreRequired: false,
    enterable: false,
    position: blenderCenterToThree([35.5, -17.6]),
    rotationYDeg: 3.0,
    focusLocal: [0, 1.7, -5.2],
  },
  {
    id: "place_police_box_se",
    entity_id: "place_police_box_se",
    label_ko: "종로 남동 파출소 (외관)",
    url: "/models/place_police_box_se.v1.glb",
    tier: "tier_2",
    coreRequired: false,
    enterable: false,
    position: blenderCenterToThree([19.0, -18.5]),
    rotationYDeg: 3.0,
    focusLocal: [-3.2, 1.8, -4.6],
  },
  {
    id: "place_police_box_nw",
    entity_id: "place_police_box_nw",
    label_ko: "돈화문로 북서 파출소 (외관)",
    url: "/models/place_police_box_nw.v1.glb",
    tier: "tier_2",
    coreRequired: false,
    enterable: false,
    position: blenderCenterToThree([-56.0, 132.0]),
    rotationYDeg: 6.0,
    focusLocal: [8.8, 1.8, -2.5],
  },
  {
    id: "place_seongdang_clinic",
    entity_id: "place_seongdang_clinic",
    label_ko: "성당의원 (외관)",
    url: "/models/place_seongdang_clinic.v1.glb",
    tier: "tier_2",
    coreRequired: false,
    enterable: false,
    position: blenderCenterToThree([16.5, 105.0]),
    rotationYDeg: 13.8,
    focusLocal: [-12.4, 2.4, 0],
  },
  {
    id: "place_oseong_auto",
    entity_id: "place_oseong_auto",
    label_ko: "오성자동차부 (외관)",
    url: "/models/place_oseong_auto.v1.glb",
    tier: "tier_2",
    coreRequired: false,
    enterable: false,
    position: blenderCenterToThree([-62.0, 19.0]),
    rotationYDeg: 3.0,
    focusLocal: [0, 2, 6.35],
  },
  {
    id: "place_gyeonggang_auto",
    entity_id: "place_gyeonggang_auto",
    label_ko: "경강자동차부 (외관)",
    url: "/models/place_gyeonggang_auto.v1.glb",
    tier: "tier_2",
    coreRequired: false,
    enterable: false,
    position: blenderCenterToThree([-84.0, 17.8]),
    rotationYDeg: 3.0,
    focusLocal: [0, 2, 6.35],
  },
  {
    id: "place_gyeong_auto_15",
    entity_id: "place_gyeong_auto_15",
    label_ko: "경□자동차부 (외관)",
    url: "/models/place_gyeong_auto_15.v1.glb",
    tier: "tier_2",
    coreRequired: false,
    enterable: false,
    position: blenderCenterToThree([-130.0, 15.5]),
    rotationYDeg: 3.0,
    focusLocal: [0, 2, 6.35],
  },
  {
    id: "place_jinheung_shop",
    entity_id: "place_jinheung_shop",
    label_ko: "진흥상회 (외관)",
    url: "/models/place_jinheung_shop.v1.glb",
    tier: "tier_2",
    coreRequired: false,
    enterable: false,
    position: blenderCenterToThree([-97.0, -26.5]),
    rotationYDeg: 3.0,
    focusLocal: [0, 2, -7.6],
  },
  {
    id: "place_lumber_shop",
    entity_id: "place_lumber_shop",
    label_ko: "목재상 (외관)",
    url: "/models/place_lumber_shop.v1.glb",
    tier: "tier_2",
    coreRequired: false,
    enterable: false,
    position: blenderCenterToThree([36.5, -138.0]),
    rotationYDeg: 3.0,
    focusLocal: [-12.5, 2, 0],
  },
  {
    id: "place_unnamed_shop_02",
    entity_id: "place_unnamed_shop_02",
    label_ko: "종로 3정목 상점 #2 (외관)",
    url: "/models/place_unnamed_shop_02.v1.glb",
    tier: "tier_2",
    coreRequired: false,
    enterable: false,
    position: blenderCenterToThree([16.5, 24.5]),
    rotationYDeg: 3.0,
    focusLocal: [0, 2, 7.35],
  },
  {
    id: "place_unnamed_shop_03",
    entity_id: "place_unnamed_shop_03",
    label_ko: "종로 3정목 상점 #3 (외관)",
    url: "/models/place_unnamed_shop_03.v1.glb",
    tier: "tier_2",
    coreRequired: false,
    enterable: false,
    position: blenderCenterToThree([37.5, 25.5]),
    rotationYDeg: 3.0,
    focusLocal: [0, 2, 7.35],
  },
  {
    id: "place_unnamed_shop_17",
    entity_id: "place_unnamed_shop_17",
    label_ko: "돈화문로 상점 #17 (외관)",
    url: "/models/place_unnamed_shop_17.v1.glb",
    tier: "tier_2",
    coreRequired: false,
    enterable: false,
    position: blenderCenterToThree([-60.0, 109.5]),
    rotationYDeg: 6.0,
    focusLocal: [12.6, 2, 0],
  },
  {
    id: "place_unnamed_shop_21",
    entity_id: "place_unnamed_shop_21",
    label_ko: "남동 상점 #21 (외관)",
    url: "/models/place_unnamed_shop_21.v1.glb",
    tier: "tier_2",
    coreRequired: false,
    enterable: false,
    position: blenderCenterToThree([29.0, -40.0]),
    rotationYDeg: 3.0,
    focusLocal: [-15.6, 2, 0],
  },
  {
    id: "place_unnamed_shop_28",
    entity_id: "place_unnamed_shop_28",
    label_ko: "남서 상점 #28 (외관)",
    url: "/models/place_unnamed_shop_28.v1.glb",
    tier: "tier_2",
    coreRequired: false,
    enterable: false,
    position: blenderCenterToThree([-67.0, -44.0]),
    rotationYDeg: 3.0,
    focusLocal: [0, 2, -8.6],
  },
  // --- PR #45 Tier-2 Commercial Shops (`enterable: false`) ---
  {
    id: "place_boksu_dye",
    entity_id: "place_boksu_dye",
    label_ko: "복수염료점 (외관)",
    url: "/models/place_boksu_dye.v1.glb",
    tier: "tier_2",
    coreRequired: false,
    enterable: false,
    position: blenderCenterToThree([-34.0, 21.0]),
    rotationYDeg: 3.0,
    focusLocal: [0, 2.0, 7.0],
  },
  {
    id: "place_hanseong_tailor",
    entity_id: "place_hanseong_tailor",
    label_ko: "한성양복점 (외관)",
    url: "/models/place_hanseong_tailor.v1.glb",
    tier: "tier_2",
    coreRequired: false,
    enterable: false,
    position: blenderCenterToThree([-21.0, -22.5]),
    rotationYDeg: 3.0,
    focusLocal: [0, 2.2, -7.5],
  },
  {
    id: "place_jeongok_goods",
    entity_id: "place_jeongok_goods",
    label_ko: "정옥양품점 (외관)",
    url: "/models/place_jeongok_goods.v1.glb",
    tier: "tier_2",
    coreRequired: false,
    enterable: false,
    position: blenderCenterToThree([-23.5, 21.5]),
    rotationYDeg: 3.0,
    focusLocal: [0, 2.0, 7.0],
  },
  {
    id: "place_jisin_shoes",
    entity_id: "place_jisin_shoes",
    label_ko: "지신·화신양화점 (외관)",
    url: "/models/place_jisin_shoes.v1.glb",
    tier: "tier_2",
    coreRequired: false,
    enterable: false,
    position: blenderCenterToThree([-45.0, -23.5]),
    rotationYDeg: 3.0,
    focusLocal: [0, 2.2, -7.5],
  },
  {
    id: "place_samsan_shoes",
    entity_id: "place_samsan_shoes",
    label_ko: "삼산화점 (외관)",
    url: "/models/place_samsan_shoes.v1.glb",
    tier: "tier_2",
    coreRequired: false,
    enterable: false,
    position: blenderCenterToThree([17.0, 90.0]),
    rotationYDeg: 13.8,
    focusLocal: [-12.0, 2.2, 0],
  },
  {
    id: "place_yusin_goods",
    entity_id: "place_yusin_goods",
    label_ko: "양품유신상회 (외관)",
    url: "/models/place_yusin_goods.v1.glb",
    tier: "tier_2",
    coreRequired: false,
    enterable: false,
    position: blenderCenterToThree([-120.0, -27.5]),
    rotationYDeg: 3.0,
    focusLocal: [0, 2.4, -7.8],
  },
  // --- PR #46 Tier-2 Print, Industry & Finance Buildings (`enterable: false`) ---
  {
    id: "place_dongyang_dyeing",
    entity_id: "place_dongyang_dyeing",
    label_ko: "동양염직 주식회사 (외관)",
    url: "/models/place_dongyang_dyeing.v1.glb",
    tier: "tier_2",
    coreRequired: false,
    enterable: false,
    position: blenderCenterToThree([72.5, -48.0]),
    rotationYDeg: 3.0,
    focusLocal: [0, 3.0, -15.0],
  },
  {
    id: "place_gwangmunsa_print",
    entity_id: "place_gwangmunsa_print",
    label_ko: "광문사인쇄소 (외관)",
    url: "/models/place_gwangmunsa_print.v1.glb",
    tier: "tier_2",
    coreRequired: false,
    enterable: false,
    position: blenderCenterToThree([13.5, 131.0]),
    rotationYDeg: 13.8,
    focusLocal: [-10.0, 2.2, 0],
  },
  {
    id: "place_gyeongseong_soap",
    entity_id: "place_gyeongseong_soap",
    label_ko: "경성석감제조소 (외관)",
    url: "/models/place_gyeongseong_soap.v1.glb",
    tier: "tier_2",
    coreRequired: false,
    enterable: false,
    position: blenderCenterToThree([73.0, 56.5]),
    rotationYDeg: 3.0,
    focusLocal: [0, 2.4, 11.0],
  },
  {
    id: "place_heungmundang_print",
    entity_id: "place_heungmundang_print",
    label_ko: "흥문당인쇄소 (외관)",
    url: "/models/place_heungmundang_print.v1.glb",
    tier: "tier_2",
    coreRequired: false,
    enterable: false,
    position: blenderCenterToThree([106.0, 28.5]),
    rotationYDeg: 3.0,
    focusLocal: [0, 2.4, 7.5],
  },
  {
    id: "place_jongno_credit_union",
    entity_id: "place_jongno_credit_union",
    label_ko: "종로금융조합 (외관)",
    url: "/models/place_jongno_credit_union.v1.glb",
    tier: "tier_2",
    coreRequired: false,
    enterable: false,
    position: blenderCenterToThree([-109.0, 16.5]),
    rotationYDeg: 3.0,
    focusLocal: [0, 2.4, 6.8],
  },
  {
    id: "place_jungang_print",
    entity_id: "place_jungang_print",
    label_ko: "중앙인쇄소 (외관)",
    url: "/models/place_jungang_print.v1.glb",
    tier: "tier_2",
    coreRequired: false,
    enterable: false,
    position: blenderCenterToThree([72.5, -106.0]),
    rotationYDeg: 3.0,
    focusLocal: [0, 3.0, -13.0],
  },
];

export const WORLD_BASE_ASSETS: readonly WorldModelAsset[] =
  RAW_WORLD_BASE_ASSETS.map((raw, idx) => decorateWorldAsset(raw, idx));

export const WORLD_BUILDING_ASSETS: readonly WorldModelAsset[] =
  RAW_WORLD_BUILDING_ASSETS.map((raw, idx) => decorateWorldAsset(raw, idx));

export const ALL_WORLD_ASSETS: readonly WorldModelAsset[] = [
  ...WORLD_BASE_ASSETS,
  ...WORLD_BUILDING_ASSETS,
];

export const FIRST_VIEW_ASSETS: readonly WorldModelAsset[] = ALL_WORLD_ASSETS
  .filter((a) => a.loadStage === "first_view")
  .sort((a, b) => a.priorityRank - b.priorityRank);

export const DEFERRED_WORLD_ASSETS: readonly WorldModelAsset[] = ALL_WORLD_ASSETS
  .filter((a) => a.loadStage === "deferred")
  .sort((a, b) => a.priorityRank - b.priorityRank);

/**
 * Returns asset IDs near a target world point (including its quadrant background)
 * so quick-nav destination clicks hoist the target and immediate surroundings first.
 */
export function findNearbyAssetIds(
  worldPos: Vec3Tuple,
  radiusMeters = 55,
): string[] {
  const [tx, , tz] = worldPos;
  const quadrantBgId =
    tx >= 0
      ? tz >= 0
        ? "world_bg_se"
        : "world_bg_ne"
      : tz >= 0
        ? "world_bg_sw"
        : "world_bg_nw";

  const nearby: Array<{ id: string; dist: number }> = [
    { id: quadrantBgId, dist: 0 },
  ];
  for (const asset of WORLD_BUILDING_ASSETS) {
    const dist = Math.hypot(asset.position[0] - tx, asset.position[2] - tz);
    if (dist <= radiusMeters) {
      nearby.push({ id: asset.id, dist });
    }
  }
  nearby.sort((a, b) => a.dist - b.dist);
  return Array.from(new Set(nearby.map((n) => n.id)));
}

/**
 * 13 verified interactive item nodes embedded inside `place_bookstore.v1.glb`.
 * Note: Labels are display metadata only — historical cards/evidence are strictly fetched from Supabase API.
 */
export const BOOKSTORE_EMBEDDED_ITEMS: readonly EmbeddedItemCatalogEntry[] = [
  {
    entity_id: "item_book_nim",
    placement_id: "item_book_nim__i_01",
    place_id: "place_bookstore",
    label_ko: "한용운 시집 『님의 침묵』 (1926년)",
    localPosition: [0.12, 0.91, -0.52],
  },
  {
    entity_id: "item_book_jindallae",
    placement_id: "item_book_jindallae__i_01",
    place_id: "place_bookstore",
    label_ko: "김소월 『진달래꽃』 (1925년 12월)",
    localPosition: [-0.18, 0.91, -0.54],
  },
  {
    entity_id: "item_okrumong",
    placement_id: "item_okrumong__i_01",
    place_id: "place_bookstore",
    label_ko: "딱지본 『옥루몽』·『옥중화』",
    localPosition: [-0.42, 0.91, -0.72],
  },
  {
    entity_id: "item_gaebyeok_empty_slot",
    placement_id: "item_gaebyeok_empty_slot__i_01",
    place_id: "place_bookstore",
    label_ko: "『개벽』 진열대 빈자리 (1926.8 폐간)",
    localPosition: [3.0, 1.04, -1.38],
  },
  {
    entity_id: "item_sinyeoseong_mag",
    placement_id: "item_sinyeoseong_mag__i_01",
    place_id: "place_bookstore",
    label_ko: "『신여성』·『어린이』·『동광』 잡지",
    localPosition: [3.0, 1.04, -1.38],
  },
  {
    entity_id: "item_yorijebeop",
    placement_id: "item_yorijebeop__i_01",
    place_id: "place_bookstore",
    label_ko: "『조선무쌍신식요리제법』",
    localPosition: [2.99, 1.04, -0.2],
  },
  {
    entity_id: "item_dongailbo_issue",
    placement_id: "item_dongailbo_issue__i_01",
    place_id: "place_bookstore",
    label_ko: "『동아일보』·『조선일보』 1926-10-01 가판",
    localPosition: [1.68, 0.14, -2.38],
  },
  {
    entity_id: "item_book_seonjang_textbook",
    placement_id: "item_book_seonjang_textbook__i_01",
    place_id: "place_bookstore",
    label_ko: "5침 선장본 & 조선어독본 권4",
    localPosition: [-2.99, 1.04, -0.52],
  },
  {
    entity_id: "item_bookstore_sign",
    placement_id: "item_bookstore_sign__i_01",
    place_id: "place_bookstore",
    label_ko: "『林 書 □ 大』 가로 간판",
    localPosition: [0, 5.68, -3.38],
  },
  {
    entity_id: "item_bookstore_stand_bike",
    placement_id: "item_bookstore_stand_bike__i_01",
    place_id: "place_bookstore",
    label_ko: "『님의 침묵』 입간판 & 철제 자전거",
    localPosition: [1.92, 0, -3.92],
  },
  {
    entity_id: "item_bookstore_calendar",
    placement_id: "item_bookstore_calendar__i_01",
    place_id: "place_bookstore",
    label_ko: "1926 병인년 파란 월일표",
    localPosition: [1.75, 1.56, 3.2],
  },
  {
    entity_id: "item_bookstore_catalog",
    placement_id: "item_bookstore_catalog__i_01",
    place_id: "place_bookstore",
    label_ko: "신구서적목록 (갱지)",
    localPosition: [3.2, 1.48, 2.25],
  },
  {
    entity_id: "item_bookstore_counter",
    placement_id: "item_bookstore_counter__i_01",
    place_id: "place_bookstore",
    label_ko: "계산대 · 주판 · 장부",
    localPosition: [1.75, 0.14, 2.25],
  },
];

/** Verified Danseongsa embedded items extracted from `place_danseongsa.v1.glb`. */
export const DANSEONGSA_EMBEDDED_ITEMS: readonly EmbeddedItemCatalogEntry[] = [
  {
    entity_id: "item_arirang_flyer",
    placement_id: "item_arirang_flyer__i_01",
    place_id: "place_danseongsa",
    label_ko: "〈아리랑〉 개봉 선전지 · 전단",
    localPosition: [0.25, 0.015, 10.35],
  },
  {
    entity_id: "item_danseong_signboards",
    placement_id: "item_danseong_signboards__i_01",
    place_id: "place_danseongsa",
    label_ko: "단성사 현관 위 5칸 그림 간판 · 별 장식판",
    localPosition: [0.0, 4.55, 9.42],
  },
  {
    entity_id: "item_danseong_ticket_booth",
    placement_id: "item_danseong_ticket_booth__i_01",
    place_id: "place_danseongsa",
    label_ko: "현관 좌우 네모 매표 창구",
    localPosition: [-4.35, 0.34, 9.28],
  },
  {
    entity_id: "item_danseong_seating",
    placement_id: "item_danseong_seating__i_01",
    place_id: "place_danseongsa",
    label_ko: "1층 나무 의자열 · 2층 객석",
    localPosition: [0.0, 0.34, 1.5],
  },
];

export const ALL_EMBEDDED_ITEMS: readonly EmbeddedItemCatalogEntry[] = [
  ...BOOKSTORE_EMBEDDED_ITEMS,
  ...DANSEONGSA_EMBEDDED_ITEMS,
];

const ASSET_BY_ENTITY = new Map<string, WorldModelAsset>(
  ALL_WORLD_ASSETS.map((a) => [a.entity_id, a]),
);

const EMBEDDED_ITEM_BY_ENTITY = new Map<string, EmbeddedItemCatalogEntry>(
  ALL_EMBEDDED_ITEMS.map((i) => [i.entity_id, i]),
);

export function findWorldAssetByEntityId(
  entityId: string,
): WorldModelAsset | undefined {
  return ASSET_BY_ENTITY.get(entityId);
}

export function findEmbeddedItemLabel(entityId: string): string | undefined {
  return EMBEDDED_ITEM_BY_ENTITY.get(entityId)?.label_ko;
}

/** Build the camera preset for entering an `enterable: true` building or viewing an exterior-only building. */
export function buildBuildingCameraPreset(
  asset: WorldModelAsset,
  mode: "enter" | "exterior" = asset.enterable ? "enter" : "exterior",
): CameraPreset {
  const effectiveMode = asset.enterable ? mode : "exterior";

  if (effectiveMode === "enter") {
    const rawCamLocal: Vec3Tuple =
      asset.interiorCameraLocal ??
      (asset.spawnLocal
        ? [asset.spawnLocal[0], asset.spawnLocal[1] + FIRST_PERSON_EYE_HEIGHT_M, asset.spawnLocal[2]]
        : [0, FIRST_PERSON_EYE_HEIGHT_M, -2.2]);
    const floorOffsetY = asset.spawnLocal ? Math.max(0, asset.spawnLocal[1]) : 0;
    const eyeY = Math.min(
      GROUNDED_INDOOR_CAMERA_BOUNDS.maxCameraY,
      Math.max(GROUNDED_INDOOR_CAMERA_BOUNDS.minCameraY, floorOffsetY + FIRST_PERSON_EYE_HEIGHT_M),
    );
    const camLocal: Vec3Tuple = [rawCamLocal[0], eyeY, rawCamLocal[2]];
    const tgtLocal: Vec3Tuple = asset.interiorTargetLocal ?? asset.focusLocal ?? [0, 1.2, 0];
    return {
      id: `${asset.entity_id}:interior`,
      zone: "jongno",
      label_ko: asset.label_ko,
      place_id: asset.entity_id,
      enterable: true,
      position: localToWorldPoint(asset, camLocal),
      target: localToWorldPoint(asset, tgtLocal),
      minDistance: 0.45,
      maxDistance: 10,
      ...GROUNDED_INDOOR_CAMERA_BOUNDS,
    };
  }

  let extCamLocal: Vec3Tuple;
  if (asset.exteriorCameraLocal) {
    extCamLocal = [
      asset.exteriorCameraLocal[0],
      FIRST_PERSON_EYE_HEIGHT_M,
      asset.exteriorCameraLocal[2],
    ];
  } else if (asset.focusLocal) {
    const fx = asset.focusLocal[0];
    const fz = asset.focusLocal[2];
    const len = Math.hypot(fx, fz) || 1;
    extCamLocal = [(fx / len) * 16, FIRST_PERSON_EYE_HEIGHT_M, (fz / len) * 16];
  } else {
    extCamLocal = [0, FIRST_PERSON_EYE_HEIGHT_M, -16];
  }
  const extTgtLocal: Vec3Tuple = asset.exteriorTargetLocal ?? [0, 2.2, 0];
  return {
    id: `${asset.entity_id}:exterior`,
    zone: "jongno",
    label_ko: asset.label_ko,
    place_id: asset.entity_id,
    enterable: asset.enterable,
    position: localToWorldPoint(asset, extCamLocal),
    target: localToWorldPoint(asset, extTgtLocal),
    minDistance: 3,
    maxDistance: 34,
    ...GROUNDED_OUTDOOR_CAMERA_BOUNDS,
  };
}

/**
 * Base assets rendered while walking in Jongno (omits far-horizon GGC silhouette,
 * because GGC is reached directly via Historical Map fast-travel rather than shown in Jongno sightline).
 */
export const JONGNO_VISIBLE_BASE_ASSETS: readonly WorldModelAsset[] =
  WORLD_BASE_ASSETS.filter((a) => a.entity_id !== "zone_horizon_ggc");

/** Stage 0 first-view IDs actually mounted on Jongno entry (excludes unmounted far-horizon GGC LOD). */
export const JONGNO_FIRST_VIEW_ASSET_IDS: readonly string[] =
  FIRST_VIEW_ASSET_ORDER.filter((id) => id !== "zone_horizon_ggc_lod");

/**
 * Full 1:1 Hero Plaza GLB for Joseon Government-General Building (`zone_horizon_ggc.v1.glb`),
 * mounted cleanly at origin `[0, 0, 0]` when the user teleports via the historical map.
 */
export const ZONE_HORIZON_GGC_HERO_ASSET: WorldModelAsset = {
  id: "zone_horizon_ggc_hero",
  entity_id: "zone_horizon_ggc",
  label_ko: "조선총독부 앞 광장",
  url: withAssetVersion("/models/zone_horizon_ggc.v1.glb"),
  tier: "background",
  coreRequired: false,
  loadStage: "first_view",
  priorityRank: 1,
  enterable: false,
  interactiveZone: true,
  position: [0, 0, 0],
  rotationYDeg: 0,
  spawnLocal: [0, 0, 54.5],
  focusLocal: [0, 22, 26],
};

/**
 * Default Jongno Street arrival camera after landing mirror transition:
 * Stands on 1926 Jongno street (world_terrain.v1.glb + Tier-3 backgrounds visible)
 * facing `place_bookstore.v1.glb` across the tramway so the visitor immediately sees
 * the real street and bookstore and can enter with a single click.
 */
export const JONGNO_STREET_BOOKSTORE_PRESET: CameraPreset = {
  id: "jongno_street_bookstore",
  zone: "jongno",
  label_ko: "종로 3정목 · 책방 앞 거리",
  place_id: null,
  enterable: false,
  position: [67.0, FIRST_PERSON_EYE_HEIGHT_M, 0.5],
  target: [75.8, 1.85, 15.2],
  minDistance: 2.0,
  maxDistance: 30,
  ...GROUNDED_OUTDOOR_CAMERA_BOUNDS,
};

export const JONGNO_INTERSECTION_PRESET: CameraPreset = {
  id: "jongno_intersection",
  zone: "jongno",
  label_ko: "단성사 네거리 (종로 × 돈화문로)",
  place_id: null,
  enterable: false,
  position: [-11.5, FIRST_PERSON_EYE_HEIGHT_M, 18.25],
  target: [-10.8, 2.2, -22.0],
  minDistance: 2.5,
  maxDistance: 36,
  ...GROUNDED_OUTDOOR_CAMERA_BOUNDS,
};

export const PLACE_BOOKSTORE_ASSET = ASSET_BY_ENTITY.get("place_bookstore")!;
export const PLACE_DANSEONGSA_ASSET = ASSET_BY_ENTITY.get("place_danseongsa")!;

/** Street-level arrival preset directly in front of Danseongsa when selected on the historical map. */
export const DANSEONGSA_FRONT_PRESET: CameraPreset = {
  id: "danseongsa_front",
  zone: "jongno",
  label_ko: "단성사 앞 (종로 3가)",
  place_id: "place_danseongsa",
  enterable: false,
  position: localToWorldPoint(PLACE_DANSEONGSA_ASSET, [-4.5, FIRST_PERSON_EYE_HEIGHT_M, 20.5]),
  target: localToWorldPoint(PLACE_DANSEONGSA_ASSET, [0, 3.6, 4.0]),
  minDistance: 3.0,
  maxDistance: 32,
  ...GROUNDED_OUTDOOR_CAMERA_BOUNDS,
};

/** Plaza-level arrival preset directly in front of the 1:1 Joseon Government-General Building (`zone_horizon_ggc.v1.glb`). */
export const GGC_PLAZA_PRESET: CameraPreset = {
  id: "ggc_plaza_front",
  zone: "ggc",
  label_ko: "조선총독부 앞 (경복궁 앞 광장)",
  place_id: "zone_horizon_ggc",
  enterable: false,
  position: [0, FIRST_PERSON_EYE_HEIGHT_M, 54.5],
  target: [0, 14.5, 10.0],
  minDistance: 12.0,
  maxDistance: 58.0,
  ...GROUNDED_GGC_PLAZA_CAMERA_BOUNDS,
};

/** 3D position on the central facade of `zone_horizon_ggc.v1.glb` for the floating yellow cutscene play button. */
export const GGC_PLAY_BUTTON_POSITION: Vec3Tuple = [0, 14.5, 26.5];

/** Static bundled cutscene video path served directly from `web/public/videos/`. */
export const GGC_CUTSCENE_VIDEO_URL = "/videos/zone_horizon_ggc.v1.mp4";

/** Built-in cutscene item triggered from the floating play button on the Joseon Government-General building. */
export const LOCAL_GGC_CUTSCENE: CutsceneManifestItem = {
  cutscene_id: "media_cutscene_zone_horizon_ggc_v1",
  trigger_entity_id: "zone_horizon_ggc",
  title_ko: "그 터의 백 년 (경복궁 광화문 · 조선총독부 청사)",
  url: GGC_CUTSCENE_VIDEO_URL,
};

export interface HistoricalMapLandmark {
  id: WorldZoneId;
  entity_id: string;
  name_ko: string;
  location_ko: string;
  /** Exact normalized percentage coordinates on `/images/map_1927_sigado.webp` (1280x832). */
  mapXPercent: number;
  mapYPercent: number;
  cutoutImageUrl: string;
  cutoutWidthPercent: number;
}

/** Verified landmark positions on the cropped 1927 Gyeongseong city map (`H-TRNS-67483-785`). */
export const HISTORICAL_MAP_LANDMARKS: readonly HistoricalMapLandmark[] = [
  {
    id: "ggc",
    entity_id: "zone_horizon_ggc",
    name_ko: "조선총독부",
    location_ko: "조선총독부 앞 (경복궁 앞 광장)",
    mapXPercent: 27.84,
    mapYPercent: 38.79,
    cutoutImageUrl: "/images/landmark_ggc_cutout.webp",
    cutoutWidthPercent: 19.2,
  },
  {
    id: "jongno",
    entity_id: "place_danseongsa",
    name_ko: "단성사",
    location_ko: "단성사 앞 (종로 3가)",
    mapXPercent: 73.03,
    mapYPercent: 74.7,
    cutoutImageUrl: "/images/landmark_danseongsa_cutout.webp",
    cutoutWidthPercent: 14.1,
  },
];

/** Gwanghwamun intersection elbow connecting GGC -> Gwanghwamun-tong -> Jongno -> Danseongsa on the 1927 map. */
export const HISTORICAL_MAP_ROUTE_ELBOW = {
  xPercent: 27.84,
  yPercent: 77.06,
} as const;

export const PLACE_BOOKSTORE_INTERIOR_PRESET: CameraPreset =
  buildBuildingCameraPreset(PLACE_BOOKSTORE_ASSET, "enter");

/** Quick-nav waypoints for the Jongno street + enterable Tier 1 places + key Tier 2 exteriors. */
export const QUICK_NAV_PLACES: readonly WorldModelAsset[] = [
  ASSET_BY_ENTITY.get("place_bookstore")!,
  ASSET_BY_ENTITY.get("place_danseongsa")!,
  ASSET_BY_ENTITY.get("place_seolleongtang")!,
  ASSET_BY_ENTITY.get("place_seonsuljip")!,
  ASSET_BY_ENTITY.get("place_night_market")!,
  ASSET_BY_ENTITY.get("place_pawnshop")!,
  ASSET_BY_ENTITY.get("place_hanok_modest")!,
  ASSET_BY_ENTITY.get("place_hanok_intellectual")!,
  ASSET_BY_ENTITY.get("place_myeongwolgwan")!,
  ASSET_BY_ENTITY.get("place_yeolbinru")!,
  ASSET_BY_ENTITY.get("place_gugilgwan")!,
];
