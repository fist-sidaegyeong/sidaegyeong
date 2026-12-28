import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  ALL_WORLD_ASSETS,
  BOOKSTORE_EMBEDDED_ITEMS,
  WORLD_BUILDING_ASSETS,
  blenderCenterToThree,
} from "./world-scene-catalog.ts";

describe("world-scene-catalog (1926 Jongno real GLB registry)", () => {
  it("lists all 44 scene GLBs (1 terrain + 6 backgrounds + 8 enterable Tier 1 + 29 exterior Tier 2)", () => {
    assert.equal(ALL_WORLD_ASSETS.length, 44);

    const terrain = ALL_WORLD_ASSETS.filter((a) => a.tier === "terrain");
    const backgrounds = ALL_WORLD_ASSETS.filter((a) => a.tier === "background");
    const tier1 = WORLD_BUILDING_ASSETS.filter((b) => b.tier === "tier_1");
    const tier2 = WORLD_BUILDING_ASSETS.filter((b) => b.tier === "tier_2");

    assert.equal(terrain.length, 1);
    assert.equal(backgrounds.length, 6);
    assert.equal(tier1.length, 8);
    assert.equal(tier2.length, 29);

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
});
