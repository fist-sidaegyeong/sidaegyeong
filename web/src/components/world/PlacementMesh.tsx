"use client";

import React, { Component, Suspense, useEffect, useMemo, useState } from "react";
import type { ThreeEvent } from "@react-three/fiber";
import { useGLTF } from "@react-three/drei";
import type { Material, Mesh, Object3D } from "three";
import {
  resolveGlbNodeSelection,
  type NodeLike,
  type ResolvedGlbSelection,
} from "../../lib/id-validation.ts";
import {
  DRACO_DECODER_PATH,
  findWorldAssetByEntityId,
  localToWorldPoint,
} from "../../lib/world-scene-catalog.ts";
import type { WorldPlacementItem } from "../../types/sidaegyeong.ts";

export type PlacementModelStatus =
  | "loading"
  | "glb_loaded"
  | "embedded_in_building"
  | "glb_failed";

interface PlacementMeshProps {
  placement: WorldPlacementItem;
  isSelected: boolean;
  onSelect: (selection: ResolvedGlbSelection, placement: WorldPlacementItem) => void;
  onModelStatusChange?: (
    placementId: string,
    status: PlacementModelStatus,
  ) => void;
  onGlbError?: (placementId: string) => void;
}

class GlbErrorBoundary extends Component<
  {
    children: React.ReactNode;
    onError: () => void;
  },
  { hasError: boolean }
> {
  constructor(props: { children: React.ReactNode; onError: () => void }) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(): { hasError: boolean } {
    return { hasError: true };
  }

  componentDidCatch() {
    this.props.onError();
  }

  render() {
    // Fail truthfully: never render a fake procedural cube as a silent fallback.
    if (this.state.hasError) {
      return null;
    }
    return this.props.children;
  }
}

function LoadedGlbModel({
  url,
  placement,
  onLoaded,
}: {
  url: string;
  placement: WorldPlacementItem;
  onLoaded: () => void;
}) {
  const gltf = useGLTF(url, DRACO_DECODER_PATH);
  const cloned = useMemo(() => {
    const sceneCopy = gltf.scene.clone(true);
    sceneCopy.traverse((node) => {
      const mesh = node as Mesh;
      if (mesh.isMesh && mesh.material) {
        if (Array.isArray(mesh.material)) {
          mesh.material = mesh.material.map((m: Material) => m.clone());
        } else {
          mesh.material = mesh.material.clone();
        }
      }
    });

    const embeddedEntityId =
      typeof sceneCopy.userData?.entity_id === "string" &&
      sceneCopy.userData.entity_id.trim()
        ? sceneCopy.userData.entity_id.trim()
        : placement.entity_id;

    sceneCopy.userData = {
      ...sceneCopy.userData,
      entity_id: embeddedEntityId,
      placement_id: placement.placement_id,
      place_id: placement.place_id,
      era_variant: placement.era_variant,
      interactive: placement.interactive,
    };
    return sceneCopy;
  }, [gltf.scene, placement]);

  useEffect(() => {
    onLoaded();
  }, [onLoaded, cloned]);

  return <primitive object={cloned} />;
}

/**
 * Resolves a standalone manifest placement's world transform.
 * If the placement belongs to a loaded building (`place_id`) and is `interior`,
 * its local coordinates are transformed into that building's world frame
 * (preventing pilot interior items like `item_book_nim__i_02` from floating at world origin).
 */
function resolvePlacementWorldTransform(placement: WorldPlacementItem): {
  position: [number, number, number];
  rotation: [number, number, number];
} {
  const degToRad = Math.PI / 180;
  const localRotX = placement.rotation.x * degToRad;
  const localRotY = placement.rotation.y * degToRad;
  const localRotZ = placement.rotation.z * degToRad;

  if (placement.place_id && placement.placement_scope === "interior") {
    const parentBuilding = findWorldAssetByEntityId(placement.place_id);
    if (parentBuilding) {
      const worldPos = localToWorldPoint(parentBuilding, [
        placement.position.x,
        placement.position.y,
        placement.position.z,
      ]);
      const buildingRotY = parentBuilding.rotationYDeg * degToRad;
      return {
        position: [worldPos[0], worldPos[1], worldPos[2]],
        rotation: [localRotX, buildingRotY + localRotY, localRotZ],
      };
    }
  }

  return {
    position: [placement.position.x, placement.position.y, placement.position.z],
    rotation: [localRotX, localRotY, localRotZ],
  };
}

export function PlacementMesh({
  placement,
  isSelected,
  onSelect,
  onModelStatusChange,
  onGlbError,
}: PlacementMeshProps) {
  const [hovered, setHovered] = useState(false);

  useEffect(() => {
    if (!placement.glb_url) {
      onModelStatusChange?.(placement.placement_id, "glb_failed");
    } else {
      onModelStatusChange?.(placement.placement_id, "loading");
    }
  }, [placement.placement_id, placement.glb_url, onModelStatusChange]);

  useEffect(() => {
    if (!placement.interactive) return;
    document.body.style.cursor = hovered ? "pointer" : "auto";
    return () => {
      document.body.style.cursor = "auto";
    };
  }, [hovered, placement.interactive]);

  const handleClick = (event: ThreeEvent<MouseEvent>) => {
    if (!placement.interactive || event.delta > 6) return;
    event.stopPropagation();

    const clickedObj = event.object as Object3D;
    const resolved = resolveGlbNodeSelection(clickedObj as unknown as NodeLike);
    if (resolved) {
      if (resolved.entity_id !== placement.entity_id) {
        return;
      }
      onSelect(
        {
          ...resolved,
          entity_id: placement.entity_id,
          placement_id: placement.placement_id,
          place_id: placement.place_id,
          era_variant: placement.era_variant,
          interactive: placement.interactive,
        },
        placement,
      );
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

  if (!placement.glb_url) {
    return null;
  }

  const transform = resolvePlacementWorldTransform(placement);

  return (
    <group
      position={transform.position}
      rotation={transform.rotation}
      scale={[placement.scale.x, placement.scale.y, placement.scale.z]}
      onClick={placement.interactive ? handleClick : undefined}
      onPointerOver={
        placement.interactive
          ? (e) => {
              e.stopPropagation();
              setHovered(true);
            }
          : undefined
      }
      onPointerOut={placement.interactive ? () => setHovered(false) : undefined}
    >
      <GlbErrorBoundary
        key={placement.glb_url}
        onError={() => {
          onModelStatusChange?.(placement.placement_id, "glb_failed");
          onGlbError?.(placement.placement_id);
        }}
      >
        <Suspense fallback={null}>
          <LoadedGlbModel
            url={placement.glb_url}
            placement={placement}
            onLoaded={() =>
              onModelStatusChange?.(placement.placement_id, "glb_loaded")
            }
          />
        </Suspense>
      </GlbErrorBoundary>

      {isSelected && (
        <mesh position={[0, 0.002, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[0.14, 0.165, 32]} />
          <meshBasicMaterial color="#e4b86b" transparent opacity={0.85} />
        </mesh>
      )}
    </group>
  );
}
