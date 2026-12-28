import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  ALL_WORLD_ASSETS,
  BOOKSTORE_EMBEDDED_ITEMS,
  DANSEONGSA_FRONT_PRESET,
  DEFERRED_WORLD_ASSETS,
  FIRST_PERSON_EYE_HEIGHT_M,
  FIRST_VIEW_ASSETS,
  GGC_CUTSCENE_VIDEO_URL,
  GGC_PLAY_BUTTON_POSITION,
  GGC_PLAZA_PRESET,
  HEAVY_DEFERRED_ASSET_IDS,
  HISTORICAL_MAP_LANDMARKS,
  JONGNO_FIRST_VIEW_ASSET_IDS,
  JONGNO_INTERSECTION_PRESET,
  JONGNO_STREET_BOOKSTORE_PRESET,
  JONGNO_VISIBLE_BASE_ASSETS,
  LOCAL_GGC_CUTSCENE,
  PLACE_BOOKSTORE_INTERIOR_PRESET,
  WORLD_BUILDING_ASSETS,
  ZONE_HORIZON_GGC_HERO_ASSET,
  blenderCenterToThree,
  findNearbyAssetIds,
} from "./world-scene-catalog.ts";

describe("world-scene-catalog (1926 Jongno real GLB registry)", () => {
  it("lists all 43 Jongno scene GLBs (1 terrain + 5 backgrounds + 8 enterable Tier 1 + 29 exterior Tier 2, omitting GGC)", () => {
    assert.equal(ALL_WORLD_ASSETS.length, 43);

    const terrain = ALL_WORLD_ASSETS.filter((a) => a.tier === "terrain");
    const backgrounds = ALL_WORLD_ASSETS.filter((a) => a.tier === "background");
    const tier1 = WORLD_BUILDING_ASSETS.filter((b) => b.tier === "tier_1");
    const tier2 = WORLD_BUILDING_ASSETS.filter((b) => b.tier === "tier_2");

    assert.equal(terrain.length, 1);
    assert.equal(backgrounds.length, 5);
    assert.equal(tier1.length, 8);
    assert.equal(tier2.length, 29);
    assert.equal(
      ALL_WORLD_ASSETS.some((a) => a.entity_id === "zone_horizon_ggc"),
      false,
    );

    // Every Tier 1 building is enterable; every Tier 2 building is strictly exterior-only.
    assert.equal(tier1.every((b) => b.enterable === true), true);
    assert.equal(tier2.every((b) => b.enterable === false), true);

    // Verify all 12 PR #45-46 Tier-2 additions are registered
    for (const id of [
      "place_boksu_dye",
      "place_hanseong_tailor",
      "place_jeongok_goods",
      "place_jisin_shoes",
      "place_samsan_shoes",
      "place_yusin_goods",
      "place_dongyang_dyeing",
      "place_gwangmunsa_print",
      "place_gyeongseong_soap",
      "place_heungmundang_print",
      "place_jongno_credit_union",
      "place_jungang_print",
    ]) {
      const found = tier2.find((b) => b.entity_id === id);
      assert.ok(found, `Missing PR #45-46 model: ${id}`);
      assert.equal(found.enterable, false);
    }
  });

  it("maps Blender coordinates [bx, by] to Three.js [bx, 0, -by] matching handoff specs", () => {
    const bookstore = ALL_WORLD_ASSETS.find((a) => a.entity_id === "place_bookstore");
    assert.ok(bookstore);
    assert.deepEqual(bookstore.position, [76, 0, 15.4]);
    assert.equal(bookstore.rotationYDeg, 3);
    assert.equal(bookstore.enterable, true);
    assert.deepEqual(blenderCenterToThree([76.0, -15.4]), [76, 0, 15.4]);

    const myeongwolgwan = ALL_WORLD_ASSETS.find(
      (a) => a.entity_id === "place_myeongwolgwan",
    );
    assert.ok(myeongwolgwan);
    assert.equal(myeongwolgwan.enterable, false);
  });

  it("registers all 13 bookstore embedded interactive items including item_book_nim", () => {
    assert.equal(BOOKSTORE_EMBEDDED_ITEMS.length, 13);
    const nim = BOOKSTORE_EMBEDDED_ITEMS.find(
      (item) => item.entity_id === "item_book_nim",
    );
    assert.ok(nim);
    assert.equal(nim.placement_id, "item_book_nim__i_01");
    assert.equal(nim.place_id, "place_bookstore");
  });

  it("partitions assets into first_view (11) vs deferred (32) with content-hash URL versions", () => {
    assert.equal(FIRST_VIEW_ASSETS.length, 11);
    assert.equal(DEFERRED_WORLD_ASSETS.length, 32);
    assert.equal(FIRST_VIEW_ASSETS.length + DEFERRED_WORLD_ASSETS.length, 43);

    // Every static GLB URL carries a content-hash version query parameter (?v=8hex)
    for (const asset of ALL_WORLD_ASSETS) {
      assert.match(asset.url, /^\/models\/.+\.v1\.glb\?v=[0-9a-f]{8}$/);
    }

    // Required Stage 0 core models are in first_view
    const firstViewIds = new Set(FIRST_VIEW_ASSETS.map((a) => a.id));
    for (const reqId of [
      "world_terrain",
      "place_bookstore",
      "place_danseongsa",
      "world_horizon",
      "world_bg_se",
      "world_bg_ne",
    ]) {
      assert.equal(firstViewIds.has(reqId), true, `Expected ${reqId} in first_view`);
    }

    // Heavy off-camera landmarks are strictly deferred
    for (const heavyId of [
      "place_myeongwolgwan",
      "place_gugilgwan",
      "place_yeolbinru",
    ]) {
      assert.equal(firstViewIds.has(heavyId), false, `Expected ${heavyId} deferred`);
      assert.equal(HEAVY_DEFERRED_ASSET_IDS.has(heavyId), true);
    }

    // Nearby lookup returns quadrant background + local buildings
    const nearMyeongwol = findNearbyAssetIds([-54.5, 0, -41.5], 60);
    assert.equal(nearMyeongwol.includes("world_bg_nw"), true);
    assert.equal(nearMyeongwol.includes("place_myeongwolgwan"), true);
  });

  it("separates GGC from Jongno intersection sightline and enforces grounded pedestrian camera bounds", () => {
    assert.equal(
      JONGNO_VISIBLE_BASE_ASSETS.some((a) => a.entity_id === "zone_horizon_ggc"),
      false,
    );
    assert.equal(JONGNO_FIRST_VIEW_ASSET_IDS.includes("zone_horizon_ggc_lod"), false);
    assert.match(
      ZONE_HORIZON_GGC_HERO_ASSET.url,
      /^\/models\/zone_horizon_ggc\.v1\.glb(\?v=[0-9a-f]{8})?$/,
    );
    assert.equal(ZONE_HORIZON_GGC_HERO_ASSET.interactiveZone, true);
    assert.equal(LOCAL_GGC_CUTSCENE.url, GGC_CUTSCENE_VIDEO_URL);
    assert.equal(LOCAL_GGC_CUTSCENE.trigger_entity_id, "zone_horizon_ggc");
    assert.deepEqual(GGC_PLAY_BUTTON_POSITION, [0, 14.5, 26.5]);

    assert.equal(HISTORICAL_MAP_LANDMARKS.length, 2);
    assert.deepEqual(
      HISTORICAL_MAP_LANDMARKS.map((l) => l.name_ko),
      ["조선총독부", "단성사"],
    );
    for (const lm of HISTORICAL_MAP_LANDMARKS) {
      assert.ok(lm.mapXPercent > 10 && lm.mapXPercent < 90);
      assert.ok(lm.mapYPercent > 10 && lm.mapYPercent < 90);
      assert.ok(lm.cutoutImageUrl.endsWith(".webp"));
    }

    for (const preset of [
      JONGNO_STREET_BOOKSTORE_PRESET,
      JONGNO_INTERSECTION_PRESET,
      DANSEONGSA_FRONT_PRESET,
      GGC_PLAZA_PRESET,
    ]) {
      assert.equal(preset.position[1], FIRST_PERSON_EYE_HEIGHT_M, `${preset.id} must match pedestrian eye height`);
      assert.ok(preset.maxCameraY <= 1.7, `${preset.id} allows camera above eye level`);
      assert.ok(preset.minPolarAngle >= 1.1, `${preset.id} allows drone top-down angle`);
      assert.ok(preset.maxDistance <= 60, `${preset.id} allows drone zoom-out distance`);
    }
    assert.ok(PLACE_BOOKSTORE_INTERIOR_PRESET.maxCameraY <= 2.0);
    assert.ok(PLACE_BOOKSTORE_INTERIOR_PRESET.minPolarAngle >= 1.1);
  });
});
