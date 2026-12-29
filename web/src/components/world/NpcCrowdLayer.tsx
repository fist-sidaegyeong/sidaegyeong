"use client";

import { useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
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
  PLAYER_NPC_COLLISION_RADIUS_M,
  buildStaticNpcColliders,
  createNpcWalkerSimStates,
  stepNpcCrowdSimulation,
  syncLiveNpcColliderBodies,
  type NpcColliderBody,
  type NpcWalkerSimState,
  type PlayerObstacle2D,
} from "../../lib/world-npc-collision.ts";
import {
  WORLD_ACTOR_ASSETS_BY_ID,
  getActiveNpcCrowd,
  type NpcActorId,
  type NpcAnimationClip,
  type NpcSeatPedestalSpec,
  type ResolvedNpcSeatInstance,
  type ResolvedNpcSpotInstance,
} from "../../lib/world-npc-schedule.ts";
import {
  FIRST_PERSON_EYE_HEIGHT_M,
  type Vec3Tuple,
} from "../../lib/world-scene-catalog.ts";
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
  simState,
  animOffset,
}: {
  gltf: GLTF;
  simState: NpcWalkerSimState;
  animOffset: number;
}) {
  const { camera } = useThree();
  const groupRef = useRef<Group | null>(null);
  const frameCounterRef = useRef(Math.floor(animOffset * 23));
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
        m.setTime(animOffset * clip.duration);
      }
    }
    return m;
  }, [clonedScene, gltf.animations, animOffset]);

  useEffect(() => {
    return () => {
      mixer.stopAllAction();
      mixer.uncacheRoot(clonedScene);
    };
  }, [mixer, clonedScene]);

  useFrame((_, rawDelta) => {
    const dt = Math.min(rawDelta, 0.1);

    if (groupRef.current) {
      groupRef.current.position.set(simState.x, simState.y, simState.z);
      groupRef.current.rotation.y = simState.yaw;
    }

    pendingAnimDtRef.current += dt * simState.animSpeedRatio;
    frameCounterRef.current += 1;
    const dx = simState.x - camera.position.x;
    const dz = simState.z - camera.position.z;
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
      position={[simState.x, simState.y, simState.z]}
      rotation={[0, simState.yaw, 0]}
    >
      <primitive object={clonedScene} />
    </group>
  );
}

export interface NpcCrowdLayerProps {
  diurnalPhase: DiurnalPhase;
  npcCollidersRef?: MutableRefObject<NpcColliderBody[]>;
}

export function NpcCrowdLayer({
  diurnalPhase,
  npcCollidersRef,
}: NpcCrowdLayerProps) {
  const { camera } = useThree();
  const crowd = useMemo(() => getActiveNpcCrowd(diurnalPhase), [diurnalPhase]);
  const [loadedActors, setLoadedActors] = useState<
    Partial<Record<NpcActorId, GLTF>>
  >({});

  // Persistent walker simulation state map for the current diurnal phase so newly downloaded
  // actor GLBs join the crowd smoothly without resetting already-walking NPCs.
  const simMapRef = useRef<Map<string, NpcWalkerSimState>>(new Map());
  const simPhaseRef = useRef<DiurnalPhase>(diurnalPhase);
  if (simPhaseRef.current !== diurnalPhase) {
    simPhaseRef.current = diurnalPhase;
    simMapRef.current.clear();
  }

  const activeStaticBodies = useMemo(() => {
    const loadedSpots = crowd.spots.filter((s) => Boolean(loadedActors[s.actorId]));
    const loadedSeats = crowd.seats.filter((s) => Boolean(loadedActors[s.actorId]));
    return buildStaticNpcColliders(loadedSpots, loadedSeats);
  }, [crowd.spots, crowd.seats, loadedActors]);

  const activeWalkerEntries = useMemo(() => {
    const simMap = simMapRef.current;
    const loadedWalkers = crowd.walkers.filter((w) =>
      Boolean(loadedActors[w.actorId]),
    );
    const missing = loadedWalkers.filter((w) => !simMap.has(w.id));
    if (missing.length > 0) {
      const freshStates = createNpcWalkerSimStates(missing, activeStaticBodies);
      for (const st of freshStates) {
        simMap.set(st.id, st);
      }
    }

    const entries: Array<{
      id: string;
      gltf: GLTF;
      simState: NpcWalkerSimState;
      animOffset: number;
    }> = [];
    for (const w of loadedWalkers) {
      const gltf = loadedActors[w.actorId];
      const simState = simMap.get(w.id);
      if (gltf && simState) {
        entries.push({
          id: w.id,
          gltf,
          simState,
          animOffset: w.animOffset,
        });
      }
    }
    return entries;
  }, [crowd.walkers, loadedActors, activeStaticBodies]);

  const activeWalkerSims = useMemo(
    () => activeWalkerEntries.map((entry) => entry.simState),
    [activeWalkerEntries],
  );

  const playerObstacleRef = useRef<PlayerObstacle2D>({
    x: 0,
    y: 0,
    z: 0,
    radius: PLAYER_NPC_COLLISION_RADIUS_M,
  });

  // Immediately publish loaded static + walker colliders to WorldCanvas, and clear on unmount
  useEffect(() => {
    if (!npcCollidersRef) return;
    syncLiveNpcColliderBodies(
      activeWalkerSims,
      activeStaticBodies,
      npcCollidersRef.current,
    );
  }, [activeWalkerSims, activeStaticBodies, npcCollidersRef]);

  useEffect(() => {
    return () => {
      if (npcCollidersRef) {
        npcCollidersRef.current.length = 0;
      }
    };
  }, [npcCollidersRef]);

  // Single centralized per-frame crowd avoidance & non-penetration step
  useFrame((_, rawDelta) => {
    const playerObs = playerObstacleRef.current;
    playerObs.x = camera.position.x;
    playerObs.y = Math.max(0, camera.position.y - FIRST_PERSON_EYE_HEIGHT_M);
    playerObs.z = camera.position.z;
    playerObs.radius = PLAYER_NPC_COLLISION_RADIUS_M;

    stepNpcCrowdSimulation(
      activeWalkerSims,
      activeStaticBodies,
      playerObs,
      rawDelta,
    );

    if (npcCollidersRef) {
      syncLiveNpcColliderBodies(
        activeWalkerSims,
        activeStaticBodies,
        npcCollidersRef.current,
      );
    }
  });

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
      {activeWalkerEntries.map((entry) => (
        <WalkingNpcInstance
          key={`${diurnalPhase}:${entry.id}`}
          gltf={entry.gltf}
          simState={entry.simState}
          animOffset={entry.animOffset}
        />
      ))}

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
