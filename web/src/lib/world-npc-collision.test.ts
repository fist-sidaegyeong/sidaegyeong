import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  PLAYER_NPC_COLLISION_RADIUS_M,
  buildPolylineMetrics,
  buildStaticNpcColliders,
  createNpcWalkerSimStates,
  getNpcCollisionRadius,
  resolvePlayerNpcCollision,
  samplePolyline,
  stepNpcCrowdSimulation,
  syncLiveNpcColliderBodies,
  type NpcColliderBody,
} from "./world-npc-collision.ts";
import { isInsideSolidBuilding } from "./world-colliders.ts";
import {
  getActiveNpcCrowd,
  type ResolvedNpcWalkerInstance,
} from "./world-npc-schedule.ts";
import {
  DANSEONGSA_FRONT_PRESET,
  JONGNO_INTERSECTION_PRESET,
  JONGNO_STREET_BOOKSTORE_PRESET,
  PLACE_BOOKSTORE_INTERIOR_PRESET,
} from "./world-scene-catalog.ts";

describe("world-npc-collision (NPC-to-NPC & Player-to-NPC non-overlap)", () => {
  it("prevents two oncoming walkers on the exact same line from overlapping as they pass", () => {
    const walkerA: ResolvedNpcWalkerInstance = {
      id: "test_a",
      actorId: "actor_02_fedora_durumagi",
      waypoints: [
        [-6, 0, 0],
        [6, 0, 0],
      ],
      initialProgress: 0.1,
      direction: 1,
      speedMps: 1.1,
      animOffset: 0,
    };
    const walkerB: ResolvedNpcWalkerInstance = {
      id: "test_b",
      actorId: "actor_08_hanbok_woman",
      waypoints: [
        [-6, 0, 0],
        [6, 0, 0],
      ],
      initialProgress: 0.9,
      direction: -1,
      speedMps: 1.0,
      animOffset: 0.3,
    };

    const states = createNpcWalkerSimStates([walkerA, walkerB], []);
    const minAllowed = states[0].radius + states[1].radius;

    // Simulate 12 seconds at 60 FPS so they meet, sidestep around each other, and pass completely
    for (let f = 0; f < 720; f += 1) {
      stepNpcCrowdSimulation(states, [], null, 1 / 60);
      const dist = Math.hypot(
        states[0].x - states[1].x,
        states[0].z - states[1].z,
      );
      assert.ok(
        dist >= minAllowed - 0.01,
        `Walkers overlapped at frame ${f}: dist=${dist.toFixed(3)} < min=${minAllowed.toFixed(3)}`,
      );
    }

    // Confirm both actually passed each other (did not deadlock head-on)
    assert.ok(
      states[0].x > 2.5,
      `Expected walker A to pass to +X, got x=${states[0].x.toFixed(2)}`,
    );
    assert.ok(
      states[1].x < -2.5,
      `Expected walker B to pass to -X, got x=${states[1].x.toFixed(2)}`,
    );
  });

  it("prevents a walking NPC from walking through a stationary player", () => {
    const walker: ResolvedNpcWalkerInstance = {
      id: "test_walker_vs_player",
      actorId: "actor_04_suit_man",
      waypoints: [
        [-5, 0, 0],
        [5, 0, 0],
      ],
      initialProgress: 0.05,
      direction: 1,
      speedMps: 1.2,
      animOffset: 0,
    };
    const player = {
      x: 0,
      y: 0,
      z: 0,
      radius: PLAYER_NPC_COLLISION_RADIUS_M,
    };

    const states = createNpcWalkerSimStates([walker], [], player);
    const minAllowed = states[0].radius + player.radius;

    for (let f = 0; f < 600; f += 1) {
      stepNpcCrowdSimulation(states, [], player, 1 / 60);
      const dist = Math.hypot(states[0].x - player.x, states[0].z - player.z);
      assert.ok(
        dist >= minAllowed - 0.01,
        `Walker clipped through player at frame ${f}: dist=${dist.toFixed(3)} < min=${minAllowed.toFixed(3)}`,
      );
    }

    // Confirm the walker curved around the player and continued past x = 0
    assert.ok(
      states[0].x > 1.5,
      `Expected walker to route around player, got x=${states[0].x.toFixed(2)}`,
    );
  });

  it("blocks the player from walking through any same-floor NPC while ignoring 2F balcony NPCs", () => {
    const npcs: NpcColliderBody[] = [
      {
        id: "ground_npc",
        x: 0,
        y: 0,
        z: 0,
        radius: getNpcCollisionRadius("actor_02_fedora_durumagi"),
        isMoving: true,
      },
      {
        id: "balcony_2f_npc",
        x: 4,
        y: 3.8,
        z: 0,
        radius: getNpcCollisionRadius("actor_04_suit_man"),
        isMoving: false,
      },
    ];

    // Attempting to walk straight into ground_npc pushes the player outside combined radius
    const [rx, rz] = resolvePlayerNpcCollision(0.15, 0.05, 0, npcs, null);
    const distGround = Math.hypot(rx - 0, rz - 0);
    const expectedMin = PLAYER_NPC_COLLISION_RADIUS_M + npcs[0].radius;
    assert.ok(
      distGround >= expectedMin - 0.01,
      `Player clipped through ground NPC: dist=${distGround.toFixed(3)} < ${expectedMin.toFixed(3)}`,
    );

    // Walking underneath a 2F balcony NPC (y=3.8m) on 1F (y=0m) is NOT blocked
    const [bx, bz] = resolvePlayerNpcCollision(4.0, 0.0, 0, npcs, null);
    assert.equal(bx, 4.0);
    assert.equal(bz, 0.0);
  });

  it("keeps the entire live 1926 day and evening Jongno crowds free of walker-walker and walker-player overlaps", () => {
    for (const phase of ["day", "evening"] as const) {
      const crowd = getActiveNpcCrowd(phase);
      const staticBodies = buildStaticNpcColliders(crowd.spots, crowd.seats);
      const player = {
        x: JONGNO_INTERSECTION_PRESET.position[0],
        y: 0,
        z: JONGNO_INTERSECTION_PRESET.position[2],
        radius: PLAYER_NPC_COLLISION_RADIUS_M,
      };
      const walkers = createNpcWalkerSimStates(
        crowd.walkers,
        staticBodies,
        player,
      );
      const liveBodies: NpcColliderBody[] = [];

      // Simulate 5 seconds of bustling daytime/evening intersection traffic
      for (let f = 0; f < 150; f += 1) {
        stepNpcCrowdSimulation(walkers, staticBodies, player, 1 / 30);
      }

      // Check zero walker-walker overlap and zero walker-player overlap
      for (let i = 0; i < walkers.length; i += 1) {
        const a = walkers[i];
        const playerDist = Math.hypot(a.x - player.x, a.z - player.z);
        assert.ok(
          playerDist >= a.radius + player.radius - 0.02,
          `[${phase}] Walker ${a.id} overlapped start player: dist=${playerDist.toFixed(3)}`,
        );

        for (let j = i + 1; j < walkers.length; j += 1) {
          const b = walkers[j];
          const dist = Math.hypot(a.x - b.x, a.z - b.z);
          assert.ok(
            dist >= a.radius + b.radius - 0.02,
            `[${phase}] Walkers ${a.id} and ${b.id} overlapped: dist=${dist.toFixed(3)} < ${(a.radius + b.radius).toFixed(3)}`,
          );
        }
      }

      syncLiveNpcColliderBodies(walkers, staticBodies, liveBodies);
      assert.equal(liveBodies.length, walkers.length + staticBodies.length);
    }
  });

  it("keeps every walker polyline clear of solid buildings and prevents stuck/oscillating walkers over 30s", () => {
    for (const phase of ["day", "evening"] as const) {
      const crowd = getActiveNpcCrowd(phase);

      for (const walker of crowd.walkers) {
        const metrics = buildPolylineMetrics(walker.waypoints);
        const radius = getNpcCollisionRadius(walker.actorId);
        for (let d = 0; d <= metrics.totalLength; d += 0.5) {
          const sample = samplePolyline(walker.waypoints, metrics, d, true);
          assert.equal(
            isInsideSolidBuilding(sample.x, sample.z, null, radius),
            false,
            `[${phase}] Walker ${walker.id} route enters solid building at (${sample.x.toFixed(2)}, ${sample.z.toFixed(2)})`,
          );
        }
      }

      const staticBodies = buildStaticNpcColliders(crowd.spots, crowd.seats);
      const player = {
        x: JONGNO_INTERSECTION_PRESET.position[0],
        y: 0,
        z: JONGNO_INTERSECTION_PRESET.position[2],
        radius: PLAYER_NPC_COLLISION_RADIUS_M,
      };
      const walkers = createNpcWalkerSimStates(
        crowd.walkers,
        staticBodies,
        player,
      );
      const history = new Map(
        walkers.map((w) => [w.id, [] as Array<{ x: number; z: number }>]),
      );

      for (let f = 0; f < 900; f += 1) {
        stepNpcCrowdSimulation(walkers, staticBodies, player, 1 / 30);
        if (f % 15 === 0) {
          for (const w of walkers) {
            history.get(w.id)?.push({ x: w.x, z: w.z });
          }
        }
      }

      for (const w of walkers) {
        const pts = history.get(w.id) ?? [];
        let stuckWindows = 0;
        for (let i = 4; i < pts.length; i += 1) {
          if (Math.hypot(pts[i].x - pts[i - 4].x, pts[i].z - pts[i - 4].z) < 0.35) {
            stuckWindows += 1;
          }
        }
        assert.ok(
          stuckWindows <= 2,
          `[${phase}] Walker ${w.id} (${w.actorId}) got stuck/oscillating (${stuckWindows} windows)`,
        );
      }
    }
  });

  it("keeps major arrival camera presets clear of static NPCs", () => {
    for (const phase of ["day", "evening"] as const) {
      const crowd = getActiveNpcCrowd(phase);
      const staticBodies = buildStaticNpcColliders(crowd.spots, crowd.seats);

      for (const preset of [
        JONGNO_INTERSECTION_PRESET,
        JONGNO_STREET_BOOKSTORE_PRESET,
        DANSEONGSA_FRONT_PRESET,
        PLACE_BOOKSTORE_INTERIOR_PRESET,
      ]) {
        const footY = Math.max(0, preset.position[1] - 1.55);
        for (const npc of staticBodies) {
          if (Math.abs(npc.y - footY) >= 1.6) continue;
          const dist = Math.hypot(
            preset.position[0] - npc.x,
            preset.position[2] - npc.z,
          );
          assert.ok(
            dist >= PLAYER_NPC_COLLISION_RADIUS_M + npc.radius - 0.05,
            `[${phase}] Preset ${preset.id} overlaps static NPC ${npc.id}: dist=${dist.toFixed(3)}`,
          );
        }
      }
    }
  });
});
