"use client";

import type { CutsceneManifestItem } from "../../types/sidaegyeong.ts";

interface CutsceneOverlayProps {
  cutscene: CutsceneManifestItem | null;
  onClose: () => void;
}

export function CutsceneOverlay({ cutscene, onClose }: CutsceneOverlayProps) {
  if (!cutscene) return null;

  return (
    <div className="cutscene-backdrop" role="dialog" aria-modal="true">
      <div className="cutscene-modal">
        <div className="cutscene-header">
          <div>
            <span className="cutscene-tag">1926 컷신</span>
            <h2>{cutscene.title_ko}</h2>
          </div>
          <button
            type="button"
            className="cutscene-close-btn"
            onClick={onClose}
          >
            건너뛰기 ✕
          </button>
        </div>
        <video
          className="cutscene-video"
          src={cutscene.url}
          controls
          autoPlay
          playsInline
          onEnded={onClose}
        />
      </div>
    </div>
  );
}
