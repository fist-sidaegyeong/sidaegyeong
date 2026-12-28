"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import React, { useCallback, useEffect, useState } from "react";
import { PILOT_BOOK_MANIFEST_FIXTURE } from "../../fixtures/item-book-nim.ts";
import type { ResolvedGlbSelection } from "../../lib/id-validation.ts";
import {
  DEFAULT_SCENE_DATE,
  type CutsceneManifestItem,
  type WorldManifestResponse,
  type WorldPlacementItem,
} from "../../types/sidaegyeong.ts";
import { CutsceneOverlay } from "./CutsceneOverlay.tsx";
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

export function WorldShell({ renderSidePanel }: WorldShellProps) {
  const searchParams = useSearchParams();
  const focusParam = searchParams.get("focus");

  const [manifest, setManifest] = useState<WorldManifestResponse | null>(null);
  const [status, setStatus] = useState<"loading" | "live" | "preview" | "error">(
    "loading",
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [selected, setSelected] = useState<SelectedWorldObject | null>(null);
  const [activeCutscene, setActiveCutscene] =
    useState<CutsceneManifestItem | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function loadManifest() {
      try {
        const res = await fetch("/api/world/manifest", { cache: "no-store" });
        if (cancelled) return;

        if (res.ok) {
          const data = (await res.json()) as WorldManifestResponse;
          setManifest(data);
          setStatus("live");
          return;
        }

        if (res.status === 503) {
          // Local preview fallback when Supabase read key is not configured yet
          setManifest(PILOT_BOOK_MANIFEST_FIXTURE);
          setStatus("preview");
          return;
        }

        setErrorMessage(`월드 매니페스트 로드 실패 (HTTP ${res.status})`);
        setStatus("error");
      } catch {
        if (cancelled) return;
        setManifest(PILOT_BOOK_MANIFEST_FIXTURE);
        setStatus("preview");
      }
    }

    loadManifest();
    return () => {
      cancelled = true;
    };
  }, []);

  // Pre-select focused placement from query param (?focus=item_book_nim__i_01)
  useEffect(() => {
    if (!manifest || !focusParam || selected) return;
    const match = manifest.placements.find(
      (p) => p.placement_id === focusParam || p.entity_id === focusParam,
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
  }, [manifest, focusParam, selected]);

  const handleSelect = useCallback(
    (selection: ResolvedGlbSelection, placement: WorldPlacementItem) => {
      setSelected({
        entity_id: selection.entity_id,
        placement_id: selection.placement_id,
        place_id: selection.place_id ?? placement.place_id,
        label_ko: placement.label_ko,
        scene_date: placement.scene_date,
        display_role: placement.display_role,
        clicked_node_name: selection.clicked_node_name,
        resolved_via: selection.resolved_via,
      });
    },
    [],
  );

  const placements = manifest?.placements ?? [];
  const cutscenes = manifest?.cutscenes ?? [];

  return (
    <div className="world-layout">
      <header className="world-topbar">
        <div className="world-topbar-left">
          <Link href="/" className="world-back-link">
            ← 시대경
          </Link>
          <span className="world-scene-pill">
            {manifest?.scene_date ?? DEFAULT_SCENE_DATE} · 경성 단성사 네거리 · 책방
          </span>
          {status === "preview" && (
            <span className="world-preview-badge">
              오프라인 파일럿 미리보기 (DB 미연결)
            </span>
          )}
        </div>

        <div className="world-topbar-right">
          {cutscenes.length > 0 && (
            <button
              type="button"
              className="world-cutscene-btn"
              onClick={() => setActiveCutscene(cutscenes[0])}
            >
              ▶ 컷신 재생
            </button>
          )}
          <span className="world-count-badge">
            배치 사물 {placements.length}개
          </span>
        </div>
      </header>

      <div className="world-stage">
        <div className="world-canvas-wrap">
          {status === "error" ? (
            <div className="world-error-state">
              <p>{errorMessage ?? "월드 데이터를 불러오지 못했습니다."}</p>
            </div>
          ) : (
            <WorldCanvas
              placements={placements}
              selectedPlacementId={selected?.placement_id ?? null}
              onSelect={handleSelect}
            />
          )}

          {/* Bottom quick-select bar for accessibility & demo reliability */}
          <div className="world-quickbar" aria-label="전시 사물 빠른 선택">
            <span className="world-quickbar-label">사물 선택:</span>
            {placements.map((p) => (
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
        </div>

        <aside className="world-sidepanel" aria-label="선택된 사물 정보">
          {renderSidePanel ? (
            renderSidePanel(selected, () => setSelected(null))
          ) : selected ? (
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
              <p className="world-stub-note">
                PR 8에서 이 패널에 저장된 사료 카드(<code>GET /api/entities/[id]</code>
                )와 AI 질문 서랍(<code>POST /api/chat</code>)이 연결됩니다.
              </p>
            </div>
          ) : (
            <div className="world-empty-panel">
              <h2>사물을 클릭해 탐색하세요</h2>
              <p>
                3D 공간의 책(표지·책등·페이지 어느 부분이든)을 클릭하면 상위
                노드에서 <code>entity_id</code>와 <code>placement_id</code>를
                식별합니다.
              </p>
            </div>
          )}
        </aside>
      </div>

      <CutsceneOverlay
        cutscene={activeCutscene}
        onClose={() => setActiveCutscene(null)}
      />
    </div>
  );
}
