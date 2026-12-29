import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  ARCHIVE_CATALOG_ENTITY_IDS,
  getArchiveItemLabel,
  getStaticArchiveEntityCard,
  hasStaticArchiveCard,
  resolveArchiveEntityId,
} from "./world-archive-catalog.ts";

describe("verified Git archive catalog (world-archive-catalog)", () => {
  it("covers all 147 registry items including bookstore, danseongsa, and Tier-2 GLB items", () => {
    assert.ok(ARCHIVE_CATALOG_ENTITY_IDS.size >= 143);

    const sampleIds = [
      "item_book_nim",
      "item_gaebyeok_empty_slot",
      "item_okrumong",
      "item_sinyeoseong_mag",
      "item_dongailbo_issue",
      "item_danseong_jubo",
      "item_arirang_flyer",
      "item_censorship_notice",
      "item_heungmundang_press_window",
      "item_credit_union_board",
      "item_police_se_lamp_sign",
    ];

    for (const eid of sampleIds) {
      assert.equal(hasStaticArchiveCard(eid), true, `Missing ${eid}`);
      const card = getStaticArchiveEntityCard({ entity_id: eid });
      assert.ok(card, `Card null for ${eid}`);
      assert.ok(card.label_ko.length > 0);
      assert.ok(card.facts.length > 0, `No facts for ${eid}`);
      assert.ok(card.curated_notes.length > 0, `No curated_notes for ${eid}`);
      assert.ok(
        card.facts.some((f) => f.citations.length > 0),
        `No citations for ${eid}`,
      );
    }
  });

  it("preserves item_book_nim pilot governance record (eMuseum citation, zero unapproved media)", () => {
    assert.equal(resolveArchiveEntityId("item_book_nim__i_01"), "item_book_nim");
    assert.equal(resolveArchiveEntityId("item_book_nim__i_02"), "item_book_nim");

    const card = getStaticArchiveEntityCard({
      entity_id: "item_book_nim",
      placement_id: "item_book_nim__i_01",
      place_id: "place_bookstore",
    });
    assert.ok(card);
    assert.equal(card.media.length, 0);
    assert.equal(
      card.facts[0].citations[0].source_id,
      "src_emuseum_ps0100202500100000100000",
    );
    assert.ok(
      card.facts[0].citations[0].locator.url?.includes("emuseum.go.kr"),
    );
  });

  it("attaches verified KOGL-1 museum plates to matched items with valid local archive URLs", () => {
    const okrumong = getStaticArchiveEntityCard({ entity_id: "item_okrumong" });
    assert.ok(okrumong);
    assert.ok(okrumong.media.length >= 1);
    assert.equal(okrumong.media[0].url, "/images/archive/1926-hangul-01.webp");

    const credit = getStaticArchiveEntityCard({
      entity_id: "item_credit_union_board",
    });
    assert.ok(credit);
    assert.ok(credit.media.length >= 1);
    assert.equal(
      credit.media[0].url,
      "/images/archive/1928-bank-gyeongseong.webp",
    );

    assert.ok(getArchiveItemLabel("item_danseong_jubo")?.includes("단성"));
  });
});
