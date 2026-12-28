"use client";

import { Html, OrbitControls } from "@react-three/drei";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import { ACESFilmicToneMapping, Vector3 } from "three";
import type { OrbitControls as OrbitControlsImpl } from "three-stdlib";
import type { ResolvedGlbSelection } from "../../lib/id-validation.ts";
import { MIN_VERIFIED_FRAMES } from "../../lib/world-bridge.ts";
import { getWorldGlbLoadManager } from "../../lib/world-glb-loader.ts";
import {
  GGC_PLAY_BUTTON_POSITION,
  JONGNO_VISIBLE_BASE_ASSETS,
  PLACE_BOOKSTORE_ASSET,
  WORLD_BUILDING_ASSETS,
  ZONE_HORIZON_GGC_HERO_ASSET,
  localToWorldPoint,
  type CameraPreset,
  type WorldModelAsset,
  type WorldZoneId,
} from "../../lib/world-scene-catalog.ts";
import type {
  DiurnalPhase,
  WorldPlacementItem,
} from "../../types/sidaegyeong.ts";
import { AutumnSkyDome } from "./AutumnSkyDome.tsx";
import { NpcCrowdLayer } from "./NpcCrowdLayer.tsx";
import { PlacementMesh, type PlacementModelStatus } from "./PlacementMesh.tsx";
import {
  WorldModelNode,
  type EmbeddedPlacementInfo,
  type WorldAssetLoadStatus,
} from "./WorldModelNode.tsx";

export interface VerifiedFirstFrameInfo {
  canvasWidth: number;
  canvasHeight: number;
  frameCount: number;
  cameraValid: boolean;
}

interface WorldCanvasProps {
  placements: WorldPlacementItem[];
  embeddedPlacementIds: ReadonlySet<string>;
  inspectablePlacementIds: ReadonlySet<string>;
  selectedPlacementId: string | null;
  activePlaceId: string | null;
  activeZone: WorldZoneId;
  cameraPreset: CameraPreset;
  cameraPresetNonce: number;
  diurnalPhase: DiurnalPhase;
  isModalOpen: boolean;
  assetRetryNonces: Readonly<Record<string, number>>;
  placementRetryNonce: number;
  onSelectManifestPlacement: (
    selection: ResolvedGlbSelection,
    placement: WorldPlacementItem,
  ) => void;
  onSelectEmbeddedItem: (selection: ResolvedGlbSelection) => void;
  onEnterPlace: (asset: WorldModelAsset) => void;
  onFocusExterior: (asset: WorldModelAsset) => void;
  onPlayGgcCutscene?: () => void;
  onAssetStatusChange: (
    assetId: string,
    status: WorldAssetLoadStatus,
    error?: string,
  ) => void;
  onEmbeddedPlacements: (
    assetId: string,
    items: EmbeddedPlacementInfo[],
  ) => void;
  onModelStatusChange?: (
    placementId: string,
    status: PlacementModelStatus,
  ) => void;
  onGlbError?: (placementId: string) => void;
  onCameraSettled?: (
    pos: [number, number, number],
    target: [number, number, number],
  ) => void;
  sceneReady?: boolean;
  onFirstFrameVerified?: (info: VerifiedFirstFrameInfo) => void;
  onRenderLost?: (reason: string) => void;
}

function DiurnalRendererSync({ exposure }: { exposure: number }) {
  const { gl } = useThree();
  useEffect(() => {
    gl.toneMappingExposure = exposure;
  }, [gl, exposure]);
  return null;
}

function FirstFrameReporter({
  sceneReady,
  onFirstFrameVerified,
  onRenderLost,
}: {
  sceneReady: boolean;
  onFirstFrameVerified?: (info: VerifiedFirstFrameInfo) => void;
  onRenderLost?: (reason: string) => void;
}) {
  const { gl } = useThree();
  const frameCountRef = useRef(0);
  const emittedRef = useRef(false);
  const contextLostRef = useRef(false);

  useEffect(() => {
    if (!sceneReady) {
      frameCountRef.current = 0;
      emittedRef.current = false;
    }
  }, [sceneReady]);

  useEffect(() => {
    const canvas = gl.domElement;
    const handleContextLost = () => {
      contextLostRef.current = true;
      frameCountRef.current = 0;
      emittedRef.current = false;
      onRenderLost?.("webglcontextlost");
    };
    const handleContextRestored = () => {
      contextLostRef.current = false;
      frameCountRef.current = 0;
      emittedRef.current = false;
    };

    canvas.addEventListener("webglcontextlost", handleContextLost);
    canvas.addEventListener("webglcontextrestored", handleContextRestored);
    return () => {
      canvas.removeEventListener("webglcontextlost", handleContextLost);
      canvas.removeEventListener("webglcontextrestored", handleContextRestored);
    };
  }, [gl, onRenderLost]);

  useFrame(({ gl: renderer, camera, scene }) => {
    if (
      !sceneReady ||
      emittedRef.current ||
      contextLostRef.current ||
      !onFirstFrameVerified
    ) {
      return;
    }

    const canvas = renderer.domElement;
    const hasCanvasSize =
      canvas.width > 0 &&
      canvas.height > 0 &&
      canvas.clientWidth > 0 &&
      canvas.clientHeight > 0;
    const cameraValid = Boolean(
      camera && (camera as { isCamera?: boolean }).isCamera,
    );
    const hasSceneContent = scene.children.length > 0;

    if (!hasCanvasSize || !cameraValid || !hasSceneContent) {
      return;
    }

    frameCountRef.current += 1;
    if (frameCountRef.current >= MIN_VERIFIED_FRAMES) {
      emittedRef.current = true;
      onFirstFrameVerified({
        canvasWidth: canvas.clientWidth,
        canvasHeight: canvas.clientHeight,
        frameCount: frameCountRef.current,
        cameraValid: true,
      });
    }
  });

  return null;
}

function isEditableKeyboardTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

const MOVE_KEY_CODES = new Set([
  "KeyW",
  "KeyA",
  "KeyS",
  "KeyD",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "ShiftLeft",
  "ShiftRight",
]);

function CameraController({
  preset,
  nonce,
  isModalOpen,
  isInterior,
  onCameraSettled,
}: {
  preset: CameraPreset;
  nonce: number;
  isModalOpen: boolean;
  isInterior: boolean;
  onCameraSettled?: (
    pos: [number, number, number],
    target: [number, number, number],
  ) => void;
}) {
  const { camera, gl } = useThree();
  const controlsRef = useRef<OrbitControlsImpl | null>(null);
  const animatingRef = useRef(false);
  const initializedRef = useRef(false);
  const prevZoneRef = useRef<WorldZoneId>(preset.zone);
  const desiredPosRef = useRef(new Vector3(...preset.position));
  const desiredTargetRef = useRef(new Vector3(...preset.target));
  const pressedKeysRef = useRef<Set<string>>(new Set());
  const wasMovingRef = useRef(false);
  const forwardVecRef = useRef(new Vector3());
  const rightVecRef = useRef(new Vector3());
  const moveDeltaRef = useRef(new Vector3());
  const worldUpRef = useRef(new Vector3(0, 1, 0));

  const reportCamera = () => {
    const t = controlsRef.current?.target ?? desiredTargetRef.current;
    const posTuple: [number, number, number] = [
      Number(camera.position.x.toFixed(3)),
      Number(camera.position.y.toFixed(3)),
      Number(camera.position.z.toFixed(3)),
    ];
    const targetTuple: [number, number, number] = [
      Number(t.x.toFixed(3)),
      Number(t.y.toFixed(3)),
      Number(t.z.toFixed(3)),
    ];
    // Dynamically reprioritize unstarted deferred GLB fetches toward the active camera view
    getWorldGlbLoadManager().updateCameraFocus(posTuple, targetTuple);
    if (!onCameraSettled) return;
    onCameraSettled(posTuple, targetTuple);
  };

  useEffect(() => {
    desiredPosRef.current.set(
      preset.position[0],
      preset.position[1],
      preset.position[2],
    );
    desiredTargetRef.current.set(
      preset.target[0],
      preset.target[1],
      preset.target[2],
    );

    const zoneChanged = prevZoneRef.current !== preset.zone;
    prevZoneRef.current = preset.zone;

    if (!initializedRef.current || zoneChanged) {
      initializedRef.current = true;
      pressedKeysRef.current.clear();
      wasMovingRef.current = false;
      camera.position.copy(desiredPosRef.current);
      if (controlsRef.current) {
        controlsRef.current.target.copy(desiredTargetRef.current);
        controlsRef.current.update();
      } else {
        camera.lookAt(desiredTargetRef.current);
      }
      animatingRef.current = false;
      reportCamera();
      return;
    }

    animatingRef.current = true;
  }, [preset, nonce, camera]);

  // Snapshot current camera position on modal open/close transitions and clear stuck keys.
  useEffect(() => {
    if (isModalOpen) {
      pressedKeysRef.current.clear();
      wasMovingRef.current = false;
    }
    reportCamera();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isModalOpen]);

  // WASD / Arrow keyboard exploration controls (works regardless of Korean/English IME via event.code)
  useEffect(() => {
    const clearKeys = () => {
      if (pressedKeysRef.current.size > 0) {
        pressedKeysRef.current.clear();
        if (wasMovingRef.current) {
          wasMovingRef.current = false;
          reportCamera();
        }
      }
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (isModalOpen) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (isEditableKeyboardTarget(event.target)) return;
      if (!MOVE_KEY_CODES.has(event.code)) return;

      if (
        event.code === "ArrowUp" ||
        event.code === "ArrowDown" ||
        event.code === "ArrowLeft" ||
        event.code === "ArrowRight"
      ) {
        event.preventDefault();
      }
      pressedKeysRef.current.add(event.code);
    };

    const onKeyUp = (event: KeyboardEvent) => {
      if (!MOVE_KEY_CODES.has(event.code)) return;
      pressedKeysRef.current.delete(event.code);
    };

    const onCanvasPointerDown = () => {
      if (document.activeElement instanceof HTMLElement && document.activeElement !== gl.domElement) {
        document.activeElement.blur();
      }
      window.focus();
    };

    const canvas = gl.domElement;
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", clearKeys);
    document.addEventListener("visibilitychange", clearKeys);
    canvas.addEventListener("pointerdown", onCanvasPointerDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", clearKeys);
      document.removeEventListener("visibilitychange", clearKeys);
      canvas.removeEventListener("pointerdown", onCanvasPointerDown);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isModalOpen, gl]);

  useFrame((_, delta) => {
    const controls = controlsRef.current;
    if (!controls || isModalOpen) return;

    const clampedDelta = Math.min(delta, 0.1);
    const keys = pressedKeysRef.current;
    const forwardInput =
      (keys.has("KeyW") || keys.has("ArrowUp") ? 1 : 0) -
      (keys.has("KeyS") || keys.has("ArrowDown") ? 1 : 0);
    const strafeInput =
      (keys.has("KeyD") || keys.has("ArrowRight") ? 1 : 0) -
      (keys.has("KeyA") || keys.has("ArrowLeft") ? 1 : 0);

    if (forwardInput !== 0 || strafeInput !== 0) {
      animatingRef.current = false;
      wasMovingRef.current = true;

      const forward = forwardVecRef.current;
      camera.getWorldDirection(forward);
      forward.y = 0;
      if (forward.lengthSq() < 1e-6) {
        forward.set(0, 0, -1);
      } else {
        forward.normalize();
      }

      const right = rightVecRef.current;
      right.crossVectors(forward, worldUpRef.current).normalize();

      const moveDelta = moveDeltaRef.current;
      moveDelta.set(0, 0, 0);
      if (forwardInput !== 0) moveDelta.addScaledVector(forward, forwardInput);
      if (strafeInput !== 0) moveDelta.addScaledVector(right, strafeInput);
      if (moveDelta.lengthSq() > 1) moveDelta.normalize();

      const sprint = keys.has("ShiftLeft") || keys.has("ShiftRight");
      const baseSpeed = isInterior ? 3.2 : 11.5;
      const speed = sprint ? baseSpeed * 2.15 : baseSpeed;
      moveDelta.multiplyScalar(speed * clampedDelta);

      const minX = preset.zone === "ggc" ? -30 : -175;
      const maxX = preset.zone === "ggc" ? 30 : 175;
      const minZ = preset.zone === "ggc" ? 28 : -175;
      const maxZ = preset.zone === "ggc" ? 66 : 175;

      const nextCamX = Math.max(minX, Math.min(maxX, camera.position.x + moveDelta.x));
      const nextCamY = Math.max(preset.minCameraY, Math.min(preset.maxCameraY, camera.position.y));
      const nextCamZ = Math.max(minZ, Math.min(maxZ, camera.position.z + moveDelta.z));

      const appliedX = nextCamX - camera.position.x;
      const appliedZ = nextCamZ - camera.position.z;

      camera.position.set(nextCamX, nextCamY, nextCamZ);
      controls.target.set(
        controls.target.x + appliedX,
        Math.max(preset.minTargetY, Math.min(preset.maxTargetY, controls.target.y)),
        controls.target.z + appliedZ,
      );
      controls.update();
      return;
    }

    if (wasMovingRef.current) {
      wasMovingRef.current = false;
      reportCamera();
    }

    if (animatingRef.current) {
      const alpha = 1 - Math.exp(-clampedDelta * 5.2);
      camera.position.lerp(desiredPosRef.current, alpha);
      controls.target.lerp(desiredTargetRef.current, alpha);
      controls.update();

      if (
        camera.position.distanceToSquared(desiredPosRef.current) < 0.002 &&
        controls.target.distanceToSquared(desiredTargetRef.current) < 0.002
      ) {
        camera.position.copy(desiredPosRef.current);
        controls.target.copy(desiredTargetRef.current);
        controls.update();
        animatingRef.current = false;
        reportCamera();
      }
    }

    // Enforce grounded 1st-person pedestrian eye height every frame while shifting controls.target.y
    // by the identical delta so vertical pitch look-up/down stays completely smooth with zero OrbitControls fight.
    let clamped = false;
    const prevCamY = camera.position.y;
    const clampedCamY = Math.max(
      preset.minCameraY,
      Math.min(preset.maxCameraY, prevCamY),
    );
    if (clampedCamY !== prevCamY) {
      const dy = clampedCamY - prevCamY;
      camera.position.y = clampedCamY;
      controls.target.y = Math.max(
        preset.minTargetY,
        Math.min(preset.maxTargetY, controls.target.y + dy),
      );
      clamped = true;
    }
    if (controls.target.y < preset.minTargetY) {
      controls.target.y = preset.minTargetY;
      clamped = true;
    } else if (controls.target.y > preset.maxTargetY) {
      controls.target.y = preset.maxTargetY;
      clamped = true;
    }
    if (preset.zone === "ggc") {
      if (camera.position.x < -30) {
        camera.position.x = -30;
        clamped = true;
      } else if (camera.position.x > 30) {
        camera.position.x = 30;
        clamped = true;
      }
      if (camera.position.z < 28) {
        camera.position.z = 28;
        clamped = true;
      } else if (camera.position.z > 66) {
        camera.position.z = 66;
        clamped = true;
      }
    }
    if (clamped) {
      controls.update();
    }
  });

  return (
    <OrbitControls
      ref={controlsRef}
      makeDefault
      enabled={!isModalOpen}
      enableRotate={!isModalOpen}
      enableZoom={!isModalOpen}
      enablePan={!isModalOpen}
      screenSpacePanning={false}
      enableDamping
      dampingFactor={0.08}
      minDistance={preset.minDistance}
      maxDistance={preset.maxDistance}
      minPolarAngle={preset.minPolarAngle}
      maxPolarAngle={preset.maxPolarAngle}
      onStart={() => {
        animatingRef.current = false;
      }}
      onEnd={() => {
        reportCamera();
      }}
    />
  );
}

export function WorldCanvas({
  placements,
  embeddedPlacementIds,
  inspectablePlacementIds,
  selectedPlacementId,
  activePlaceId,
  activeZone,
  cameraPreset,
  cameraPresetNonce,
  diurnalPhase,
  isModalOpen,
  assetRetryNonces,
  placementRetryNonce,
  onSelectManifestPlacement,
  onSelectEmbeddedItem,
  onEnterPlace,
  onFocusExterior,
  onPlayGgcCutscene,
  onAssetStatusChange,
  onEmbeddedPlacements,
  onModelStatusChange,
  onGlbError,
  onCameraSettled,
  sceneReady = false,
  onFirstFrameVerified,
  onRenderLost,
}: WorldCanvasProps) {
  const isDay = diurnalPhase === "day";

  // Never double-place a standalone book GLB when that placement_id is already embedded inside a loaded building GLB.
  const standalonePlacements = useMemo(
    () =>
      placements.filter((p) => !embeddedPlacementIds.has(p.placement_id)),
    [placements, embeddedPlacementIds],
  );

  // Subtle warm interior fill light positioned inside place_bookstore ceiling so books & shelves are clearly legible.
  const bookstoreLightPos = useMemo(
    () => localToWorldPoint(PLACE_BOOKSTORE_ASSET, [0, 2.55, -0.4]),
    [],
  );

  // 1926-10-01 crystal-clear early-autumn sky fallback + clean far atmospheric perspective
  const skyColor = isDay ? "#2d82e0" : "#112d66";
  const fogColor = isDay ? "#8cc7f6" : "#234780";
  const fogNear = isDay ? 320 : 280;
  const fogFar = isDay ? 2100 : 1750;
  const exposure = isDay ? 1.04 : 1.18;

  return (
    <Canvas
      shadows
      dpr={[1, 1.5]}
      gl={{
        antialias: true,
        powerPreference: "high-performance",
        toneMapping: ACESFilmicToneMapping,
        toneMappingExposure: exposure,
      }}
      camera={{
        position: [
          cameraPreset.position[0],
          cameraPreset.position[1],
          cameraPreset.position[2],
        ],
        fov: 46,
        near: 0.1,
        far: 2600,
      }}
      style={{ width: "100%", height: "100%", background: skyColor }}
    >
      <DiurnalRendererSync exposure={exposure} />
      <color attach="background" args={[skyColor]} />
      <AutumnSkyDome diurnalPhase={diurnalPhase} />
      <fog attach="fog" args={[fogColor, fogNear, fogFar]} />

      {/* 1926-10-01 crystal-clear early-autumn afternoon vs cloudless luminous cobalt twilight & warm gaslit 19:30 evening */}
      <hemisphereLight
        args={[
          isDay ? "#8ecbff" : "#8cb8ff",
          isDay ? "#857058" : "#6d5843",
          isDay ? 0.95 : 1.15,
        ]}
      />
      <ambientLight
        intensity={isDay ? 0.34 : 0.62}
        color={isDay ? "#fff8ec" : "#dce8ff"}
      />
      <directionalLight
        position={isDay ? [85, 115, 65] : [-40, 60, -30]}
        intensity={isDay ? 1.95 : 1.15}
        color={isDay ? "#fff1d4" : "#c8dfff"}
        castShadow
        shadow-mapSize-width={1024}
        shadow-mapSize-height={1024}
        shadow-camera-near={10}
        shadow-camera-far={340}
        shadow-camera-left={-130}
        shadow-camera-right={130}
        shadow-camera-top={130}
        shadow-camera-bottom={-130}
      />
      {!isDay && (
        <directionalLight
          position={[60, 45, 50]}
          intensity={0.42}
          color="#ffcf94"
        />
      )}

      {/* Bookstore interior illumination & warm evening street/plaza gaslight pools (Jongno zone only) */}
      {activeZone === "jongno" && (
        <>
          <pointLight
            position={[
              bookstoreLightPos[0],
              bookstoreLightPos[1],
              bookstoreLightPos[2],
            ]}
            intensity={isDay ? 2.4 : 5.5}
            distance={isDay ? 11 : 13}
            decay={isDay ? 1.6 : 1.4}
            color="#ffe2b4"
          />
          {!isDay && (
            <>
              {/* Central Jongno intersection & bookstore frontage warm streetlamp glow */}
              <pointLight
                position={[24, 9.5, 4]}
                intensity={9.0}
                distance={85}
                decay={1.35}
                color="#ffd396"
              />
              {/* Jongno Night Market carbide gas lamps illuminating all 4 stalls & crowd */}
              <pointLight
                position={[-46, 5.2, 13.9]}
                intensity={14.0}
                distance={58}
                decay={1.35}
                color="#ffdf9e"
              />
              {/* Danseongsa front plaza & 〈Arirang〉 premiere marquee glow */}
              <pointLight
                position={[21, 7.5, -42]}
                intensity={14.0}
                distance={65}
                decay={1.35}
                color="#ffd99c"
              />
              {/* Danseongsa interior cinema ambient so 1F/2F audience & police dais read clearly */}
              <pointLight
                position={[21, 5.5, -57.5]}
                intensity={8.5}
                distance={30}
                decay={1.4}
                color="#ffe2b0"
              />
              {/* Donhwamun-ro west dining street (Seolleongtang, Seonsuljip, Myeongwolgwan) */}
              <pointLight
                position={[-36, 7.5, -50]}
                intensity={11.0}
                distance={68}
                decay={1.35}
                color="#ffd191"
              />
            </>
          )}
        </>
      )}

      {activeZone === "jongno" ? (
        <>
          {/* Real 300x300m Jongno terrain, Tier-3 quadrant backgrounds & mountain horizon (GGC omitted from intersection sightline) */}
          {JONGNO_VISIBLE_BASE_ASSETS.map((asset) => (
            <WorldModelNode
              key={asset.id}
              asset={asset}
              retryNonce={assetRetryNonces[asset.id] ?? 0}
              diurnalPhase={diurnalPhase}
              selectedPlacementId={selectedPlacementId}
              activePlaceId={activePlaceId}
              inspectablePlacementIds={inspectablePlacementIds}
              onStatusChange={onAssetStatusChange}
              onSelectItem={onSelectEmbeddedItem}
              onEnterPlace={onEnterPlace}
              onFocusExterior={onFocusExterior}
            />
          ))}

          {/* Real Tier 1 enterable buildings (bookstore, danseongsa, seolleongtang, ...) & Tier 2 exterior buildings */}
          {WORLD_BUILDING_ASSETS.map((asset) => (
            <WorldModelNode
              key={asset.id}
              asset={asset}
              retryNonce={assetRetryNonces[asset.id] ?? 0}
              diurnalPhase={diurnalPhase}
              selectedPlacementId={selectedPlacementId}
              activePlaceId={activePlaceId}
              inspectablePlacementIds={inspectablePlacementIds}
              onStatusChange={onAssetStatusChange}
              onEmbeddedPlacements={onEmbeddedPlacements}
              onSelectItem={onSelectEmbeddedItem}
              onEnterPlace={onEnterPlace}
              onFocusExterior={onFocusExterior}
            />
          ))}

          {/* Standalone manifest placements NOT already embedded inside a loaded building GLB */}
          {standalonePlacements.map((placement) => (
            <PlacementMesh
              key={placement.placement_id}
              placement={placement}
              retryNonce={placementRetryNonce}
              isSelected={placement.placement_id === selectedPlacementId}
              onSelect={onSelectManifestPlacement}
              onModelStatusChange={onModelStatusChange}
              onGlbError={onGlbError}
            />
          ))}

          {/* 1926 Jongno street pedestrians, storefront browsers, and Danseongsa audience/police seat */}
          <NpcCrowdLayer diurnalPhase={diurnalPhase} />
        </>
      ) : (
        <>
          {/* Full 1:1 Hero Plaza GLB for Joseon Government-General Building reached via Historical Map fast-travel */}
          <WorldModelNode
            key={ZONE_HORIZON_GGC_HERO_ASSET.id}
            asset={ZONE_HORIZON_GGC_HERO_ASSET}
            retryNonce={assetRetryNonces[ZONE_HORIZON_GGC_HERO_ASSET.id] ?? 0}
            diurnalPhase={diurnalPhase}
            selectedPlacementId={selectedPlacementId}
            activePlaceId={activePlaceId}
            inspectablePlacementIds={inspectablePlacementIds}
            onStatusChange={onAssetStatusChange}
            onSelectItem={onSelectEmbeddedItem}
            onEnterPlace={onEnterPlace}
            onFocusExterior={onFocusExterior}
          />
          {!isModalOpen && onPlayGgcCutscene && (
            <Html
              position={[
                GGC_PLAY_BUTTON_POSITION[0],
                GGC_PLAY_BUTTON_POSITION[1],
                GGC_PLAY_BUTTON_POSITION[2],
              ]}
              center
              zIndexRange={[18, 0]}
            >
              <button
                type="button"
                className="ggc-play-hotspot"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  onPlayGgcCutscene();
                }}
                aria-label="조선총독부 컷신 재생 (그 터의 백 년)"
                title="조선총독부 컷신 재생"
              >
                <span className="ggc-play-pulse" aria-hidden="true" />
                <span className="ggc-play-circle" aria-hidden="true">
                  <svg
                    width="28"
                    height="28"
                    viewBox="0 0 24 24"
                    fill="currentColor"
                  >
                    <path d="M8 5.14v13.72a1 1 0 0 0 1.53.85l10.6-6.86a1 1 0 0 0 0-1.7L9.53 4.29A1 1 0 0 0 8 5.14Z" />
                  </svg>
                </span>
                <span className="ggc-play-label">컷신 재생</span>
              </button>
            </Html>
          )}
          {!isDay && (
            <pointLight
              position={[0, 14, 38]}
              intensity={10.5}
              distance={110}
              decay={1.3}
              color="#ffdca0"
            />
          )}
        </>
      )}

      <CameraController
        preset={cameraPreset}
        nonce={cameraPresetNonce}
        isModalOpen={isModalOpen}
        isInterior={activePlaceId !== null && activeZone === "jongno"}
        onCameraSettled={onCameraSettled}
      />

      <FirstFrameReporter
        sceneReady={sceneReady}
        onFirstFrameVerified={onFirstFrameVerified}
        onRenderLost={onRenderLost}
      />
    </Canvas>
  );
}
