"use client";

import { OrbitControls } from "@react-three/drei";
import { Canvas } from "@react-three/fiber";
import type { ResolvedGlbSelection } from "../../lib/id-validation.ts";
import type { WorldPlacementItem } from "../../types/sidaegyeong.ts";
import { PlacementMesh, type PlacementModelStatus } from "./PlacementMesh.tsx";

interface WorldCanvasProps {
  placements: WorldPlacementItem[];
  selectedPlacementId: string | null;
  onSelect: (selection: ResolvedGlbSelection, placement: WorldPlacementItem) => void;
  onModelStatusChange?: (
    placementId: string,
    status: PlacementModelStatus,
  ) => void;
  onGlbError?: (placementId: string) => void;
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
    </Canvas>
  );
}
