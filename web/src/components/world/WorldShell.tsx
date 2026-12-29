"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ResolvedGlbSelection } from "../../lib/id-validation.ts";
import {
  ARCHIVE_CATALOG_PLACEMENT_IDS,
  getArchiveItemLabel,
  hasStaticArchiveCard,
} from "../../lib/world-archive-catalog.ts";
import {
  JONGNO_SPAWN_ID,
  resolveExpectedOrigin,
  type IncomingWorldMessage,
  type OutgoingParentMessage,
} from "../../lib/world-bridge.ts";
import {
  getWorldGlbLoadManager,
  type GlbLoaderTelemetry,
} from "../../lib/world-glb-loader.ts";
import {
  ALL_WORLD_ASSETS,
  ALL_EMBEDDED_ITEMS,
  BOOKSTORE_EMBEDDED_ITEMS,
  DANSEONGSA_FRONT_PRESET,
  GGC_PLAZA_PRESET,
  JONGNO_FIRST_VIEW_ASSET_IDS,
  JONGNO_INTERSECTION_PRESET,
  JONGNO_STREET_BOOKSTORE_PRESET,
  LOCAL_GGC_CUTSCENE,
  PLACE_BOOKSTORE_ASSET,
  PLACE_BOOKSTORE_INTERIOR_PRESET,
  QUICK_NAV_PLACES,
  ZONE_HORIZON_GGC_HERO_ASSET,
  buildBuildingCameraPreset,
  findNearbyAssetIds,
  type CameraPreset,
  type WorldModelAsset,
  type WorldZoneId,
} from "../../lib/world-scene-catalog.ts";
import {
  DEFAULT_SCENE_DATE,
  type CutsceneManifestItem,
  type DiurnalPhase,
  type WorldManifestResponse,
  type WorldPlacementItem,
} from "../../types/sidaegyeong.ts";
import { CutsceneOverlay } from "./CutsceneOverlay.tsx";
import { EyeWakeOverlay } from "./EyeWakeOverlay.tsx";
import { HistoricalMapModal } from "./HistoricalMapModal.tsx";
import type { PlacementModelStatus } from "./PlacementMesh.tsx";
import type { VerifiedFirstFrameInfo } from "./WorldCanvas.tsx";
import type {
  EmbeddedPlacementInfo,
  HoveredWorldItemInfo,
  WorldAssetLoadStatus,
} from "./WorldModelNode.tsx";
import type { SelectedWorldObject } from "./world-types.ts";

const WorldCanvas = dynamic(
  () => import("./WorldCanvas.tsx").then((mod) => mod.WorldCanvas),
  {
    ssr: false,
    loading: () => (
      <div className="world-canvas-loading">
        1926년 경성 종로 3D 지형과 책방을 불러오는 중…
      </div>
    ),
  },
);

interface WorldShellProps {
  renderSidePanel?: (
    selected: SelectedWorldObject | null,
    onClose: () => void,
    onRevoked?: (placementId: string) => void,
  ) => React.ReactNode;
}

function findMatchingCutscene(
  placement: WorldPlacementItem,
  cutscenes: readonly CutsceneManifestItem[],
): CutsceneManifestItem | null {
  if (!placement.interaction_functions?.includes("trigger_event")) {
    return null;
  }
  return (
    cutscenes.find(
      (c) =>
        c.trigger_entity_id !== null &&
        c.trigger_entity_id === placement.entity_id,
    ) ?? null
  );
}

const CORE_ASSET_IDS = JONGNO_FIRST_VIEW_ASSET_IDS;
const PLACE_RECORD_ENTITY_MAP: Readonly<Record<string, { entity_id: string; label_ko: string }>> = {
  place_bookstore: { entity_id: "place_bookstore", label_ko: "책방 (대(태)□서림)" },
  place_danseongsa: { entity_id: "place_danseongsa", label_ko: "단성사 (團成社)" },
  place_seolleongtang: { entity_id: "place_seolleongtang", label_ko: "설렁탕집" },
  place_pawnshop: { entity_id: "place_pawnshop", label_ko: "전당포 (典當舖)" },
  place_myeongwolgwan: { entity_id: "place_myeongwolgwan", label_ko: "명월관 본점" },
  place_hanok_modest: { entity_id: "place_home", label_ko: "민가" },
  place_hanok_intellectual: { entity_id: "place_intellectual_home", label_ko: "지식인 집" },
  place_police_box_nw: { entity_id: "place_police_box", label_ko: "단성사 앞 파출소" },
  place_police_box_se: { entity_id: "place_police_box", label_ko: "단성사 앞 파출소" },
};

const ESSENTIAL_ASSET_IDS = ["world_terrain", "place_bookstore"] as const;

export function WorldShell({ renderSidePanel }: WorldShellProps) {
  const searchParams = useSearchParams();
  const focusParam = searchParams.get("focus");
  const isEmbedded = searchParams.get("embed") === "1";
  const attemptId = searchParams.get("attemptId") ?? "";
  const spawnId = searchParams.get("spawnId") ?? JONGNO_SPAWN_ID;
  const parentOriginParam = searchParams.get("parentOrigin") ?? "";

  const [manifest, setManifest] = useState<WorldManifestResponse | null>(null);
  const [manifestStatus, setManifestStatus] = useState<
    "loading" | "live" | "error"
  >("loading");
  const [manifestError, setManifestError] = useState<string | null>(null);

  const [selected, setSelected] = useState<SelectedWorldObject | null>(null);
  const [activeCutscene, setActiveCutscene] =
    useState<CutsceneManifestItem | null>(null);
  const [isMapOpen, setIsMapOpen] = useState(false);
  const [openQuickMenu, setOpenQuickMenu] = useState<"places" | null>(null);
  const [isQuickbarCollapsed, setIsQuickbarCollapsed] = useState(false);
  const [isFreeLookActive, setIsFreeLookActive] = useState(false);
  const [hoveredItem, setHoveredItem] = useState<HoveredWorldItemInfo | null>(
    null,
  );

  const [diurnalPhase, setDiurnalPhase] = useState<DiurnalPhase>("day");
  const [cameraPreset, setCameraPreset] = useState<CameraPreset>(
    JONGNO_INTERSECTION_PRESET,
  );
  const activeZone: WorldZoneId = cameraPreset.zone;
  const [cameraPresetNonce, setCameraPresetNonce] = useState(0);
  const [activePlaceId, setActivePlaceId] = useState<string | null>(null);
  const [exteriorNotice, setExteriorNotice] = useState<string | null>(null);

  const [assetStatuses, setAssetStatuses] = useState<
    Record<string, WorldAssetLoadStatus>
  >({});
  const [assetErrors, setAssetErrors] = useState<Record<string, string>>({});
  const [assetRetryNonces, setAssetRetryNonces] = useState<
    Record<string, number>
  >({});
  const [placementRetryNonce, setPlacementRetryNonce] = useState(0);
  const [embeddedByAsset, setEmbeddedByAsset] = useState<
    Record<string, EmbeddedPlacementInfo[]>
  >({});
  const [manifestModelStatuses, setManifestModelStatuses] = useState<
    Record<string, PlacementModelStatus>
  >({});
  const [cameraSnapshot, setCameraSnapshot] = useState<{
    pos: [number, number, number];
    target: [number, number, number];
  } | null>(null);

  const [parentEntered, setParentEntered] = useState(!isEmbedded);
  const [eyeWakeNonce, setEyeWakeNonce] = useState(0);
  const initialDirectWakeFiredRef = useRef(false);

  const consumedFocusRef = useRef<string | null>(null);
  const refreshedGlbIdsRef = useRef<Set<string>>(new Set());
  const firstControlSentRef = useRef(false);
  const lastFocusedBeforeModalRef = useRef<HTMLElement | null>(null);
  const quickbarRef = useRef<HTMLDivElement | null>(null);

  const closeModal = useCallback(() => {
    setSelected(null);
    const prevEl = lastFocusedBeforeModalRef.current;
    lastFocusedBeforeModalRef.current = null;
    if (prevEl && typeof prevEl.focus === "function") {
      setTimeout(() => prevEl.focus(), 0);
    }
  }, []);

  const openModalWithSelection = useCallback((next: SelectedWorldObject) => {
    setOpenQuickMenu(null);
    setHoveredItem(null);
    if (
      typeof document !== "undefined" &&
      document.activeElement instanceof HTMLElement
    ) {
      lastFocusedBeforeModalRef.current = document.activeElement;
    }
    setSelected(next);
  }, []);

  const moveCameraTo = useCallback((preset: CameraPreset) => {
    setOpenQuickMenu(null);
    setHoveredItem(null);
    setCameraPreset(preset);
    setCameraPresetNonce((n) => n + 1);
    setActivePlaceId(preset.enterable ? preset.place_id : null);
    setExteriorNotice(null);

    // Hoist the destination building + immediate nearby assets/quadrant to the front of the GLB queue
    const manager = getWorldGlbLoadManager();
    if (preset.zone === "ggc") {
      manager.hoistAssets([ZONE_HORIZON_GGC_HERO_ASSET.id]);
    } else {
      const nearbyIds = findNearbyAssetIds(preset.target, 60);
      const hoistIds = preset.place_id
        ? [preset.place_id, ...nearbyIds.filter((id) => id !== preset.place_id)]
        : nearbyIds;
      manager.updateCameraFocus(preset.position, preset.target);
      manager.hoistAssets(hoistIds);
    }
  }, []);

  const handleReturnToStart = useCallback(() => {
    setSelected(null);
    setActiveCutscene(null);
    setIsMapOpen(false);
    setOpenQuickMenu(null);
    moveCameraTo(JONGNO_INTERSECTION_PRESET);
  }, [moveCameraTo]);

  const handleSelectMapZone = useCallback(
    (zone: WorldZoneId) => {
      const leavingJongnoForGgc = zone === "ggc" && activeZone !== "ggc";
      setIsMapOpen(false);
      setOpenQuickMenu(null);
      setSelected(null);
      setActiveCutscene(null);
      if (zone === "ggc") {
        if (leavingJongnoForGgc) {
          setEyeWakeNonce((n) => n + 1);
        }
        moveCameraTo(GGC_PLAZA_PRESET);
      } else {
        moveCameraTo(DANSEONGSA_FRONT_PRESET);
      }
    },
    [activeZone, moveCameraTo],
  );

  const postToParent = useCallback(
    (message: IncomingWorldMessage) => {
      if (!isEmbedded || !attemptId || typeof window === "undefined") return;
      if (!window.parent || window.parent === window) return;
      const targetOrigin = resolveExpectedOrigin(
        parentOriginParam || window.location.origin,
        window.location.origin,
      );
      window.parent.postMessage(message, targetOrigin);
    },
    [isEmbedded, attemptId, parentOriginParam],
  );

  // Listen for parent lifecycle signals (entered / resume / pause)
  useEffect(() => {
    if (!isEmbedded || !attemptId) return;
    const expectedOrigin = resolveExpectedOrigin(
      parentOriginParam || window.location.origin,
      window.location.origin,
    );
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== expectedOrigin || event.source !== window.parent) {
        return;
      }
      const data = event.data as OutgoingParentMessage | null;
      if (!data || typeof data !== "object" || data.attemptId !== attemptId) {
        return;
      }
      if (data.type === "parent:entered") {
        setParentEntered(true);
        setEyeWakeNonce((n) => n + 1);
      } else if (data.type === "parent:resume") {
        setParentEntered(true);
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [isEmbedded, attemptId, parentOriginParam]);

  // Record first user control strictly after world entry is exposed
  useEffect(() => {
    if (!isEmbedded || !parentEntered || firstControlSentRef.current) return;
    const notifyFirstControl = (controlType: "pointer" | "keyboard") => {
      if (firstControlSentRef.current) return;
      firstControlSentRef.current = true;
      postToParent({
        type: "world:firstControl",
        attemptId,
        spawnId,
        controlType,
        timestamp: Date.now(),
      });
    };
    const onPointerDown = () => notifyFirstControl("pointer");
    const onKeyDown = (e: KeyboardEvent) => {
      if (!e.repeat) notifyFirstControl("keyboard");
    };
    window.addEventListener("pointerdown", onPointerDown, { once: true });
    window.addEventListener("keydown", onKeyDown, { once: true });
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [isEmbedded, parentEntered, attemptId, spawnId, postToParent]);

  const loadManifest = useCallback(async (signal?: AbortSignal) => {
    setManifestStatus((prev) => (prev === "live" ? "live" : "loading"));
    setManifestError(null);
    try {
      const res = await fetch("/api/world/manifest", {
        cache: "no-store",
        signal,
      });
      if (signal?.aborted) return;

      if (res.ok) {
        const data = (await res.json()) as WorldManifestResponse;
        setManifest(data);
        setManifestStatus("live");
        // Immediately drop any currently open card if its placement was explicitly revoked
        const nextRevokedIds = new Set(
          data.placements
            .filter((p) => p.inspectable === false)
            .map((p) => p.placement_id),
        );
        setSelected((prev) =>
          prev && nextRevokedIds.has(prev.placement_id) ? null : prev,
        );
        return;
      }

      const errData = (await res.json().catch(() => null)) as
        | { detail?: string }
        | null;
      setManifest(null);
      setManifestError(
        errData?.detail ??
          (res.status === 503
            ? "실제 월드 DB가 아직 연결되지 않았습니다 (HTTP 503)."
            : `월드 매니페스트 로드 실패 (HTTP ${res.status})`),
      );
      setManifestStatus("error");
    } catch {
      if (signal?.aborted) return;
      setManifest(null);
      setManifestError("네트워크 오류로 월드 매니페스트를 불러오지 못했습니다.");
      setManifestStatus("error");
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void loadManifest(controller.signal);
    return () => controller.abort();
  }, [loadManifest]);

  const placements = manifest?.placements ?? [];
  const cutscenes = manifest?.cutscenes ?? [];

  // Server-approved selectable items (active placement AND public reviewed card).
  const inspectablePlacements = useMemo(
    () =>
      placements.filter(
        (p) => p.interactive && p.inspectable !== false,
      ),
    [placements],
  );

  // Explicitly revoked placements from the live server always remain fail-closed.
  const revokedPlacementIds = useMemo(
    () =>
      new Set(
        placements
          .filter((p) => p.inspectable === false)
          .map((p) => p.placement_id),
      ),
    [placements],
  );

  // Union of live approved placements and verified Git archive catalog items (minus revoked).
  const inspectablePlacementIds = useMemo(() => {
    const ids = new Set<string>();
    for (const p of inspectablePlacements) {
      ids.add(p.placement_id);
    }
    for (const pid of ARCHIVE_CATALOG_PLACEMENT_IDS) {
      if (!revokedPlacementIds.has(pid)) {
        ids.add(pid);
      }
    }
    for (const list of Object.values(embeddedByAsset)) {
      for (const item of list) {
        if (
          !revokedPlacementIds.has(item.placement_id) &&
          (hasStaticArchiveCard(item.entity_id) ||
            hasStaticArchiveCard(item.placement_id))
        ) {
          ids.add(item.placement_id);
        }
      }
    }
    return ids;
  }, [inspectablePlacements, revokedPlacementIds, embeddedByAsset]);

  const embeddedPlacementIds = useMemo(() => {
    const ids = new Set<string>(
      ALL_EMBEDDED_ITEMS.map((item) => item.placement_id),
    );
    for (const list of Object.values(embeddedByAsset)) {
      for (const item of list) {
        ids.add(item.placement_id);
      }
    }
    return ids;
  }, [embeddedByAsset]);

  // One-time `?focus=` consumption per distinct focusParam value (only for server-inspectable placements)
  useEffect(() => {
    if (!manifest || !focusParam) return;
    if (consumedFocusRef.current === focusParam) return;

    consumedFocusRef.current = focusParam;

    const match =
      inspectablePlacements.find((p) => p.placement_id === focusParam) ??
      inspectablePlacements.find((p) => p.entity_id === focusParam);
    if (!match) return;

    if (match.place_id === "place_bookstore") {
      moveCameraTo(PLACE_BOOKSTORE_INTERIOR_PRESET);
    } else if (match.place_id === "place_danseongsa") {
      moveCameraTo(DANSEONGSA_FRONT_PRESET);
    }

    openModalWithSelection({
      entity_id: match.entity_id,
      placement_id: match.placement_id,
      place_id: match.place_id,
      label_ko: match.label_ko,
      scene_date: match.scene_date,
      display_role: match.display_role,
      clicked_node_name: match.placement_id,
      resolved_via: "extras_parent_walk",
    });
  }, [manifest, inspectablePlacements, focusParam, moveCameraTo, openModalWithSelection]);

  const handleAssetStatusChange = useCallback(
    (assetId: string, nextStatus: WorldAssetLoadStatus, error?: string) => {
      setAssetStatuses((prev) =>
        prev[assetId] === nextStatus ? prev : { ...prev, [assetId]: nextStatus },
      );
      if (error) {
        setAssetErrors((prev) => ({ ...prev, [assetId]: error }));
      }
    },
    [],
  );

  const handleEmbeddedPlacements = useCallback(
    (assetId: string, items: EmbeddedPlacementInfo[]) => {
      setEmbeddedByAsset((prev) =>
        prev[assetId]?.length === items.length
          ? prev
          : { ...prev, [assetId]: items },
      );
    },
    [],
  );

  const handleModelStatusChange = useCallback(
    (placementId: string, nextStatus: PlacementModelStatus) => {
      setManifestModelStatuses((prev) =>
        prev[placementId] === nextStatus
          ? prev
          : { ...prev, [placementId]: nextStatus },
      );
    },
    [],
  );

  const handleGlbError = useCallback(
    (placementId: string) => {
      if (manifestStatus !== "live") return;
      if (refreshedGlbIdsRef.current.has(placementId)) return;
      refreshedGlbIdsRef.current.add(placementId);
      void loadManifest();
    },
    [manifestStatus, loadManifest],
  );

  const handleSelectManifestPlacement = useCallback(
    (selection: ResolvedGlbSelection, placement: WorldPlacementItem) => {
      const matchedCutscene = findMatchingCutscene(placement, cutscenes);
      if (matchedCutscene) {
        setActiveCutscene(matchedCutscene);
        return;
      }

      openModalWithSelection({
        entity_id: placement.entity_id,
        placement_id: placement.placement_id,
        place_id: placement.place_id,
        label_ko: placement.label_ko,
        scene_date: placement.scene_date,
        display_role: placement.display_role,
        clicked_node_name: selection.clicked_node_name,
        resolved_via: selection.resolved_via,
      });
    },
    [cutscenes, openModalWithSelection],
  );

  const handleSelectEmbeddedItem = useCallback(
    (selection: ResolvedGlbSelection) => {
      if (revokedPlacementIds.has(selection.placement_id)) {
        return;
      }
      const manifestMatch = inspectablePlacements.find(
        (p) => p.placement_id === selection.placement_id,
      );
      if (manifestMatch) {
        handleSelectManifestPlacement(selection, manifestMatch);
        return;
      }
      if (
        !hasStaticArchiveCard(selection.entity_id) &&
        !hasStaticArchiveCard(selection.placement_id)
      ) {
        return;
      }
      openModalWithSelection({
        entity_id: selection.entity_id,
        placement_id: selection.placement_id,
        place_id: selection.place_id,
        label_ko:
          getArchiveItemLabel(selection.entity_id) ??
          getArchiveItemLabel(selection.placement_id) ??
          selection.entity_id,
        scene_date: manifest?.scene_date ?? DEFAULT_SCENE_DATE,
        display_role: "exhibit_prop",
        clicked_node_name: selection.clicked_node_name,
        resolved_via: selection.resolved_via,
      });
    },
    [
      revokedPlacementIds,
      inspectablePlacements,
      handleSelectManifestPlacement,
      openModalWithSelection,
      manifest?.scene_date,
    ],
  );

  const handlePlacementRevoked = useCallback(
    (placementId: string) => {
      setManifest((prev) =>
        prev
          ? {
              ...prev,
              placements: prev.placements.map((p) =>
                p.placement_id === placementId
                  ? { ...p, has_public_card: false, inspectable: false }
                  : p,
              ),
            }
          : prev,
      );
      setSelected((prev) =>
        prev && prev.placement_id === placementId ? null : prev,
      );
      void loadManifest();
    },
    [loadManifest],
  );

  const handleEnterPlace = useCallback(
    (asset: WorldModelAsset) => {
      if (!asset.enterable) {
        const extPreset = buildBuildingCameraPreset(asset, "exterior");
        moveCameraTo(extPreset);
        setExteriorNotice(
          `${asset.label_ko}은 외관을 감상하는 건물입니다. 건물 앞 거리 시점으로 이동했습니다.`,
        );
        return;
      }
      moveCameraTo(buildBuildingCameraPreset(asset, "enter"));
    },
    [moveCameraTo],
  );

  const handlePlayGgcCutscene = useCallback(() => {
    setIsMapOpen(false);
    setSelected(null);
    setExteriorNotice(null);
    setActiveCutscene(LOCAL_GGC_CUTSCENE);
  }, []);

  const handleFocusExterior = useCallback(
    (asset: WorldModelAsset) => {
      if (asset.entity_id === "zone_horizon_ggc") {
        handlePlayGgcCutscene();
        return;
      }
      moveCameraTo(buildBuildingCameraPreset(asset, "exterior"));
      if (!asset.enterable) {
        setExteriorNotice(
          `${asset.label_ko}은 외관을 감상하는 건물입니다.`,
        );
      }
    },
    [handlePlayGgcCutscene, moveCameraTo],
  );

  const handleFreeLookChange = useCallback((active: boolean) => {
    setIsFreeLookActive(active);
    if (active) {
      setHoveredItem(null);
    }
  }, []);

  const handleCameraSettled = useCallback(
    (pos: [number, number, number], target: [number, number, number]) => {
      setCameraSnapshot({ pos, target });
    },
    [],
  );

  // Close inspector modal on Esc (when cutscene/map is not open)
  useEffect(() => {
    if (!selected || activeCutscene || isMapOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        closeModal();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selected, activeCutscene, isMapOpen, closeModal]);

  // Toggle historical map with `M` key when no text input or modal is focused
  useEffect(() => {
    if (selected || activeCutscene) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.repeat || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (event.key === "m" || event.key === "M") {
        event.preventDefault();
        setOpenQuickMenu(null);
        setIsMapOpen((prev) => !prev);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selected, activeCutscene]);

  // Close collapsible quickbar dropdowns on outside pointer press or Escape
  useEffect(() => {
    if (!openQuickMenu) return;
    const onPointerDown = (event: PointerEvent) => {
      if (
        quickbarRef.current &&
        event.target instanceof Node &&
        !quickbarRef.current.contains(event.target)
      ) {
        setOpenQuickMenu(null);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpenQuickMenu(null);
      }
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [openQuickMenu]);

  const loadedGlbCount = Object.values(assetStatuses).filter(
    (s) => s === "loaded",
  ).length;
  const failedAssets = Object.entries(assetStatuses).filter(
    ([, s]) => s === "failed",
  );
  const failedManifestPlacements = Object.entries(manifestModelStatuses).filter(
    ([, s]) => s === "glb_failed",
  );
  const hasAnyGlbFailure =
    failedAssets.length > 0 || failedManifestPlacements.length > 0;

  // Stage 0 (`first_view`) readiness:
  // Wait ONLY for first-view terrain, bookstore (with selection hit-test nodes ready), and visible street/horizon —
  // never wait for all 44 models. A single non-essential building failure never blanks the scene.
  const coreLoadedCount = CORE_ASSET_IDS.filter(
    (id) => assetStatuses[id] === "loaded",
  ).length;
  const coreFailedCount = CORE_ASSET_IDS.filter(
    (id) => assetStatuses[id] === "failed",
  ).length;
  const coreAssetsSettled = CORE_ASSET_IDS.every((id) => {
    const st = assetStatuses[id];
    return st === "loaded" || st === "failed";
  });
  const coreAssetsAllLoaded = coreLoadedCount === CORE_ASSET_IDS.length;
  const essentialAssetsLoaded = ESSENTIAL_ASSET_IDS.every(
    (id) => assetStatuses[id] === "loaded",
  );
  const essentialAssetFailed = ESSENTIAL_ASSET_IDS.some(
    (id) => assetStatuses[id] === "failed",
  );

  // Report live Stage 0 progress to parent Landing while preparing
  useEffect(() => {
    if (!isEmbedded) return;
    postToParent({
      type: "world:progress",
      attemptId,
      spawnId,
      loaded: coreLoadedCount,
      total: CORE_ASSET_IDS.length,
      failedCount: coreFailedCount,
      timestamp: Date.now(),
    });
  }, [isEmbedded, attemptId, spawnId, coreLoadedCount, coreFailedCount, postToParent]);

  // If an essential Stage 0 asset (terrain or bookstore) fails, signal landing retry cleanly
  useEffect(() => {
    if (!isEmbedded || !essentialAssetFailed) return;
    const failedNames = ESSENTIAL_ASSET_IDS.filter(
      (id) => assetStatuses[id] === "failed",
    ).join(", ");
    postToParent({
      type: "world:error",
      attemptId,
      spawnId,
      detail: `필수 첫 장면 모델 로드 실패 (${failedNames})`,
      timestamp: Date.now(),
    });
  }, [isEmbedded, essentialAssetFailed, assetStatuses, attemptId, spawnId, postToParent]);

  // Expose read-only loader telemetry for automated verification
  useEffect(() => {
    if (typeof window === "undefined") return;
    (
      window as unknown as {
        __SIDAEGYEONG_GLB_TELEMETRY__?: () => GlbLoaderTelemetry & {
          firstViewLoaded: number;
          firstViewTotal: number;
          totalLoaded: number;
          totalAssets: number;
        };
      }
    ).__SIDAEGYEONG_GLB_TELEMETRY__ = () => ({
      ...getWorldGlbLoadManager().getTelemetry(),
      firstViewLoaded: coreLoadedCount,
      firstViewTotal: CORE_ASSET_IDS.length,
      totalLoaded: loadedGlbCount,
      totalAssets: ALL_WORLD_ASSETS.length,
    });
  }, [coreLoadedCount, loadedGlbCount]);

  const sceneReady =
    coreAssetsSettled && essentialAssetsLoaded && manifestStatus !== "loading";

  // Trigger the waking-up eye-blink transition on direct /world first arrival once Stage 0 is ready.
  useEffect(() => {
    if (isEmbedded || !sceneReady || initialDirectWakeFiredRef.current) return;
    initialDirectWakeFiredRef.current = true;
    setEyeWakeNonce((n) => n + 1);
  }, [isEmbedded, sceneReady]);

  const handleFirstFrameVerified = useCallback(
    (info: VerifiedFirstFrameInfo) => {
      // Stage 0 is now visibly rendered on screen: start deferred background streaming of off-camera buildings!
      getWorldGlbLoadManager().enableDeferredLoading();
      if (!isEmbedded) return;
      postToParent({
        type: "world:firstFrame",
        attemptId,
        spawnId,
        sceneId: manifest?.scene_id ?? "seoul_danseongsa_1926_10_01",
        mode: manifestStatus === "live" ? "live" : "preview",
        canvasWidth: info.canvasWidth,
        canvasHeight: info.canvasHeight,
        frameCount: info.frameCount,
        cameraValid: info.cameraValid,
        timestamp: Date.now(),
      });
    },
    [isEmbedded, manifest, manifestStatus, attemptId, spawnId, postToParent],
  );

  const handleRenderLost = useCallback(
    (reason: string) => {
      if (!isEmbedded) return;
      postToParent({
        type: "world:renderLost",
        attemptId,
        spawnId,
        reason,
        timestamp: Date.now(),
      });
    },
    [isEmbedded, attemptId, spawnId, postToParent],
  );

  const handleRetrySingleAsset = useCallback((assetId: string) => {
    const asset =
      assetId === ZONE_HORIZON_GGC_HERO_ASSET.id
        ? ZONE_HORIZON_GGC_HERO_ASSET
        : ALL_WORLD_ASSETS.find((a) => a.id === assetId);
    if (!asset) return;
    const manager = getWorldGlbLoadManager();
    manager.invalidateUrl(asset.url);
    manager.hoistAssets([asset.id]);
    setAssetRetryNonces((prev) => ({
      ...prev,
      [assetId]: (prev[assetId] ?? 0) + 1,
    }));
    setAssetStatuses((prev) => ({ ...prev, [assetId]: "loading" }));
    setAssetErrors((prev) => {
      const next = { ...prev };
      delete next[assetId];
      return next;
    });
  }, []);

  const handleRetryFailedLoads = useCallback(async () => {
    const failedAssetIds = Object.entries(assetStatuses)
      .filter(([, s]) => s === "failed")
      .map(([id]) => id);
    const failedPlacementIds = Object.entries(manifestModelStatuses)
      .filter(([, s]) => s === "glb_failed")
      .map(([id]) => id);

    const manager = getWorldGlbLoadManager();
    for (const id of failedAssetIds) {
      const asset =
        id === ZONE_HORIZON_GGC_HERO_ASSET.id
          ? ZONE_HORIZON_GGC_HERO_ASSET
          : ALL_WORLD_ASSETS.find((a) => a.id === id);
      if (asset) {
        manager.invalidateUrl(asset.url);
      }
    }
    for (const pid of failedPlacementIds) {
      const match = manifest?.placements.find((p) => p.placement_id === pid);
      if (match?.glb_url) {
        manager.invalidateUrl(match.glb_url);
      }
    }

    if (failedAssetIds.length > 0) {
      manager.hoistAssets(failedAssetIds);
      setAssetRetryNonces((prev) => {
        const next = { ...prev };
        for (const id of failedAssetIds) {
          next[id] = (next[id] ?? 0) + 1;
        }
        return next;
      });
      setAssetStatuses((prev) => {
        const next = { ...prev };
        for (const id of failedAssetIds) {
          next[id] = "loading";
        }
        return next;
      });
      setAssetErrors((prev) => {
        const next = { ...prev };
        for (const id of failedAssetIds) {
          delete next[id];
        }
        return next;
      });
    }

    if (failedPlacementIds.length > 0) {
      refreshedGlbIdsRef.current.clear();
      setPlacementRetryNonce((n) => n + 1);
    }

    void loadManifest();
  }, [assetStatuses, manifestModelStatuses, manifest, loadManifest]);

  const isInBookstore = activePlaceId === "place_bookstore";
  const currentPlaceRecord =
    PLACE_RECORD_ENTITY_MAP[activePlaceId ?? cameraPreset.place_id ?? ""] ??
    (!activePlaceId && !cameraPreset.place_id
      ? { entity_id: "place_street", label_ko: "단성사 앞 거리" }
      : null);
  const totalEmbeddedSelectableCount = Object.values(embeddedByAsset).reduce(
    (acc, list) =>
      acc +
      list.filter((item) => inspectablePlacementIds.has(item.placement_id))
        .length,
    0,
  );

  const standaloneGlbStatuses = Object.entries(manifestModelStatuses)
    .map(([pid, st]) => `${pid}:${st}`)
    .join(",");

  return (
    <div
      className={`world-layout ${isEmbedded ? "world-layout--embedded" : ""}`}
      data-manifest-status={manifestStatus}
      data-manifest-error={manifestError ?? ""}
      data-glb-loaded={loadedGlbCount}
      data-glb-total={ALL_WORLD_ASSETS.length}
      data-first-view-loaded={coreLoadedCount}
      data-first-view-total={CORE_ASSET_IDS.length}
      data-core-loaded={coreAssetsAllLoaded ? "true" : "false"}
      data-db-placements={placements.length}
      data-inspectable-placements={inspectablePlacementIds.size}
      data-glb-nodes={totalEmbeddedSelectableCount}
      data-standalone-models={standaloneGlbStatuses}
      data-active-place={activePlaceId ?? ""}
      data-active-zone={activeZone}
      data-map-open={isMapOpen ? "true" : "false"}
      data-free-look={isFreeLookActive ? "true" : "false"}
      data-hovered-placement={hoveredItem?.placement_id ?? ""}
      data-selected-placement={selected?.placement_id ?? ""}
      data-camera-pos={cameraSnapshot ? cameraSnapshot.pos.join(",") : ""}
      data-camera-target={cameraSnapshot ? cameraSnapshot.target.join(",") : ""}
    >
      <header className="world-topbar">
        <div className="world-topbar-left">
          {isEmbedded ? (
            <span className="world-district-brand">종로</span>
          ) : (
            <Link href="/" className="world-back-link">
              ← 시대경
            </Link>
          )}
          <span className="world-scene-pill">
            {manifest?.scene_date ?? DEFAULT_SCENE_DATE} · {cameraPreset.label_ko}
          </span>
          {hasAnyGlbFailure && (
            <span className="world-preview-badge" role="alert">
              일부 3D 건물 불러오기 실패 ({failedAssets.length + failedManifestPlacements.length}건)
            </span>
          )}
        </div>

        <div className="world-topbar-right">
          <button
            type="button"
            className="world-credits-btn"
            onClick={handleReturnToStart}
          >
            시작점 복귀
          </button>
          {hasAnyGlbFailure && (
            <button
              type="button"
              className="world-cutscene-btn"
              onClick={() => void handleRetryFailedLoads()}
            >
              다시 불러오기
            </button>
          )}
          <button
            type="button"
            className="world-credits-btn"
            onClick={() =>
              setDiurnalPhase((p) => (p === "day" ? "evening" : "day"))
            }
            aria-label="낮과 저녁 시간대 전환"
          >
            {diurnalPhase === "day" ? "낮 (오후)" : "저녁 (19:30)"}
          </button>
          {cutscenes.length > 0 && (
            <button
              type="button"
              className="world-cutscene-btn"
              onClick={() => setActiveCutscene(cutscenes[0])}
            >
              ▶ {cutscenes[0].title_ko}
            </button>
          )}
          {isEmbedded ? (
            <button
              type="button"
              className="world-credits-btn"
              onClick={() =>
                postToParent({
                  type: "world:openCredits",
                  attemptId,
                  spawnId,
                })
              }
            >
              사진 출처
            </button>
          ) : (
            <a
              href="/CREDITS.md"
              target="_blank"
              rel="noopener noreferrer"
              className="world-credits-btn"
            >
              사진 출처
            </a>
          )}
        </div>
      </header>

      <div className="world-stage">
        <div className="world-canvas-wrap">
          <WorldCanvas
            placements={placements}
            embeddedPlacementIds={embeddedPlacementIds}
            inspectablePlacementIds={inspectablePlacementIds}
            selectedPlacementId={selected?.placement_id ?? null}
            activePlaceId={activePlaceId}
            activeZone={activeZone}
            cameraPreset={cameraPreset}
            cameraPresetNonce={cameraPresetNonce}
            diurnalPhase={diurnalPhase}
            isModalOpen={Boolean(selected || activeCutscene || isMapOpen)}
            assetRetryNonces={assetRetryNonces}
            placementRetryNonce={placementRetryNonce}
            onSelectManifestPlacement={handleSelectManifestPlacement}
            onSelectEmbeddedItem={handleSelectEmbeddedItem}
            onHoverItemChange={setHoveredItem}
            onEnterPlace={handleEnterPlace}
            onFocusExterior={handleFocusExterior}
            onPlayGgcCutscene={handlePlayGgcCutscene}
            onAssetStatusChange={handleAssetStatusChange}
            onEmbeddedPlacements={handleEmbeddedPlacements}
            onModelStatusChange={handleModelStatusChange}
            onGlbError={handleGlbError}
            onCameraSettled={handleCameraSettled}
            onFreeLookChange={handleFreeLookChange}
            sceneReady={sceneReady}
            onFirstFrameVerified={handleFirstFrameVerified}
            onRenderLost={handleRenderLost}
          />

          {/* Yellow-outlined hover label when cursor points at an inspectable 3D item */}
          {hoveredItem &&
            !selected &&
            !isMapOpen &&
            !activeCutscene &&
            !isFreeLookActive && (
              <div className="world-hover-badge" role="status">
                <span className="world-hover-badge-dot" aria-hidden="true" />
                <span>{hoveredItem.label_ko}</span>
                <span className="world-hover-badge-sub">
                  클릭하여 사료·사진 보기
                </span>
              </div>
            )}

          {/* Subtle center dot reticle while double-click mouse-follow mode is active */}
          {isFreeLookActive && !selected && !isMapOpen && !activeCutscene && (
            <div className="world-freelook-reticle" aria-hidden="true" />
          )}

          {/* Top guidance pill */}
          {!selected && !isMapOpen && (
            <div
              className={`world-hint-pill ${
                isFreeLookActive ? "world-hint-pill--freelook" : ""
              }`}
              role="status"
            >
              {isFreeLookActive
                ? "시점 자유 회전 중 · 마우스 이동으로 둘러보기 · WASD 이동 · 더블클릭(또는 ESC)으로 해제해 버튼 클릭"
                : exteriorNotice
                  ? exteriorNotice
                  : activeZone === "ggc"
                    ? "1926년 10월 1일 조선총독부 앞 광장 · 더블클릭 시점 고정 · 건물 위 노란색 재생 버튼을 눌러 컷신을 감상하거나 '지도'(M)로 이동해 보세요"
                    : isInBookstore
                      ? "책방 내부 · WASD/방향키 이동 · 더블클릭 시점 고정 / 드래그 회전 · 『님의 침묵』이나 진열 소품을 클릭해 보세요"
                      : "1926년 종로 거리 · WASD/방향키 이동(Shift 빠르게) · 더블클릭 시점 고정(다시 더블클릭 해제) / 드래그 회전 · '지도'(M)"}
            </div>
          )}

          {/* Bottom-right Floating Historical Map Button (A style) */}
          <button
            type="button"
            className={`world-map-fab ${isMapOpen ? "world-map-fab--active" : ""}`}
            onClick={() => {
              setOpenQuickMenu(null);
              setIsMapOpen((prev) => !prev);
            }}
            aria-expanded={isMapOpen}
            aria-label={isMapOpen ? "고지도 닫기" : "1926 경성 고지도 열기"}
            title="1926 경성 고지도 열기 (단축키 M)"
          >
            <svg
              width="20"
              height="18"
              viewBox="0 0 24 20"
              fill="none"
              aria-hidden="true"
            >
              <path
                d="M1.5 4.2L8.5 1.8L15.5 4.6L22.5 2.2V15.8L15.5 18.2L8.5 15.4L1.5 17.8V4.2Z"
                stroke="currentColor"
                strokeWidth="1.9"
                strokeLinejoin="round"
              />
              <path
                d="M8.5 1.8V15.4M15.5 4.6V18.2"
                stroke="currentColor"
                strokeWidth="1.7"
              />
            </svg>
            <span>지도</span>
          </button>

          {/* Bottom-left Collapsible Place Navigation Bar (foldable out of the way while exploring) */}
          <div
            ref={quickbarRef}
            className={`world-quickbar ${
              isQuickbarCollapsed ? "world-quickbar--collapsed" : ""
            }`}
            data-quickbar-collapsed={isQuickbarCollapsed ? "true" : "false"}
            aria-label="1926 종로 탐색 하단 바"
            onPointerDown={(e) => e.stopPropagation()}
            onWheel={(e) => e.stopPropagation()}
          >
            {isQuickbarCollapsed ? (
              <button
                type="button"
                className="world-quickbar-toggle-btn world-quickbar-toggle-btn--collapsed"
                aria-expanded={false}
                onClick={() => setIsQuickbarCollapsed(false)}
                title="하단 탐색 바 열기"
              >
                <span aria-hidden="true">▸</span>
                <span>탐색 열기</span>
              </button>
            ) : (
              <>
                {activeZone === "ggc" ? (
                  <div className="world-quickbar-row world-quickbar-card">
                    <button
                      type="button"
                      className="world-quickbar-toggle-btn"
                      aria-expanded={true}
                      onClick={() => {
                        setOpenQuickMenu(null);
                        setIsQuickbarCollapsed(true);
                      }}
                      title="하단 바 접기"
                    >
                      <span aria-hidden="true">▾</span>
                      <span>접기</span>
                    </button>
                    <span className="world-quick-chip active">
                      조선총독부 앞 광장
                    </span>
                    <button
                      type="button"
                      className="world-quick-chip world-quick-chip--primary"
                      onClick={() => handleSelectMapZone("jongno")}
                    >
                      ← 단성사 앞으로 돌아가기
                    </button>
                    <button
                      type="button"
                      className="world-quick-chip"
                      onClick={() => setIsMapOpen(true)}
                    >
                      고지도 열기
                    </button>
                  </div>
                ) : (
                  <div className="world-quickbar-triggers">
                    <button
                      type="button"
                      className="world-quickbar-toggle-btn"
                      aria-expanded={true}
                      onClick={() => {
                        setOpenQuickMenu(null);
                        setIsQuickbarCollapsed(true);
                      }}
                      title="하단 바 접기"
                    >
                      <span aria-hidden="true">▾</span>
                      <span>접기</span>
                    </button>

                    {/* Places collapsible dropdown */}
                    <div className="world-quickmenu-anchor">
                      <button
                        type="button"
                        className={`world-quickmenu-trigger ${
                          openQuickMenu === "places" ? "is-open" : ""
                        }`}
                        aria-expanded={openQuickMenu === "places"}
                        aria-controls="world-places-menu"
                        onClick={() =>
                          setOpenQuickMenu((prev) =>
                            prev === "places" ? null : "places",
                          )
                        }
                      >
                        <span className="world-quickmenu-trigger-label">
                          장소 이동
                        </span>
                        <span
                          className="world-quickmenu-caret"
                          aria-hidden="true"
                        >
                          {openQuickMenu === "places" ? "▾" : "▴"}
                        </span>
                      </button>

                      {openQuickMenu === "places" && (
                        <div
                          id="world-places-menu"
                          className="world-quickmenu-panel"
                          role="region"
                          aria-label="장소 이동 목록"
                        >
                          <div className="world-quickmenu-header">
                            <span>장소 이동</span>
                            <span className="world-quickmenu-subtitle">
                              {cameraPreset.label_ko}
                            </span>
                          </div>
                          <div className="world-quickmenu-list">
                            {!isInBookstore ? (
                              <button
                                type="button"
                                className="world-quickmenu-item world-quickmenu-item--primary"
                                onClick={() => {
                                  setOpenQuickMenu(null);
                                  handleEnterPlace(PLACE_BOOKSTORE_ASSET);
                                }}
                              >
                                <span>책방 들어가기</span>
                                <span className="world-quickmenu-tag">
                                  실내
                                </span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                className="world-quickmenu-item world-quickmenu-item--primary"
                                onClick={() => {
                                  setOpenQuickMenu(null);
                                  moveCameraTo(JONGNO_STREET_BOOKSTORE_PRESET);
                                }}
                              >
                                <span>← 종로 거리로 나가기</span>
                                <span className="world-quickmenu-tag">
                                  거리
                                </span>
                              </button>
                            )}
                            <button
                              type="button"
                              className={`world-quickmenu-item ${
                                cameraPreset.id ===
                                JONGNO_INTERSECTION_PRESET.id
                                  ? "active"
                                  : ""
                              }`}
                              onClick={() => {
                                setOpenQuickMenu(null);
                                moveCameraTo(JONGNO_INTERSECTION_PRESET);
                              }}
                            >
                              <span>단성사 네거리</span>
                              <span className="world-quickmenu-tag">
                                시작점
                              </span>
                            </button>
                            {QUICK_NAV_PLACES.filter(
                              (p) => p.entity_id !== "place_bookstore",
                            ).map((place) => (
                              <button
                                key={place.entity_id}
                                type="button"
                                className={`world-quickmenu-item ${
                                  activePlaceId === place.entity_id ||
                                  cameraPreset.place_id === place.entity_id
                                    ? "active"
                                    : ""
                                }`}
                                onClick={() => {
                                  setOpenQuickMenu(null);
                                  handleEnterPlace(place);
                                }}
                                title={
                                  place.enterable
                                    ? `${place.label_ko} 실내 입장`
                                    : `${place.label_ko} (외관 전용)`
                                }
                              >
                                <span>{place.label_ko}</span>
                                <span className="world-quickmenu-tag">
                                  {place.enterable ? "실내" : "외관"}
                                </span>
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Current place record quick trigger (PR #68) */}
                    {currentPlaceRecord && (
                      <button
                        type="button"
                        className={`world-quickmenu-trigger ${
                          selected?.entity_id === currentPlaceRecord.entity_id &&
                          !selected?.placement_id
                            ? "is-open"
                            : ""
                        }`}
                        data-place-record-id={currentPlaceRecord.entity_id}
                        onClick={() => {
                          setOpenQuickMenu(null);
                          openModalWithSelection({
                            entity_id: currentPlaceRecord.entity_id,
                            placement_id: "",
                            place_id: currentPlaceRecord.entity_id,
                            label_ko: currentPlaceRecord.label_ko,
                            scene_date:
                              manifest?.scene_date ?? DEFAULT_SCENE_DATE,
                            display_role: "confirmed_site",
                            clicked_node_name: currentPlaceRecord.entity_id,
                            resolved_via: "extras_parent_walk",
                          });
                        }}
                      >
                        <span className="world-quickmenu-trigger-label">
                          📖 {currentPlaceRecord.label_ko} 사료
                        </span>
                      </button>
                    )}
                  </div>
                )}

                {failedAssets.length > 0 && (
                  <div className="world-quickbar-row world-quickbar-card">
                    <span className="world-quickbar-label">
                      일부 3D 건물 불러오기 실패 ({failedAssets.length}건):
                    </span>
                    {failedAssets.slice(0, 4).map(([assetId]) => {
                      const assetMeta = ALL_WORLD_ASSETS.find(
                        (a) => a.id === assetId,
                      );
                      return (
                        <button
                          key={assetId}
                          type="button"
                          className="world-quick-chip"
                          title={assetErrors[assetId] ?? "다시 시도"}
                          onClick={() => handleRetrySingleAsset(assetId)}
                        >
                          {assetMeta?.label_ko ?? assetId} 다시 시도
                        </button>
                      );
                    })}
                    <button
                      type="button"
                      className="world-quick-chip"
                      onClick={() => void handleRetryFailedLoads()}
                    >
                      전체 다시 불러오기
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        </div>

        {selected && (
          <div
            className="world-modal-backdrop"
            role="dialog"
            aria-modal="true"
            aria-label="선택된 사물 정보 모달"
            onWheel={(e) => e.stopPropagation()}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              if (e.target === e.currentTarget) {
                closeModal();
              }
            }}
          >
            <div className="world-modal-dialog">
              {renderSidePanel ? (
                renderSidePanel(selected, closeModal, handlePlacementRevoked)
              ) : (
                <div className="world-inspector-stub">
                  <div className="world-inspector-header">
                    <div>
                      <span className="world-tag">선택된 사물</span>
                      <h2>{selected.label_ko}</h2>
                    </div>
                    <button
                      type="button"
                      className="world-close-btn"
                      onClick={closeModal}
                    >
                      ✕
                    </button>
                  </div>
                  <dl className="world-meta-grid">
                    <div>
                      <dt>entity_id</dt>
                      <dd>
                        <code>{selected.entity_id}</code>
                      </dd>
                    </div>
                    <div>
                      <dt>placement_id</dt>
                      <dd>
                        <code>{selected.placement_id}</code>
                      </dd>
                    </div>
                    <div>
                      <dt>clicked_node</dt>
                      <dd>
                        <code>{selected.clicked_node_name}</code>
                      </dd>
                    </div>
                    <div>
                      <dt>resolved_via</dt>
                      <dd>
                        <code>{selected.resolved_via}</code>
                      </dd>
                    </div>
                    <div>
                      <dt>place_id</dt>
                      <dd>
                        <code>{selected.place_id ?? "public_street"}</code>
                      </dd>
                    </div>
                  </dl>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      <HistoricalMapModal
        open={isMapOpen}
        activeZone={activeZone}
        onSelectZone={handleSelectMapZone}
        onClose={() => setIsMapOpen(false)}
      />

      <CutsceneOverlay
        cutscene={activeCutscene}
        onClose={() => setActiveCutscene(null)}
      />

      <EyeWakeOverlay
        wakeNonce={eyeWakeNonce}
        holdClosed={isEmbedded && !parentEntered}
      />
    </div>
  );
}
