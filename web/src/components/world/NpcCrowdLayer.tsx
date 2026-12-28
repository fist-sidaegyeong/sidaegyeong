"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import {
  AnimationMixer,
  LoopRepeat,
  type AnimationClip,
  type Group,
  type Mesh,
  type Object3D,
} from "three";
import { clone as cloneSkinned } from "three/examples/jsm/utils/SkeletonUtils.js";
import type { GLTF } from "three-stdlib";
import { getWorldGlbLoadManager } from "../../lib/world-glb-loader.ts";
import {
  WORLD_ACTOR_ASSETS_BY_ID,
  getActiveNpcCrowd,
  type NpcActorId,
  type NpcAnimationClip,
  type NpcSeatPedestalSpec,
  type ResolvedNpcSeatInstance,
  type ResolvedNpcSpotInstance,
  type ResolvedNpcWalkerInstance,
} from "../../lib/world-npc-schedule.ts";
import type { Vec3Tuple } from "../../lib/world-scene-catalog.ts";
import type { DiurnalPhase } from "../../types/sidaegyeong.ts";

const NOOP_RAYCAST = () => {};

function prepareActorClone(sourceScene: Object3D): Object3D {
  const cloned = cloneSkinned(sourceScene);
  cloned.traverse((obj) => {
    const mesh = obj as Mesh & { isSkinnedMesh?: boolean };
    if (mesh.isMesh) {
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      // Never block building / interactive item pointer clicks behind an NPC
      mesh.raycast = NOOP_RAYCAST;
      // Prevent false frustum culling when skinned animations bend legs/arms (e.g., sit pose)
      if (mesh.isSkinnedMesh) {
        mesh.frustumCulled = false;
      }
    }
  });
  return cloned;
}

function findAnimationClip(
  clips: readonly AnimationClip[] | undefined,
  desired: NpcAnimationClip,
): AnimationClip | null {
  if (!clips || clips.length === 0) return null;
  const exact = clips.find((c) => c.name === desired);
  if (exact) return exact;
  const lower = clips.find((c) => c.name.toLowerCase().includes(desired));
  return lower ?? clips[0] ?? null;
}

function normalizeAngleDelta(delta: number): number {
  let d = delta;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

interface PolylineMetrics {
  segmentLengths: number[];
  cumulative: number[];
  totalLength: number;
}

function buildPolylineMetrics(waypoints: readonly Vec3Tuple[]): PolylineMetrics {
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

function samplePolyline(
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

function StaticNpcInstance({
  gltf,
  clipName,
  position,
  rotationYRad,
  animOffset,
  seatPedestal,
}: {
  gltf: GLTF;
  clipName: "idle" | "browse" | "sit";
  position: Vec3Tuple;
  rotationYRad: number;
  animOffset: number;
  seatPedestal?: NpcSeatPedestalSpec;
}) {
  const { camera } = useThree();
  const groupRef = useRef<Group | null>(null);
  const frameCounterRef = useRef(Math.floor(animOffset * 17));
  const pendingDtRef = useRef(0);

  const clonedScene = useMemo(() => prepareActorClone(gltf.scene), [gltf.scene]);

  const mixer = useMemo(() => {
    const m = new AnimationMixer(clonedScene);
    const clip = findAnimationClip(gltf.animations, clipName);
    if (clip) {
      const action = m.clipAction(clip);
      action.setLoop(LoopRepeat, Infinity);
      action.play();
      if (clip.duration > 0) {
        m.setTime(animOffset * clip.duration);
      }
    }
    return m;
  }, [clonedScene, gltf.animations, clipName, animOffset]);

  useEffect(() => {
    return () => {
      mixer.stopAllAction();
      mixer.uncacheRoot(clonedScene);
    };
  }, [mixer, clonedScene]);

  useFrame((_, rawDelta) => {
    const dt = Math.min(rawDelta, 0.1);
    pendingDtRef.current += dt;
    frameCounterRef.current += 1;

    const dx = position[0] - camera.position.x;
    const dz = position[2] - camera.position.z;
    const distSq = dx * dx + dz * dz;

    const stride = distSq > 165 * 165 ? 6 : distSq > 95 * 95 ? 3 : 1;
    if (frameCounterRef.current % stride !== 0) return;

    mixer.update(pendingDtRef.current);
    pendingDtRef.current = 0;
  });

  const cushionThickness = seatPedestal
    ? Math.min(0.06, seatPedestal.heightM * 0.25)
    : 0;
  const daisHeight = seatPedestal
    ? Math.max(0.04, seatPedestal.heightM - cushionThickness)
    : 0;

  return (
    <group
      ref={groupRef}
      position={[position[0], position[1], position[2]]}
      rotation={[0, rotationYRad, 0]}
    >
      {seatPedestal && (
        <group name="npc_seat_pedestal">
          {/* Traditional dark-wood pyeongsang dais */}
          <mesh
            position={[0, -cushionThickness - daisHeight / 2, 0]}
            castShadow
            receiveShadow
            raycast={NOOP_RAYCAST}
          >
            <boxGeometry
              args={[seatPedestal.widthM, daisHeight, seatPedestal.depthM]}
            />
            <meshStandardMaterial
              color="#4a3423"
              roughness={0.86}
              metalness={0.04}
            />
          </mesh>
          {/* Seated cotton bangseok cushion */}
          <mesh
            position={[0, -cushionThickness / 2, 0.01]}
            castShadow
            receiveShadow
            raycast={NOOP_RAYCAST}
          >
            <boxGeometry
              args={[
                seatPedestal.widthM * 0.78,
                cushionThickness,
                seatPedestal.depthM * 0.86,
              ]}
            />
            <meshStandardMaterial
              color="#3a414c"
              roughness={0.92}
              metalness={0.0}
            />
          </mesh>
        </group>
      )}
      <primitive object={clonedScene} />
    </group>
  );
}

function WalkingNpcInstance({
  gltf,
  walker,
}: {
  gltf: GLTF;
  walker: ResolvedNpcWalkerInstance;
}) {
  const { camera } = useThree();
  const groupRef = useRef<Group | null>(null);
  const metrics = useMemo(
    () => buildPolylineMetrics(walker.waypoints),
    [walker.waypoints],
  );
  const initialSample = useMemo(
    () =>
      samplePolyline(
        walker.waypoints,
        metrics,
        walker.initialProgress * metrics.totalLength,
        walker.direction === 1,
      ),
    [walker.waypoints, metrics, walker.initialProgress, walker.direction],
  );

  const distRef = useRef(walker.initialProgress * metrics.totalLength);
  const dirRef = useRef<1 | -1>(walker.direction);
  const yawRef = useRef(initialSample.yaw);
  const frameCounterRef = useRef(Math.floor(walker.animOffset * 23));
  const pendingAnimDtRef = useRef(0);

  const clonedScene = useMemo(() => prepareActorClone(gltf.scene), [gltf.scene]);

  const mixer = useMemo(() => {
    const m = new AnimationMixer(clonedScene);
    const clip = findAnimationClip(gltf.animations, "walk");
    if (clip) {
      const action = m.clipAction(clip);
      action.setLoop(LoopRepeat, Infinity);
      action.play();
      if (clip.duration > 0) {
        m.setTime(walker.animOffset * clip.duration);
      }
    }
    return m;
  }, [clonedScene, gltf.animations, walker.animOffset]);

  useEffect(() => {
    return () => {
      mixer.stopAllAction();
      mixer.uncacheRoot(clonedScene);
    };
  }, [mixer, clonedScene]);

  useFrame((_, rawDelta) => {
    const dt = Math.min(rawDelta, 0.1);
    let nextDist = distRef.current + dirRef.current * walker.speedMps * dt;
    if (nextDist >= metrics.totalLength) {
      nextDist = metrics.totalLength - (nextDist - metrics.totalLength);
      dirRef.current = -1;
    } else if (nextDist <= 0) {
      nextDist = -nextDist;
      dirRef.current = 1;
    }
    distRef.current = Math.min(Math.max(nextDist, 0), metrics.totalLength);

    const sample = samplePolyline(
      walker.waypoints,
      metrics,
      distRef.current,
      dirRef.current === 1,
    );

    const yawDiff = normalizeAngleDelta(sample.yaw - yawRef.current);
    yawRef.current += yawDiff * Math.min(1, dt * 8);

    if (groupRef.current) {
      groupRef.current.position.set(sample.x, sample.y, sample.z);
      groupRef.current.rotation.y = yawRef.current;
    }

    pendingAnimDtRef.current += dt;
    frameCounterRef.current += 1;
    const dx = sample.x - camera.position.x;
    const dz = sample.z - camera.position.z;
    const distSq = dx * dx + dz * dz;
    const stride = distSq > 165 * 165 ? 6 : distSq > 95 * 95 ? 3 : 1;
    if (frameCounterRef.current % stride === 0) {
      mixer.update(pendingAnimDtRef.current);
      pendingAnimDtRef.current = 0;
    }
  });

  return (
    <group
      ref={groupRef}
      position={[initialSample.x, initialSample.y, initialSample.z]}
      rotation={[0, initialSample.yaw, 0]}
    >
      <primitive object={clonedScene} />
    </group>
  );
}

export interface NpcCrowdLayerProps {
  diurnalPhase: DiurnalPhase;
}

export function NpcCrowdLayer({ diurnalPhase }: NpcCrowdLayerProps) {
  const crowd = useMemo(() => getActiveNpcCrowd(diurnalPhase), [diurnalPhase]);
  const [loadedActors, setLoadedActors] = useState<
    Partial<Record<NpcActorId, GLTF>>
  >({});

  useEffect(() => {
    let active = true;
    const manager = getWorldGlbLoadManager();
    const cancels: Array<() => void> = [];

    for (const actorId of crowd.neededActorIds) {
      const spec = WORLD_ACTOR_ASSETS_BY_ID[actorId];
      const cached = manager.getCached(spec.url);
      if (cached) {
        setLoadedActors((prev) =>
          prev[actorId] === cached ? prev : { ...prev, [actorId]: cached },
        );
        continue;
      }

      const task = manager.load({
        assetId: spec.id,
        url: spec.url,
        stage: "deferred",
        priorityRank: spec.priorityRank,
        // Central Jongno / Danseongsa intersection anchor for camera-based deferred sorting
        position: [12, 0, -18],
      });
      cancels.push(task.cancel);

      task.promise
        .then((gltf) => {
          if (!active) return;
          setLoadedActors((prev) =>
            prev[actorId] === gltf ? prev : { ...prev, [actorId]: gltf },
          );
        })
        .catch(() => {
          // Non-fatal: missing ambient NPC never breaks the 3D world or core Stage 0 scenes
        });
    }

    return () => {
      active = false;
      for (const cancel of cancels) cancel();
    };
  }, [crowd.neededActorIds]);

  return (
    <group name="world_npc_crowd_1926">
      {crowd.walkers.map((walker) => {
        const gltf = loadedActors[walker.actorId];
        if (!gltf) return null;
        return (
          <WalkingNpcInstance
            key={`${diurnalPhase}:${walker.id}`}
            gltf={gltf}
            walker={walker}
          />
        );
      })}

      {crowd.spots.map((spot: ResolvedNpcSpotInstance) => {
        const gltf = loadedActors[spot.actorId];
        if (!gltf) return null;
        return (
          <StaticNpcInstance
            key={`${diurnalPhase}:${spot.id}`}
            gltf={gltf}
            clipName={spot.clip}
            position={spot.position}
            rotationYRad={spot.rotationYRad}
            animOffset={spot.animOffset}
            seatPedestal={spot.seatPedestal}
          />
        );
      })}

      {crowd.seats.map((seat: ResolvedNpcSeatInstance) => {
        const gltf = loadedActors[seat.actorId];
        if (!gltf) return null;
        return (
          <StaticNpcInstance
            key={`${diurnalPhase}:${seat.id}`}
            gltf={gltf}
            clipName="sit"
            position={seat.position}
            rotationYRad={seat.rotationYRad}
            animOffset={seat.animOffset}
          />
        );
      })}
    </group>
  );
}
