/**
 * 1926-10-01 Jongno Pedestrian Crowd Avoidance & Solid NPC-Player Collision Solver.
 *
 * Pure, allocation-light 2D horizontal crowd physics shared between `NpcCrowdLayer.tsx`
 * (NPC-to-NPC & NPC-to-player avoidance) and `WorldCanvas.tsx` (player-to-NPC solid blocking).
 *
 * Guarantees:
 * - Walking NPCs smoothly sidestep (right-hand pass bias) and never overlap or clip through
 *   other walking NPCs, static storefront/plaza NPCs, solid buildings, or the 1st-person player.
 * - The 1st-person player smoothly slides around both walking and static NPCs on the same floor
 *   level without clipping through them or getting pushed into adjacent buildings.
 */

import {
  isInsideSolidBuilding,
  resolveJongnoBuildingCollision,
} from "./world-colliders.ts";
import type {
  NpcActorId,
  ResolvedNpcSeatInstance,
  ResolvedNpcSpotInstance,
  ResolvedNpcWalkerInstance,
} from "./world-npc-schedule.ts";
import type { Vec3Tuple } from "./world-scene-catalog.ts";

export const PLAYER_NPC_COLLISION_RADIUS_M = 0.48;
export const DEFAULT_NPC_BODY_RADIUS_M = 0.42;
export const NPC_VERTICAL_OVERLAP_THRESHOLD_M = 1.6;
export const NPC_SKIN_MARGIN_M = 0.02;

const AVOIDANCE_LOOKAHEAD_M = 2.2;
const POLYLINE_LOOKAHEAD_M = 1.15;
const SOLVER_PASSES = 5;

export function getNpcCollisionRadius(actorId: NpcActorId): number {
  switch (actorId) {
    case "actor_07_rickshaw_puller":
      return 0.78;
    case "actor_06_jige_carrier":
      return 0.55;
    case "actor_14_young_girl":
      return 0.34;
    default:
      return DEFAULT_NPC_BODY_RADIUS_M;
  }
}

export interface PolylineMetrics {
  segmentLengths: number[];
  cumulative: number[];
  totalLength: number;
}

export interface NpcColliderBody {
  id: string;
  x: number;
  y: number;
  z: number;
  radius: number;
  isMoving: boolean;
}

export interface PlayerObstacle2D {
  x: number;
  y: number;
  z: number;
  radius: number;
}

export interface NpcWalkerSimState {
  id: string;
  actorId: NpcActorId;
  waypoints: readonly Vec3Tuple[];
  metrics: PolylineMetrics;
  speedMps: number;
  radius: number;
  dist: number;
  dir: 1 | -1;
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  yaw: number;
  /** Ratio of actual displacement speed to nominal walk speed, for walk-cycle animation scaling. */
  animSpeedRatio: number;
  /** Anti-stuck tracking so a cornered walker smoothly sidesteps or turns around instead of oscillating. */
  stuckSec: number;
  checkElapsedSec: number;
  checkX: number;
  checkZ: number;
}

export function normalizeAngleDelta(delta: number): number {
  let d = delta;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

export function buildPolylineMetrics(
  waypoints: readonly Vec3Tuple[],
): PolylineMetrics {
  const segmentLengths: number[] = [];
  const cumulative: number[] = [0];
  let total = 0;
  for (let i = 0; i < waypoints.length - 1; i += 1) {
    const a = waypoints[i];
    const b = waypoints[i + 1];
    const len = Math.hypot(b[0] - a[0], b[2] - a[2]);
    segmentLengths.push(len);
    total += len;
    cumulative.push(total);
  }
  return { segmentLengths, cumulative, totalLength: Math.max(total, 0.001) };
}

export function samplePolyline(
  waypoints: readonly Vec3Tuple[],
  metrics: PolylineMetrics,
  distanceAlong: number,
  movingForward: boolean,
): { x: number; y: number; z: number; yaw: number } {
  const d = Math.min(Math.max(distanceAlong, 0), metrics.totalLength);
  let segIdx = 0;
  while (
    segIdx < metrics.segmentLengths.length - 1 &&
    metrics.cumulative[segIdx + 1] < d
  ) {
    segIdx += 1;
  }
  const a = waypoints[segIdx];
  const b = waypoints[segIdx + 1] ?? a;
  const segLen = Math.max(metrics.segmentLengths[segIdx] ?? 0.001, 0.001);
  const t = Math.min(Math.max((d - metrics.cumulative[segIdx]) / segLen, 0), 1);

  const x = a[0] + (b[0] - a[0]) * t;
  const y = a[1] + (b[1] - a[1]) * t;
  const z = a[2] + (b[2] - a[2]) * t;

  // Characters face +Z at rotY = 0, so yaw = atan2(dx, dz)
  const dx = movingForward ? b[0] - a[0] : a[0] - b[0];
  const dz = movingForward ? b[2] - a[2] : a[2] - b[2];
  const yaw = Math.atan2(dx, dz);
  return { x, y, z, yaw };
}

export function buildStaticNpcColliders(
  spots: readonly ResolvedNpcSpotInstance[],
  seats: readonly ResolvedNpcSeatInstance[],
): NpcColliderBody[] {
  const bodies: NpcColliderBody[] = [];
  for (const spot of spots) {
    bodies.push({
      id: spot.id,
      x: spot.position[0],
      y: spot.position[1],
      z: spot.position[2],
      radius: getNpcCollisionRadius(spot.actorId),
      isMoving: false,
    });
  }
  for (const seat of seats) {
    bodies.push({
      id: seat.id,
      x: seat.position[0],
      y: seat.position[1],
      z: seat.position[2],
      radius: getNpcCollisionRadius(seat.actorId),
      isMoving: false,
    });
  }
  return bodies;
}

function deterministicFallbackNormal(seed: number): [number, number] {
  const angle = (seed * 2.399963229728653) % (Math.PI * 2);
  return [Math.cos(angle), Math.sin(angle)];
}

function resolveWalkerCrowdNonPenetration(
  walkers: NpcWalkerSimState[],
  staticBodies: readonly NpcColliderBody[],
  playerObstacle: PlayerObstacle2D | null,
): void {
  const walkerCount = walkers.length;

  for (let pass = 0; pass < SOLVER_PASSES; pass += 1) {
    // 1. Walker <-> Walker symmetric separation
    for (let i = 0; i < walkerCount; i += 1) {
      const a = walkers[i];
      for (let j = i + 1; j < walkerCount; j += 1) {
        const b = walkers[j];
        if (Math.abs(a.y - b.y) >= NPC_VERTICAL_OVERLAP_THRESHOLD_M) continue;

        const minDist = a.radius + b.radius + NPC_SKIN_MARGIN_M;
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const distSq = dx * dx + dz * dz;
        if (distSq >= minDist * minDist) continue;

        let nx: number;
        let nz: number;
        let dist: number;
        if (distSq > 1e-8) {
          dist = Math.sqrt(distSq);
          nx = dx / dist;
          nz = dz / dist;
        } else {
          dist = 0;
          [nx, nz] = deterministicFallbackNormal(i * 31 + j + 1);
        }

        const halfPush = (minDist - dist) * 0.5;
        a.x -= nx * halfPush;
        a.z -= nz * halfPush;
        b.x += nx * halfPush;
        b.z += nz * halfPush;
      }
    }

    // 2. Walker <-> Static NPCs (spots & seats)
    for (let i = 0; i < walkerCount; i += 1) {
      const w = walkers[i];
      for (let sIdx = 0; sIdx < staticBodies.length; sIdx += 1) {
        const s = staticBodies[sIdx];
        if (Math.abs(w.y - s.y) >= NPC_VERTICAL_OVERLAP_THRESHOLD_M) continue;

        const minDist = w.radius + s.radius + NPC_SKIN_MARGIN_M;
        const dx = w.x - s.x;
        const dz = w.z - s.z;
        const distSq = dx * dx + dz * dz;
        if (distSq >= minDist * minDist) continue;

        let nx: number;
        let nz: number;
        let dist: number;
        if (distSq > 1e-8) {
          dist = Math.sqrt(distSq);
          nx = dx / dist;
          nz = dz / dist;
        } else {
          dist = 0;
          [nx, nz] = deterministicFallbackNormal(i * 17 + sIdx + 3);
        }

        const push = minDist - dist;
        w.x += nx * push;
        w.z += nz * push;
      }
    }

    // 3. Walker <-> Player (player stays steady; walker smoothly steps around)
    if (playerObstacle) {
      for (let i = 0; i < walkerCount; i += 1) {
        const w = walkers[i];
        if (
          Math.abs(w.y - playerObstacle.y) >= NPC_VERTICAL_OVERLAP_THRESHOLD_M
        ) {
          continue;
        }

        const minDist = w.radius + playerObstacle.radius + NPC_SKIN_MARGIN_M;
        const dx = w.x - playerObstacle.x;
        const dz = w.z - playerObstacle.z;
        const distSq = dx * dx + dz * dz;
        if (distSq >= minDist * minDist) continue;

        let nx: number;
        let nz: number;
        let dist: number;
        if (distSq > 1e-8) {
          dist = Math.sqrt(distSq);
          nx = dx / dist;
          nz = dz / dist;
        } else {
          dist = 0;
          [nx, nz] = deterministicFallbackNormal(i * 13 + 7);
        }

        const push = minDist - dist;
        w.x += nx * push;
        w.z += nz * push;
      }
    }

    // 4. Walker <-> Solid Jongno Buildings (avoid pushing a sidestepping walker into a wall)
    for (let i = 0; i < walkerCount; i += 1) {
      const w = walkers[i];
      const [rx, rz] = resolveJongnoBuildingCollision(w.x, w.z, null, w.radius);
      w.x = rx;
      w.z = rz;
    }
  }
}

export function createNpcWalkerSimStates(
  walkers: readonly ResolvedNpcWalkerInstance[],
  staticBodies: readonly NpcColliderBody[],
  playerObstacle: PlayerObstacle2D | null = null,
): NpcWalkerSimState[] {
  const states: NpcWalkerSimState[] = walkers.map((walker) => {
    const metrics = buildPolylineMetrics(walker.waypoints);
    const initialDist = walker.initialProgress * metrics.totalLength;
    const sample = samplePolyline(
      walker.waypoints,
      metrics,
      initialDist,
      walker.direction === 1,
    );
    return {
      id: walker.id,
      actorId: walker.actorId,
      waypoints: walker.waypoints,
      metrics,
      speedMps: walker.speedMps,
      radius: getNpcCollisionRadius(walker.actorId),
      dist: initialDist,
      dir: walker.direction,
      x: sample.x,
      y: sample.y,
      z: sample.z,
      vx: Math.sin(sample.yaw) * walker.speedMps,
      vz: Math.cos(sample.yaw) * walker.speedMps,
      yaw: sample.yaw,
      animSpeedRatio: 1,
      stuckSec: 0,
      checkElapsedSec: 0,
      checkX: sample.x,
      checkZ: sample.z,
    };
  });

  resolveWalkerCrowdNonPenetration(states, staticBodies, playerObstacle);
  return states;
}

function accumulateAvoidanceSteer(
  wx: number,
  wz: number,
  wy: number,
  wRadius: number,
  speedMps: number,
  fx: number,
  fz: number,
  ox: number,
  oz: number,
  oy: number,
  oRadius: number,
  steerOut: [number, number],
): void {
  if (Math.abs(wy - oy) >= NPC_VERTICAL_OVERLAP_THRESHOLD_M) return;

  const minDist = wRadius + oRadius + NPC_SKIN_MARGIN_M;
  const detectRange = minDist + AVOIDANCE_LOOKAHEAD_M;
  const toX = ox - wx;
  const toZ = oz - wz;
  const distSq = toX * toX + toZ * toZ;
  if (distSq >= detectRange * detectRange) return;

  const dist = Math.sqrt(distSq) || 1e-4;
  const invDist = 1 / dist;

  // Immediate radial separation spring when entering personal space
  const personalSpace = minDist + 0.45;
  if (dist < personalSpace) {
    const pushWeight = (personalSpace - dist) / 0.45;
    steerOut[0] -= toX * invDist * speedMps * 0.8 * pushWeight;
    steerOut[1] -= toZ * invDist * speedMps * 0.8 * pushWeight;
  }

  // Forward-cone predictive sidestep with right-hand passing preference
  const forwardDot = toX * fx + toZ * fz;
  if (forwardDot <= -0.1 * dist) return;

  // Right-hand horizontal perpendicular to travel direction (fx, fz): (-fz, fx)
  const rightX = -fz;
  const rightZ = fx;
  const lateral = toX * rightX + toZ * rightZ;
  const corridorHalfWidth = minDist + 0.65;
  if (Math.abs(lateral) >= corridorHalfWidth) return;

  // Prefer passing on the right unless obstacle is clearly on our right;
  // if that sidestep direction leads into a solid building wall, choose the open street side instead.
  let passSide = lateral > 0.14 ? -1 : 1;
  const wallProbe = wRadius + 1.15;
  const preferredHitsWall = isInsideSolidBuilding(
    wx + rightX * passSide * wallProbe,
    wz + rightZ * passSide * wallProbe,
    null,
    wRadius + 0.1,
  );
  if (preferredHitsWall) {
    const altHitsWall = isInsideSolidBuilding(
      wx - rightX * passSide * wallProbe,
      wz - rightZ * passSide * wallProbe,
      null,
      wRadius + 0.1,
    );
    if (!altHitsWall) {
      passSide = -passSide;
    }
  }

  const closeness = Math.min(
    1,
    Math.max(0, 1 - (dist - minDist) / AVOIDANCE_LOOKAHEAD_M),
  );
  const lateralUrgency = 1 - Math.abs(lateral) / corridorHalfWidth;
  const steerMag = speedMps * 1.35 * closeness * (0.45 + 0.55 * lateralUrgency);

  steerOut[0] += rightX * passSide * steerMag;
  steerOut[1] += rightZ * passSide * steerMag;
}

/**
 * Advances every walking NPC by `dt` seconds with smooth predictive sidestepping around
 * other NPCs and the player, followed by multi-pass hard non-penetration projection.
 */
export function stepNpcCrowdSimulation(
  walkers: NpcWalkerSimState[],
  staticBodies: readonly NpcColliderBody[],
  playerObstacle: PlayerObstacle2D | null,
  rawDt: number,
): void {
  const dt = Math.min(Math.max(rawDt, 0), 0.1);
  if (dt <= 0 || walkers.length === 0) return;

  const prevX = new Float64Array(walkers.length);
  const prevZ = new Float64Array(walkers.length);
  const lookYaw = new Float64Array(walkers.length);
  const steerScratch: [number, number] = [0, 0];

  // Phase 1: Desired polyline velocity + predictive lateral sidestepping
  for (let i = 0; i < walkers.length; i += 1) {
    const w = walkers[i];
    prevX[i] = w.x;
    prevZ[i] = w.z;

    // Sample current polyline anchor and advance progress gently if walker is currently detouring
    const anchor = samplePolyline(
      w.waypoints,
      w.metrics,
      w.dist,
      w.dir === 1,
    );
    const anchorLag = Math.hypot(anchor.x - w.x, anchor.z - w.z);
    const progressFactor =
      anchorLag < 0.75 ? 1 : Math.max(0.18, 1 - (anchorLag - 0.75) / 2.2);

    let nextDist = w.dist + w.dir * w.speedMps * progressFactor * dt;
    if (nextDist >= w.metrics.totalLength) {
      nextDist = w.metrics.totalLength - (nextDist - w.metrics.totalLength);
      w.dir = -1;
    } else if (nextDist <= 0) {
      nextDist = -nextDist;
      w.dir = 1;
    }
    w.dist = Math.min(Math.max(nextDist, 0), w.metrics.totalLength);

    const lookaheadDist = Math.min(
      Math.max(w.dist + w.dir * POLYLINE_LOOKAHEAD_M, 0),
      w.metrics.totalLength,
    );
    const target = samplePolyline(
      w.waypoints,
      w.metrics,
      lookaheadDist,
      w.dir === 1,
    );
    w.y = target.y;
    lookYaw[i] = target.yaw;

    const toTargetX = target.x - w.x;
    const toTargetZ = target.z - w.z;
    const toTargetLen = Math.hypot(toTargetX, toTargetZ);
    const fx = toTargetLen > 1e-4 ? toTargetX / toTargetLen : Math.sin(target.yaw);
    const fz = toTargetLen > 1e-4 ? toTargetZ / toTargetLen : Math.cos(target.yaw);

    steerScratch[0] = fx * w.speedMps;
    steerScratch[1] = fz * w.speedMps;

    // Sidestep other walkers
    for (let j = 0; j < walkers.length; j += 1) {
      if (i === j) continue;
      const other = walkers[j];
      accumulateAvoidanceSteer(
        w.x,
        w.z,
        w.y,
        w.radius,
        w.speedMps,
        fx,
        fz,
        other.x,
        other.z,
        other.y,
        other.radius,
        steerScratch,
      );
    }

    // Sidestep static NPCs
    for (let sIdx = 0; sIdx < staticBodies.length; sIdx += 1) {
      const s = staticBodies[sIdx];
      accumulateAvoidanceSteer(
        w.x,
        w.z,
        w.y,
        w.radius,
        w.speedMps,
        fx,
        fz,
        s.x,
        s.z,
        s.y,
        s.radius,
        steerScratch,
      );
    }

    // Sidestep the 1st-person player
    if (playerObstacle) {
      accumulateAvoidanceSteer(
        w.x,
        w.z,
        w.y,
        w.radius,
        w.speedMps,
        fx,
        fz,
        playerObstacle.x,
        playerObstacle.z,
        playerObstacle.y,
        playerObstacle.radius,
        steerScratch,
      );
    }

    // Anti-stuck perpendicular escape boost toward the building-free side if progress stalls
    if (w.stuckSec > 0.45) {
      const rightX = -fz;
      const rightZ = fx;
      const probe = w.radius + 0.75;
      const rightBlocked = isInsideSolidBuilding(
        w.x + rightX * probe,
        w.z + rightZ * probe,
        null,
        w.radius + 0.1,
      );
      const escapeSide = rightBlocked ? -1 : 1;
      const escapeStrength = w.speedMps * Math.min(1.1, w.stuckSec * 0.9);
      steerScratch[0] += rightX * escapeSide * escapeStrength;
      steerScratch[1] += rightZ * escapeSide * escapeStrength;
    }

    // Cap steering speed so detours stay natural and never burst faster than brisk walking
    const maxSpeed = w.speedMps * 1.18;
    const mag = Math.hypot(steerScratch[0], steerScratch[1]);
    if (mag > maxSpeed && mag > 1e-4) {
      const scale = maxSpeed / mag;
      steerScratch[0] *= scale;
      steerScratch[1] *= scale;
    }

    // Smooth velocity transition to prevent abrupt jitter
    const velBlend = 1 - Math.exp(-dt * 9);
    w.vx += (steerScratch[0] - w.vx) * velBlend;
    w.vz += (steerScratch[1] - w.vz) * velBlend;

    w.x += w.vx * dt;
    w.z += w.vz * dt;
  }

  // Phase 2: Multi-pass hard non-penetration projection (walkers, static NPCs, player, buildings)
  resolveWalkerCrowdNonPenetration(walkers, staticBodies, playerObstacle);

  // Phase 3: Update facing yaw, walk-cycle speed, and anti-stuck detection from resolved motion
  const yawBlend = 1 - Math.exp(-dt * 7);
  for (let i = 0; i < walkers.length; i += 1) {
    const w = walkers[i];
    const stepX = w.x - prevX[i];
    const stepZ = w.z - prevZ[i];
    const stepLen = Math.hypot(stepX, stepZ);
    const actualSpeed = stepLen / dt;

    w.animSpeedRatio = Math.min(
      1.2,
      Math.max(0.12, actualSpeed / Math.max(w.speedMps, 0.2)),
    );

    // Deadband yaw: ignore micro push-backs or backward bounce so NPCs never spin/jitter in place
    let desiredYaw = lookYaw[i];
    if (actualSpeed > w.speedMps * 0.35 && stepLen > 0.004) {
      const moveYaw = Math.atan2(stepX, stepZ);
      if (Math.abs(normalizeAngleDelta(moveYaw - lookYaw[i])) < 1.85) {
        desiredYaw = moveYaw;
      }
    }
    w.yaw += normalizeAngleDelta(desiredYaw - w.yaw) * yawBlend;

    // Periodic net-displacement check to detect pinning against a corner or player
    w.checkElapsedSec += dt;
    if (w.checkElapsedSec >= 0.45) {
      const netMoved = Math.hypot(w.x - w.checkX, w.z - w.checkZ);
      if (netMoved < 0.14) {
        w.stuckSec += w.checkElapsedSec;
        // If genuinely cornered for >1.6s, politely reverse direction instead of oscillating
        if (w.stuckSec >= 1.6) {
          w.dir = w.dir === 1 ? -1 : 1;
          w.stuckSec = 0;
        }
      } else {
        w.stuckSec = Math.max(0, w.stuckSec - w.checkElapsedSec * 1.5);
      }
      w.checkElapsedSec = 0;
      w.checkX = w.x;
      w.checkZ = w.z;
    }
  }
}

/**
 * Resolves the 1st-person player's desired horizontal position `(nextX, nextZ)` against all live
 * NPCs on the same floor level, then re-enforces building OBB collision so sliding around an NPC
 * next to a wall can never push the player inside a building.
 */
export function resolvePlayerNpcCollision(
  nextX: number,
  nextZ: number,
  playerFootY: number,
  npcs: readonly NpcColliderBody[],
  activePlaceId: string | null,
  playerRadiusM: number = PLAYER_NPC_COLLISION_RADIUS_M,
): [number, number] {
  if (npcs.length === 0) {
    return [nextX, nextZ];
  }

  let x = nextX;
  let z = nextZ;

  for (let pass = 0; pass < 3; pass += 1) {
    let adjusted = false;

    for (let i = 0; i < npcs.length; i += 1) {
      const npc = npcs[i];
      if (Math.abs(npc.y - playerFootY) >= NPC_VERTICAL_OVERLAP_THRESHOLD_M) {
        continue;
      }

      const minDist = playerRadiusM + npc.radius + NPC_SKIN_MARGIN_M;
      const dx = x - npc.x;
      const dz = z - npc.z;
      const distSq = dx * dx + dz * dz;
      if (distSq >= minDist * minDist) continue;

      let nx: number;
      let nz: number;
      let dist: number;
      if (distSq > 1e-8) {
        dist = Math.sqrt(distSq);
        nx = dx / dist;
        nz = dz / dist;
      } else {
        dist = 0;
        [nx, nz] = deterministicFallbackNormal(i + 11);
      }

      const push = minDist - dist;
      x += nx * push;
      z += nz * push;
      adjusted = true;
    }

    if (adjusted) {
      [x, z] = resolveJongnoBuildingCollision(x, z, activePlaceId);
    } else {
      break;
    }
  }

  return [x, z];
}

/**
 * Writes the current snapshot of all active NPCs (walkers + static spots/seats) into `out`
 * in place so per-frame updates incur zero heap allocations.
 */
export function syncLiveNpcColliderBodies(
  walkers: readonly NpcWalkerSimState[],
  staticBodies: readonly NpcColliderBody[],
  out: NpcColliderBody[],
): void {
  const total = walkers.length + staticBodies.length;
  out.length = total;

  let cursor = 0;
  for (let i = 0; i < walkers.length; i += 1) {
    const w = walkers[i];
    const slot = out[cursor];
    if (slot) {
      slot.id = w.id;
      slot.x = w.x;
      slot.y = w.y;
      slot.z = w.z;
      slot.radius = w.radius;
      slot.isMoving = true;
    } else {
      out[cursor] = {
        id: w.id,
        x: w.x,
        y: w.y,
        z: w.z,
        radius: w.radius,
        isMoving: true,
      };
    }
    cursor += 1;
  }

  for (let i = 0; i < staticBodies.length; i += 1) {
    const s = staticBodies[i];
    const slot = out[cursor];
    if (slot) {
      slot.id = s.id;
      slot.x = s.x;
      slot.y = s.y;
      slot.z = s.z;
      slot.radius = s.radius;
      slot.isMoving = false;
    } else {
      out[cursor] = {
        id: s.id,
        x: s.x,
        y: s.y,
        z: s.z,
        radius: s.radius,
        isMoving: false,
      };
    }
    cursor += 1;
  }
}
