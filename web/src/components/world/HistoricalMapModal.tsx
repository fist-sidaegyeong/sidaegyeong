"use client";

import React, { useEffect } from "react";
import {
  HISTORICAL_MAP_LANDMARKS,
  HISTORICAL_MAP_ROUTE_ELBOW,
  type WorldZoneId,
} from "../../lib/world-scene-catalog.ts";

interface HistoricalMapModalProps {
  open: boolean;
  activeZone: WorldZoneId;
  onSelectZone: (zone: WorldZoneId) => void;
  onClose: () => void;
}

export function HistoricalMapModal({
  open,
  activeZone,
  onSelectZone,
  onClose,
}: HistoricalMapModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const currentLandmark =
    HISTORICAL_MAP_LANDMARKS.find((lm) => lm.id === activeZone) ??
    HISTORICAL_MAP_LANDMARKS[1];

  const ggc = HISTORICAL_MAP_LANDMARKS[0];
  const ds = HISTORICAL_MAP_LANDMARKS[1];
  const routeMidX = (HISTORICAL_MAP_ROUTE_ELBOW.xPercent + ds.mapXPercent) / 2;
  const routeMidY = (HISTORICAL_MAP_ROUTE_ELBOW.yPercent + ds.mapYPercent) / 2;

  return (
    <div
      className="histmap-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="1926 경성 고지도 장소 이동"
      onWheel={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="histmap-sheet">
        <div className="histmap-sheet-inner">
          <div className="histmap-header">
            <div className="histmap-title-group">
              <h2 className="histmap-title">
                <span className="histmap-title-hanja">京 城 地 圖</span>
                <span className="histmap-title-dot" aria-hidden="true">
                  ·
                </span>
                <span>1926 경성 탐색 지도</span>
              </h2>
              <p className="histmap-subtitle">
                1927년 경성시가도 바탕 · 1926년 체험 지점의 건물을 눌러 이동하세요
              </p>
            </div>
            <button
              type="button"
              className="histmap-close-btn"
              onClick={onClose}
              aria-label="고지도 닫기"
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 16 16"
                fill="none"
                aria-hidden="true"
              >
                <path
                  d="M3.5 3.5L12.5 12.5M12.5 3.5L3.5 12.5"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                />
              </svg>
            </button>
          </div>

          <div className="histmap-viewport">
            <img
              src="/images/map_1927_sigado.webp"
              alt="1927년 경성시가도 (경복궁 조선총독부에서 종로 3가 단성사 구간)"
              className="histmap-base-img"
              draggable={false}
            />

            {/* Subtle 3-panel archival paper fold creases & inner vignette */}
            <div className="histmap-creases" aria-hidden="true" />
            <div className="histmap-vignette" aria-hidden="true" />

            {/* Luminous gold dashed historical street route: GGC -> Gwanghwamun -> Jongno -> Danseongsa */}
            <svg
              className="histmap-route-svg"
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
              aria-hidden="true"
            >
              <polyline
                className="histmap-route-glow"
                points={`${ggc.mapXPercent},${ggc.mapYPercent} ${HISTORICAL_MAP_ROUTE_ELBOW.xPercent},${HISTORICAL_MAP_ROUTE_ELBOW.yPercent} ${ds.mapXPercent},${ds.mapYPercent}`}
              />
              <polyline
                className="histmap-route-line"
                points={`${ggc.mapXPercent},${ggc.mapYPercent} ${HISTORICAL_MAP_ROUTE_ELBOW.xPercent},${HISTORICAL_MAP_ROUTE_ELBOW.yPercent} ${ds.mapXPercent},${ds.mapYPercent}`}
              />
            </svg>

            <div
              className="histmap-distance-pill"
              style={{
                left: `${routeMidX}%`,
                top: `${routeMidY + 3.2}%`,
              }}
              aria-hidden="true"
            >
              종로 · 약 1.5km
            </div>

            {/* Subtle compass rose */}
            <div className="histmap-compass" aria-hidden="true">
              <span className="histmap-compass-n">北</span>
              <svg width="46" height="46" viewBox="0 0 48 48" fill="none">
                <circle
                  cx="24"
                  cy="24"
                  r="21"
                  stroke="rgba(242,230,204,0.75)"
                  strokeWidth="1.4"
                />
                <circle
                  cx="24"
                  cy="24"
                  r="16.5"
                  stroke="rgba(242,230,204,0.35)"
                  strokeWidth="1"
                />
                <polygon points="24,5 19,24 24,20" fill="#f2c45e" />
                <polygon
                  points="24,5 29,24 24,20"
                  fill="rgba(242,230,204,0.85)"
                />
                <polygon
                  points="24,43 20,24 28,24"
                  fill="rgba(242,230,204,0.45)"
                />
                <line
                  x1="8"
                  y1="24"
                  x2="40"
                  y2="24"
                  stroke="rgba(242,230,204,0.65)"
                  strokeWidth="1"
                />
              </svg>
            </div>

            {/* Two clickable die-cut architectural silhouette buttons directly on exact map spots */}
            {HISTORICAL_MAP_LANDMARKS.map((landmark) => {
              const isCurrent = landmark.id === activeZone;
              return (
                <button
                  key={landmark.id}
                  type="button"
                  data-landmark-zone={landmark.id}
                  data-current-location={isCurrent ? "true" : "false"}
                  className={`histmap-landmark-btn ${
                    isCurrent
                      ? "histmap-landmark-btn--current"
                      : "histmap-landmark-btn--target"
                  }`}
                  style={{
                    left: `${landmark.mapXPercent}%`,
                    top: `${landmark.mapYPercent}%`,
                    width: `${landmark.cutoutWidthPercent}%`,
                  }}
                  onClick={() => onSelectZone(landmark.id)}
                  aria-label={
                    isCurrent
                      ? `${landmark.name_ko} (현재 위치 · 다시 이동)`
                      : `${landmark.name_ko} 앞으로 이동`
                  }
                >
                  <span className="histmap-building-wrap">
                    <span className="histmap-ground-shadow" aria-hidden="true" />
                    <img
                      src={landmark.cutoutImageUrl}
                      alt=""
                      className="histmap-building-img"
                      draggable={false}
                    />
                  </span>

                  <span className="histmap-pin-dot" aria-hidden="true" />

                  <span className="histmap-nameplate">
                    <span className="histmap-nameplate-title">
                      {landmark.name_ko}
                    </span>
                    <span className="histmap-nameplate-sub">
                      {isCurrent ? "● 현재 위치" : "클릭하여 이동 →"}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>

          <div className="histmap-footer">
            <span className="histmap-current-badge">
              ● 현재 위치 (1926년 체험): {currentLandmark.location_ko}
            </span>
            <span className="histmap-credit">
              바탕 지도: 1927년 경성시가도 · 서울역사박물관 (공공누리 제1유형)
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
