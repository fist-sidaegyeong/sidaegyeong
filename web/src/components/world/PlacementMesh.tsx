"use client";

import React, { Component, Suspense, useEffect, useMemo, useState } from "react";
import type { ThreeEvent } from "@react-three/fiber";
import { useGLTF } from "@react-three/drei";
import type { Object3D } from "three";
import {
  resolveGlbNodeSelection,
  type NodeLike,
  type ResolvedGlbSelection,
} from "../../lib/id-validation.ts";
import type { WorldPlacementItem } from "../../types/sidaegyeong.ts";

interface PlacementMeshProps {
  placement: WorldPlacementItem;
  isSelected: boolean;
  onSelect: (selection: ResolvedGlbSelection, placement: WorldPlacementItem) => void;
}

class GlbErrorBoundary extends Component<
  { fallback: React.ReactNode; children: React.ReactNode },
  { hasError: boolean }
> {
  constructor(props: { fallback: React.ReactNode; children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(): { hasError: boolean } {
    return { hasError: true };
  }

  render() {
    if (this.state.hasError) {
      return this.props.fallback;
    }
    return this.props.children;
  }
}

function LoadedGlbModel({
  url,
  placement,
}: {
  url: string;
  placement: WorldPlacementItem;
}) {
  const gltf = useGLTF(url);
  const cloned = useMemo(() => {
    const sceneCopy = gltf.scene.clone(true);
    // Ensure root has PR #8 extras in userData as fallback if exporter omitted them
    if (!sceneCopy.userData?.entity_id) {
      sceneCopy.userData = {
        ...sceneCopy.userData,
        entity_id: placement.entity_id,
        placement_id: placement.placement_id,
        place_id: placement.place_id,
        era_variant: placement.era_variant,
        interactive: placement.interactive,
      };
    }
    return sceneCopy;
  }, [gltf.scene, placement]);

  return <primitive object={cloned} />;
}

/**
 * Procedural 3-part book/prop fallback matching `item_book_nim.glb` hierarchy:
 * root group carries PR #8 `userData`, while child meshes (`__p_cover`, `__p_spine`, `__p_pages`)
 * have empty `userData` so clicking any part exercises parent-walk resolution.
 */
function ProceduralBookFallback({
  placement,
  isSelected,
  hovered,
}: {
  placement: WorldPlacementItem;
  isSelected: boolean;
  hovered: boolean;
}) {
  const coverColor = isSelected ? "#d8a855" : hovered ? "#9c6d38" : "#6c4a2b";
  const spineColor = isSelected ? "#c9974c" : "#4a311c";
  const pagesColor = "#e7dcc5";

  return (
    <group
      name={placement.placement_id}
      userData={{
        entity_id: placement.entity_id,
        placement_id: placement.placement_id,
        place_id: placement.place_id,
        era_variant: placement.era_variant,
        interactive: placement.interactive,
      }}
    >
      {/* Front/back cover */}
      <mesh
        name={`${placement.placement_id}__p_cover`}
        castShadow
        receiveShadow
        position={[0, 0.015, 0]}
      >
        <boxGeometry args={[0.16, 0.028, 0.23]} />
        <meshStandardMaterial
          color={coverColor}
          roughness={0.75}
          metalness={0.05}
        />
      </mesh>
      {/* Spine */}
      <mesh
        name={`${placement.placement_id}__p_spine`}
        castShadow
        position={[-0.082, 0.015, 0]}
      >
        <boxGeometry args={[0.012, 0.03, 0.232]} />
        <meshStandardMaterial color={spineColor} roughness={0.8} />
      </mesh>
      {/* Pages block */}
      <mesh
        name={`${placement.placement_id}__p_pages`}
        castShadow
        position={[0.004, 0.015, 0]}
      >
        <boxGeometry args={[0.152, 0.022, 0.22]} />
        <meshStandardMaterial color={pagesColor} roughness={0.9} />
      </mesh>
    </group>
  );
}

export function PlacementMesh({
  placement,
  isSelected,
  onSelect,
}: PlacementMeshProps) {
  const [hovered, setHovered] = useState(false);

  useEffect(() => {
    if (!placement.interactive) return;
    document.body.style.cursor = hovered ? "pointer" : "auto";
    return () => {
      document.body.style.cursor = "auto";
    };
  }, [hovered, placement.interactive]);

  const handleClick = (event: ThreeEvent<MouseEvent>) => {
    if (!placement.interactive) return;
    event.stopPropagation();

    const clickedObj = event.object as Object3D;
    const resolved = resolveGlbNodeSelection(clickedObj as unknown as NodeLike);
    if (resolved) {
      onSelect(resolved, placement);
      return;
    }

    onSelect(
      {
        entity_id: placement.entity_id,
        placement_id: placement.placement_id,
        place_id: placement.place_id,
        era_variant: placement.era_variant,
        interactive: placement.interactive,
        clicked_node_name: clickedObj.name || placement.placement_id,
        resolved_via: "name_fallback",
      },
      placement,
    );
  };

  const fallbackMesh = (
    <ProceduralBookFallback
      placement={placement}
      isSelected={isSelected}
      hovered={hovered}
    />
  );

  return (
    <group
      position={[placement.position.x, placement.position.y, placement.position.z]}
      rotation={[placement.rotation.x, placement.rotation.y, placement.rotation.z]}
      scale={[placement.scale.x, placement.scale.y, placement.scale.z]}
      onClick={handleClick}
      onPointerOver={(e) => {
        if (!placement.interactive) return;
        e.stopPropagation();
        setHovered(true);
      }}
      onPointerOut={() => setHovered(false)}
    >
      {placement.glb_url ? (
        <GlbErrorBoundary fallback={fallbackMesh}>
          <Suspense fallback={fallbackMesh}>
            <LoadedGlbModel url={placement.glb_url} placement={placement} />
          </Suspense>
        </GlbErrorBoundary>
      ) : (
        fallbackMesh
      )}

      {/* Subtle gold selection halo */}
      {isSelected && (
        <mesh position={[0, 0.002, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[0.14, 0.165, 32]} />
          <meshBasicMaterial color="#e4b86b" transparent opacity={0.85} />
        </mesh>
      )}
    </group>
  );
}
