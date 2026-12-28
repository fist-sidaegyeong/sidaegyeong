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
  it("registers all 14 actor GLBs with content-hash URL versions (?v=8hex)", () => {
    assert.equal(WORLD_ACTOR_ASSETS.length, 14);
    for (const actor of WORLD_ACTOR_ASSETS) {
      assert.match(actor.url, /^\/models\/actor_\d{2}_.+\.v1\.glb\?v=[0-9a-f]{8}$/);
      assert.ok(actor.walkSpeedMps > 0.5 && actor.walkSpeedMps < 2.0);
      assert.ok(actor.heightM > 1.0 && actor.heightM < 2.0);
    }
  });

  it("enforces zero indoor seating for jige carrier and rickshaw puller", () => {
    assert.equal(WORLD_ACTOR_ASSETS_BY_ID.actor_06_jige_carrier.allowIndoorSeat, false);
    assert.equal(WORLD_ACTOR_ASSETS_BY_ID.actor_07_rickshaw_puller.allowIndoorSeat, false);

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

    // Evening has denser Danseongsa audience & night market crowd than daytime
    assert.ok(eveningCrowd.seats.length > dayCrowd.seats.length);
    assert.ok(dayCrowd.walkers.length >= 10);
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

    // All 14 unique actor models are actually utilized across day + evening schedules
    const usedIds = new Set([
      ...WORLD_NPC_WALKERS.map((w) => w.actorId),
      ...WORLD_NPC_SPOTS.map((s) => s.actorId),
      ...WORLD_NPC_SEATS.map((s) => s.actorId),
    ]);
    assert.equal(usedIds.size, 14);
  });
});
