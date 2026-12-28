"use client";

import { OrbitControls } from "@react-three/drei";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import { ACESFilmicToneMapping, Vector3 } from "three";
import type { OrbitControls as OrbitControlsImpl } from "three-stdlib";
import type { ResolvedGlbSelection } from "../../lib/id-validation.ts";
import { MIN_VERIFIED_FRAMES } from "../../lib/world-bridge.ts";
import { getWorldGlbLoadManager } from "../../lib/world-glb-loader.ts";
import {
  PLACE_BOOKSTORE_ASSET,
  WORLD_BASE_ASSETS,
  WORLD_BUILDING_ASSETS,
  localToWorldPoint,
  type CameraPreset,
  type WorldModelAsset,
} from "../../lib/world-scene-catalog.ts";
import type {
  DiurnalPhase,
  WorldPlacementItem,
} from "../../types/sidaegyeong.ts";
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

function CameraController({
  preset,
  nonce,
  isModalOpen,
  onCameraSettled,
}: {
  preset: CameraPreset;
  nonce: number;
  isModalOpen: boolean;
  onCameraSettled?: (
    pos: [number, number, number],
    target: [number, number, number],
  ) => void;
}) {
  const { camera } = useThree();
  const controlsRef = useRef<OrbitControlsImpl | null>(null);
  const animatingRef = useRef(false);
  const initializedRef = useRef(false);
  const desiredPosRef = useRef(new Vector3(...preset.position));
  const desiredTargetRef = useRef(new Vector3(...preset.target));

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

    if (!initializedRef.current) {
      initializedRef.current = true;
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

  // Snapshot current camera position on modal open/close transitions so exact restoration can be verified.
  useEffect(() => {
    reportCamera();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isModalOpen]);

  useFrame((_, delta) => {
    const controls = controlsRef.current;
    if (!controls || !animatingRef.current || isModalOpen) return;

    const alpha = 1 - Math.exp(-Math.min(delta, 0.1) * 5.2);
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
  });

  return (
    <OrbitControls
      ref={controlsRef}
      makeDefault
      enabled={!isModalOpen}
      enableRotate={!isModalOpen}
      enableZoom={!isModalOpen}
      enablePan={!isModalOpen}
      enableDamping
      dampingFactor={0.08}
      minDistance={preset.minDistance}
      maxDistance={preset.maxDistance}
      maxPolarAngle={Math.PI / 2 - 0.03}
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

  const skyColor = isDay ? "#c9d7e3" : "#151a26";
  const fogNear = isDay ? 140 : 75;
  const fogFar = isDay ? 680 : 340;

  return (
    <Canvas
      shadows
      dpr={[1, 1.5]}
      gl={{
        antialias: true,
        powerPreference: "high-performance",
        toneMapping: ACESFilmicToneMapping,
        toneMappingExposure: isDay ? 1.04 : 0.92,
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
      <color attach="background" args={[skyColor]} />
      <fog attach="fog" args={[skyColor, fogNear, fogFar]} />

      {/* 1926-10-01 clear early-autumn afternoon vs warm 19:30 evening lighting */}
      <hemisphereLight
        args={[isDay ? "#eef5ff" : "#3a4c78", isDay ? "#7d6b56" : "#1c1814", isDay ? 0.95 : 0.42]}
      />
      <ambientLight intensity={isDay ? 0.38 : 0.22} color={isDay ? "#fff7ea" : "#b8c6e0"} />
      <directionalLight
        position={isDay ? [85, 115, 65] : [-40, 60, -30]}
        intensity={isDay ? 1.85 : 0.45}
        color={isDay ? "#fff0d6" : "#9ab2dc"}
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

      {/* Bookstore interior illumination so 『님의 침묵』 & wooden shelves read clearly */}
      <pointLight
        position={[bookstoreLightPos[0], bookstoreLightPos[1], bookstoreLightPos[2]]}
        intensity={isDay ? 2.4 : 4.2}
        distance={11}
        decay={1.6}
        color="#ffe2b4"
      />

      {/* Real 300x300m Jongno terrain, Tier-3 quadrant backgrounds & mountain horizon */}
      {WORLD_BASE_ASSETS.map((asset) => (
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

      <CameraController
        preset={cameraPreset}
        nonce={cameraPresetNonce}
        isModalOpen={isModalOpen}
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
