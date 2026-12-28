"use client";

import React, { useEffect, useState } from "react";
import type { CutsceneManifestItem } from "../../types/sidaegyeong.ts";

interface CutsceneOverlayProps {
  cutscene: CutsceneManifestItem | null;
  onClose: () => void;
}

export function CutsceneOverlay({ cutscene, onClose }: CutsceneOverlayProps) {
  const [videoError, setVideoError] = useState(false);

  useEffect(() => {
    setVideoError(false);
  }, [cutscene?.cutscene_id, cutscene?.url]);

  useEffect(() => {
    if (!cutscene) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [cutscene, onClose]);

  if (!cutscene) return null;

  return (
    <div
      className="cutscene-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={cutscene.title_ko}
      onWheel={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="cutscene-modal">
        <div className="cutscene-header">
          <div>
            <div className="cutscene-tag-row">
              <span className="cutscene-tag">1926 컷신</span>
              <span className="cutscene-ai-note">AI로 재현한 영상 · 무음</span>
            </div>
            <h2>{cutscene.title_ko}</h2>
          </div>
          <button
            type="button"
            className="cutscene-close-btn"
            onClick={onClose}
          >
            닫기 (Esc)
          </button>
        </div>
        {videoError ? (
          <div className="world-error-state" style={{ padding: "2rem" }}>
            <p>
              컷신 영상을 불러오지 못했습니다. 닫기를 눌러 월드로 돌아갈 수
              있습니다.
            </p>
          </div>
        ) : (
          <video
            className="cutscene-video"
            src={cutscene.url}
            autoPlay
            muted
            playsInline
            controls
            preload="auto"
            onEnded={onClose}
            onError={() => setVideoError(true)}
          />
        )}
      </div>
    </div>
  );
}
