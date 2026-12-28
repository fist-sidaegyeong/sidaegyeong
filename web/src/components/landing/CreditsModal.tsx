"use client";

import { useEffect, useRef } from "react";
import { PHOTO_CREDITS } from "../../lib/credits.ts";

interface CreditsModalProps {
  open: boolean;
  onClose: () => void;
}

export function CreditsModal({ open, onClose }: CreditsModalProps) {
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!open) return;
    closeBtnRef.current?.focus();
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

  return (
    <div
      className="credits-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="credits-modal-title"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="credits-dialog">
        <header className="credits-header">
          <div>
            <h2 id="credits-modal-title" className="credits-title">
              시대경 사진 출처
            </h2>
            <p className="credits-intro">
              원문과 이용 조건 링크, 가공 내역을 함께 표기합니다. 원작자의
              추천을 뜻하지 않습니다.
            </p>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            className="credits-close-btn"
            onClick={onClose}
            aria-label="사진 출처 닫기"
          >
            닫기
          </button>
        </header>

        <div className="credits-list">
          {PHOTO_CREDITS.map((item) => (
            <article key={item.key} className="credits-card">
              <div className="credits-card-head">
                <span className="credits-year-badge">{item.dateLabel}</span>
                <h3 className="credits-item-title">{item.title}</h3>
              </div>
              <p className="credits-meta">{item.creatorAndArchive}</p>
              <div className="credits-links">
                <a
                  href={item.sourceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="credits-link"
                >
                  원문 보기 ↗
                </a>
                <a
                  href={item.licenseUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="credits-link"
                >
                  {item.licenseLabel} ↗
                </a>
              </div>
              <p className="credits-processing">{item.priorProcessing}</p>
              <p className="credits-processing">{item.serviceProcessing}</p>
            </article>
          ))}
        </div>

        <footer className="credits-footer">
          <a
            href="/CREDITS.md"
            target="_blank"
            rel="noopener noreferrer"
            className="credits-footer-link"
          >
            CREDITS.md 원문 ↗
          </a>
          <a
            href="/FONT-LICENSES.md"
            target="_blank"
            rel="noopener noreferrer"
            className="credits-footer-link"
          >
            서체 라이선스 (SIL OFL 1.1) ↗
          </a>
        </footer>
      </div>
    </div>
  );
}
