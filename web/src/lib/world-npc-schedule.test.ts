import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  MODERN_WOMAN_MAX_PER_PHASE,
  WORLD_ACTOR_ASSETS,
  WORLD_ACTOR_ASSETS_BY_ID,
  WORLD_NPC_SEATS,
  WORLD_NPC_SPOTS,
  WORLD_NPC_WALKERS,
  getActiveNpcCrowd,
} from "./world-npc-schedule.ts";
import { WORLD_BUILDING_ASSETS } from "./world-scene-catalog.ts";

describe("world-npc-schedule (1926 Jongno crowd & Danseongsa audience)", () => {
  it("registers all 20 actor GLBs with content-hash URL versions (?v=8hex)", () => {
    assert.equal(WORLD_ACTOR_ASSETS.length, 20);
    for (const actor of WORLD_ACTOR_ASSETS) {
      assert.match(actor.url, /^\/models\/actor_\d{2}_.+\.v1\.glb\?v=[0-9a-f]{8}$/);
      assert.ok(actor.walkSpeedMps > 0.5 && actor.walkSpeedMps < 2.0);
      assert.ok(actor.heightM >= 0.85 && actor.heightM < 2.0);
    }
  });

  it("enforces zero indoor seating for outdoor laborers and street mat merchants", () => {
    for (const outdoorOnlyId of [
      "actor_06_jige_carrier",
      "actor_07_rickshaw_puller",
      "actor_15_brassware_merchant",
      "actor_16_yeot_peddler",
      "actor_17_sundries_merchant",
      "actor_18_fruit_snack_merchant",
    ] as const) {
      assert.equal(WORLD_ACTOR_ASSETS_BY_ID[outdoorOnlyId].allowIndoorSeat, false);
    }

    for (const seat of WORLD_NPC_SEATS) {
      const actor = WORLD_ACTOR_ASSETS_BY_ID[seat.actorId];
      assert.equal(
        actor.allowIndoorSeat,
        true,
        `Disallowed indoor actor ${seat.actorId} assigned to seat ${seat.id}`,
      );
    }
  });

  it("caps rare 1926 modern woman (actor_modern_woman) to <= 1 per diurnal phase", () => {
    for (const phase of ["day", "evening"] as const) {
      const crowd = getActiveNpcCrowd(phase);
      const count =
        crowd.walkers.filter((w) => w.actorId === "actor_10_modern_woman").length +
        crowd.spots.filter((s) => s.actorId === "actor_10_modern_woman").length +
        crowd.seats.filter((s) => s.actorId === "actor_10_modern_woman").length;
      assert.ok(
        count <= MODERN_WOMAN_MAX_PER_PHASE,
        `Expected <= ${MODERN_WOMAN_MAX_PER_PHASE} modern woman in ${phase}, got ${count}`,
      );
    }
  });

  it("assigns actor_13_police_officer to Danseongsa 1F East police inspection dais in both phases", () => {
    for (const phase of ["day", "evening"] as const) {
      const crowd = getActiveNpcCrowd(phase);
      const policeSeats = crowd.seats.filter((s) => s.seatZone === "police_seat_1f");
      assert.equal(policeSeats.length, 1);
      assert.equal(policeSeats[0].actorId, "actor_13_police_officer");
      assert.ok(
        Math.abs(policeSeats[0].position[1] - 0.86) < 0.001,
        `Expected police dais height 0.86m, got ${policeSeats[0].position[1]}`,
      );
    }
  });

  it("resolves every spot and seat to an existing Jongno building with finite coordinates", () => {
    const validPlaceIds = new Set(WORLD_BUILDING_ASSETS.map((b) => b.id));
    for (const spot of WORLD_NPC_SPOTS) {
      assert.ok(validPlaceIds.has(spot.placeId), `Unknown placeId ${spot.placeId}`);
    }
    for (const seat of WORLD_NPC_SEATS) {
      assert.ok(validPlaceIds.has(seat.placeId), `Unknown placeId ${seat.placeId}`);
    }

    const dayCrowd = getActiveNpcCrowd("day");
    const eveningCrowd = getActiveNpcCrowd("evening");

    // Evening has denser Danseongsa audience than daytime; daytime Danseongsa intersection is densely populated
    assert.ok(eveningCrowd.seats.length > dayCrowd.seats.length);
    assert.ok(dayCrowd.walkers.length >= 30);
    assert.ok(eveningCrowd.walkers.length >= 10);

    for (const crowd of [dayCrowd, eveningCrowd]) {
      for (const w of crowd.walkers) {
        assert.ok(w.waypoints.length >= 2);
        for (const pt of w.waypoints) {
          assert.ok(pt.every((v) => Number.isFinite(v)));
        }
      }
      for (const s of crowd.spots) {
        assert.ok(s.position.every((v) => Number.isFinite(v)));
      }
      for (const seat of crowd.seats) {
        assert.ok(seat.position.every((v) => Number.isFinite(v)));
      }
    }

    // All 20 unique actor models are actually utilized across day + evening schedules
    const usedIds = new Set([
      ...WORLD_NPC_WALKERS.map((w) => w.actorId),
      ...WORLD_NPC_SPOTS.map((s) => s.actorId),
      ...WORLD_NPC_SEATS.map((s) => s.actorId),
    ]);
    assert.equal(usedIds.size, 20);
  });

  it("places book merchant on raised dais behind bookstore counter, reader inside bookstore, and 4 night-market merchants in evening only", () => {
    const dayCrowd = getActiveNpcCrowd("day");
    const eveningCrowd = getActiveNpcCrowd("evening");

    for (const crowd of [dayCrowd, eveningCrowd]) {
      const bookstoreSpots = crowd.spots.filter((s) => s.placeId === "place_bookstore");
      const bookMerchant = bookstoreSpots.find(
        (s) => s.actorId === "actor_19_book_merchant",
      );
      assert.ok(
        bookMerchant,
        `Expected book merchant inside place_bookstore in ${crowd.phase}`,
      );
      assert.ok(
        bookMerchant.position[1] >= 0.6,
        `Expected bookstore book merchant raised behind counter (y >= 0.6m), got ${bookMerchant.position[1]}`,
      );
      assert.ok(
        bookMerchant.seatPedestal && bookMerchant.seatPedestal.heightM >= 0.45,
        "Expected raised wooden dais/cushion pedestal under bookstore book merchant",
      );
      assert.ok(
        bookstoreSpots.some((s) => s.actorId === "actor_20_bookstore_reader"),
        `Expected bookstore reader inside place_bookstore in ${crowd.phase}`,
      );
    }

    // All 4 night-market stall merchants appear at place_night_market ONLY in evening;
    // the 3 dedicated night-market merchants (brassware, sundries, fruit/snack) have 0 daytime instances.
    const dayActorIds = new Set([
      ...dayCrowd.walkers.map((w) => w.actorId),
      ...dayCrowd.spots.map((s) => s.actorId),
      ...dayCrowd.seats.map((s) => s.actorId),
    ]);
    for (const eveningOnlyMerchant of [
      "actor_15_brassware_merchant",
      "actor_17_sundries_merchant",
      "actor_18_fruit_snack_merchant",
    ] as const) {
      assert.equal(
        dayActorIds.has(eveningOnlyMerchant),
        false,
        `Night-market merchant ${eveningOnlyMerchant} must not appear during daytime`,
      );
    }
    assert.equal(
      dayCrowd.spots.filter((s) => s.placeId === "place_night_market").length,
      0,
      "Night market stalls must not have daytime NPCs",
    );

    const nmEvening = eveningCrowd.spots.filter((s) => s.placeId === "place_night_market");
    for (const merchantId of [
      "actor_15_brassware_merchant",
      "actor_16_yeot_peddler",
      "actor_17_sundries_merchant",
      "actor_18_fruit_snack_merchant",
      "actor_19_book_merchant",
    ]) {
      assert.ok(
        nmEvening.some((s) => s.actorId === merchantId),
        `Expected ${merchantId} at evening place_night_market`,
      );
    }

    // Yeot peddler appears on Jongno street & Danseongsa plaza in daytime, and at night market & Danseongsa plaza in evening
    assert.ok(
      dayCrowd.walkers.some((w) => w.actorId === "actor_16_yeot_peddler"),
      "Expected yeot peddler walking Jongno South sidewalk in daytime",
    );
    assert.ok(
      dayCrowd.spots.some(
        (s) =>
          s.actorId === "actor_16_yeot_peddler" && s.placeId === "place_danseongsa",
      ),
      "Expected yeot peddler at Danseongsa plaza in daytime",
    );
  });
});
