"use client";

import React, { useEffect, useMemo, useState, type MutableRefObject } from "react";
import type { ThreeEvent } from "@react-three/fiber";
import type { Material, Mesh, Object3D } from "three";
import type { GLTF } from "three-stdlib";
import {
  resolveGlbNodeSelection,
  type NodeLike,
  type ResolvedGlbSelection,
} from "../../lib/id-validation.ts";
import {
  frameMountScheduler,
  getWorldGlbLoadManager,
} from "../../lib/world-glb-loader.ts";
import {
  attachYellowOutlineToMeshes,
  isOutlineOverlayObject,
} from "../../lib/world-hover-outline.ts";
import {
  findWorldAssetByEntityId,
  localToWorldPoint,
} from "../../lib/world-scene-catalog.ts";
import type { WorldPlacementItem } from "../../types/sidaegyeong.ts";
import type { HoveredWorldItemInfo } from "./WorldModelNode.tsx";

export type PlacementModelStatus =
  | "loading"
  | "glb_loaded"
  | "embedded_in_building"
  | "glb_failed";

interface PlacementMeshProps {
  placement: WorldPlacementItem;
  retryNonce: number;
  isSelected: boolean;
  isFreeLookActiveRef?: MutableRefObject<boolean>;
  onSelect: (selection: ResolvedGlbSelection, placement: WorldPlacementItem) => void;
  onHoverItemChange?: (item: HoveredWorldItemInfo | null) => void;
  onModelStatusChange?: (
    placementId: string,
    status: PlacementModelStatus,
  ) => void;
  onGlbError?: (placementId: string) => void;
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
  retryNonce,
  isSelected,
  isFreeLookActiveRef,
  onSelect,
  onHoverItemChange,
  onModelStatusChange,
  onGlbError,
}: PlacementMeshProps) {
  const [hovered, setHovered] = useState(false);
  const [loadedGltf, setLoadedGltf] = useState<GLTF | null>(() =>
    placement.glb_url
      ? (getWorldGlbLoadManager().getCached(placement.glb_url) ?? null)
      : null,
  );

  // Server-approved inspectable gate: model still renders visually even if inspectable is false.
  const isInspectable =
    placement.interactive && placement.inspectable !== false;

  const transform = useMemo(
    () => resolvePlacementWorldTransform(placement),
    [placement],
  );

  // Load standalone placement GLB (e.g. R2 `item_book_nim.v1.glb`) through the shared priority/Draco manager
  useEffect(() => {
    const url = placement.glb_url;
    if (!url) {
      setLoadedGltf(null);
      onModelStatusChange?.(placement.placement_id, "glb_failed");
      return;
    }

    const manager = getWorldGlbLoadManager();
    const cached = manager.getCached(url);
    if (cached) {
      setLoadedGltf(cached);
      onModelStatusChange?.(placement.placement_id, "glb_loaded");
      return;
    }

    let cancelled = false;
    let cancelMount: (() => void) | null = null;
    onModelStatusChange?.(placement.placement_id, "loading");

    // Bookstore items are part of the first-view interactive bookstore experience; others defer until after first frame.
    const stage =
      placement.place_id === "place_bookstore" ? "first_view" : "deferred";

    const handle = manager.load({
      assetId: placement.placement_id,
      url,
      stage,
      priorityRank: stage === "first_view" ? 13 : 45,
      position: transform.position,
    });

    handle.promise
      .then((gltf) => {
        if (cancelled) return;
        cancelMount = frameMountScheduler.schedule(stage, () => {
          if (cancelled) return;
          setLoadedGltf(gltf);
          onModelStatusChange?.(placement.placement_id, "glb_loaded");
        });
      })
      .catch((err) => {
        if (cancelled) return;
        if (err instanceof Error && err.message === "GLB_LOAD_CANCELLED") return;
        onModelStatusChange?.(placement.placement_id, "glb_failed");
        onGlbError?.(placement.placement_id);
      });

    return () => {
      cancelled = true;
      handle.cancel();
      cancelMount?.();
    };
  }, [
    placement.placement_id,
    placement.glb_url,
    placement.place_id,
    retryNonce,
    transform.position,
    onModelStatusChange,
    onGlbError,
  ]);

  const clonedScene = useMemo(() => {
    if (!loadedGltf) return null;
    const sceneCopy = loadedGltf.scene.clone(true);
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
      interactive: isInspectable,
    };
    return sceneCopy;
  }, [loadedGltf, placement, isInspectable]);

  useEffect(() => {
    if (!isInspectable) {
      setHovered(false);
      onHoverItemChange?.(null);
      return;
    }
    document.body.style.cursor = hovered ? "pointer" : "auto";
    return () => {
      document.body.style.cursor = "auto";
    };
  }, [hovered, isInspectable, onHoverItemChange]);

  // Crisp yellow outline (`노란색 테두리`) on hover or selection
  useEffect(() => {
    if (!clonedScene || !isInspectable || (!hovered && !isSelected)) return;
    const meshes: Mesh[] = [];
    clonedScene.traverse((node) => {
      if (isOutlineOverlayObject(node)) return;
      const mesh = node as Mesh;
      if (mesh.isMesh) {
        meshes.push(mesh);
      }
    });
    const handle = attachYellowOutlineToMeshes(
      meshes,
      isSelected ? "selected" : "hover",
    );
    return () => handle.dispose();
  }, [clonedScene, isInspectable, hovered, isSelected]);

  const handleClick = (event: ThreeEvent<MouseEvent>) => {
    if (!isInspectable || event.delta > 6) return;
    if (
      isFreeLookActiveRef?.current ||
      (typeof document !== "undefined" && document.pointerLockElement !== null) ||
      event.nativeEvent.detail >= 2
    ) {
      return;
    }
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
          interactive: isInspectable,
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
        interactive: isInspectable,
        clicked_node_name: clickedObj.name || placement.placement_id,
        resolved_via: "name_fallback",
      },
      placement,
    );
  };

  if (!placement.glb_url || !clonedScene) {
    return null;
  }

  return (
    <group
      name={`standalone_placement__${placement.placement_id}`}
      position={transform.position}
      rotation={transform.rotation}
      scale={[placement.scale.x, placement.scale.y, placement.scale.z]}
      onClick={isInspectable ? handleClick : undefined}
      onPointerOver={
        isInspectable
          ? (e) => {
              if (isFreeLookActiveRef?.current) return;
              e.stopPropagation();
              setHovered(true);
              onHoverItemChange?.({
                entity_id: placement.entity_id,
                placement_id: placement.placement_id,
                label_ko: placement.label_ko,
              });
            }
          : undefined
      }
      onPointerOut={
        isInspectable
          ? () => {
              setHovered(false);
              onHoverItemChange?.(null);
            }
          : undefined
      }
    >
      <primitive object={clonedScene} />

      {/* Crisp yellow ground halo when a standalone inspectable placement is selected or hovered */}
      {isInspectable && (isSelected || hovered) && (
        <mesh position={[0, 0.02, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[0.14, 0.2, 28]} />
          <meshBasicMaterial
            color={isSelected ? "#ffcf33" : "#ffe44d"}
            toneMapped={false}
          />
        </mesh>
      )}
    </group>
  );
}
