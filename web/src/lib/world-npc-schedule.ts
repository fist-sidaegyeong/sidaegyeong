/**
 * 1926-10-01 Jongno Street Crowd & Danseongsa Audience NPC Catalog and Diurnal Schedule.
 *
 * Kept intentionally separate from `ALL_WORLD_ASSETS` in `world-scene-catalog.ts` so:
 * 1. Stage 0 (`first_view`) loading and all 43 building/terrain catalog invariants stay untouched.
 * 2. Actor GLBs load progressively in the `deferred` queue via `getWorldGlbLoadManager()`.
 *
 * Historical constraints enforced by unit tests (`world-npc-schedule.test.ts`):
 * - `actor_06_jige_carrier` and `actor_07_rickshaw_puller` never sit inside indoor seats.
 * - `actor_10_modern_woman` (`entity_id: "actor_modern_woman"`) appears at most once per phase.
 * - `actor_13_police_officer` occupies Danseongsa 1F East police inspection seat (`item_danseong_police_seat`).
 */

import type { DiurnalPhase } from "../types/sidaegyeong.ts";
import { withAssetVersion } from "./world-asset-versions.ts";
import {
  WORLD_BUILDING_ASSETS,
  localToWorldPoint,
  type Vec3Tuple,
  type WorldModelAsset,
} from "./world-scene-catalog.ts";

export type NpcActorId =
  | "actor_01_elderly_gat"
  | "actor_02_fedora_durumagi"
  | "actor_03_dark_durumagi"
  | "actor_04_suit_man"
  | "actor_05_topknot_laborer"
  | "actor_06_jige_carrier"
  | "actor_07_rickshaw_puller"
  | "actor_08_hanbok_woman"
  | "actor_09_gisaeng"
  | "actor_10_modern_woman"
  | "actor_11_female_student"
  | "actor_12_male_student"
  | "actor_13_police_officer"
  | "actor_14_young_girl"
  | "actor_15_brassware_merchant"
  | "actor_16_yeot_peddler"
  | "actor_17_sundries_merchant"
  | "actor_18_fruit_snack_merchant"
  | "actor_19_book_merchant"
  | "actor_20_bookstore_reader";

export type NpcAnimationClip = "idle" | "walk" | "browse" | "sit";

export type NpcRouteId =
  | "jongno_south_sidewalk"
  | "jongno_north_sidewalk"
  | "donhwamun_east_sidewalk"
  | "donhwamun_west_sidewalk"
  | "danseongsa_intersection_north"
  | "danseongsa_intersection_south"
  | "danseongsa_crosswalk_east"
  | "danseongsa_crosswalk_west";

export interface WorldActorAsset {
  id: NpcActorId;
  entity_id:
    | "actor_korean_general"
    | "actor_modern_woman"
    | "actor_japanese_minority";
  label_ko: string;
  url: string;
  heightM: number;
  walkSpeedMps: number;
  allowIndoorSeat: boolean;
  priorityRank: number;
  evidenceGrade: "curated_or_estimated";
  sourceRefs: readonly string[];
}

export interface NpcWalkerSpec {
  id: string;
  actorId: NpcActorId;
  routeId: NpcRouteId;
  phases: readonly DiurnalPhase[];
  /** Starting progress along polyline in [0, 1). */
  initialProgress: number;
  /** Direction along polyline: 1 = forward, -1 = reverse. */
  direction: 1 | -1;
  /** Lateral offset perpendicular to sidewalk centerline (meters) to avoid overlapping walkers. */
  laneOffsetM: number;
  /** Optional multiplier on actor's default walkSpeedMps. */
  speedScale?: number;
  /** Animation phase offset in [0, 1). */
  animOffset: number;
}

export interface NpcSeatPedestalSpec {
  /** Total height from floor to seated actor base (meters). */
  heightM: number;
  widthM: number;
  depthM: number;
}

export interface NpcSpotSpec {
  id: string;
  actorId: NpcActorId;
  placeId: string;
  phases: readonly DiurnalPhase[];
  clip: "idle" | "browse";
  /** Local Three.js offset relative to `placeId` building origin. */
  localPosition: Vec3Tuple;
  /** Local Three.js Y rotation in radians (0 faces +Z, Math.PI faces -Z). */
  localRotationYRad: number;
  animOffset: number;
  /** Optional raised wooden dais + cushion underneath seated indoor merchants (e.g. behind a counter). */
  seatPedestal?: NpcSeatPedestalSpec;
  noteKo: string;
}

export interface NpcSeatSpec {
  id: string;
  actorId: NpcActorId;
  placeId: "place_danseongsa";
  seatZone: "auditorium_1f" | "balcony_2f" | "police_seat_1f";
  phases: readonly DiurnalPhase[];
  /** Local Three.js floor contact position relative to `place_danseongsa` origin. */
  localPosition: Vec3Tuple;
  /** Local Three.js Y rotation in radians (Math.PI faces screen -Z, -Math.PI/2 faces hall West). */
  localRotationYRad: number;
  animOffset: number;
}

export interface ResolvedNpcWalkerInstance {
  id: string;
  actorId: NpcActorId;
  waypoints: readonly Vec3Tuple[];
  initialProgress: number;
  direction: 1 | -1;
  speedMps: number;
  animOffset: number;
}

export interface ResolvedNpcSpotInstance {
  id: string;
  actorId: NpcActorId;
  placeId: string;
  clip: "idle" | "browse";
  position: Vec3Tuple;
  rotationYRad: number;
  animOffset: number;
  seatPedestal?: NpcSeatPedestalSpec;
}

export interface ResolvedNpcSeatInstance {
  id: string;
  actorId: NpcActorId;
  placeId: "place_danseongsa";
  seatZone: "auditorium_1f" | "balcony_2f" | "police_seat_1f";
  position: Vec3Tuple;
  rotationYRad: number;
  animOffset: number;
}

export const MODERN_WOMAN_MAX_PER_PHASE = 1;

const RAW_WORLD_ACTOR_ASSETS: readonly Omit<
  WorldActorAsset,
  "priorityRank" | "evidenceGrade"
>[] = [
  {
    id: "actor_01_elderly_gat",
    entity_id: "actor_korean_general",
    label_ko: "갓 쓴 노인",
    url: "/models/actor_01_elderly_gat.v1.glb",
    heightM: 1.66,
    walkSpeedMps: 0.82,
    allowIndoorSeat: true,
    sourceRefs: ["42529", "42324"],
  },
  {
    id: "actor_02_fedora_durumagi",
    entity_id: "actor_korean_general",
    label_ko: "중절모와 두루마기",
    url: "/models/actor_02_fedora_durumagi.v1.glb",
    heightM: 1.7,
    walkSpeedMps: 1.08,
    allowIndoorSeat: true,
    sourceRefs: ["42529", "42528"],
  },
  {
    id: "actor_03_dark_durumagi",
    entity_id: "actor_korean_general",
    label_ko: "검은 두루마기",
    url: "/models/actor_03_dark_durumagi.v1.glb",
    heightM: 1.71,
    walkSpeedMps: 1.15,
    allowIndoorSeat: true,
    sourceRefs: ["42529", "36496"],
  },
  {
    id: "actor_04_suit_man",
    entity_id: "actor_korean_general",
    label_ko: "양복",
    url: "/models/actor_04_suit_man.v1.glb",
    heightM: 1.72,
    walkSpeedMps: 1.18,
    allowIndoorSeat: true,
    sourceRefs: ["241061", "241059"],
  },
  {
    id: "actor_05_topknot_laborer",
    entity_id: "actor_korean_general",
    label_ko: "상투 튼 노동자",
    url: "/models/actor_05_topknot_laborer.v1.glb",
    heightM: 1.68,
    walkSpeedMps: 1.05,
    allowIndoorSeat: true,
    sourceRefs: ["42329", "41776"],
  },
  {
    id: "actor_06_jige_carrier",
    entity_id: "actor_korean_general",
    label_ko: "지게꾼",
    url: "/models/actor_06_jige_carrier.v1.glb",
    heightM: 1.68,
    walkSpeedMps: 0.9,
    allowIndoorSeat: false,
    sourceRefs: ["40609", "42387"],
  },
  {
    id: "actor_07_rickshaw_puller",
    entity_id: "actor_korean_general",
    label_ko: "인력거꾼",
    url: "/models/actor_07_rickshaw_puller.v1.glb",
    heightM: 1.69,
    walkSpeedMps: 1.25,
    allowIndoorSeat: false,
    sourceRefs: ["42373"],
  },
  {
    id: "actor_08_hanbok_woman",
    entity_id: "actor_korean_general",
    label_ko: "치마저고리 여성",
    url: "/models/actor_08_hanbok_woman.v1.glb",
    heightM: 1.56,
    walkSpeedMps: 0.96,
    allowIndoorSeat: true,
    sourceRefs: ["42347", "37307"],
  },
  {
    id: "actor_09_gisaeng",
    entity_id: "actor_korean_general",
    label_ko: "기생",
    url: "/models/actor_09_gisaeng.v1.glb",
    heightM: 1.57,
    walkSpeedMps: 0.92,
    allowIndoorSeat: true,
    sourceRefs: ["42990", "42715"],
  },
  {
    id: "actor_10_modern_woman",
    entity_id: "actor_modern_woman",
    label_ko: "양장 여성",
    url: "/models/actor_10_modern_woman.v1.glb",
    heightM: 1.58,
    walkSpeedMps: 1.05,
    allowIndoorSeat: true,
    sourceRefs: ["240998", "47090"],
  },
  {
    id: "actor_11_female_student",
    entity_id: "actor_korean_general",
    label_ko: "여학생",
    url: "/models/actor_11_female_student.v1.glb",
    heightM: 1.54,
    walkSpeedMps: 1.15,
    allowIndoorSeat: true,
    sourceRefs: ["43419", "43450"],
  },
  {
    id: "actor_12_male_student",
    entity_id: "actor_korean_general",
    label_ko: "남학생",
    url: "/models/actor_12_male_student.v1.glb",
    heightM: 1.66,
    walkSpeedMps: 1.32,
    allowIndoorSeat: true,
    sourceRefs: ["42528", "28999", "43450", "47775"],
  },
  {
    id: "actor_13_police_officer",
    entity_id: "actor_japanese_minority",
    label_ko: "순사",
    url: "/models/actor_13_police_officer.v1.glb",
    heightM: 1.73,
    walkSpeedMps: 1.1,
    allowIndoorSeat: true,
    sourceRefs: ["42854"],
  },
  {
    id: "actor_14_young_girl",
    entity_id: "actor_korean_general",
    label_ko: "여자아이",
    url: "/models/actor_14_young_girl.v1.glb",
    heightM: 1.16,
    walkSpeedMps: 1.1,
    allowIndoorSeat: true,
    sourceRefs: ["42331", "42781"],
  },
  {
    id: "actor_15_brassware_merchant",
    entity_id: "actor_korean_general",
    label_ko: "놋그릇 상인",
    url: "/models/actor_15_brassware_merchant.v1.glb",
    heightM: 0.98,
    walkSpeedMps: 0.85,
    allowIndoorSeat: false,
    sourceRefs: ["42529", "42324"],
  },
  {
    id: "actor_16_yeot_peddler",
    entity_id: "actor_korean_general",
    label_ko: "엿장수",
    url: "/models/actor_16_yeot_peddler.v1.glb",
    heightM: 1.68,
    walkSpeedMps: 0.98,
    allowIndoorSeat: false,
    sourceRefs: ["42329", "41776"],
  },
  {
    id: "actor_17_sundries_merchant",
    entity_id: "actor_korean_general",
    label_ko: "잡화 상인",
    url: "/models/actor_17_sundries_merchant.v1.glb",
    heightM: 0.96,
    walkSpeedMps: 0.9,
    allowIndoorSeat: false,
    sourceRefs: ["42329", "40609"],
  },
  {
    id: "actor_18_fruit_snack_merchant",
    entity_id: "actor_korean_general",
    label_ko: "과일 과자 상인",
    url: "/models/actor_18_fruit_snack_merchant.v1.glb",
    heightM: 0.9,
    walkSpeedMps: 0.88,
    allowIndoorSeat: false,
    sourceRefs: ["42347", "37307"],
  },
  {
    id: "actor_19_book_merchant",
    entity_id: "actor_korean_general",
    label_ko: "책 상인",
    url: "/models/actor_19_book_merchant.v1.glb",
    heightM: 0.96,
    walkSpeedMps: 0.92,
    allowIndoorSeat: true,
    sourceRefs: ["42529", "36496"],
  },
  {
    id: "actor_20_bookstore_reader",
    entity_id: "actor_korean_general",
    label_ko: "책방에서 책 읽는 사람",
    url: "/models/actor_20_bookstore_reader.v1.glb",
    heightM: 0.97,
    walkSpeedMps: 0.92,
    allowIndoorSeat: true,
    sourceRefs: ["42529", "42528"],
  },
];

export const WORLD_ACTOR_ASSETS: readonly WorldActorAsset[] =
  RAW_WORLD_ACTOR_ASSETS.map((raw, idx) => ({
    ...raw,
    url: withAssetVersion(raw.url),
    priorityRank: 62 + idx,
    evidenceGrade: "curated_or_estimated",
  }));

export const WORLD_ACTOR_ASSETS_BY_ID: Readonly<
  Record<NpcActorId, WorldActorAsset>
> = Object.fromEntries(
  WORLD_ACTOR_ASSETS.map((actor) => [actor.id, actor]),
) as Record<NpcActorId, WorldActorAsset>;

/**
 * Grounded sidewalk polylines in Three.js world coordinates (`[x, 0, z]`),
 * aligned with `world/layout/roads_water_1927.json` curb strips so walkers never clip buildings or tram rails.
 */
export const NPC_SIDEWALK_ROUTES: Readonly<
  Record<NpcRouteId, readonly Vec3Tuple[]>
> = {
  jongno_south_sidewalk: [
    [95.0, 0, 8.2],
    [76.0, 0, 9.2],
    [35.0, 0, 11.2],
    [15.0, 0, 12.2],
    [-18.0, 0, 13.6],
    [-27.0, 0, 9.6],
    [-65.0, 0, 9.6],
    [-72.0, 0, 15.6],
    [-105.0, 0, 18.0],
  ],
  jongno_north_sidewalk: [
    [85.0, 0, -18.8],
    [37.0, 0, -16.4],
    [16.0, 0, -15.3],
    [-23.0, 0, -13.1],
    [-62.0, 0, -11.1],
    [-95.0, 0, -9.4],
  ],
  donhwamun_east_sidewalk: [
    [5.8, 0, -16.0],
    [5.6, 0, -34.0],
    [7.0, 0, -45.0],
    [6.4, 0, -62.0],
    [0.5, 0, -74.0],
    [-4.5, 0, -92.0],
  ],
  donhwamun_west_sidewalk: [
    [-12.5, 0, -16.0],
    [-18.0, 0, -38.0],
    [-21.5, 0, -52.0],
    [-25.0, 0, -68.0],
    [-31.5, 0, -94.0],
  ],
  danseongsa_intersection_north: [
    [42.0, 0, -16.5],
    [24.0, 0, -15.6],
    [10.0, 0, -15.2],
    [-12.5, 0, -14.2],
    [-36.0, 0, -12.6],
  ],
  danseongsa_intersection_south: [
    [44.0, 0, 10.6],
    [20.0, 0, 11.9],
    [0.0, 0, 12.9],
    [-20.0, 0, 13.8],
    [-27.0, 0, 9.6],
    [-42.0, 0, 9.6],
  ],
  danseongsa_crosswalk_east: [
    [7.2, 0, 11.6],
    [6.8, 0, 0.0],
    [6.0, 0, -15.6],
    [5.6, 0, -34.0],
  ],
  danseongsa_crosswalk_west: [
    [-11.8, 0, 13.8],
    [-12.2, 0, 0.0],
    [-12.6, 0, -14.8],
    [-16.8, 0, -35.5],
  ],
};

/**
 * Walking pedestrians across Jongno South/North sidewalks and Donhwamun-ro East/West sidewalks.
 */
export const WORLD_NPC_WALKERS: readonly NpcWalkerSpec[] = [
  // Jongno South Sidewalk (Bookstore -> Geumseongjong -> Tailor -> Night Market)
  {
    id: "walk_js_fedora_01",
    actorId: "actor_02_fedora_durumagi",
    routeId: "jongno_south_sidewalk",
    phases: ["day", "evening"],
    initialProgress: 0.08,
    direction: 1,
    laneOffsetM: -0.65,
    animOffset: 0.12,
  },
  {
    id: "walk_js_hanbok_01",
    actorId: "actor_08_hanbok_woman",
    routeId: "jongno_south_sidewalk",
    phases: ["day", "evening"],
    initialProgress: 0.24,
    direction: -1,
    laneOffsetM: 0.65,
    animOffset: 0.41,
  },
  {
    id: "walk_js_jige_01",
    actorId: "actor_06_jige_carrier",
    routeId: "jongno_south_sidewalk",
    phases: ["day"],
    initialProgress: 0.43,
    direction: 1,
    laneOffsetM: -0.85,
    animOffset: 0.67,
  },
  {
    id: "walk_js_male_student_01",
    actorId: "actor_12_male_student",
    routeId: "jongno_south_sidewalk",
    phases: ["day"],
    initialProgress: 0.58,
    direction: -1,
    laneOffsetM: 0.55,
    animOffset: 0.23,
  },
  {
    id: "walk_js_elderly_01",
    actorId: "actor_01_elderly_gat",
    routeId: "jongno_south_sidewalk",
    phases: ["day", "evening"],
    initialProgress: 0.72,
    direction: 1,
    laneOffsetM: 0.75,
    animOffset: 0.84,
  },
  {
    id: "walk_js_suit_01",
    actorId: "actor_04_suit_man",
    routeId: "jongno_south_sidewalk",
    phases: ["day", "evening"],
    initialProgress: 0.87,
    direction: -1,
    laneOffsetM: -0.5,
    animOffset: 0.52,
  },
  {
    id: "walk_js_female_student_01",
    actorId: "actor_11_female_student",
    routeId: "jongno_south_sidewalk",
    phases: ["day"],
    initialProgress: 0.16,
    direction: 1,
    laneOffsetM: 0.45,
    animOffset: 0.31,
  },
  {
    id: "walk_js_yeot_peddler_01",
    actorId: "actor_16_yeot_peddler",
    routeId: "jongno_south_sidewalk",
    phases: ["day"],
    initialProgress: 0.36,
    direction: -1,
    laneOffsetM: -0.7,
    speedScale: 0.9,
    animOffset: 0.17,
  },

  // Jongno North Sidewalk (Unnamed shops -> Jeongok goods -> Boksu dye -> Auto shops)
  {
    id: "walk_jn_dark_durumagi_01",
    actorId: "actor_03_dark_durumagi",
    routeId: "jongno_north_sidewalk",
    phases: ["day", "evening"],
    initialProgress: 0.12,
    direction: 1,
    laneOffsetM: 0.6,
    animOffset: 0.19,
  },
  {
    id: "walk_jn_laborer_01",
    actorId: "actor_05_topknot_laborer",
    routeId: "jongno_north_sidewalk",
    phases: ["day"],
    initialProgress: 0.35,
    direction: -1,
    laneOffsetM: -0.65,
    animOffset: 0.73,
  },
  {
    id: "walk_jn_police_patrol_01",
    actorId: "actor_13_police_officer",
    routeId: "jongno_north_sidewalk",
    phases: ["day", "evening"],
    initialProgress: 0.55,
    direction: 1,
    laneOffsetM: 0.3,
    speedScale: 0.92,
    animOffset: 0.05,
  },
  {
    id: "walk_jn_hanbok_01",
    actorId: "actor_08_hanbok_woman",
    routeId: "jongno_north_sidewalk",
    phases: ["day", "evening"],
    initialProgress: 0.78,
    direction: -1,
    laneOffsetM: -0.55,
    animOffset: 0.61,
  },

  // Donhwamun-ro East Sidewalk (Intersection -> Danseongsa Plaza -> Samsan Shoes)
  {
    id: "walk_de_rickshaw_01",
    actorId: "actor_07_rickshaw_puller",
    routeId: "donhwamun_east_sidewalk",
    phases: ["day", "evening"],
    initialProgress: 0.14,
    direction: 1,
    laneOffsetM: -0.75,
    animOffset: 0.28,
  },
  {
    id: "walk_de_fedora_01",
    actorId: "actor_02_fedora_durumagi",
    routeId: "donhwamun_east_sidewalk",
    phases: ["day", "evening"],
    initialProgress: 0.44,
    direction: -1,
    laneOffsetM: 0.55,
    animOffset: 0.47,
  },
  {
    id: "walk_de_male_student_01",
    actorId: "actor_12_male_student",
    routeId: "donhwamun_east_sidewalk",
    phases: ["evening"],
    initialProgress: 0.66,
    direction: 1,
    laneOffsetM: 0.45,
    animOffset: 0.77,
  },
  {
    id: "walk_de_girl_01",
    actorId: "actor_14_young_girl",
    routeId: "donhwamun_east_sidewalk",
    phases: ["day"],
    initialProgress: 0.82,
    direction: -1,
    laneOffsetM: 0.65,
    animOffset: 0.39,
  },

  // Donhwamun-ro West Sidewalk (Seolleongtang -> Seonsuljip -> Myeongwolgwan -> Yeolbinru)
  {
    id: "walk_dw_suit_01",
    actorId: "actor_04_suit_man",
    routeId: "donhwamun_west_sidewalk",
    phases: ["evening"],
    initialProgress: 0.18,
    direction: 1,
    laneOffsetM: 0.5,
    animOffset: 0.55,
  },
  {
    id: "walk_dw_laborer_01",
    actorId: "actor_05_topknot_laborer",
    routeId: "donhwamun_west_sidewalk",
    phases: ["day", "evening"],
    initialProgress: 0.48,
    direction: -1,
    laneOffsetM: -0.6,
    animOffset: 0.88,
  },
  {
    id: "walk_dw_jige_01",
    actorId: "actor_06_jige_carrier",
    routeId: "donhwamun_west_sidewalk",
    phases: ["day"],
    initialProgress: 0.74,
    direction: 1,
    laneOffsetM: -0.7,
    animOffset: 0.14,
  },

  // Extra Daytime Donhwamun-ro Sidewalk Pedestrians (Danseongsa Intersection -> Donhwamun avenue)
  {
    id: "walk_de_day_hanbok_02",
    actorId: "actor_08_hanbok_woman",
    routeId: "donhwamun_east_sidewalk",
    phases: ["day"],
    initialProgress: 0.24,
    direction: 1,
    laneOffsetM: 0.7,
    animOffset: 0.16,
  },
  {
    id: "walk_de_day_dark_durumagi_02",
    actorId: "actor_03_dark_durumagi",
    routeId: "donhwamun_east_sidewalk",
    phases: ["day"],
    initialProgress: 0.62,
    direction: -1,
    laneOffsetM: -0.45,
    animOffset: 0.64,
  },
  {
    id: "walk_dw_day_fedora_02",
    actorId: "actor_02_fedora_durumagi",
    routeId: "donhwamun_west_sidewalk",
    phases: ["day"],
    initialProgress: 0.16,
    direction: 1,
    laneOffsetM: 0.65,
    animOffset: 0.33,
  },
  {
    id: "walk_dw_day_female_student_02",
    actorId: "actor_11_female_student",
    routeId: "donhwamun_west_sidewalk",
    phases: ["day"],
    initialProgress: 0.36,
    direction: -1,
    laneOffsetM: 0.35,
    animOffset: 0.79,
  },

  // Bustling Daytime Danseongsa Intersection — North Sidewalk (Jongno 3-ga x Donhwamun-ro)
  {
    id: "walk_di_north_day_01",
    actorId: "actor_02_fedora_durumagi",
    routeId: "danseongsa_intersection_north",
    phases: ["day"],
    initialProgress: 0.08,
    direction: 1,
    laneOffsetM: -0.55,
    animOffset: 0.11,
  },
  {
    id: "walk_di_north_day_02",
    actorId: "actor_08_hanbok_woman",
    routeId: "danseongsa_intersection_north",
    phases: ["day"],
    initialProgress: 0.24,
    direction: -1,
    laneOffsetM: 0.5,
    animOffset: 0.42,
  },
  {
    id: "walk_di_north_day_03",
    actorId: "actor_04_suit_man",
    routeId: "danseongsa_intersection_north",
    phases: ["day"],
    initialProgress: 0.41,
    direction: 1,
    laneOffsetM: 0.65,
    animOffset: 0.74,
  },
  {
    id: "walk_di_north_day_04",
    actorId: "actor_05_topknot_laborer",
    routeId: "danseongsa_intersection_north",
    phases: ["day"],
    initialProgress: 0.56,
    direction: -1,
    laneOffsetM: -0.7,
    animOffset: 0.29,
  },
  {
    id: "walk_di_north_day_05",
    actorId: "actor_12_male_student",
    routeId: "danseongsa_intersection_north",
    phases: ["day"],
    initialProgress: 0.73,
    direction: 1,
    laneOffsetM: -0.25,
    animOffset: 0.58,
  },
  {
    id: "walk_di_north_day_06",
    actorId: "actor_01_elderly_gat",
    routeId: "danseongsa_intersection_north",
    phases: ["day"],
    initialProgress: 0.89,
    direction: -1,
    laneOffsetM: 0.4,
    animOffset: 0.85,
  },

  // Bustling Daytime Danseongsa Intersection — South Sidewalk
  {
    id: "walk_di_south_day_01",
    actorId: "actor_03_dark_durumagi",
    routeId: "danseongsa_intersection_south",
    phases: ["day"],
    initialProgress: 0.1,
    direction: 1,
    laneOffsetM: 0.55,
    animOffset: 0.21,
  },
  {
    id: "walk_di_south_day_02",
    actorId: "actor_06_jige_carrier",
    routeId: "danseongsa_intersection_south",
    phases: ["day"],
    initialProgress: 0.27,
    direction: -1,
    laneOffsetM: -0.75,
    animOffset: 0.63,
  },
  {
    id: "walk_di_south_day_03",
    actorId: "actor_08_hanbok_woman",
    routeId: "danseongsa_intersection_south",
    phases: ["day"],
    initialProgress: 0.44,
    direction: 1,
    laneOffsetM: -0.3,
    animOffset: 0.09,
  },
  {
    id: "walk_di_south_day_04",
    actorId: "actor_11_female_student",
    routeId: "danseongsa_intersection_south",
    phases: ["day"],
    initialProgress: 0.61,
    direction: -1,
    laneOffsetM: 0.65,
    animOffset: 0.54,
  },
  {
    id: "walk_di_south_day_05",
    actorId: "actor_07_rickshaw_puller",
    routeId: "danseongsa_intersection_south",
    phases: ["day"],
    initialProgress: 0.76,
    direction: 1,
    laneOffsetM: -0.95,
    speedScale: 1.05,
    animOffset: 0.37,
  },
  {
    id: "walk_di_south_day_06",
    actorId: "actor_14_young_girl",
    routeId: "danseongsa_intersection_south",
    phases: ["day"],
    initialProgress: 0.46,
    direction: 1,
    laneOffsetM: 0.35,
    speedScale: 0.88,
    animOffset: 0.48,
  },

  // Bustling Daytime Danseongsa Intersection — North-South Crossings (East & West legs)
  {
    id: "walk_di_cross_east_day_01",
    actorId: "actor_02_fedora_durumagi",
    routeId: "danseongsa_crosswalk_east",
    phases: ["day"],
    initialProgress: 0.15,
    direction: 1,
    laneOffsetM: -0.6,
    animOffset: 0.14,
  },
  {
    id: "walk_di_cross_east_day_02",
    actorId: "actor_08_hanbok_woman",
    routeId: "danseongsa_crosswalk_east",
    phases: ["day"],
    initialProgress: 0.42,
    direction: -1,
    laneOffsetM: 0.75,
    animOffset: 0.51,
  },
  {
    id: "walk_di_cross_east_day_03",
    actorId: "actor_12_male_student",
    routeId: "danseongsa_crosswalk_east",
    phases: ["day"],
    initialProgress: 0.68,
    direction: 1,
    laneOffsetM: 0.25,
    animOffset: 0.83,
  },
  {
    id: "walk_di_cross_east_day_04",
    actorId: "actor_05_topknot_laborer",
    routeId: "danseongsa_crosswalk_east",
    phases: ["day"],
    initialProgress: 0.86,
    direction: -1,
    laneOffsetM: -0.85,
    animOffset: 0.26,
  },
  {
    id: "walk_di_cross_west_day_01",
    actorId: "actor_04_suit_man",
    routeId: "danseongsa_crosswalk_west",
    phases: ["day"],
    initialProgress: 0.18,
    direction: 1,
    laneOffsetM: 0.65,
    animOffset: 0.34,
  },
  {
    id: "walk_di_cross_west_day_02",
    actorId: "actor_01_elderly_gat",
    routeId: "danseongsa_crosswalk_west",
    phases: ["day"],
    initialProgress: 0.47,
    direction: -1,
    laneOffsetM: -0.55,
    animOffset: 0.69,
  },
  {
    id: "walk_di_cross_west_day_03",
    actorId: "actor_06_jige_carrier",
    routeId: "danseongsa_crosswalk_west",
    phases: ["day"],
    initialProgress: 0.72,
    direction: 1,
    laneOffsetM: -0.9,
    animOffset: 0.08,
  },
  {
    id: "walk_di_cross_west_day_04",
    actorId: "actor_08_hanbok_woman",
    routeId: "danseongsa_crosswalk_west",
    phases: ["day"],
    initialProgress: 0.88,
    direction: -1,
    laneOffsetM: 0.35,
    animOffset: 0.91,
  },
];

/**
 * Stationary storefront browsers, chatting patrons, guards, and evening plaza/night-market visitors.
 * All local coordinates are validated against building footprints in `world/models/*.v1.json`.
 */
export const WORLD_NPC_SPOTS: readonly NpcSpotSpec[] = [
  // Bookstore (place_bookstore: front faces -Z local; sidewalk z_local ~ -4.9)
  {
    id: "spot_bookstore_dark_durumagi",
    actorId: "actor_03_dark_durumagi",
    placeId: "place_bookstore",
    phases: ["day", "evening"],
    clip: "browse",
    localPosition: [-1.45, 0, -4.95],
    localRotationYRad: 0.15,
    animOffset: 0.1,
    noteKo: "책방 정면 유리창 진열 도서 구경",
  },
  {
    id: "spot_bookstore_female_student",
    actorId: "actor_11_female_student",
    placeId: "place_bookstore",
    phases: ["day"],
    clip: "browse",
    localPosition: [0.65, 0, -4.85],
    localRotationYRad: -0.18,
    animOffset: 0.45,
    noteKo: "책방 입구 신간·『님의 침묵』 입간판 구경",
  },
  {
    id: "spot_bookstore_male_student",
    actorId: "actor_12_male_student",
    placeId: "place_bookstore",
    phases: ["day", "evening"],
    clip: "idle",
    localPosition: [-2.65, 0, -5.15],
    localRotationYRad: 0.35,
    animOffset: 0.72,
    noteKo: "책방 앞 보도에서 서적 탐색",
  },
  // Bookstore Interior (floor y_local = 0.14):
  // - Book merchant seated behind counter (`item_bookstore_counter` desk top y=1.03, back z=2.57, rear wall z=3.20)
  //   on a 0.52m raised wooden pyeongsang + cushion so torso, open book, and head appear cleanly above the counter.
  // - Quiet reader seated on west side of interior floor.
  {
    id: "spot_bookstore_interior_book_merchant",
    actorId: "actor_19_book_merchant",
    placeId: "place_bookstore",
    phases: ["day", "evening"],
    clip: "browse",
    localPosition: [1.75, 0.66, 2.88],
    localRotationYRad: Math.PI,
    animOffset: 0.12,
    seatPedestal: {
      heightM: 0.52,
      widthM: 0.96,
      depthM: 0.58,
    },
    noteKo: "책방 실내 카운터 바로 뒤 높은 평상·방석 위 좌식 책 상인",
  },
  {
    id: "spot_bookstore_interior_reader",
    actorId: "actor_20_bookstore_reader",
    placeId: "place_bookstore",
    phases: ["day", "evening"],
    clip: "idle",
    localPosition: [-2.05, 0.14, 1.45],
    localRotationYRad: Math.PI * 0.72,
    animOffset: 0.37,
    noteKo: "책방 실내 서편에서 책 읽는 손님",
  },

  // Geumseongjong shop (front faces -Z local, focusLocal z=-5.2)
  {
    id: "spot_geumseongjong_elderly",
    actorId: "actor_01_elderly_gat",
    placeId: "place_geumseongjong_shop",
    phases: ["day"],
    clip: "browse",
    localPosition: [-1.1, 0, -5.55],
    localRotationYRad: 0.1,
    animOffset: 0.33,
    noteKo: "금성종 상점 진열대 구경",
  },

  // Police boxes (SE & NW)
  {
    id: "spot_police_box_se_guard",
    actorId: "actor_13_police_officer",
    placeId: "place_police_box_se",
    phases: ["day", "evening"],
    clip: "idle",
    localPosition: [-3.35, 0, -5.1],
    localRotationYRad: Math.PI * 0.85,
    animOffset: 0.0,
    noteKo: "종로 남동 파출소 정면 입초 근무",
  },
  {
    id: "spot_police_box_nw_guard",
    actorId: "actor_13_police_officer",
    placeId: "place_police_box_nw",
    phases: ["day", "evening"],
    clip: "idle",
    localPosition: [9.1, 0, -2.5],
    localRotationYRad: Math.PI / 2,
    animOffset: 0.5,
    noteKo: "돈화문로 북서 파출소 정면 입초 근무",
  },

  // Hanseong Tailor (front faces -Z local, focusLocal z=-7.5)
  {
    id: "spot_tailor_suit_man",
    actorId: "actor_04_suit_man",
    placeId: "place_hanseong_tailor",
    phases: ["day"],
    clip: "browse",
    localPosition: [-1.4, 0, -7.8],
    localRotationYRad: 0.12,
    animOffset: 0.22,
    noteKo: "한성양복점 쇼윈도 양복 구경",
  },
  {
    id: "spot_tailor_fedora",
    actorId: "actor_02_fedora_durumagi",
    placeId: "place_hanseong_tailor",
    phases: ["day", "evening"],
    clip: "browse",
    localPosition: [1.5, 0, -7.85],
    localRotationYRad: -0.15,
    animOffset: 0.64,
    noteKo: "한성양복점 앞 모자·외투 구경",
  },

  // Jeongok Goods (North side, front faces +Z local, focusLocal z=+7.0)
  // Rare 1926 modern woman (`<= 1` per phase): day at Jeongok Goods, evening at Danseongsa audience!
  {
    id: "spot_jeongok_modern_woman_day",
    actorId: "actor_10_modern_woman",
    placeId: "place_jeongok_goods",
    phases: ["day"],
    clip: "browse",
    localPosition: [-0.9, 0, 7.35],
    localRotationYRad: Math.PI + 0.1,
    animOffset: 0.18,
    noteKo: "정옥양품점 쇼윈도 구경 (1926 경성 희소 양장 여성, 주간 단독)",
  },

  // Boksu Dye (North side, front faces +Z local, focusLocal z=+7.0)
  {
    id: "spot_boksu_hanbok_woman",
    actorId: "actor_08_hanbok_woman",
    placeId: "place_boksu_dye",
    phases: ["day"],
    clip: "browse",
    localPosition: [0.8, 0, 7.35],
    localRotationYRad: Math.PI - 0.12,
    animOffset: 0.57,
    noteKo: "복수염료점 앞 염료·포목 구경",
  },

  // Jisin Shoes (South side, front faces -Z local, focusLocal z=-7.5)
  {
    id: "spot_jisin_shoes_woman",
    actorId: "actor_08_hanbok_woman",
    placeId: "place_jisin_shoes",
    phases: ["day"],
    clip: "browse",
    localPosition: [0.9, 0, -7.8],
    localRotationYRad: -0.1,
    animOffset: 0.42,
    noteKo: "지신·화신양화점 진열 신발 구경",
  },

  // Samsan Shoes (Donhwamun-ro East, front faces -X local, focusLocal x=-12.0)
  {
    id: "spot_samsan_shoes_woman_girl",
    actorId: "actor_08_hanbok_woman",
    placeId: "place_samsan_shoes",
    phases: ["day"],
    clip: "browse",
    localPosition: [-12.2, 0, -0.8],
    localRotationYRad: Math.PI / 2,
    animOffset: 0.29,
    noteKo: "삼산화점 앞 고무신·구두 구경",
  },
  {
    id: "spot_samsan_shoes_girl",
    actorId: "actor_14_young_girl",
    placeId: "place_samsan_shoes",
    phases: ["day"],
    clip: "idle",
    localPosition: [-12.3, 0, 0.45],
    localRotationYRad: Math.PI / 2 - 0.25,
    animOffset: 0.68,
    noteKo: "삼산화점 앞 어머니 곁 아이",
  },

  // Seolleongtang (front faces +X local, spawnLocal [5.8, 0, -0.6])
  {
    id: "spot_seolleongtang_laborer",
    actorId: "actor_05_topknot_laborer",
    placeId: "place_seolleongtang",
    phases: ["day", "evening"],
    clip: "idle",
    localPosition: [6.75, 0, 0.9],
    localRotationYRad: -Math.PI / 2 - 0.15,
    animOffset: 0.16,
    noteKo: "설렁탕집 입구 손님",
  },

  // Seonsuljip (front faces +X local, spawnLocal [5.2, 0, -1.1])
  {
    id: "spot_seonsuljip_elderly_evening",
    actorId: "actor_01_elderly_gat",
    placeId: "place_seonsuljip",
    phases: ["evening"],
    clip: "idle",
    localPosition: [6.2, 0, 0.65],
    localRotationYRad: -Math.PI / 2 + 0.2,
    animOffset: 0.38,
    noteKo: "저녁 선술집 앞 담소 손님",
  },
  {
    id: "spot_seonsuljip_fedora_evening",
    actorId: "actor_02_fedora_durumagi",
    placeId: "place_seonsuljip",
    phases: ["evening"],
    clip: "browse",
    localPosition: [6.35, 0, -1.65],
    localRotationYRad: -Math.PI / 2 - 0.15,
    animOffset: 0.79,
    noteKo: "저녁 선술집 입구 방문객",
  },

  // Pawnshop (front faces -Z local, spawnLocal [0, 0, -7.6])
  {
    id: "spot_pawnshop_elderly",
    actorId: "actor_01_elderly_gat",
    placeId: "place_pawnshop",
    phases: ["day"],
    clip: "idle",
    localPosition: [1.3, 0, -8.3],
    localRotationYRad: -0.2,
    animOffset: 0.51,
    noteKo: "전당포 앞 방문객",
  },

  // Lumber Shop (front faces -X local, focusLocal [-12.5, 2, 0])
  {
    id: "spot_lumber_jige",
    actorId: "actor_06_jige_carrier",
    placeId: "place_lumber_shop",
    phases: ["day"],
    clip: "idle",
    localPosition: [-12.9, 0, -1.5],
    localRotationYRad: Math.PI / 2,
    animOffset: 0.11,
    noteKo: "목재상 앞 지게꾼 짐 대기",
  },
  {
    id: "spot_lumber_laborer",
    actorId: "actor_05_topknot_laborer",
    placeId: "place_lumber_shop",
    phases: ["day"],
    clip: "browse",
    localPosition: [-12.8, 0, 1.4],
    localRotationYRad: Math.PI / 2 - 0.15,
    animOffset: 0.63,
    noteKo: "목재상 앞 목재 확인 노동자",
  },

  // Night Market (place_night_market: 5 mat-stall merchants matched to GLB nodes + evening shoppers!)
  {
    id: "spot_night_market_brassware_merchant",
    actorId: "actor_15_brassware_merchant",
    placeId: "place_night_market",
    phases: ["evening"],
    clip: "idle",
    localPosition: [-3.6, 0, -1.05],
    localRotationYRad: 0.05,
    animOffset: 0.08,
    noteKo: "종로 야시장 놋그릇 좌판(item_nightmarket_brassware) 놋그릇 상인",
  },
  {
    id: "spot_night_market_sundries_merchant",
    actorId: "actor_17_sundries_merchant",
    placeId: "place_night_market",
    phases: ["evening"],
    clip: "browse",
    localPosition: [-0.45, 0, -1.05],
    localRotationYRad: 0.08,
    animOffset: 0.31,
    noteKo: "종로 야시장 잡화 좌판(item_nightmarket_mat_stall) 잡화 상인",
  },
  {
    id: "spot_night_market_book_merchant",
    actorId: "actor_19_book_merchant",
    placeId: "place_night_market",
    phases: ["evening"],
    clip: "browse",
    localPosition: [3.6, 0, -1.05],
    localRotationYRad: -0.06,
    animOffset: 0.52,
    noteKo: "종로 야시장 서적 좌판(item_nightmarket_books_toys) 책 상인",
  },
  {
    id: "spot_night_market_yeot_peddler",
    actorId: "actor_16_yeot_peddler",
    placeId: "place_night_market",
    phases: ["evening"],
    clip: "browse",
    localPosition: [7.4, 0, 0.35],
    localRotationYRad: -0.35,
    animOffset: 0.19,
    noteKo: "종로 야시장 동편(item_street_yeot_vendor) 엿장수",
  },
  {
    id: "spot_night_market_fruit_merchant",
    actorId: "actor_18_fruit_snack_merchant",
    placeId: "place_night_market",
    phases: ["evening"],
    clip: "browse",
    localPosition: [-7.1, 0, -0.95],
    localRotationYRad: 0.12,
    animOffset: 0.67,
    noteKo: "종로 야시장 서편 과일·과자 좌판 상인",
  },
  {
    id: "spot_night_market_hanbok",
    actorId: "actor_08_hanbok_woman",
    placeId: "place_night_market",
    phases: ["evening"],
    clip: "browse",
    localPosition: [-2.1, 0, 2.25],
    localRotationYRad: Math.PI + 0.12,
    animOffset: 0.14,
    noteKo: "종로 야시장 노점 물건 구경",
  },
  {
    id: "spot_night_market_girl",
    actorId: "actor_14_young_girl",
    placeId: "place_night_market",
    phases: ["evening"],
    clip: "browse",
    localPosition: [-1.15, 0, 2.3],
    localRotationYRad: Math.PI - 0.1,
    animOffset: 0.44,
    noteKo: "야시장 노점 앞 여자아이",
  },
  {
    id: "spot_night_market_laborer",
    actorId: "actor_05_topknot_laborer",
    placeId: "place_night_market",
    phases: ["evening"],
    clip: "browse",
    localPosition: [2.0, 0, 2.15],
    localRotationYRad: Math.PI - 0.18,
    animOffset: 0.66,
    noteKo: "야시장 먹거리 노점 구경",
  },
  {
    id: "spot_night_market_fedora",
    actorId: "actor_02_fedora_durumagi",
    placeId: "place_night_market",
    phases: ["evening"],
    clip: "browse",
    localPosition: [4.8, 0, 2.3],
    localRotationYRad: Math.PI + 0.15,
    animOffset: 0.82,
    noteKo: "야시장 남쪽 좌판 구경",
  },
  {
    id: "spot_night_market_jige",
    actorId: "actor_06_jige_carrier",
    placeId: "place_night_market",
    phases: ["evening"],
    clip: "idle",
    localPosition: [-5.4, 0, 2.2],
    localRotationYRad: Math.PI - 0.35,
    animOffset: 0.25,
    noteKo: "야시장 가장자리 대기 지게꾼",
  },

  // Evening Dining Houses (Myeongwolgwan, Gugilgwan, Yeolbinru — gisaeng + suit + rickshaw)
  {
    id: "spot_myeongwolgwan_gisaeng",
    actorId: "actor_09_gisaeng",
    placeId: "place_myeongwolgwan",
    phases: ["evening"],
    clip: "idle",
    localPosition: [12.6, 0, 1.4],
    localRotationYRad: Math.PI / 2 - 0.2,
    animOffset: 0.21,
    noteKo: "저녁 명월관 본점 현관 앞 기생",
  },
  {
    id: "spot_myeongwolgwan_rickshaw",
    actorId: "actor_07_rickshaw_puller",
    placeId: "place_myeongwolgwan",
    phases: ["evening"],
    clip: "idle",
    localPosition: [14.3, 0, 3.3],
    localRotationYRad: -Math.PI / 2 + 0.25,
    animOffset: 0.58,
    noteKo: "명월관 앞 손님 대기 인력거꾼",
  },
  {
    id: "spot_gugilgwan_gisaeng",
    actorId: "actor_09_gisaeng",
    placeId: "place_gugilgwan",
    phases: ["evening"],
    clip: "idle",
    localPosition: [2.6, 0, -14.3],
    localRotationYRad: Math.PI + 0.15,
    animOffset: 0.49,
    noteKo: "저녁 국일관 입구 앞 기생",
  },
  {
    id: "spot_yeolbinru_suit",
    actorId: "actor_04_suit_man",
    placeId: "place_yeolbinru",
    phases: ["evening"],
    clip: "idle",
    localPosition: [10.6, 0, 11.9],
    localRotationYRad: -Math.PI * 0.75,
    animOffset: 0.34,
    noteKo: "저녁 열빈루 앞 연회 손님",
  },

  // Danseongsa Front Plaza (outside South entrance arch, z_local = 14.6..16.2 facing North -Z)
  {
    id: "spot_danseongsa_plaza_fedora",
    actorId: "actor_02_fedora_durumagi",
    placeId: "place_danseongsa",
    phases: ["day", "evening"],
    clip: "browse",
    localPosition: [-3.2, 0, 14.9],
    localRotationYRad: Math.PI + 0.18,
    animOffset: 0.15,
    noteKo: "단성사 앞 〈아리랑〉 입간판 구경",
  },
  {
    id: "spot_danseongsa_plaza_student_f",
    actorId: "actor_11_female_student",
    placeId: "place_danseongsa",
    phases: ["evening"],
    clip: "browse",
    localPosition: [2.4, 0, 14.8],
    localRotationYRad: Math.PI - 0.15,
    animOffset: 0.52,
    noteKo: "단성사 저녁 상영 매표소 앞 여학생",
  },
  {
    id: "spot_danseongsa_plaza_student_m",
    actorId: "actor_12_male_student",
    placeId: "place_danseongsa",
    phases: ["evening"],
    clip: "browse",
    localPosition: [3.6, 0, 15.1],
    localRotationYRad: Math.PI - 0.25,
    animOffset: 0.81,
    noteKo: "단성사 저녁 상영 대기 남학생",
  },
  {
    id: "spot_danseongsa_plaza_rickshaw",
    actorId: "actor_07_rickshaw_puller",
    placeId: "place_danseongsa",
    phases: ["evening"],
    clip: "idle",
    localPosition: [-6.8, 0, 16.0],
    localRotationYRad: Math.PI * 0.65,
    animOffset: 0.36,
    noteKo: "단성사 광장 서편 대기 인력거꾼",
  },
  {
    id: "spot_danseongsa_plaza_yeot_peddler",
    actorId: "actor_16_yeot_peddler",
    placeId: "place_danseongsa",
    phases: ["day", "evening"],
    clip: "browse",
    localPosition: [5.4, 0, 15.4],
    localRotationYRad: -Math.PI * 0.38,
    animOffset: 0.27,
    noteKo: "단성사 앞 광장 동편 엿장수 (주간·저녁 극장 앞 행상)",
  },

  // Extra Bustling Daytime Danseongsa Intersection & Front Plaza Crowd
  {
    id: "spot_di_day_unnamed02_fedora",
    actorId: "actor_02_fedora_durumagi",
    placeId: "place_unnamed_shop_02",
    phases: ["day"],
    clip: "idle",
    localPosition: [-3.2, 0, 8.2],
    localRotationYRad: 0.55,
    animOffset: 0.19,
    noteKo: "단성사 네거리 북동 모퉁이 담소 행인 (중절모)",
  },
  {
    id: "spot_di_day_unnamed02_dark",
    actorId: "actor_03_dark_durumagi",
    placeId: "place_unnamed_shop_02",
    phases: ["day"],
    clip: "browse",
    localPosition: [-1.85, 0, 8.55],
    localRotationYRad: -0.85,
    animOffset: 0.52,
    noteKo: "단성사 네거리 북동 모퉁이 담소 행인 (검은 두루마기)",
  },
  {
    id: "spot_di_day_unnamed02_hanbok",
    actorId: "actor_08_hanbok_woman",
    placeId: "place_unnamed_shop_02",
    phases: ["day"],
    clip: "browse",
    localPosition: [2.6, 0, 7.95],
    localRotationYRad: Math.PI - 0.12,
    animOffset: 0.77,
    noteKo: "단성사 네거리 북동 상점가 구경 여성",
  },
  {
    id: "spot_di_day_jeongok_elderly",
    actorId: "actor_01_elderly_gat",
    placeId: "place_jeongok_goods",
    phases: ["day"],
    clip: "idle",
    localPosition: [4.6, 0, 7.8],
    localRotationYRad: -0.4,
    animOffset: 0.31,
    noteKo: "단성사 네거리 북서 모퉁이 갓 쓴 노인",
  },
  {
    id: "spot_di_day_jeongok_laborer",
    actorId: "actor_05_topknot_laborer",
    placeId: "place_jeongok_goods",
    phases: ["day"],
    clip: "idle",
    localPosition: [6.1, 0, 8.25],
    localRotationYRad: 0.65,
    animOffset: 0.64,
    noteKo: "단성사 네거리 북서 모퉁이 상투 노동자",
  },
  {
    id: "spot_di_day_police_se_rickshaw",
    actorId: "actor_07_rickshaw_puller",
    placeId: "place_police_box_se",
    phases: ["day"],
    clip: "idle",
    localPosition: [-6.4, 0, -5.6],
    localRotationYRad: -Math.PI * 0.25,
    animOffset: 0.44,
    noteKo: "단성사 네거리 남동 모퉁이 손님 대기 인력거꾼",
  },
  {
    id: "spot_di_day_police_se_student_m",
    actorId: "actor_12_male_student",
    placeId: "place_police_box_se",
    phases: ["day"],
    clip: "browse",
    localPosition: [-1.1, 0, -5.75],
    localRotationYRad: Math.PI * 0.9,
    animOffset: 0.83,
    noteKo: "단성사 네거리 남동 모퉁이 남학생",
  },
  {
    id: "spot_di_day_tailor_hanbok",
    actorId: "actor_08_hanbok_woman",
    placeId: "place_hanseong_tailor",
    phases: ["day"],
    clip: "idle",
    localPosition: [5.2, 0, -7.25],
    localRotationYRad: -0.45,
    animOffset: 0.14,
    noteKo: "단성사 네거리 남서 모퉁이 치마저고리 여성",
  },
  {
    id: "spot_di_day_tailor_girl",
    actorId: "actor_14_young_girl",
    placeId: "place_hanseong_tailor",
    phases: ["day"],
    clip: "idle",
    localPosition: [6.05, 0, -7.1],
    localRotationYRad: -0.95,
    animOffset: 0.59,
    noteKo: "단성사 네거리 남서 모퉁이 여자아이",
  },
  {
    id: "spot_di_day_seolleongtang_suit",
    actorId: "actor_04_suit_man",
    placeId: "place_seolleongtang",
    phases: ["day"],
    clip: "idle",
    localPosition: [7.2, 0, -2.3],
    localRotationYRad: -Math.PI / 2 + 0.25,
    animOffset: 0.41,
    noteKo: "돈화문로 서편 설렁탕집 앞 양복 신사",
  },
  {
    id: "spot_di_day_danseongsa_student_f",
    actorId: "actor_11_female_student",
    placeId: "place_danseongsa",
    phases: ["day"],
    clip: "browse",
    localPosition: [1.8, 0, 15.1],
    localRotationYRad: Math.PI - 0.15,
    animOffset: 0.28,
    noteKo: "단성사 앞 〈아리랑〉 개봉 포스터 구경 여학생",
  },
  {
    id: "spot_di_day_danseongsa_student_m",
    actorId: "actor_12_male_student",
    placeId: "place_danseongsa",
    phases: ["day"],
    clip: "browse",
    localPosition: [3.1, 0, 15.4],
    localRotationYRad: Math.PI - 0.28,
    animOffset: 0.67,
    noteKo: "단성사 앞 〈아리랑〉 개봉 포스터 구경 남학생",
  },
  {
    id: "spot_di_day_danseongsa_hanbok",
    actorId: "actor_08_hanbok_woman",
    placeId: "place_danseongsa",
    phases: ["day"],
    clip: "idle",
    localPosition: [-1.1, 0, 15.6],
    localRotationYRad: Math.PI + 0.12,
    animOffset: 0.09,
    noteKo: "단성사 정문 앞마당 낮 방문객",
  },
  {
    id: "spot_di_day_danseongsa_jige",
    actorId: "actor_06_jige_carrier",
    placeId: "place_danseongsa",
    phases: ["day"],
    clip: "idle",
    localPosition: [-6.4, 0, 16.3],
    localRotationYRad: Math.PI * 0.62,
    animOffset: 0.88,
    noteKo: "단성사 광장 서편 낮 휴식 지게꾼",
  },
];

/**
 * Seated NPCs inside Danseongsa (`place_danseongsa`):
 * - 1F Auditorium Benches: floor y_local = 0.34, rows z_local = -1.7 + row * 0.86 (row 0..8), facing screen (-Z => rotY = Math.PI)
 * - 1F East Police Inspection Seat (`item_danseong_police_seat`): dais y_local = 0.86, [9.32, 0.86, 4.6], facing West (-Math.PI / 2)
 * - 2F Balcony Benches (`place_danseongsa__balcony_seats`): y_local = 3.74 + row * 0.22, z_local = 2.95 + row * 0.85 (row 0..3), facing -Z
 *
 * Notice: `actor_06_jige_carrier` and `actor_07_rickshaw_puller` are strictly excluded.
 */
export const WORLD_NPC_SEATS: readonly NpcSeatSpec[] = [
  // 1F East Police Inspection Seat (always staffed day & evening)
  {
    id: "seat_danseongsa_police_dais",
    actorId: "actor_13_police_officer",
    placeId: "place_danseongsa",
    seatZone: "police_seat_1f",
    phases: ["day", "evening"],
    localPosition: [9.32, 0.86, 4.6],
    localRotationYRad: -Math.PI / 2,
    animOffset: 0.0,
  },

  // 1F Auditorium Benches — Daytime sparse audience (also present in evening)
  {
    id: "seat_danseongsa_1f_r1_l1",
    actorId: "actor_02_fedora_durumagi",
    placeId: "place_danseongsa",
    seatZone: "auditorium_1f",
    phases: ["day", "evening"],
    localPosition: [-4.6, 0.34, -0.84],
    localRotationYRad: Math.PI,
    animOffset: 0.12,
  },
  {
    id: "seat_danseongsa_1f_r2_r1",
    actorId: "actor_03_dark_durumagi",
    placeId: "place_danseongsa",
    seatZone: "auditorium_1f",
    phases: ["day", "evening"],
    localPosition: [3.2, 0.34, 0.02],
    localRotationYRad: Math.PI,
    animOffset: 0.31,
  },
  {
    id: "seat_danseongsa_1f_r3_l2",
    actorId: "actor_01_elderly_gat",
    placeId: "place_danseongsa",
    seatZone: "auditorium_1f",
    phases: ["day", "evening"],
    localPosition: [-2.4, 0.34, 0.88],
    localRotationYRad: Math.PI,
    animOffset: 0.56,
  },
  {
    id: "seat_danseongsa_1f_r4_r2",
    actorId: "actor_08_hanbok_woman",
    placeId: "place_danseongsa",
    seatZone: "auditorium_1f",
    phases: ["day", "evening"],
    localPosition: [5.0, 0.34, 1.74],
    localRotationYRad: Math.PI,
    animOffset: 0.74,
  },
  {
    id: "seat_danseongsa_1f_r5_l1",
    actorId: "actor_12_male_student",
    placeId: "place_danseongsa",
    seatZone: "auditorium_1f",
    phases: ["day", "evening"],
    localPosition: [-5.8, 0.34, 2.6],
    localRotationYRad: Math.PI,
    animOffset: 0.21,
  },

  // 1F Auditorium Benches — Evening packed 〈Arirang〉 premiere crowd
  {
    id: "seat_danseongsa_1f_r0_l1",
    actorId: "actor_11_female_student",
    placeId: "place_danseongsa",
    seatZone: "auditorium_1f",
    phases: ["evening"],
    localPosition: [-3.4, 0.34, -1.7],
    localRotationYRad: Math.PI,
    animOffset: 0.42,
  },
  {
    id: "seat_danseongsa_1f_r0_r1",
    actorId: "actor_05_topknot_laborer",
    placeId: "place_danseongsa",
    seatZone: "auditorium_1f",
    phases: ["evening"],
    localPosition: [2.5, 0.34, -1.7],
    localRotationYRad: Math.PI,
    animOffset: 0.63,
  },
  {
    id: "seat_danseongsa_1f_r1_r2",
    actorId: "actor_04_suit_man",
    placeId: "place_danseongsa",
    seatZone: "auditorium_1f",
    phases: ["evening"],
    localPosition: [5.4, 0.34, -0.84],
    localRotationYRad: Math.PI,
    animOffset: 0.85,
  },
  {
    id: "seat_danseongsa_1f_r2_l2",
    actorId: "actor_08_hanbok_woman",
    placeId: "place_danseongsa",
    seatZone: "auditorium_1f",
    phases: ["evening"],
    localPosition: [-6.1, 0.34, 0.02],
    localRotationYRad: Math.PI,
    animOffset: 0.18,
  },
  {
    id: "seat_danseongsa_1f_r2_l3",
    actorId: "actor_14_young_girl",
    placeId: "place_danseongsa",
    seatZone: "auditorium_1f",
    phases: ["evening"],
    localPosition: [-5.1, 0.34, 0.02],
    localRotationYRad: Math.PI,
    animOffset: 0.39,
  },
  {
    id: "seat_danseongsa_1f_r3_r1",
    actorId: "actor_02_fedora_durumagi",
    placeId: "place_danseongsa",
    seatZone: "auditorium_1f",
    phases: ["evening"],
    localPosition: [2.2, 0.34, 0.88],
    localRotationYRad: Math.PI,
    animOffset: 0.67,
  },
  {
    id: "seat_danseongsa_1f_r5_r2",
    actorId: "actor_03_dark_durumagi",
    placeId: "place_danseongsa",
    seatZone: "auditorium_1f",
    phases: ["evening"],
    localPosition: [4.1, 0.34, 2.6],
    localRotationYRad: Math.PI,
    animOffset: 0.49,
  },
  {
    id: "seat_danseongsa_1f_r6_l1",
    actorId: "actor_05_topknot_laborer",
    placeId: "place_danseongsa",
    seatZone: "auditorium_1f",
    phases: ["evening"],
    localPosition: [-3.8, 0.34, 3.46],
    localRotationYRad: Math.PI,
    animOffset: 0.77,
  },
  {
    id: "seat_danseongsa_1f_r7_r1",
    actorId: "actor_12_male_student",
    placeId: "place_danseongsa",
    seatZone: "auditorium_1f",
    phases: ["evening"],
    localPosition: [3.4, 0.34, 4.32],
    localRotationYRad: Math.PI,
    animOffset: 0.27,
  },

  // 2F Balcony Benches — Evening audience (including rare modern woman evening appearance, <= 1 per phase)
  {
    id: "seat_danseongsa_2f_r0_l1",
    actorId: "actor_04_suit_man",
    placeId: "place_danseongsa",
    seatZone: "balcony_2f",
    phases: ["evening"],
    localPosition: [-3.6, 3.74, 2.95],
    localRotationYRad: Math.PI,
    animOffset: 0.14,
  },
  {
    id: "seat_danseongsa_2f_r0_l2",
    actorId: "actor_10_modern_woman",
    placeId: "place_danseongsa",
    seatZone: "balcony_2f",
    phases: ["evening"],
    localPosition: [-2.4, 3.74, 2.95],
    localRotationYRad: Math.PI,
    animOffset: 0.33,
  },
  {
    id: "seat_danseongsa_2f_r1_r1",
    actorId: "actor_03_dark_durumagi",
    placeId: "place_danseongsa",
    seatZone: "balcony_2f",
    phases: ["day", "evening"],
    localPosition: [3.0, 3.96, 3.8],
    localRotationYRad: Math.PI,
    animOffset: 0.58,
  },
  {
    id: "seat_danseongsa_2f_r1_r2",
    actorId: "actor_11_female_student",
    placeId: "place_danseongsa",
    seatZone: "balcony_2f",
    phases: ["evening"],
    localPosition: [5.2, 3.96, 3.8],
    localRotationYRad: Math.PI,
    animOffset: 0.72,
  },
  {
    id: "seat_danseongsa_2f_r2_l1",
    actorId: "actor_02_fedora_durumagi",
    placeId: "place_danseongsa",
    seatZone: "balcony_2f",
    phases: ["evening"],
    localPosition: [-5.8, 4.18, 4.65],
    localRotationYRad: Math.PI,
    animOffset: 0.91,
  },
  {
    id: "seat_danseongsa_2f_r2_r1",
    actorId: "actor_08_hanbok_woman",
    placeId: "place_danseongsa",
    seatZone: "balcony_2f",
    phases: ["evening"],
    localPosition: [4.2, 4.18, 4.65],
    localRotationYRad: Math.PI,
    animOffset: 0.46,
  },
];

const BUILDING_BY_ID: ReadonlyMap<string, WorldModelAsset> = new Map(
  WORLD_BUILDING_ASSETS.map((b) => [b.id, b]),
);

function offsetPolylineLaterally(
  points: readonly Vec3Tuple[],
  offsetM: number,
): Vec3Tuple[] {
  if (Math.abs(offsetM) < 1e-4 || points.length < 2) {
    return points.map((p) => [p[0], p[1], p[2]] as const);
  }
  return points.map((pt, idx) => {
    const prev = points[Math.max(0, idx - 1)];
    const next = points[Math.min(points.length - 1, idx + 1)];
    const dx = next[0] - prev[0];
    const dz = next[2] - prev[2];
    const len = Math.hypot(dx, dz) || 1;
    // Right-hand horizontal normal (-dz/len, dx/len)
    const nx = -dz / len;
    const nz = dx / len;
    return [
      Number((pt[0] + nx * offsetM).toFixed(3)),
      pt[1],
      Number((pt[2] + nz * offsetM).toFixed(3)),
    ] as const;
  });
}

function localRotationToWorld(
  asset: Pick<WorldModelAsset, "rotationYDeg">,
  localRotYRad: number,
): number {
  return (asset.rotationYDeg * Math.PI) / 180 + localRotYRad;
}

export interface ActiveNpcCrowd {
  phase: DiurnalPhase;
  walkers: ResolvedNpcWalkerInstance[];
  spots: ResolvedNpcSpotInstance[];
  seats: ResolvedNpcSeatInstance[];
  neededActorIds: NpcActorId[];
}

/**
 * Resolves all active NPC walkers, storefront spots, and Danseongsa seats for a diurnal phase
 * into exact Three.js world coordinates.
 */
export function getActiveNpcCrowd(phase: DiurnalPhase): ActiveNpcCrowd {
  const walkers: ResolvedNpcWalkerInstance[] = [];
  for (const spec of WORLD_NPC_WALKERS) {
    if (!spec.phases.includes(phase)) continue;
    const actor = WORLD_ACTOR_ASSETS_BY_ID[spec.actorId];
    const baseRoute = NPC_SIDEWALK_ROUTES[spec.routeId];
    const waypoints = offsetPolylineLaterally(baseRoute, spec.laneOffsetM);
    walkers.push({
      id: spec.id,
      actorId: spec.actorId,
      waypoints,
      initialProgress: spec.initialProgress,
      direction: spec.direction,
      speedMps: actor.walkSpeedMps * (spec.speedScale ?? 1),
      animOffset: spec.animOffset,
    });
  }

  const spots: ResolvedNpcSpotInstance[] = [];
  for (const spec of WORLD_NPC_SPOTS) {
    if (!spec.phases.includes(phase)) continue;
    const building = BUILDING_BY_ID.get(spec.placeId);
    if (!building) continue;
    spots.push({
      id: spec.id,
      actorId: spec.actorId,
      placeId: spec.placeId,
      clip: spec.clip,
      position: localToWorldPoint(building, spec.localPosition),
      rotationYRad: localRotationToWorld(building, spec.localRotationYRad),
      animOffset: spec.animOffset,
      ...(spec.seatPedestal ? { seatPedestal: spec.seatPedestal } : {}),
    });
  }

  const seats: ResolvedNpcSeatInstance[] = [];
  for (const spec of WORLD_NPC_SEATS) {
    if (!spec.phases.includes(phase)) continue;
    const building = BUILDING_BY_ID.get(spec.placeId);
    if (!building) continue;
    seats.push({
      id: spec.id,
      actorId: spec.actorId,
      placeId: spec.placeId,
      seatZone: spec.seatZone,
      position: localToWorldPoint(building, spec.localPosition),
      rotationYRad: localRotationToWorld(building, spec.localRotationYRad),
      animOffset: spec.animOffset,
    });
  }

  const neededSet = new Set<NpcActorId>();
  for (const w of walkers) neededSet.add(w.actorId);
  for (const s of spots) neededSet.add(s.actorId);
  for (const seat of seats) neededSet.add(seat.actorId);

  const neededActorIds = WORLD_ACTOR_ASSETS.map((a) => a.id).filter((id) =>
    neededSet.has(id),
  );

  return {
    phase,
    walkers,
    spots,
    seats,
    neededActorIds,
  };
}
