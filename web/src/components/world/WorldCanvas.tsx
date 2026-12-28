"use client";

import { OrbitControls } from "@react-three/drei";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { useEffect, useRef } from "react";
import type { ResolvedGlbSelection } from "../../lib/id-validation.ts";
import { MIN_VERIFIED_FRAMES } from "../../lib/world-bridge.ts";
import type { WorldPlacementItem } from "../../types/sidaegyeong.ts";
import { PlacementMesh, type PlacementModelStatus } from "./PlacementMesh.tsx";

export interface VerifiedFirstFrameInfo {
  canvasWidth: number;
  canvasHeight: number;
  frameCount: number;
  cameraValid: boolean;
}

interface WorldCanvasProps {
  placements: WorldPlacementItem[];
  selectedPlacementId: string | null;
  onSelect: (selection: ResolvedGlbSelection, placement: WorldPlacementItem) => void;
  onModelStatusChange?: (
    placementId: string,
    status: PlacementModelStatus,
  ) => void;
  onGlbError?: (placementId: string) => void;
  /** True once manifest and required placement assets have settled for the start spawn. */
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

function BookstoreEnvironment() {
  return (
    <group name="place_bookstore__env">
      {/* Wooden display table top at y=0.81 so books at y=0.85 rest naturally */}
      <mesh position={[0.2, 0.81, -0.1]} receiveShadow castShadow>
        <boxGeometry args={[1.8, 0.06, 1.1]} />
        <meshStandardMaterial color="#3c2a1d" roughness={0.85} />
      </mesh>
      {/* Table legs */}
      {[
        [-0.62, 0.4, -0.58],
        [1.02, 0.4, -0.58],
        [-0.62, 0.4, 0.38],
        [1.02, 0.4, 0.38],
      ].map(([x, y, z], idx) => (
        <mesh key={idx} position={[x, y, z]} castShadow receiveShadow>
          <boxGeometry args={[0.06, 0.8, 0.06]} />
          <meshStandardMaterial color="#2a1d14" roughness={0.9} />
        </mesh>
      ))}
      {/* Floor */}
      <mesh
        position={[0.4, 0, -0.2]}
        rotation={[-Math.PI / 2, 0, 0]}
        receiveShadow
      >
        <planeGeometry args={[10, 10]} />
        <meshStandardMaterial color="#181511" roughness={0.95} />
      </mesh>
    </group>
  );
}

export function WorldCanvas({
  placements,
  selectedPlacementId,
  onSelect,
  onModelStatusChange,
  onGlbError,
  sceneReady = false,
  onFirstFrameVerified,
  onRenderLost,
}: WorldCanvasProps) {
  return (
    <Canvas
      shadows
      dpr={[1, 2]}
      camera={{ position: [1.1, 1.45, 0.9], fov: 42 }}
      style={{ width: "100%", height: "100%", background: "#12100d" }}
    >
      <color attach="background" args={["#12100d"]} />
      <fog attach="fog" args={["#12100d", 4.5, 11]} />

      <ambientLight intensity={0.65} color="#f5e7cf" />
      <directionalLight
        position={[2.5, 4.2, 2.0]}
        intensity={1.35}
        color="#ffe8c2"
        castShadow
        shadow-mapSize-width={1024}
        shadow-mapSize-height={1024}
      />
      <pointLight position={[-1.2, 2.1, -0.8]} intensity={0.55} color="#c9974c" />

      <BookstoreEnvironment />

      {placements.map((placement) => (
        <PlacementMesh
          key={placement.placement_id}
          placement={placement}
          isSelected={placement.placement_id === selectedPlacementId}
          onSelect={onSelect}
          onModelStatusChange={onModelStatusChange}
          onGlbError={onGlbError}
        />
      ))}

      <OrbitControls
        target={[0.2, 0.88, -0.1]}
        enableDamping
        dampingFactor={0.08}
        minDistance={0.55}
        maxDistance={4.2}
        maxPolarAngle={Math.PI / 2 - 0.06}
      />

      <FirstFrameReporter
        sceneReady={sceneReady}
        onFirstFrameVerified={onFirstFrameVerified}
        onRenderLost={onRenderLost}
      />
    </Canvas>
  );
}
