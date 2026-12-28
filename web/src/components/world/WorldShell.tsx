"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { PILOT_BOOK_MANIFEST_FIXTURE } from "../../fixtures/item-book-nim.ts";
import type { ResolvedGlbSelection } from "../../lib/id-validation.ts";
import {
  JONGNO_SPAWN_ID,
  resolveExpectedOrigin,
  type IncomingWorldMessage,
  type OutgoingParentMessage,
} from "../../lib/world-bridge.ts";
import {
  DEFAULT_SCENE_DATE,
  type CutsceneManifestItem,
  type WorldManifestResponse,
  type WorldPlacementItem,
} from "../../types/sidaegyeong.ts";
import { CutsceneOverlay } from "./CutsceneOverlay.tsx";
import type { PlacementModelStatus } from "./PlacementMesh.tsx";
import type { VerifiedFirstFrameInfo } from "./WorldCanvas.tsx";
import type { SelectedWorldObject } from "./world-types.ts";

const WorldCanvas = dynamic(
  () => import("./WorldCanvas.tsx").then((mod) => mod.WorldCanvas),
  {
    ssr: false,
    loading: () => (
      <div className="world-canvas-loading">3D 경성 서점 공간을 불러오는 중…</div>
    ),
  },
);

interface WorldShellProps {
  renderSidePanel?: (
    selected: SelectedWorldObject | null,
    onClose: () => void,
  ) => React.ReactNode;
}

/**
 * Matches a cutscene ONLY when:
 * 1) `cutscene.trigger_entity_id === placement.entity_id`, AND
 * 2) the placement explicitly declares `trigger_event` in `interaction_functions`.
 * Never attaches cutscenes to books or guesses by name.
 */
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

export function WorldShell({ renderSidePanel }: WorldShellProps) {
  const searchParams = useSearchParams();
  const focusParam = searchParams.get("focus");
  const isEmbedded = searchParams.get("embed") === "1";
  const attemptId = searchParams.get("attemptId") ?? "";
  const spawnId = searchParams.get("spawnId") ?? JONGNO_SPAWN_ID;
  const parentOriginParam = searchParams.get("parentOrigin") ?? "";

  const [manifest, setManifest] = useState<WorldManifestResponse | null>(null);
  const [status, setStatus] = useState<"loading" | "live" | "preview" | "error">(
    "loading",
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [selected, setSelected] = useState<SelectedWorldObject | null>(null);
  const [activeCutscene, setActiveCutscene] =
    useState<CutsceneManifestItem | null>(null);
  const [modelStatuses, setModelStatuses] = useState<
    Record<string, PlacementModelStatus>
  >({});
  const [parentEntered, setParentEntered] = useState(!isEmbedded);

  // Consume `?focus=` at most ONCE per URL value after manifest loads.
  // Closing the panel or selecting another copy never re-opens the initial focus target.
  const consumedFocusRef = useRef<string | null>(null);
  // Allow at most 1 automatic manifest re-fetch per placement if a signed GLB URL expires.
  const refreshedGlbIdsRef = useRef<Set<string>>(new Set());
  const firstControlSentRef = useRef(false);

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
      if (data.type === "parent:entered" || data.type === "parent:resume") {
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
    setStatus((prev) => (prev === "live" ? "live" : "loading"));
    setErrorMessage(null);
    try {
      const res = await fetch("/api/world/manifest", {
        cache: "no-store",
        signal,
      });
      if (signal?.aborted) return;

      if (res.ok) {
        const data = (await res.json()) as WorldManifestResponse;
        setManifest(data);
        setStatus("live");
        return;
      }

      const errData = (await res.json().catch(() => null)) as
        | { detail?: string }
        | null;
      setManifest(null);
      setErrorMessage(
        errData?.detail ??
          (res.status === 503
            ? "실제 월드 DB가 아직 연결되지 않았습니다 (HTTP 503)."
            : `월드 매니페스트 로드 실패 (HTTP ${res.status})`),
      );
      setStatus("error");
    } catch {
      if (signal?.aborted) return;
      setManifest(null);
      setErrorMessage("네트워크 오류로 월드 매니페스트를 불러오지 못했습니다.");
      setStatus("error");
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void loadManifest(controller.signal);
    return () => controller.abort();
  }, [loadManifest]);

  // One-time `?focus=` consumption per distinct focusParam value
  useEffect(() => {
    if (!manifest || !focusParam) return;
    if (consumedFocusRef.current === focusParam) return;

    consumedFocusRef.current = focusParam;

    const match =
      manifest.placements.find(
        (p) => p.interactive && p.placement_id === focusParam,
      ) ??
      manifest.placements.find(
        (p) => p.interactive && p.entity_id === focusParam,
      );
    if (!match) return;

    setSelected({
      entity_id: match.entity_id,
      placement_id: match.placement_id,
      place_id: match.place_id,
      label_ko: match.label_ko,
      scene_date: match.scene_date,
      display_role: match.display_role,
      clicked_node_name: match.placement_id,
      resolved_via: "extras_parent_walk",
    });
  }, [manifest, focusParam]);

  const handleModelStatusChange = useCallback(
    (placementId: string, nextStatus: PlacementModelStatus) => {
      setModelStatuses((prev) =>
        prev[placementId] === nextStatus
          ? prev
          : { ...prev, [placementId]: nextStatus },
      );
    },
    [],
  );

  const handleGlbError = useCallback(
    (placementId: string) => {
      if (status !== "live") return;
      if (refreshedGlbIdsRef.current.has(placementId)) return;
      refreshedGlbIdsRef.current.add(placementId);
      void loadManifest();
    },
    [status, loadManifest],
  );

  const handleSelect = useCallback(
    (selection: ResolvedGlbSelection, placement: WorldPlacementItem) => {
      const cutscenes = manifest?.cutscenes ?? [];
      const matchedCutscene = findMatchingCutscene(placement, cutscenes);
      if (matchedCutscene) {
        setActiveCutscene(matchedCutscene);
        return;
      }

      setSelected({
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
    [manifest],
  );

  // Close inspector modal on Esc (when cutscene is not open)
  useEffect(() => {
    if (!selected || activeCutscene) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setSelected(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selected, activeCutscene]);

  const placements = manifest?.placements ?? [];
  const cutscenes = manifest?.cutscenes ?? [];
  const hasGlbFailure = Object.values(modelStatuses).includes("glb_failed");
  const hasRealGlbLoaded = Object.values(modelStatuses).includes("glb_loaded");

  // Scene is ready to verify first painted frame only after manifest loads AND
  // every placement with a GLB URL has finished loading (or settled cleanly).
  const sceneReady =
    (status === "live" || status === "preview") &&
    manifest !== null &&
    placements.every((p) => {
      if (!p.glb_url) return true;
      const st = modelStatuses[p.placement_id];
      return st !== undefined && st !== "loading";
    });

  useEffect(() => {
    if (!isEmbedded || status !== "error" || !errorMessage) return;
    postToParent({
      type: "world:error",
      attemptId,
      spawnId,
      detail: errorMessage,
      timestamp: Date.now(),
    });
  }, [isEmbedded, status, errorMessage, attemptId, spawnId, postToParent]);

  const handleFirstFrameVerified = useCallback(
    (info: VerifiedFirstFrameInfo) => {
      if (!isEmbedded || !manifest) return;
      postToParent({
        type: "world:firstFrame",
        attemptId,
        spawnId,
        sceneId: manifest.scene_id,
        mode: status === "live" ? "live" : "preview",
        canvasWidth: info.canvasWidth,
        canvasHeight: info.canvasHeight,
        frameCount: info.frameCount,
        cameraValid: info.cameraValid,
        timestamp: Date.now(),
      });
    },
    [isEmbedded, manifest, status, attemptId, spawnId, postToParent],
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

  return (
    <div className={`world-layout ${isEmbedded ? "world-layout--embedded" : ""}`}>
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
            {manifest?.scene_date ?? DEFAULT_SCENE_DATE} · 경성 단성사 네거리 · 책방
          </span>
          {status === "preview" && (
            <span className="world-preview-badge">
              예시 모드 (실제 DB 미연결)
            </span>
          )}
          {status === "live" && hasGlbFailure && (
            <span className="world-preview-badge">
              GLB 로드 실패 · 대체 모형 표시 중
            </span>
          )}
          {status === "live" && !hasGlbFailure && hasRealGlbLoaded && (
            <span className="world-count-badge">GLB 로드됨</span>
          )}
        </div>

        <div className="world-topbar-right">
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
          <span className="world-count-badge">
            배치 사물 {placements.length}개
          </span>
        </div>
      </header>

      <div className="world-stage">
        <div className="world-canvas-wrap">
          {status === "error" ? (
            <div className="world-error-state" style={{ flexDirection: "column", gap: "0.75rem", padding: "1.5rem", textAlign: "center" }}>
              <p>{errorMessage ?? "월드 데이터를 불러오지 못했습니다."}</p>
              <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", justifyContent: "center" }}>
                <button
                  type="button"
                  className="world-cutscene-btn"
                  onClick={() => void loadManifest()}
                >
                  다시 시도
                </button>
                <button
                  type="button"
                  className="world-quick-chip"
                  onClick={() => {
                    setManifest(PILOT_BOOK_MANIFEST_FIXTURE);
                    setStatus("preview");
                    setErrorMessage(null);
                  }}
                >
                  로컬 예시 모드로 보기
                </button>
              </div>
            </div>
          ) : (
            <WorldCanvas
              placements={placements}
              selectedPlacementId={selected?.placement_id ?? null}
              onSelect={handleSelect}
              onModelStatusChange={handleModelStatusChange}
              onGlbError={handleGlbError}
              sceneReady={sceneReady}
              onFirstFrameVerified={handleFirstFrameVerified}
              onRenderLost={handleRenderLost}
            />
          )}

          {/* Bottom quick-select bar for accessibility & demo reliability */}
          {placements.length > 0 && (
            <div className="world-quickbar" aria-label="전시 사물 빠른 선택">
              <span className="world-quickbar-label">사물 선택:</span>
              {placements
                .filter((p) => p.interactive)
                .map((p) => (
                  <button
                    key={p.placement_id}
                    type="button"
                    className={`world-quick-chip ${
                      selected?.placement_id === p.placement_id ? "active" : ""
                    }`}
                    onClick={() =>
                      handleSelect(
                        {
                          entity_id: p.entity_id,
                          placement_id: p.placement_id,
                          place_id: p.place_id,
                          era_variant: p.era_variant,
                          interactive: p.interactive,
                          clicked_node_name: `${p.placement_id}__p_cover`,
                          resolved_via: "extras_parent_walk",
                        },
                        p,
                      )
                    }
                  >
                    {p.label_ko} ({p.placement_id})
                  </button>
                ))}
            </div>
          )}
          {!selected && (
            <div className="world-hint-pill">
              3D 공간의 책을 클릭해 사료 카드와 AI 해설 모달을 열어보세요
            </div>
          )}
        </div>

        {selected && (
          <div
            className="world-modal-backdrop"
            role="dialog"
            aria-modal="true"
            aria-label="선택된 사물 정보 모달"
            onClick={(e) => {
              if (e.target === e.currentTarget) {
                setSelected(null);
              }
            }}
          >
            <div className="world-modal-dialog">
              {renderSidePanel ? (
                renderSidePanel(selected, () => setSelected(null))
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
                      onClick={() => setSelected(null)}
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

      <CutsceneOverlay
        cutscene={activeCutscene}
        onClose={() => setActiveCutscene(null)}
      />
    </div>
  );
}
