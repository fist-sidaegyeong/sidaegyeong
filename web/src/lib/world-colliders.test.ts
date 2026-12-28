import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DEFAULT_PLAYER_RADIUS_M,
  WORLD_BUILDING_COLLIDERS,
  isInsideSolidBuilding,
  resolveJongnoBuildingCollision,
} from "./world-colliders.ts";
import {
  DANSEONGSA_FRONT_PRESET,
  JONGNO_INTERSECTION_PRESET,
  JONGNO_STREET_BOOKSTORE_PRESET,
  PLACE_BOOKSTORE_ASSET,
  PLACE_BOOKSTORE_INTERIOR_PRESET,
  WORLD_BUILDING_ASSETS,
} from "./world-scene-catalog.ts";

describe("world-colliders (1926 Jongno solid building OBB collision)", () => {
  it("registers an exact OBB collider for all 37 Jongno buildings plus fenced empty lots", () => {
    assert.equal(WORLD_BUILDING_COLLIDERS.length, 39);
    const ids = new Set(WORLD_BUILDING_COLLIDERS.map((c) => c.id));
    for (const building of WORLD_BUILDING_ASSETS) {
      assert.equal(ids.has(building.id), true, `Missing collider for ${building.id}`);
    }
  });

  it("blocks outdoor walking into solid buildings and slides cleanly outside the wall", () => {
    // Bookstore sits at [76, 0, 15.4] with local bounds [-3.4..3.4, -3.4..3.4]
    const [bx, , bz] = PLACE_BOOKSTORE_ASSET.position;
    assert.equal(isInsideSolidBuilding(bx, bz, null), true);

    // Attempting to walk into the front wall of the bookstore pushes the player outside
    const [rx, rz] = resolveJongnoBuildingCollision(bx, bz - 2.0, null);
    assert.equal(isInsideSolidBuilding(rx, rz, null, DEFAULT_PLAYER_RADIUS_M - 0.01), false);
    assert.ok(rz < bz - 3.4, `Expected pushed outside front wall, got rz=${rz} vs bz=${bz}`);
  });

  it("contains the player inside the active enterable building walls when indoors", () => {
    const [ix, , iz] = PLACE_BOOKSTORE_INTERIOR_PRESET.position;
    const [rx, rz] = resolveJongnoBuildingCollision(ix, iz, "place_bookstore");
    assert.ok(Math.abs(rx - ix) < 0.01 && Math.abs(rz - iz) < 0.01);

    // Trying to walk out through the far back wall (+Z) is clamped inside the room
    const [, clampedZ] = resolveJongnoBuildingCollision(
      PLACE_BOOKSTORE_ASSET.position[0],
      PLACE_BOOKSTORE_ASSET.position[2] + 8.0,
      "place_bookstore",
    );
    assert.ok(clampedZ < PLACE_BOOKSTORE_ASSET.position[2] + 3.4);
  });

  it("keeps all outdoor arrival camera presets strictly outside solid buildings", () => {
    for (const preset of [
      JONGNO_STREET_BOOKSTORE_PRESET,
      JONGNO_INTERSECTION_PRESET,
      DANSEONGSA_FRONT_PRESET,
    ]) {
      assert.equal(
        isInsideSolidBuilding(preset.position[0], preset.position[2], null),
        false,
        `Outdoor preset ${preset.id} spawns inside a solid building collider`,
      );
    }
  });
});
