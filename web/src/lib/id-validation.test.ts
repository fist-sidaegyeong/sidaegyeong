import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  isValidCanonicalId,
  isValidPlacementId,
  isValidSceneDate,
  resolveGlbNodeSelection,
  toUiBadge,
  type NodeLike,
} from "./id-validation.ts";
import {
  PILOT_BOOK_CARD_FIXTURE,
  PILOT_BOOK_MANIFEST_FIXTURE,
  PILOT_CHAT_Q_AUTHOR_FIXTURE,
  PILOT_CHAT_Q_SOLD_FIXTURE,
} from "../fixtures/item-book-nim.ts";

describe("PR #8 canonical ID & date validators", () => {
  it("accepts valid canonical IDs across all 7 prefixes", () => {
    for (const id of [
      "place_bookstore",
      "item_book_nim",
      "bg_hanok_001",
      "infra_jongno_road",
      "zone_namsan_horizon",
      "actor_bookshop_clerk",
      "src_emuseum_001",
    ]) {
      assert.equal(isValidCanonicalId(id), true, `expected ${id} to be valid`);
    }
  });

  it("rejects forbidden patterns (uppercase, .001, double underscore, unknown prefix)", () => {
    for (const bad of [
      "Item_book_nim",
      "item_book_nim.001",
      "item_book__nim",
      "obj_nimui_chimmuk",
      "item-book-nim",
      "책방",
    ]) {
      assert.equal(isValidCanonicalId(bad), false, `expected ${bad} to be invalid`);
    }
  });

  it("validates placement IDs with optional __v_ variant and __i_ instance suffixes", () => {
    assert.equal(isValidPlacementId("item_book_nim"), true);
    assert.equal(isValidPlacementId("item_book_nim__i_01"), true);
    assert.equal(isValidPlacementId("item_book_nim__v_1926__i_01"), true);
    assert.equal(isValidPlacementId("item_book_nim__i_01.001"), false);
    assert.equal(isValidPlacementId("item_book_nim__p_cover"), false);
  });

  it("validates ISO scene_date strictly", () => {
    assert.equal(isValidSceneDate("1926-10-01"), true);
    assert.equal(isValidSceneDate("1926-02-30"), false);
    assert.equal(isValidSceneDate("1926/10/01"), false);
  });
});

describe("GLB node selection resolution (item_book_nim.glb pilot hierarchy)", () => {
  const rootNode: NodeLike = {
    name: "item_book_nim__i_01",
    extras: {
      entity_id: "item_book_nim",
      placement_id: "item_book_nim__i_01",
      place_id: "place_bookstore",
      era_variant: "1926",
      interactive: true,
    },
    parent: null,
  };

  it("resolves cover, spine, and pages child meshes to the same entity_id and placement_id via parent-walk", () => {
    for (const part of ["__p_cover", "__p_spine", "__p_pages"]) {
      const child: NodeLike = {
        name: `item_book_nim__i_01${part}`,
        extras: null,
        parent: rootNode,
      };
      const resolved = resolveGlbNodeSelection(child);
      assert.ok(resolved);
      assert.equal(resolved.entity_id, "item_book_nim");
      assert.equal(resolved.placement_id, "item_book_nim__i_01");
      assert.equal(resolved.place_id, "place_bookstore");
      assert.equal(resolved.resolved_via, "extras_parent_walk");
    }
  });

  it("falls back to node name parsing when extras are absent", () => {
    const bareMesh: NodeLike = {
      name: "item_book_nim__i_02__p_spine.001",
      extras: null,
      parent: null,
    };
    const resolved = resolveGlbNodeSelection(bareMesh);
    assert.ok(resolved);
    assert.equal(resolved.entity_id, "item_book_nim");
    assert.equal(resolved.placement_id, "item_book_nim__i_02");
    assert.equal(resolved.resolved_via, "name_fallback");
  });
});

describe("UI badge mapping & pilot fixtures consistency", () => {
  it("maps internal 3-tier evidence_level to 2 UI badges", () => {
    assert.equal(toUiBadge("verified_primary"), "sidaegyeong_insight");
    assert.equal(toUiBadge("curated_or_estimated"), "sidaegyeong_insight");
    assert.equal(toUiBadge("general_context"), "gemini_tmi");
  });

  it("keeps manifest, card, and chat fixtures aligned on entity_id/placement_id/scene_date", () => {
    const placement = PILOT_BOOK_MANIFEST_FIXTURE.placements[0];
    assert.equal(placement.entity_id, PILOT_BOOK_CARD_FIXTURE.entity_id);
    assert.equal(placement.placement_id, PILOT_BOOK_CARD_FIXTURE.placement_id);
    assert.equal(placement.scene_date, PILOT_BOOK_CARD_FIXTURE.scene_date);
    assert.equal(PILOT_CHAT_Q_AUTHOR_FIXTURE.archive_answer[0].ui_badge, "sidaegyeong_insight");
    assert.equal(PILOT_CHAT_Q_SOLD_FIXTURE.mode, "insufficient_evidence");
    assert.equal(PILOT_CHAT_Q_SOLD_FIXTURE.archive_answer.length, 0);
    assert.equal(PILOT_CHAT_Q_SOLD_FIXTURE.general_context[0].ui_badge, "gemini_tmi");

    // Verify all fixture IDs strictly pass PR #8 canonical & placement validators
    assert.equal(isValidCanonicalId(placement.entity_id), true);
    assert.equal(isValidPlacementId(placement.placement_id), true);
    for (const fact of PILOT_BOOK_CARD_FIXTURE.facts) {
      for (const c of fact.citations) {
        assert.equal(isValidCanonicalId(c.source_id), true, `invalid source_id: ${c.source_id}`);
      }
    }
    for (const seg of PILOT_CHAT_Q_AUTHOR_FIXTURE.archive_answer) {
      for (const c of seg.citations) {
        assert.equal(isValidCanonicalId(c.source_id), true, `invalid source_id: ${c.source_id}`);
      }
    }
    for (const srcId of PILOT_CHAT_Q_SOLD_FIXTURE.excluded_irrelevant_sources ?? []) {
      assert.equal(isValidCanonicalId(srcId), true, `invalid excluded source_id: ${srcId}`);
    }
  });
});
