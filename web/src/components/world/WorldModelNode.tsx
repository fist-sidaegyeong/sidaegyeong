"use client";

import React, { Component, Suspense, useEffect, useMemo, useRef, useState } from "react";
import type { ThreeEvent } from "@react-three/fiber";
import { useGLTF } from "@react-three/drei";
import type { Color, Material, Mesh, MeshStandardMaterial, Object3D } from "three";
import {
  resolveGlbNodeSelection,
  type NodeLike,
  type ResolvedGlbSelection,
} from "../../lib/id-validation.ts";
import {
  DRACO_DECODER_PATH,
  type WorldModelAsset,
} from "../../lib/world-scene-catalog.ts";
import type { DiurnalPhase } from "../../types/sidaegyeong.ts";

export type WorldAssetLoadStatus = "loading" | "loaded" | "failed";

export interface EmbeddedPlacementInfo {
  entity_id: string;
  placement_id: string;
  place_id: string | null;
  node_name: string;
}

interface WorldModelNodeProps {
  asset: WorldModelAsset;
  diurnalPhase: DiurnalPhase;
  selectedPlacementId: string | null;
  activePlaceId: string | null;
  onStatusChange: (assetId: string, status: WorldAssetLoadStatus, error?: string) => void;
  onEmbeddedPlacements?: (assetId: string, items: EmbeddedPlacementInfo[]) => void;
  onSelectItem: (selection: ResolvedGlbSelection) => void;
  onEnterPlace: (asset: WorldModelAsset) => void;
  onFocusExterior: (asset: WorldModelAsset) => void;
}

class AssetErrorBoundary extends Component<
  {
    assetId: string;
    onError: (message: string) => void;
    children: React.ReactNode;
  },
  { hasError: boolean }
> {
  constructor(props: {
    assetId: string;
    onError: (message: string) => void;
    children: React.ReactNode;
  }) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(): { hasError: boolean } {
    return { hasError: true };
  }

  componentDidCatch(error: Error) {
    this.props.onError(error?.message || "GLB load/decode failed");
  }

  render() {
    // Never substitute fake placeholder cubes when a real GLB fails to load.
    if (this.state.hasError) {
      return null;
    }
    return this.props.children;
  }
}

const NOOP_RAYCAST = () => {};

function applyHandoffVisibilityRules(
  root: Object3D,
  diurnalPhase: DiurnalPhase,
) {
  const isDay = diurnalPhase === "day";
  root.traverse((obj) => {
    const name = obj.name || "";
    const mesh = obj as Mesh;

    // Colliders and projection beams are never rendered/clicked as visible geometry.
    if (name.endsWith("__collider") || name.includes("__collider")) {
      obj.visible = false;
      if (mesh.isMesh) {
        mesh.raycast = NOOP_RAYCAST;
      }
      return;
    }
    if (name.endsWith("__beam_evening")) {
      obj.visible = !isDay;
      if (mesh.isMesh) {
        mesh.raycast = NOOP_RAYCAST;
      }
      return;
    }

    // Danseongsa optional 2F tatami toggle (default OFF per handoff)
    if (name.endsWith("__balcony_tatami")) {
      obj.visible = false;
      return;
    }

    // Day vs Evening handoff nodes
    if (
      name.endsWith("__shutter_day") ||
      name.endsWith("__shops_shutter_day") ||
      name.endsWith("__exterior_day") ||
      name.endsWith("__gate_day")
    ) {
      obj.visible = isDay;
      return;
    }

    if (
      name.endsWith("__shutter_evening") ||
      name.endsWith("__shops_shutter_evening") ||
      name.endsWith("__exterior_evening") ||
      name.endsWith("__gate_evening") ||
      name.endsWith("__lamp_evening")
    ) {
      obj.visible = !isDay;
      return;
    }

    // Danseongsa daytime-only promo car
    if (name.startsWith("item_danseong_band_car")) {
      obj.visible = isDay;
    }
  });
}

function collectEmbeddedItems(
  root: Object3D,
  fallbackPlaceId: string,
): EmbeddedPlacementInfo[] {
  const found: EmbeddedPlacementInfo[] = [];
  const seen = new Set<string>();
  root.traverse((obj) => {
    const ud = obj.userData as Record<string, unknown> | undefined;
    if (!ud || typeof ud.entity_id !== "string") return;
    if (!ud.entity_id.startsWith("item_")) return;
    if (ud.interactive === false) return;
    const placementId =
      typeof ud.placement_id === "string" && ud.placement_id.trim()
        ? ud.placement_id.trim()
        : obj.name || ud.entity_id;
    if (seen.has(placementId)) return;
    seen.add(placementId);
    found.push({
      entity_id: ud.entity_id,
      placement_id: placementId,
      place_id:
        typeof ud.place_id === "string" && ud.place_id.trim()
          ? ud.place_id.trim()
          : fallbackPlaceId,
      node_name: obj.name || placementId,
    });
  });
  return found;
}

function findItemAncestorPlacementId(obj: Object3D | null): string | null {
  let cursor: Object3D | null = obj;
  while (cursor) {
    const ud = cursor.userData as Record<string, unknown> | undefined;
    if (
      ud &&
      typeof ud.entity_id === "string" &&
      ud.entity_id.startsWith("item_")
    ) {
      return typeof ud.placement_id === "string"
        ? ud.placement_id
        : cursor.name || ud.entity_id;
    }
    cursor = cursor.parent;
  }
  return null;
}

function LoadedAssetScene({
  asset,
  diurnalPhase,
  selectedPlacementId,
  activePlaceId,
  onStatusChange,
  onEmbeddedPlacements,
  onSelectItem,
  onEnterPlace,
  onFocusExterior,
}: WorldModelNodeProps) {
  const gltf = useGLTF(asset.url, DRACO_DECODER_PATH);
  const [hoveredPlacementId, setHoveredPlacementId] = useState<string | null>(
    null,
  );
  const originalEmissivesRef = useRef<
    WeakMap<Material, { color: Color; intensity: number }>
  >(new WeakMap());

  const clonedScene = useMemo(() => {
    const copy = gltf.scene.clone(true);
    copy.traverse((node) => {
      const mesh = node as Mesh;
      if (mesh.isMesh) {
        mesh.castShadow = asset.tier === "tier_1";
        mesh.receiveShadow = true;
        if (mesh.material) {
          if (Array.isArray(mesh.material)) {
            mesh.material = mesh.material.map((m) => m.clone());
          } else {
            mesh.material = mesh.material.clone();
          }
        }
      }
    });
    return copy;
  }, [gltf.scene, asset.tier]);

  // Apply day/evening visibility & collider hiding whenever phase or scene changes
  useEffect(() => {
    applyHandoffVisibilityRules(clonedScene, diurnalPhase);
  }, [clonedScene, diurnalPhase]);

  // Report loaded status and discover embedded interactive items once scene mounts
  useEffect(() => {
    onStatusChange(asset.id, "loaded");
    if (onEmbeddedPlacements && (asset.tier === "tier_1" || asset.tier === "tier_2")) {
      const items = collectEmbeddedItems(clonedScene, asset.entity_id);
      if (items.length > 0) {
        onEmbeddedPlacements(asset.id, items);
      }
    }
  }, [asset.id, asset.entity_id, asset.tier, clonedScene, onStatusChange, onEmbeddedPlacements]);

  // Highlight hovered or selected embedded item meshes without mutating shared GLTF assets
  useEffect(() => {
    if (asset.tier !== "tier_1" && asset.tier !== "tier_2") return;
    const saved = originalEmissivesRef.current;

    clonedScene.traverse((node) => {
      const mesh = node as Mesh;
      if (!mesh.isMesh || !mesh.material) return;
      const itemPid = findItemAncestorPlacementId(mesh);
      if (!itemPid) return;

      const isSelected = selectedPlacementId !== null && itemPid === selectedPlacementId;
      const isHovered = hoveredPlacementId !== null && itemPid === hoveredPlacementId;

      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const mat of mats) {
        const std = mat as MeshStandardMaterial;
        if (!std || !std.emissive) continue;
        if (!saved.has(mat)) {
          saved.set(mat, {
            color: std.emissive.clone(),
            intensity: std.emissiveIntensity ?? 1,
          });
        }
        const orig = saved.get(mat)!;
        if (isSelected) {
          std.emissive.set("#d9a24c");
          std.emissiveIntensity = 0.42;
        } else if (isHovered) {
          std.emissive.set("#e7c47a");
          std.emissiveIntensity = 0.24;
        } else {
          std.emissive.copy(orig.color);
          std.emissiveIntensity = orig.intensity;
        }
      }
    });
  }, [asset.tier, clonedScene, selectedPlacementId, hoveredPlacementId]);

  useEffect(() => {
    if (!hoveredPlacementId) return;
    document.body.style.cursor = "pointer";
    return () => {
      document.body.style.cursor = "auto";
    };
  }, [hoveredPlacementId]);

  const isInteractiveBuilding = asset.tier === "tier_1" || asset.tier === "tier_2";

  const handleClick = (event: ThreeEvent<MouseEvent>) => {
    if (!isInteractiveBuilding) return;
    // Ignore drag-releases from OrbitControls
    if (event.delta > 6) return;

    const clickedObj = event.object as Object3D;
    const resolved = resolveGlbNodeSelection(clickedObj as unknown as NodeLike);

    if (resolved && resolved.entity_id.startsWith("item_") && resolved.interactive) {
      event.stopPropagation();
      onSelectItem({
        ...resolved,
        place_id: resolved.place_id ?? asset.entity_id,
      });
      return;
    }

    // Clicked the building shell itself (not an embedded item):
    // - Enterable Tier 1 buildings enter interior when clicked from outside.
    // - Exterior-only Tier 2 buildings focus exterior without forcing interior entry.
    if (resolved && resolved.entity_id === asset.entity_id) {
      event.stopPropagation();
      if (asset.enterable) {
        if (activePlaceId !== asset.entity_id) {
          onEnterPlace(asset);
        }
      } else {
        onFocusExterior(asset);
      }
    }
  };

  const handlePointerOver = (event: ThreeEvent<PointerEvent>) => {
    if (!isInteractiveBuilding) return;
    const itemPid = findItemAncestorPlacementId(event.object as Object3D);
    if (itemPid) {
      event.stopPropagation();
      setHoveredPlacementId(itemPid);
    } else if (asset.enterable && activePlaceId !== asset.entity_id) {
      document.body.style.cursor = "pointer";
    }
  };

  const handlePointerOut = () => {
    if (!isInteractiveBuilding) return;
    setHoveredPlacementId(null);
    document.body.style.cursor = "auto";
  };

  const rotationY = (asset.rotationYDeg * Math.PI) / 180;

  return (
    <group
      name={`world_asset__${asset.id}`}
      position={[asset.position[0], asset.position[1], asset.position[2]]}
      rotation={[0, rotationY, 0]}
      onClick={isInteractiveBuilding ? handleClick : undefined}
      onPointerOver={isInteractiveBuilding ? handlePointerOver : undefined}
      onPointerOut={isInteractiveBuilding ? handlePointerOut : undefined}
    >
      <primitive object={clonedScene} />
    </group>
  );
}

export function WorldModelNode(props: WorldModelNodeProps) {
  const { asset, onStatusChange } = props;

  useEffect(() => {
    onStatusChange(asset.id, "loading");
  }, [asset.id, onStatusChange]);

  return (
    <AssetErrorBoundary
      key={asset.url}
      assetId={asset.id}
      onError={(msg) => onStatusChange(asset.id, "failed", msg)}
    >
      <Suspense fallback={null}>
        <LoadedAssetScene {...props} />
      </Suspense>
    </AssetErrorBoundary>
  );
}
