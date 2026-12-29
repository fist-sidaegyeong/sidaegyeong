"use client";

import React, { useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import { useThree, type ThreeEvent } from "@react-three/fiber";
import type { Color, Material, Mesh, MeshStandardMaterial, Object3D } from "three";
import type { GLTF } from "three-stdlib";
import {
  createGgcSkyEnvMap,
  enhanceGgcSceneMaterials,
  type GgcEnhancementHandle,
} from "../../lib/ggc-material-enhance.ts";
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
import { getArchiveItemLabel } from "../../lib/world-archive-catalog.ts";
import type { WorldModelAsset } from "../../lib/world-scene-catalog.ts";
import type { DiurnalPhase } from "../../types/sidaegyeong.ts";

export type WorldAssetLoadStatus = "queued" | "loading" | "loaded" | "failed";

export interface EmbeddedPlacementInfo {
  entity_id: string;
  placement_id: string;
  place_id: string | null;
  node_name: string;
  title_ko?: string;
}

export interface HoveredWorldItemInfo {
  entity_id: string;
  placement_id: string;
  label_ko: string;
}

interface WorldModelNodeProps {
  asset: WorldModelAsset;
  retryNonce: number;
  diurnalPhase: DiurnalPhase;
  selectedPlacementId: string | null;
  activePlaceId: string | null;
  /** Inspectable placement IDs (approved live manifest + verified Git archive catalog, excluding revoked). */
  inspectablePlacementIds: ReadonlySet<string>;
  /** Shared ref indicating whether double-click FPS free-look mode is active. */
  isFreeLookActiveRef?: MutableRefObject<boolean>;
  onStatusChange: (
    assetId: string,
    status: WorldAssetLoadStatus,
    error?: string,
  ) => void;
  onEmbeddedPlacements?: (assetId: string, items: EmbeddedPlacementInfo[]) => void;
  onSelectItem: (selection: ResolvedGlbSelection) => void;
  onHoverItemChange?: (item: HoveredWorldItemInfo | null) => void;
  onEnterPlace: (asset: WorldModelAsset) => void;
  onFocusExterior: (asset: WorldModelAsset) => void;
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

function readItemExtras(
  obj: Object3D | null,
): { entity_id: string; placement_id: string; place_id: string | null; title_ko?: string } | null {
  if (!obj) return null;
  const ud = obj.userData as Record<string, unknown> | undefined;
  if (!ud) return null;
  const rawEntityId =
    typeof ud.entity_id === "string" && ud.entity_id.startsWith("item_")
      ? ud.entity_id
      : typeof ud.id === "string" && ud.id.startsWith("item_")
        ? ud.id
        : null;
  if (!rawEntityId) return null;
  const placementId =
    typeof ud.placement_id === "string" && ud.placement_id.trim()
      ? ud.placement_id.trim()
      : obj.name || rawEntityId;
  return {
    entity_id: rawEntityId,
    placement_id: placementId,
    place_id:
      typeof ud.place_id === "string" && ud.place_id.trim()
        ? ud.place_id.trim()
        : null,
    title_ko:
      typeof ud.title_ko === "string" && ud.title_ko.trim()
        ? ud.title_ko.trim()
        : undefined,
  };
}

function collectEmbeddedItems(
  root: Object3D,
  fallbackPlaceId: string,
): EmbeddedPlacementInfo[] {
  const found: EmbeddedPlacementInfo[] = [];
  const seen = new Set<string>();
  root.traverse((obj) => {
    const info = readItemExtras(obj);
    if (!info) return;
    if (seen.has(info.placement_id)) return;
    seen.add(info.placement_id);
    found.push({
      entity_id: info.entity_id,
      placement_id: info.placement_id,
      place_id: info.place_id ?? fallbackPlaceId,
      node_name: obj.name || info.placement_id,
      title_ko: info.title_ko,
    });
  });
  return found;
}

function findItemAncestorInfo(
  obj: Object3D | null,
): { entity_id: string; placement_id: string; place_id: string | null; title_ko?: string } | null {
  let cursor: Object3D | null = obj;
  while (cursor) {
    const info = readItemExtras(cursor);
    if (info) return info;
    cursor = cursor.parent;
  }
  return null;
}

function findItemAncestorPlacementId(obj: Object3D | null): string | null {
  return findItemAncestorInfo(obj)?.placement_id ?? null;
}

export function WorldModelNode({
  asset,
  retryNonce,
  diurnalPhase,
  selectedPlacementId,
  activePlaceId,
  inspectablePlacementIds,
  isFreeLookActiveRef,
  onStatusChange,
  onEmbeddedPlacements,
  onSelectItem,
  onHoverItemChange,
  onEnterPlace,
  onFocusExterior,
}: WorldModelNodeProps) {
  const { gl } = useThree();
  const [loadedGltf, setLoadedGltf] = useState<GLTF | null>(() =>
    getWorldGlbLoadManager().getCached(asset.url) ?? null,
  );
  const [hoveredPlacementId, setHoveredPlacementId] = useState<string | null>(
    null,
  );
  const originalEmissivesRef = useRef<
    WeakMap<Material, { color: Color; intensity: number }>
  >(new WeakMap());
  const clonedMaterialsRef = useRef<WeakSet<Mesh>>(new WeakSet());
  const ggcEnhancerRef = useRef<GgcEnhancementHandle | null>(null);
  const isGgcHero = asset.entity_id === "zone_horizon_ggc";
  const pendingClickTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (pendingClickTimerRef.current !== null) {
        window.clearTimeout(pendingClickTimerRef.current);
        pendingClickTimerRef.current = null;
      }
    };
  }, []);

  // Enqueue asset through the shared priority queue + frame-spliced mount scheduler
  useEffect(() => {
    const manager = getWorldGlbLoadManager();
    const cached = manager.getCached(asset.url);
    if (cached) {
      setLoadedGltf(cached);
      return;
    }

    let cancelled = false;
    let cancelFrameMount: (() => void) | null = null;
    onStatusChange(asset.id, asset.loadStage === "first_view" ? "loading" : "queued");

    const handle = manager.load({
      assetId: asset.id,
      url: asset.url,
      stage: asset.loadStage,
      priorityRank: asset.priorityRank,
      position: asset.position,
    });

    handle.promise
      .then((gltf) => {
        if (cancelled) return;
        cancelFrameMount = frameMountScheduler.schedule(asset.loadStage, () => {
          if (cancelled) return;
          setLoadedGltf(gltf);
        });
      })
      .catch((err) => {
        if (cancelled) return;
        if (err instanceof Error && err.message === "GLB_LOAD_CANCELLED") return;
        onStatusChange(
          asset.id,
          "failed",
          err instanceof Error ? err.message : "GLB load/decode failed",
        );
      });

    return () => {
      cancelled = true;
      handle.cancel();
      cancelFrameMount?.();
    };
  }, [
    asset.id,
    asset.url,
    asset.loadStage,
    asset.priorityRank,
    asset.position,
    retryNonce,
    onStatusChange,
  ]);

  const clonedScene = useMemo(() => {
    if (!loadedGltf) return null;
    const copy = loadedGltf.scene.clone(true);
    clonedMaterialsRef.current = new WeakSet();
    copy.traverse((node) => {
      const mesh = node as Mesh;
      if (mesh.isMesh) {
        mesh.castShadow = asset.tier === "tier_1";
        mesh.receiveShadow = true;
      }
    });
    return copy;
  }, [loadedGltf, asset.tier]);

  // Apply day/evening visibility & collider hiding whenever phase or scene changes
  useEffect(() => {
    if (!clonedScene) return;
    applyHandoffVisibilityRules(clonedScene, diurnalPhase);
  }, [clonedScene, diurnalPhase]);

  // Procedural sky reflection PMREM environment map for GGC daylight glass & pale granite
  const ggcEnvMap = useMemo(() => {
    if (!isGgcHero) return null;
    return createGgcSkyEnvMap(gl, diurnalPhase);
  }, [isGgcHero, gl, diurnalPhase]);

  useEffect(() => {
    return () => {
      ggcEnvMap?.dispose();
    };
  }, [ggcEnvMap]);

  // Apply GGC PBR pale-granite & translucent sky-reflective glass enhancement once per cloned scene
  useEffect(() => {
    if (!isGgcHero || !clonedScene) return;
    const handle = enhanceGgcSceneMaterials(clonedScene, diurnalPhase, ggcEnvMap);
    ggcEnhancerRef.current = handle;
    return () => {
      handle.dispose();
      ggcEnhancerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- diurnal updates handled via handle.updateDiurnal below
  }, [isGgcHero, clonedScene]);

  // Sync GGC glass/granite sky reflection intensity when toggling day/evening
  useEffect(() => {
    if (!isGgcHero || !ggcEnhancerRef.current) return;
    ggcEnhancerRef.current.updateDiurnal(diurnalPhase, ggcEnvMap);
  }, [isGgcHero, diurnalPhase, ggcEnvMap]);

  // Report loaded status and discover embedded items once scene mounts
  useEffect(() => {
    if (!clonedScene) return;
    onStatusChange(asset.id, "loaded");
    if (
      onEmbeddedPlacements &&
      (asset.tier === "tier_1" || asset.tier === "tier_2")
    ) {
      const items = collectEmbeddedItems(clonedScene, asset.entity_id);
      if (items.length > 0) {
        onEmbeddedPlacements(asset.id, items);
      }
    }
  }, [
    asset.id,
    asset.entity_id,
    asset.tier,
    clonedScene,
    onStatusChange,
    onEmbeddedPlacements,
  ]);

  // Clear hover immediately if the hovered placement is no longer inspectable (e.g. revoked)
  useEffect(() => {
    if (hoveredPlacementId && !inspectablePlacementIds.has(hoveredPlacementId)) {
      setHoveredPlacementId(null);
      onHoverItemChange?.(null);
    }
  }, [hoveredPlacementId, inspectablePlacementIds, onHoverItemChange]);

  // Crisp yellow outline (`노란색 테두리`) + subtle warm emissive lift on hovered/selected inspectable items
  useEffect(() => {
    if (!clonedScene) return;
    if (asset.tier !== "tier_1" && asset.tier !== "tier_2") return;
    const saved = originalEmissivesRef.current;
    const hoveredMeshes: Mesh[] = [];
    const selectedMeshes: Mesh[] = [];

    clonedScene.traverse((node) => {
      if (isOutlineOverlayObject(node)) return;
      const mesh = node as Mesh;
      if (!mesh.isMesh || !mesh.material) return;
      const itemPid = findItemAncestorPlacementId(mesh);
      if (!itemPid) return;

      const isInspectable = inspectablePlacementIds.has(itemPid);
      const isSelected =
        isInspectable && selectedPlacementId !== null && itemPid === selectedPlacementId;
      const isHovered =
        isInspectable && hoveredPlacementId !== null && itemPid === hoveredPlacementId;

      if (isSelected) {
        selectedMeshes.push(mesh);
      } else if (isHovered) {
        hoveredMeshes.push(mesh);
      }

      // Only clone materials on meshes that are actually highlighted or previously modified
      if ((isSelected || isHovered) && !clonedMaterialsRef.current.has(mesh)) {
        if (Array.isArray(mesh.material)) {
          mesh.material = mesh.material.map((m) => m.clone());
        } else {
          mesh.material = mesh.material.clone();
        }
        clonedMaterialsRef.current.add(mesh);
      }
      if (!clonedMaterialsRef.current.has(mesh)) return;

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
          std.emissive.set("#ffd24c");
          std.emissiveIntensity = 0.28;
        } else if (isHovered) {
          std.emissive.set("#ffe169");
          std.emissiveIntensity = 0.2;
        } else {
          std.emissive.copy(orig.color);
          std.emissiveIntensity = orig.intensity;
        }
      }
    });

    const handles = [
      hoveredMeshes.length > 0
        ? attachYellowOutlineToMeshes(hoveredMeshes, "hover")
        : null,
      selectedMeshes.length > 0
        ? attachYellowOutlineToMeshes(selectedMeshes, "selected")
        : null,
    ];

    return () => {
      for (const handle of handles) {
        handle?.dispose();
      }
    };
  }, [
    asset.tier,
    clonedScene,
    selectedPlacementId,
    hoveredPlacementId,
    inspectablePlacementIds,
  ]);

  useEffect(() => {
    if (!hoveredPlacementId) return;
    document.body.style.cursor = "pointer";
    return () => {
      document.body.style.cursor = "auto";
    };
  }, [hoveredPlacementId]);

  if (!clonedScene) {
    return null;
  }

  const isInteractiveBuilding =
    asset.tier === "tier_1" ||
    asset.tier === "tier_2" ||
    Boolean(asset.interactiveZone);

  const handleClick = (event: ThreeEvent<MouseEvent>) => {
    if (!isInteractiveBuilding) return;
    if (event.delta > 6) return;

    // Never open modals or teleport while in double-click free-look mode or during a double-click gesture.
    if (
      isFreeLookActiveRef?.current ||
      (typeof document !== "undefined" && document.pointerLockElement !== null)
    ) {
      return;
    }
    if (event.nativeEvent.detail >= 2) {
      if (pendingClickTimerRef.current !== null) {
        window.clearTimeout(pendingClickTimerRef.current);
        pendingClickTimerRef.current = null;
      }
      return;
    }

    const clickedObj = event.object as Object3D;
    const itemPid = findItemAncestorPlacementId(clickedObj);

    const runAction = () => {
      pendingClickTimerRef.current = null;
      if (
        isFreeLookActiveRef?.current ||
        (typeof document !== "undefined" && document.pointerLockElement !== null)
      ) {
        return;
      }
      if (itemPid) {
        const resolved = resolveGlbNodeSelection(clickedObj as unknown as NodeLike);
        if (resolved && resolved.entity_id.startsWith("item_")) {
          onSelectItem({
            ...resolved,
            placement_id: itemPid,
            place_id: resolved.place_id ?? asset.entity_id,
          });
        }
        return;
      }

      const resolved = resolveGlbNodeSelection(clickedObj as unknown as NodeLike);
      if (resolved && resolved.entity_id === asset.entity_id) {
        if (asset.enterable) {
          if (activePlaceId !== asset.entity_id) {
            onEnterPlace(asset);
          }
        } else {
          onFocusExterior(asset);
        }
      }
    };

    if (itemPid) {
      // Strictly gate item selection by server-approved inspectable set (never GLB extras.interactive alone!).
      // Unmapped props (such as item_book_jindallae__i_01) remain visible in 3D with zero click/modal/404.
      if (!inspectablePlacementIds.has(itemPid)) {
        return;
      }
      event.stopPropagation();
    } else {
      const resolved = resolveGlbNodeSelection(clickedObj as unknown as NodeLike);
      if (!resolved || resolved.entity_id !== asset.entity_id) {
        return;
      }
      event.stopPropagation();
    }

    if (pendingClickTimerRef.current !== null) {
      window.clearTimeout(pendingClickTimerRef.current);
    }
    pendingClickTimerRef.current = window.setTimeout(runAction, 210);
  };

  const handlePointerOver = (event: ThreeEvent<PointerEvent>) => {
    if (!isInteractiveBuilding) return;
    if (isFreeLookActiveRef?.current) return;
    const itemInfo = findItemAncestorInfo(event.object as Object3D);
    if (itemInfo) {
      if (inspectablePlacementIds.has(itemInfo.placement_id)) {
        event.stopPropagation();
        setHoveredPlacementId(itemInfo.placement_id);
        onHoverItemChange?.({
          entity_id: itemInfo.entity_id,
          placement_id: itemInfo.placement_id,
          label_ko:
            itemInfo.title_ko ??
            getArchiveItemLabel(itemInfo.entity_id) ??
            itemInfo.entity_id,
        });
      } else if (hoveredPlacementId) {
        setHoveredPlacementId(null);
        onHoverItemChange?.(null);
      }
      return;
    }
    if (hoveredPlacementId) {
      setHoveredPlacementId(null);
      onHoverItemChange?.(null);
    }
    if (
      (asset.enterable && activePlaceId !== asset.entity_id) ||
      asset.interactiveZone
    ) {
      document.body.style.cursor = "pointer";
    }
  };

  const handlePointerOut = () => {
    if (!isInteractiveBuilding) return;
    setHoveredPlacementId(null);
    onHoverItemChange?.(null);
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
