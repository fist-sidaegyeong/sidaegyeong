"use client";

import { useSearchParams } from "next/navigation";
import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";
import {
  computeExitFrame,
  computeStoryFrame,
  createInitialLandingState,
  EXIT_END_SEC,
  REDUCED_MOTION_EXIT_END_SEC,
  REDUCED_MOTION_STORY_END_SEC,
  reduceLandingSession,
  RESIDENT_MIN_VISIBLE_MS,
  STORY_END_SEC,
  type StoryFrameView,
  type TimelinePhotoKey,
} from "../../lib/landing-timeline.ts";
import {
  buildEmbeddedWorldUrl,
  createAttemptId,
  JONGNO_SPAWN_ID,
  resolveExpectedOrigin,
  validateWorldMessage,
  WORLD_LOAD_TIMEOUT_MS,
} from "../../lib/world-bridge.ts";
import { CreditsModal } from "./CreditsModal.tsx";
import { EntityInspectorPanel } from "../inspector/EntityInspectorPanel.tsx";
import type { SelectedWorldObject } from "../world/world-types.ts";

const FALLBACK_VERIFIED_BOOK_OBJECT: SelectedWorldObject = {
  entity_id: "item_book_nim",
  placement_id: "item_book_nim__i_01",
  place_id: "place_bookstore",
  label_ko: "한용운 시집 『님의 침묵』 (1926년)",
  scene_date: "1926-10-01",
  display_role: "exhibit_prop",
  clicked_node_name: "item_book_nim__i_01",
  resolved_via: "extras_parent_walk",
};

const PHOTO_SRC: Record<TimelinePhotoKey, string> = {
  "2026": "/images/2026.webp",
  "2008": "/images/2008.webp",
  "1998": "/images/1998.webp",
  "1984": "/images/1984.webp",
  "1952": "/images/1952.webp",
  "1926": "/images/1926.webp",
};

const ALL_PHOTO_KEYS: readonly TimelinePhotoKey[] = [
  "2026",
  "2008",
  "1998",
  "1984",
  "1952",
  "1926",
];

const BRONZE_MIRROR_FRAME_SRC = "/images/bronze_mirror_frame.webp";
const BRONZE_MIRROR_MASK_SRC = "/images/bronze_mirror_aperture_mask.png";
// Pole of inaccessibility (widest open center) of the shattered bronze mirror aperture
const BRONZE_HOLE_OFFSET_X_PCT = 0.39; // 50% - 49.61%
const BRONZE_HOLE_OFFSET_Y_PCT = 2.64; // 50% - 47.36%

const PREVIEW_CUT_TIME: Record<string, number> = {
  "00": 0.1,
  "01_draw": 1.5,
  "01": 3.0,
  "01b": 3.8,
  "02": 5.1,
  "03": 6.8,
  "04": 8.1,
  "05": 9.05,
  "06": 9.75,
  "07": 10.22,
  "08": 10.95,
  "08_expand": 12.4,
  "09": 13.6,
};

interface AwakeningReelConfig {
  id: string;
  digits: readonly string[];
  lockMs: number;
}

/**
 * 4-column mechanical odometer reels spinning backwards from 2026 -> 1926,
 * locking left-to-right before "경성" and "일제강점기 문화통치 전성기" appear.
 */
const AWAKENING_YEAR_REELS: readonly AwakeningReelConfig[] = [
  { id: "thousands", digits: ["2", "2", "1"], lockMs: 620 },
  {
    id: "hundreds",
    digits: ["0", "9", "8", "7", "6", "5", "4", "3", "2", "1", "0", "9"],
    lockMs: 820,
  },
  {
    id: "tens",
    digits: ["2", "1", "0", "9", "8", "7", "6", "5", "4", "3", "2"],
    lockMs: 1000,
  },
  {
    id: "ones",
    digits: [
      "6",
      "5",
      "4",
      "3",
      "2",
      "1",
      "0",
      "9",
      "8",
      "7",
      "6",
      "5",
      "4",
      "3",
      "2",
      "1",
      "0",
      "9",
      "8",
      "7",
      "6",
    ],
    lockMs: 1180,
  },
];

function easeOutQuintLocal(t: number): number {
  const x = clamp01Local(t);
  return 1 - Math.pow(1 - x, 5);
}

function easeOutCubicLocal(t: number): number {
  const x = clamp01Local(t);
  return 1 - Math.pow(1 - x, 3);
}

/**
 * Centered awakening title card shown right before the eyelids open in 1926 Jongno:
 * 1) Mechanical rolling year digits lock onto `1926`
 * 2) `경성` reveals directly beside `1926`
 * 3) `일제강점기 문화통치 전성기` caption fades up beneath
 * 4) Brief blackout handoff seamlessly matches /world's EyeWakeOverlay eyelids opening
 */
function AwakeningYearCard({
  elapsedMs,
  settled,
  worldStatus,
  retryInFlight,
  worldLoadProgress,
  onRetry,
}: {
  elapsedMs: number;
  settled: boolean;
  worldStatus: "preparing" | "ready" | "error" | "render_lost";
  retryInFlight: boolean;
  worldLoadProgress: {
    loaded: number;
    total: number;
    failedCount: number;
  } | null;
  onRetry: () => void;
}) {
  const t = settled ? 2250 : Math.max(0, elapsedMs);
  const yearLocked = settled || t >= 1180;
  const cityProgress = settled
    ? 1
    : easeOutCubicLocal((t - 1180) / 480);
  const captionProgress = settled
    ? 1
    : easeOutCubicLocal((t - 1600) / 560);

  // Subtle eyelid-shut blackout in the final 420ms when 3D world is ready
  const handoffBlackout =
    !settled && worldStatus === "ready"
      ? easeOutCubicLocal((t - (RESIDENT_MIN_VISIBLE_MS - 420)) / 380)
      : 0;

  const isWaitingForWorld =
    !settled &&
    worldStatus === "preparing" &&
    t >= RESIDENT_MIN_VISIBLE_MS - 120;

  return (
    <>
      <div
        className="awakening-blackout"
        style={{ opacity: (0.42 + handoffBlackout * 0.58).toFixed(3) }}
        aria-hidden="true"
      />
      <section
        className={`resident-stage awakening-stage ${
          yearLocked ? "is-year-locked" : ""
        }`}
        style={{ opacity: (1 - handoffBlackout * 0.96).toFixed(3) }}
        aria-live="polite"
        aria-atomic="true"
      >
        <div
          className="awakening-headline"
          aria-label="1926 경성"
        >
          <span className="awakening-year-digits" aria-hidden="true">
            {AWAKENING_YEAR_REELS.map((reel) => {
              const rawP = settled ? 1 : clamp01Local(t / reel.lockMs);
              const easedP = easeOutQuintLocal(rawP);
              const lastIdx = reel.digits.length - 1;
              const translateYPct = -(
                (easedP * lastIdx * 100) /
                reel.digits.length
              );
              const speedBlur =
                !settled && rawP < 0.96 ? (1 - rawP) * 1.4 : 0;

              return (
                <span key={reel.id} className="awakening-digit-slot">
                  <span
                    className="awakening-digit-strip"
                    style={{
                      transform: `translate3d(0, ${translateYPct.toFixed(4)}%, 0)`,
                      filter:
                        speedBlur > 0.08
                          ? `blur(${speedBlur.toFixed(2)}px)`
                          : "none",
                    }}
                  >
                    {reel.digits.map((digit, dIdx) => (
                      <span key={dIdx} className="awakening-digit-char">
                        {digit}
                      </span>
                    ))}
                  </span>
                </span>
              );
            })}
          </span>

          <span
            className="awakening-city-wrap"
            style={{
              maxWidth:
                cityProgress >= 0.995
                  ? "none"
                  : `${(cityProgress * 4.8).toFixed(3)}em`,
              overflow: cityProgress >= 0.995 ? "visible" : "hidden",
              opacity: cityProgress,
              transform: `translate3d(${((1 - cityProgress) * 18).toFixed(1)}px, 0, 0)`,
            }}
          >
            <span className="awakening-city-divider" aria-hidden="true" />
            <span className="awakening-city-name">경성</span>
          </span>
        </div>

        <p
          className="awakening-caption"
          style={{
            opacity: captionProgress,
            transform: `translate3d(0, ${((1 - captionProgress) * 10).toFixed(1)}px, 0)`,
          }}
        >
          일제강점기 문화통치 전성기
        </p>

        {isWaitingForWorld && (
          <div className="awakening-loading-rail" aria-hidden="true">
            <div
              className={`awakening-loading-bar ${
                worldLoadProgress && worldLoadProgress.total > 0
                  ? "is-determinate"
                  : ""
              }`}
              style={
                worldLoadProgress && worldLoadProgress.total > 0
                  ? {
                      transform: `scaleX(${clamp01Local(worldLoadProgress.loaded / worldLoadProgress.total).toFixed(3)})`,
                    }
                  : undefined
              }
            />
          </div>
        )}

        {worldStatus === "error" && (
          <div className="resident-error-actions">
            <p className="awakening-error-note">화면을 불러오지 못했습니다</p>
            <button
              type="button"
              className="rk-outline-btn"
              onClick={onRetry}
              disabled={retryInFlight}
            >
              다시 시도
            </button>
          </div>
        )}
      </section>
    </>
  );
}

const HANJA_CHARS = ["時", "代", "鏡"] as const;

interface EraChapterItem {
  key: TimelinePhotoKey;
  roman: string;
  year: string;
  suffix?: string;
  city: string;
  cityEn: string;
}

const ERA_CHAPTERS: readonly EraChapterItem[] = [
  { key: "2026", roman: "I", year: "2026", city: "서울", cityEn: "SEOUL" },
  { key: "2008", roman: "II", year: "2008", city: "서울", cityEn: "SEOUL" },
  { key: "1998", roman: "III", year: "1998", city: "서울", cityEn: "SEOUL" },
  { key: "1984", roman: "IV", year: "1984", city: "서울", cityEn: "SEOUL" },
  { key: "1952", roman: "V", year: "1952", city: "서울", cityEn: "SEOUL" },
  {
    key: "1926",
    roman: "VI",
    year: "1926",
    suffix: "년경",
    city: "경성",
    cityEn: "GYEONGSEONG",
  },
];

function clamp01Local(n: number): number {
  if (n <= 0) return 0;
  if (n >= 1) return 1;
  return n;
}

const ORGANIC_RING_PATH_240 =
  "M 122 16 C 178 13, 222 58, 224 118 C 226 179, 176 226, 118 224 C 56 222, 14 176, 16 122 C 18 60, 66 19, 122 16 Z";

/**
 * Ancient excavated broken bronze mirror frame layered directly over the
 * shattered-aperture-masked era photos.
 */
function BronzeMirrorFrameLayer({
  opacity = 1,
  transitionPulse = 0,
}: {
  opacity?: number;
  transitionPulse?: number;
}) {
  if (opacity <= 0.001) return null;

  const brightness = 1 + transitionPulse * 0.14;
  return (
    <img
      src={BRONZE_MIRROR_FRAME_SRC}
      alt=""
      decoding="async"
      loading="eager"
      className="bronze-mirror-frame-img"
      style={{
        opacity,
        filter:
          transitionPulse > 0.02
            ? `brightness(${brightness.toFixed(3)}) drop-shadow(0 18px 42px rgba(3, 6, 12, 0.74)) drop-shadow(0 0 ${(18 + transitionPulse * 14).toFixed(1)}px rgba(178, 152, 98, ${(0.18 + transitionPulse * 0.18).toFixed(3)}))`
            : undefined,
      }}
      aria-hidden="true"
    />
  );
}

/**
 * Calligraphic 3-character staggered brush draw-in for `時代鏡` over 3.0s
 * (starts 1.0s after the white circle begins drawing).
 */
function OpeningCalligraphyReveal({
  hanjaDrawProgress,
  opacity,
}: {
  hanjaDrawProgress: number;
  opacity: number;
}) {
  if (hanjaDrawProgress <= 0.001 || opacity <= 0.001) return null;

  const subOpacity = clamp01Local((hanjaDrawProgress - 0.72) / 0.28);

  return (
    <div
      className="opening-emblem-caption is-visible"
      style={{ opacity }}
    >
      <h1
        className="brush-hanja brush-hanja--opening"
        aria-label="시대경"
      >
        {HANJA_CHARS.map((ch, idx) => {
          const start = idx * 0.27;
          const span = 0.46;
          const raw = clamp01Local((hanjaDrawProgress - start) / span);
          const charP =
            raw < 0.5 ? 2 * raw * raw : 1 - Math.pow(-2 * raw + 2, 2) / 2;
          const topX = Math.min(115, charP * 145);
          const botX = Math.min(115, Math.max(0, (charP - 0.18) * 145));
          const dy = (1 - charP) * 6;
          const scale = 1.04 - 0.04 * charP;

          return (
            <span
              key={ch}
              className="brush-hanja-char"
              style={{
                opacity: clamp01Local(charP * 1.45),
                clipPath: `polygon(0% 0%, ${topX.toFixed(1)}% 0%, ${botX.toFixed(1)}% 100%, 0% 100%)`,
                WebkitClipPath: `polygon(0% 0%, ${topX.toFixed(1)}% 0%, ${botX.toFixed(1)}% 100%, 0% 100%)`,
                transform: `translate3d(0, ${dy.toFixed(2)}px, 0) scale(${scale.toFixed(4)})`,
              }}
            >
              {ch}
            </span>
          );
        })}
      </h1>
      <p
        className="opening-en-sub"
        style={{
          opacity: subOpacity,
          transform: `translate3d(0, ${((1 - subOpacity) * 6).toFixed(2)}px, 0)`,
        }}
      >
        Sidaegyeong Seoul
      </p>
      <p
        className="opening-ko-sub"
        style={{
          opacity: subOpacity,
          transform: `translate3d(0, ${((1 - subOpacity) * 6).toFixed(2)}px, 0)`,
        }}
      >
        백 년 전 서울로
      </p>
    </div>
  );
}

/**
 * Borderless transparent optical glass sheen inside the organic white stroke.
 * Responds subtly to transitionPulse so light glints dynamically across the
 * lens as each era shifts.
 */
function GlassLensOverlaySvg({
  transitionPulse,
  opacity = 1,
}: {
  transitionPulse: number;
  opacity?: number;
}) {
  const glintShiftX = transitionPulse * 7;
  const glintShiftY = transitionPulse * -5;
  const sheenOpacity = 0.9 + transitionPulse * 0.35;

  return (
    <svg
      className="mirror-glass-svg"
      viewBox="0 0 240 240"
      style={{ opacity }}
      aria-hidden="true"
    >
      <defs>
        <radialGradient id="sgPureLensSheen" cx="38%" cy="32%" r="64%">
          <stop offset="0%" stopColor="rgba(255, 255, 255, 0.16)" />
          <stop offset="48%" stopColor="rgba(255, 255, 255, 0.04)" />
          <stop offset="86%" stopColor="rgba(255, 255, 255, 0)" />
          <stop offset="100%" stopColor="rgba(255, 255, 255, 0.08)" />
        </radialGradient>

        <linearGradient
          id="sgSpecularTopLeft"
          x1="0%"
          y1="0%"
          x2="100%"
          y2="100%"
        >
          <stop offset="0%" stopColor="rgba(255, 255, 255, 0.56)" />
          <stop offset="58%" stopColor="rgba(255, 255, 255, 0.18)" />
          <stop offset="100%" stopColor="rgba(255, 255, 255, 0)" />
        </linearGradient>

        <linearGradient
          id="sgCausticBottomRight"
          x1="0%"
          y1="0%"
          x2="100%"
          y2="100%"
        >
          <stop offset="0%" stopColor="rgba(255, 255, 255, 0)" />
          <stop offset="52%" stopColor="rgba(255, 255, 255, 0.3)" />
          <stop offset="86%" stopColor="rgba(255, 255, 255, 0.44)" />
          <stop offset="100%" stopColor="rgba(255, 255, 255, 0)" />
        </linearGradient>
      </defs>

      {/* Subtle borderless convex light sheen */}
      <path d={ORGANIC_RING_PATH_240} fill="url(#sgPureLensSheen)" />

      {/* Dynamic optical specular reflection shifting slightly on era transitions */}
      <g
        style={{
          transform: `translate3d(${glintShiftX.toFixed(2)}px, ${glintShiftY.toFixed(2)}px, 0)`,
          opacity: sheenOpacity,
        }}
      >
        <path
          d="M 54 88 C 60 60, 81 42, 106 39 C 113 38, 117 45, 114 55 C 111 66, 105 73, 95 78 C 81 84, 71 90, 62 96 C 55 100, 52 94, 54 88 Z"
          fill="url(#sgSpecularTopLeft)"
        />
        <path
          d="M 158 40 C 176 49, 190 64, 197 82"
          fill="none"
          stroke="rgba(255, 255, 255, 0.24)"
          strokeWidth="2.4"
          strokeLinecap="round"
        />
      </g>

      {/* Lower-right internal white glass caustic crescent (no dark rim) */}
      <path
        d="M 136 208 C 171 202, 199 177, 209 144"
        fill="none"
        stroke="url(#sgCausticBottomRight)"
        strokeWidth="5.2"
        strokeLinecap="round"
      />
    </svg>
  );
}

/**
 * Holodomor Hall-inspired documentary HUD (lower-left kinetic rolling serif
 * year + Roman chapter ring badge; lower-right architectural timeline rail).
 * Keeps the central Rakkojae white mirror completely unobstructed.
 */
function DocumentaryEraHud({
  visible,
  eraFloatIndex,
  eraProgress,
  transitionPulse,
}: {
  visible: boolean;
  eraFloatIndex: number;
  eraProgress: number;
  transitionPulse: number;
}) {
  const activeIdx = Math.min(
    ERA_CHAPTERS.length - 1,
    Math.max(0, Math.round(eraFloatIndex)),
  );
  const currentChapter = ERA_CHAPTERS[activeIdx];
  const ringCircumference = 2 * Math.PI * 13;
  const ringOffset = ringCircumference * (1 - clamp01Local(eraProgress));
  const rollerTranslatePct = -(eraFloatIndex / ERA_CHAPTERS.length) * 100;

  return (
    <div
      className={`doc-era-hud ${visible ? "is-visible" : ""}`}
      aria-hidden={!visible}
    >
      {/* Lower-Left: Circular Chapter Ring Badge + Rolling High-Contrast Serif Year */}
      <div className="doc-hud-left">
        <div className="doc-chapter-row">
          <span className="doc-chapter-badge" aria-hidden="true">
            <svg viewBox="0 0 32 32" className="doc-chapter-ring">
              <circle
                cx="16"
                cy="16"
                r="13"
                fill="none"
                stroke="rgba(255, 250, 240, 0.24)"
                strokeWidth="1"
              />
              <circle
                cx="16"
                cy="16"
                r="13"
                fill="none"
                stroke="#fffaf0"
                strokeWidth="1.25"
                strokeDasharray={ringCircumference}
                strokeDashoffset={ringOffset}
                strokeLinecap="round"
                transform="rotate(-90 16 16)"
              />
            </svg>
            <span className="doc-chapter-roman">{currentChapter.roman}</span>
          </span>
          <span className="doc-chapter-meta">
            <span className="doc-chapter-city-en">{currentChapter.cityEn}</span>
            <span className="doc-chapter-sep" aria-hidden="true">
              ·
            </span>
            <span className="doc-chapter-city-ko">{currentChapter.city}</span>
          </span>
        </div>

        {/* Masked vertical rolling serif numeral slot */}
        <div
          className="doc-year-viewport"
          style={{
            filter:
              transitionPulse > 0.05
                ? `blur(${(transitionPulse * 1.4).toFixed(2)}px)`
                : "none",
          }}
        >
          <div
            className="doc-year-roller"
            style={{
              transform: `translate3d(0, ${rollerTranslatePct.toFixed(4)}%, 0)`,
            }}
          >
            {ERA_CHAPTERS.map((item) => (
              <div key={item.key} className="doc-year-slot">
                <span className="doc-year-num">{item.year}</span>
                {item.suffix && (
                  <span className="doc-year-suffix">{item.suffix}</span>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Lower-Right: Minimalist Architectural Horizontal Timeline Scrubber */}
      <div className="doc-hud-right" aria-hidden="true">
        <div className="doc-rail-track">
          <div
            className="doc-rail-fill"
            style={{ transform: `scaleX(${clamp01Local(eraProgress)})` }}
          />
          <div
            className="doc-rail-head"
            style={{ left: `${(clamp01Local(eraProgress) * 100).toFixed(3)}%` }}
          />
        </div>
        <div className="doc-rail-ticks">
          {ERA_CHAPTERS.map((item, idx) => {
            const passed = eraFloatIndex >= idx - 0.18;
            const active = idx === activeIdx;
            return (
              <div
                key={item.key}
                className={`doc-rail-stop ${passed ? "is-passed" : ""} ${
                  active ? "is-active" : ""
                }`}
              >
                <span className="doc-rail-notch" />
                <span className="doc-rail-label">{item.year}</span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function RakkojaeBrandHeader({ subCaption }: { subCaption?: string }) {
  return (
    <header className="rk-brand-header">
      <div className="rk-brand-en">SIDAEGYEONG</div>
      <div className="rk-brand-ko-stack">
        <span className="rk-brand-ko">시대경</span>
        {subCaption && <span className="rk-brand-ko-sub">{subCaption}</span>}
      </div>
      <div className="rk-brand-hairline" aria-hidden="true" />
    </header>
  );
}

export function LandingMirrorExperience() {
  const searchParams = useSearchParams();
  const previewCut = searchParams.get("previewCut");
  const previewExitParam = searchParams.get("previewExit");
  const parsedPreviewExit =
    previewExitParam !== null && Number.isFinite(Number(previewExitParam))
      ? Math.max(0, Number(previewExitParam))
      : null;
  const isStaticPreview = Boolean(
    parsedPreviewExit !== null ||
      (previewCut && (previewCut in PREVIEW_CUT_TIME || previewCut === "11")),
  );

  const configuredWorldUrl =
    process.env.NEXT_PUBLIC_WORLD_URL?.trim() || "/world";

  const [session, dispatch] = useReducer(
    reduceLandingSession,
    undefined,
    () => createInitialLandingState(createAttemptId(1, 0), 0),
  );

  const [reducedMotion, setReducedMotion] = useState(false);
  const [firstImageReady, setFirstImageReady] = useState(false);
  const [allImagesReady, setAllImagesReady] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [exitElapsedSec, setExitElapsedSec] = useState(0);
  const [creditsOpen, setCreditsOpen] = useState(false);
  const [fallbackCardOpen, setFallbackCardOpen] = useState(false);
  const [clientOrigin, setClientOrigin] = useState("");
  const [freshFinishArmed, setFreshFinishArmed] = useState(false);
  const [worldLoadProgress, setWorldLoadProgress] = useState<{
    loaded: number;
    total: number;
    failedCount: number;
  } | null>(null);

  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const worldLayerRef = useRef<HTMLDivElement | null>(null);
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const allImagesReadyRef = useRef(allImagesReady);
  allImagesReadyRef.current = allImagesReady;

  // Detect client origin, prefers-reduced-motion, and repeat-visitor status
  useEffect(() => {
    setClientOrigin(window.location.origin);
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReducedMotion(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    mq.addEventListener("change", onChange);

    return () => mq.removeEventListener("change", onChange);
  }, []);

  // Remember completed intro for repeat visitors within the browser session
  useEffect(() => {
    if (session.phase === "resident" || session.phase === "world") {
      try {
        window.sessionStorage.setItem("sidaegyeong_intro_seen_v1", "1");
      } catch {
        // ignore storage errors
      }
    }
  }, [session.phase]);

  const handleSkipIntro = useCallback(() => {
    if (sessionRef.current.phase !== "story") return;
    setElapsedSec((prev) => Math.max(prev, STORY_END_SEC));
    dispatch({ type: "STORY_REACHED_RESIDENT", now: Date.now() });
  }, []);

  // Optional `?skipIntro=1` lands directly on the exact same resident + 3D preload state
  const skipIntroParam = searchParams.get("skipIntro") === "1";
  useEffect(() => {
    if (skipIntroParam && !isStaticPreview && session.phase === "story") {
      handleSkipIntro();
    }
  }, [skipIntroParam, isStaticPreview, session.phase, handleSkipIntro]);

  // Preload and decode all 6 verified era images BEFORE 3D world starts,
  // so every era crossfade renders instantly at 60fps without network or decode stutter.
  useEffect(() => {
    let cancelled = false;

    const loadAndDecode = (src: string): Promise<void> =>
      new Promise((resolve) => {
        const img = new Image();
        img.decoding = "async";
        const done = () => {
          if (typeof img.decode === "function") {
            img.decode().catch(() => {}).finally(resolve);
          } else {
            resolve();
          }
        };
        img.onload = done;
        img.onerror = () => resolve();
        img.src = src;
        if (img.complete) done();
      });

    void Promise.all([
      loadAndDecode(PHOTO_SRC["2026"]),
      loadAndDecode(BRONZE_MIRROR_FRAME_SRC),
      loadAndDecode(BRONZE_MIRROR_MASK_SRC),
    ]).then(() => {
      if (!cancelled) setFirstImageReady(true);
    });

    const fallbackTimer = window.setTimeout(() => {
      if (!cancelled) {
        setFirstImageReady(true);
        setAllImagesReady(true);
      }
    }, 4500);

    void Promise.all([
      ...ALL_PHOTO_KEYS.map((key) => loadAndDecode(PHOTO_SRC[key])),
      loadAndDecode(BRONZE_MIRROR_FRAME_SRC),
      loadAndDecode(BRONZE_MIRROR_MASK_SRC),
    ]).then(() => {
      window.clearTimeout(fallbackTimer);
      if (!cancelled) {
        setFirstImageReady(true);
        setAllImagesReady(true);
      }
    });

    return () => {
      cancelled = true;
      window.clearTimeout(fallbackTimer);
    };
  }, []);

  // Track tab visibility so story and 2-second resident timer pause when tab is hidden
  useEffect(() => {
    const syncVisibility = () => {
      dispatch({
        type: "SET_TAB_VISIBLE",
        visible: document.visibilityState === "visible",
      });
    };
    syncVisibility();
    document.addEventListener("visibilitychange", syncVisibility);
    return () =>
      document.removeEventListener("visibilitychange", syncVisibility);
  }, []);

  // Track keys/pointers held down before entry so held inputs cannot trigger completion
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!sessionRef.current.entered) {
        dispatch({
          type: "INPUT_DOWN_BEFORE_ENTRY",
          inputId: `key:${event.code}`,
        });
      }
    };
    const onKeyUp = (event: KeyboardEvent) => {
      dispatch({ type: "INPUT_UP", inputId: `key:${event.code}` });
      if (sessionRef.current.awaitingReleaseAfterComplete) {
        dispatch({ type: "AFTER_WALK_INPUT_RELEASED" });
      }
    };
    const onPointerDown = (event: PointerEvent) => {
      if (!sessionRef.current.entered) {
        dispatch({
          type: "INPUT_DOWN_BEFORE_ENTRY",
          inputId: `pointer:${event.pointerId}`,
        });
      }
    };
    const onPointerUp = (event: PointerEvent) => {
      dispatch({ type: "INPUT_UP", inputId: `pointer:${event.pointerId}` });
      if (sessionRef.current.awaitingReleaseAfterComplete) {
        dispatch({ type: "AFTER_WALK_INPUT_RELEASED" });
      }
    };

    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("keyup", onKeyUp, true);
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("pointerup", onPointerUp, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("keyup", onKeyUp, true);
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("pointerup", onPointerUp, true);
    };
  }, []);

  // Lock focus/input on the underlying world layer until `phase === "world"`
  useEffect(() => {
    const el = worldLayerRef.current as
      | (HTMLDivElement & { inert?: boolean })
      | null;
    if (!el) return;
    const locked = session.phase !== "world" || creditsOpen;
    el.inert = locked;
  }, [session.phase, creditsOpen]);

  // Connect strict postMessage listener BEFORE iframe loads
  const expectedWorldOrigin = useMemo(() => {
    if (!clientOrigin) return "";
    return resolveExpectedOrigin(configuredWorldUrl, clientOrigin);
  }, [configuredWorldUrl, clientOrigin]);

  useEffect(() => {
    if (!expectedWorldOrigin || isStaticPreview) return;

    const onMessage = (event: MessageEvent) => {
      const current = sessionRef.current;
      const result = validateWorldMessage(event, {
        expectedOrigin: expectedWorldOrigin,
        expectedSource: iframeRef.current?.contentWindow ?? null,
        expectedAttemptId: current.attemptId,
        expectedSpawnId: JONGNO_SPAWN_ID,
      });

      if (!result.ok) {
        if (
          event.data &&
          typeof event.data === "object" &&
          "type" in (event.data as Record<string, unknown>) &&
          String((event.data as Record<string, unknown>).type).startsWith("world:")
        ) {
          dispatch({ type: "SIGNAL_REJECTED" });
        }
        return;
      }

      const msg = result.message;
      const now = Date.now();
      switch (msg.type) {
        case "world:firstFrame":
          dispatch({
            type: "WORLD_FIRST_FRAME",
            attemptId: msg.attemptId,
            mode: msg.mode,
            now,
          });
          break;
        case "world:progress":
          setWorldLoadProgress({
            loaded: msg.loaded,
            total: msg.total,
            failedCount: msg.failedCount,
          });
          break;
        case "world:renderLost":
          dispatch({
            type: "WORLD_RENDER_LOST",
            attemptId: msg.attemptId,
            reason: msg.reason,
            now,
          });
          break;
        case "world:error":
          dispatch({
            type: "WORLD_ERROR",
            attemptId: msg.attemptId,
            detail: msg.detail,
            now,
          });
          break;
        case "world:firstControl":
          dispatch({ type: "WORLD_FIRST_CONTROL", now });
          break;
        case "world:openCredits":
          setCreditsOpen(true);
          break;
        case "world:requestFinish":
          setExitElapsedSec(0);
          dispatch({
            type: "COMPLETE_WALK",
            inputId: "world:finish",
            freshInput: msg.freshInput,
            isRepeat: false,
            now,
          });
          dispatch({ type: "AFTER_WALK_INPUT_RELEASED" });
          break;
      }
    };

    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [expectedWorldOrigin, isStaticPreview]);

  // Notify embedded world once parent actually uncovers it (entered -> true)
  // and immediately transfer keyboard focus so WASD / arrow controls work without an extra click.
  useEffect(() => {
    if (!session.entered || !expectedWorldOrigin) return;
    if (session.phase === "world") {
      iframeRef.current?.contentWindow?.postMessage(
        {
          type: session.entryCount === 1 ? "parent:entered" : "parent:resume",
          attemptId: session.attemptId,
          timestamp: Date.now(),
        },
        expectedWorldOrigin,
      );
      const focusId = window.requestAnimationFrame(() => {
        iframeRef.current?.focus();
        iframeRef.current?.contentWindow?.focus();
      });
      return () => window.cancelAnimationFrame(focusId);
    } else if (session.phase === "exiting" || session.phase === "after_walk") {
      iframeRef.current?.contentWindow?.postMessage(
        {
          type: "parent:pause",
          attemptId: session.attemptId,
          timestamp: Date.now(),
        },
        expectedWorldOrigin,
      );
    }
  }, [
    session.entered,
    session.phase,
    session.attemptId,
    session.entryCount,
    expectedWorldOrigin,
  ]);

  // Mark retry iframe mounted so rapid duplicate retries are prevented cleanly
  useEffect(() => {
    if (!session.retryInFlight) return;
    const id = window.requestAnimationFrame(() => {
      dispatch({ type: "RETRY_FRAME_MOUNTED", attemptId: session.attemptId });
    });
    return () => window.cancelAnimationFrame(id);
  }, [session.retryInFlight, session.attemptId]);

  // Story, resident, and reverse-exit visible clock (pauses when tab hidden)
  useEffect(() => {
    if (isStaticPreview || !firstImageReady) return;
    if (session.phase === "world" || session.phase === "after_walk") return;

    let rafId = 0;
    let lastTs = performance.now();
    const storyLimit = reducedMotion
      ? REDUCED_MOTION_STORY_END_SEC
      : STORY_END_SEC;
    const exitLimit = reducedMotion
      ? REDUCED_MOTION_EXIT_END_SEC
      : EXIT_END_SEC;

    const tick = (nowTs: number) => {
      const deltaMs = Math.min(100, Math.max(0, nowTs - lastTs));
      lastTs = nowTs;

      const cur = sessionRef.current;
      if (cur.isTabVisible) {
        if (cur.phase === "story") {
          setElapsedSec((prev) => {
            const candidate = prev + deltaMs / 1000;
            // Hold briefly right before the first era crossfade (5.95s) if the remaining 5 era photos
            // are still decoding on a slow connection, so every photo transition is guaranteed visible.
            if (!reducedMotion && !allImagesReadyRef.current && candidate >= 5.85) {
              return Math.min(prev, 5.85);
            }
            if (candidate >= storyLimit) {
              dispatch({ type: "STORY_REACHED_RESIDENT", now: Date.now() });
              return storyLimit;
            }
            return candidate;
          });
        } else if (cur.phase === "resident") {
          dispatch({
            type: "TICK_RESIDENT_VISIBLE",
            deltaMs,
            now: Date.now(),
          });
        } else if (cur.phase === "exiting") {
          setExitElapsedSec((prev) => {
            const candidate = prev + deltaMs / 1000;
            if (candidate >= exitLimit) {
              dispatch({ type: "EXIT_COMPLETE", now: Date.now() });
              return exitLimit;
            }
            return candidate;
          });
        }
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [isStaticPreview, firstImageReady, reducedMotion, session.phase]);

  // Expose read-only session telemetry for live verification scripts
  useEffect(() => {
    (
      window as unknown as {
        __SIDAEGYEONG_SESSION__?: typeof session;
      }
    ).__SIDAEGYEONG_SESSION__ = session;
  }, [session]);

  const effectivePhase =
    parsedPreviewExit !== null
      ? "exiting"
      : previewCut === "11"
        ? "after_walk"
        : previewCut && previewCut in PREVIEW_CUT_TIME
          ? previewCut === "09"
            ? "resident"
            : "story"
          : session.phase;

  const effectiveElapsedSec =
    previewCut && previewCut in PREVIEW_CUT_TIME
      ? PREVIEW_CUT_TIME[previewCut]
      : effectivePhase === "resident"
        ? STORY_END_SEC + 0.2
        : elapsedSec;

  const effectiveExitElapsedSec =
    parsedPreviewExit !== null ? parsedPreviewExit : exitElapsedSec;

  const { frame, curtainOpacity } = useMemo((): {
    frame: StoryFrameView;
    curtainOpacity: number;
  } => {
    if (effectivePhase === "exiting") {
      const exitFrame = computeExitFrame(
        effectiveExitElapsedSec,
        parsedPreviewExit !== null ? false : reducedMotion,
      );
      return { frame: exitFrame, curtainOpacity: exitFrame.curtainOpacity };
    }
    if (effectivePhase === "after_walk") {
      const homeFrame = computeExitFrame(EXIT_END_SEC, false);
      return { frame: homeFrame, curtainOpacity: 1 };
    }
    return {
      frame: computeStoryFrame(
        effectiveElapsedSec,
        previewCut ? false : reducedMotion,
      ),
      curtainOpacity: 1,
    };
  }, [
    effectivePhase,
    effectiveElapsedSec,
    effectiveExitElapsedSec,
    parsedPreviewExit,
    previewCut,
    reducedMotion,
  ]);

  // Defer mounting the heavy 3D /world iframe (45 GLBs + Draco + WebGL) until
  // the 6-era photo rewind has arrived at 1926 (cut 08 / 08_expand / resident)
  // or the user skips the intro, so landing photo transitions run at full 60fps.
  const shouldMountWorld =
    !isStaticPreview &&
    Boolean(clientOrigin) &&
    firstImageReady &&
    (skipIntroParam ||
      session.phase !== "story" ||
      frame.cut === "08" ||
      frame.cut === "08_expand" ||
      frame.cut === "09");

  const iframeSrc = useMemo(() => {
    if (!shouldMountWorld) return "";
    return buildEmbeddedWorldUrl(
      configuredWorldUrl,
      session.attemptId,
      JONGNO_SPAWN_ID,
      clientOrigin,
    );
  }, [shouldMountWorld, configuredWorldUrl, session.attemptId, clientOrigin]);

  // Long-wait timeout guard per attempt (starts only once the 3D iframe actually mounts)
  useEffect(() => {
    if (
      !iframeSrc ||
      isStaticPreview ||
      session.entered ||
      session.worldStatus !== "preparing"
    ) {
      return;
    }
    const attemptId = session.attemptId;
    const timer = window.setTimeout(() => {
      dispatch({ type: "WORLD_TIMEOUT", attemptId, now: Date.now() });
    }, WORLD_LOAD_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, [iframeSrc, isStaticPreview, session.attemptId, session.entered, session.worldStatus]);

  const handleRetryWorld = useCallback(() => {
    setWorldLoadProgress(null);
    const nextSeq = sessionRef.current.attemptSeq + 1;
    dispatch({
      type: "RETRY_WORLD",
      newAttemptId: createAttemptId(nextSeq),
      now: Date.now(),
    });
  }, []);

  const handleReturnToJongno = useCallback(() => {
    const cur = sessionRef.current;
    const needsFreshAttempt =
      cur.worldStatus !== "ready" || !cur.firstFrameValid;
    if (needsFreshAttempt) {
      setWorldLoadProgress(null);
    }
    dispatch({
      type: "RETURN_TO_JONGNO",
      newAttemptId: needsFreshAttempt
        ? createAttemptId(cur.attemptSeq + 1)
        : undefined,
      now: Date.now(),
    });
  }, []);

  const handleReplayIntro = useCallback(() => {
    setElapsedSec(0);
    setExitElapsedSec(0);
    dispatch({ type: "REPLAY_INTRO", now: Date.now() });
  }, []);

  const isReducedVisual = !previewCut && reducedMotion;
  // Broken bronze mirror emerges smoothly from the dusk right in opening cut 01
  const bronzeRevealProgress =
    isReducedVisual
      ? 1
      : frame.cut === "01"
        ? clamp01Local(frame.circleDrawProgress / 0.88)
        : 1;
  const lensAwakenProgress =
    isReducedVisual
      ? 1
      : frame.cut === "01"
        ? clamp01Local((frame.circleDrawProgress - 0.18) / 0.72)
        : 1;

  // Smooth exponential zoom straight through the shattered center hole past all 4 viewport corners
  const isExpandingOut = !isReducedVisual && frame.ringScaleState === "expanding_out";
  const expandZoomScale = isExpandingOut
    ? 1.08 * Math.pow(9.2, frame.ringTransitionProgress)
    : 1;
  // Continuous gentle aperture breath during rewind (02..08)
  const rewindZoomBreath =
    !isReducedVisual && frame.ringScaleState === "mirror"
      ? 1 + 0.08 * frame.eraProgress
      : 1;
  const openingMirrorScale =
    !isReducedVisual && frame.cut === "01"
      ? 0.9 + 0.1 * bronzeRevealProgress
      : 1;

  // Center the widest shattered hollow opening during 08_expand so no bronze shard hits screen center
  const expandCenterShift = isExpandingOut
    ? clamp01Local(frame.ringTransitionProgress / 0.45)
    : 0;
  const frameShiftXPct = BRONZE_HOLE_OFFSET_X_PCT * expandCenterShift;
  const frameShiftYPct = BRONZE_HOLE_OFFSET_Y_PCT * expandCenterShift;

  // Active CSS scale applied to .mirror-ring-frame (exact inverse matrix applied on photo counter-wrapper)
  const frameApertureScale = isExpandingOut
    ? expandZoomScale
    : frame.ringScaleState === "mirror"
      ? rewindZoomBreath
      : openingMirrorScale;

  // Fade bronze frame cleanly before cut 09 so no shard seam lingers at full zoom
  const bronzeFrameOpacity =
    bronzeRevealProgress *
    (isExpandingOut
      ? 1 - clamp01Local((frame.ringTransitionProgress - 0.6) / 0.26)
      : 1);
  const glassSheenOpacity =
    lensAwakenProgress *
    0.55 *
    (isExpandingOut
      ? 1 - clamp01Local((frame.ringTransitionProgress - 0.3) / 0.42)
      : 1);
  const outer1926Opacity =
    frame.outerPhoto === "1926"
      ? 1
      : isExpandingOut
        ? clamp01Local((frame.ringTransitionProgress - 0.52) / 0.34)
        : 0;

  // Outer 2026 camera motion (shared seamlessly with inside-lens 2026 during 01/01b/02)
  const outerCameraScale = isReducedVisual ? 1 : 1 + 0.08 * frame.outerProgress;
  const outerCameraPanY = isReducedVisual ? 0 : -1.4 * frame.outerProgress;

  // Monotonic 1926 road vanishing-point push (never shrinks or pulls back after covering screen)
  const pastRoadScale = isReducedVisual
    ? 1
    : frame.cut === "09"
      ? 1.15
      : isExpandingOut
        ? 1.07 + 0.08 * frame.ringTransitionProgress
        : frame.cut === "08"
          ? 1.04 + 0.03 * frame.eraLocalProgress
          : 1.04;

  // Continuous vertical anchor progress matching .mirror-portal-anchor top (0 = opening 40%, 1 = center 50%)
  const anchorTopProgress =
    frame.ringScaleState === "small"
      ? 0
      : frame.ringScaleState === "expanding_to_mirror"
        ? frame.ringTransitionProgress
        : 1;
  const anchorOffsetVh = (1 - anchorTopProgress) * 10;

  // Decoupled photo scale inside the viewport-matched lens stage
  const isModernInner =
    frame.innerPhoto === "2026" &&
    (frame.cut === "01" || frame.cut === "01b" || frame.cut === "02");
  const currLensScale = isModernInner
    ? outerCameraScale + 0.02 * lensAwakenProgress
    : frame.innerPhoto === "1926"
      ? pastRoadScale
      : frame.prevInnerPhoto
        ? 1.14 - 0.06 * frame.crossfadeProgress
        : 1.08 - 0.03 * frame.eraLocalProgress;
  const currLensPanY = isModernInner
    ? outerCameraPanY
    : frame.innerPhoto === "1926"
      ? 0
      : frame.prevInnerPhoto
        ? (1 - frame.crossfadeProgress) * 1.4
        : (0.5 - frame.eraLocalProgress) * 0.9;
  const prevLensScale =
    frame.prevInnerPhoto === "2026"
      ? outerCameraScale + 0.02 + 0.06 * frame.crossfadeProgress
      : 1.05 + 0.09 * frame.crossfadeProgress;

  const ringProgressStyle = {
    "--ring-progress": String(frame.ringTransitionProgress),
    "--expand-zoom": expandZoomScale.toFixed(4),
    "--rewind-zoom": rewindZoomBreath.toFixed(4),
    "--opening-zoom": openingMirrorScale.toFixed(4),
    "--frame-shift-x": `${frameShiftXPct.toFixed(3)}%`,
    "--frame-shift-y": `${frameShiftYPct.toFixed(3)}%`,
  } as React.CSSProperties;

  return (
    <div
      className="sidaegyeong-root"
      data-phase={effectivePhase}
      data-cut={frame.cut}
      data-attempt-id={session.attemptId}
    >
      {/* Parallel real-size 3D Jongno world mounted beneath the landing curtain */}
      {!isStaticPreview && iframeSrc && (
        <div
          ref={worldLayerRef}
          className={`world-embed-layer ${
            effectivePhase === "world" ? "is-active" : "is-covered"
          } ${effectivePhase === "exiting" ? "is-exiting" : ""}`}
          aria-hidden={effectivePhase !== "world"}
        >
          <iframe
            key={session.attemptId}
            ref={iframeRef}
            src={iframeSrc}
            title="1926년 경성 종로 3D 월드"
            className="world-embed-iframe"
            tabIndex={effectivePhase === "world" ? 0 : -1}
            allow="fullscreen"
          />

          {/* Free-exploration bottom bar shown only when world is actively exposed */}
          {effectivePhase === "world" && (
            <div className="world-free-bar">
              <span className="world-free-label">자유 탐색</span>
              <button
                type="button"
                className="world-finish-btn"
                onPointerDown={(event) => {
                  if (
                    !session.heldInputsBeforeEntry.includes(
                      `pointer:${event.pointerId}`,
                    )
                  ) {
                    setFreshFinishArmed(true);
                  }
                }}
                onKeyDown={(event) => {
                  if (
                    (event.key === "Enter" || event.key === " ") &&
                    !event.repeat &&
                    !session.heldInputsBeforeEntry.includes(`key:${event.code}`)
                  ) {
                    setFreshFinishArmed(true);
                  }
                }}
                onClick={(event) => {
                  const isKeyboardClick = event.detail === 0;
                  const inputId = isKeyboardClick
                    ? "key:Enter"
                    : "pointer:finish";
                  setExitElapsedSec(0);
                  dispatch({
                    type: "COMPLETE_WALK",
                    inputId,
                    freshInput: freshFinishArmed || event.isTrusted,
                    isRepeat: false,
                    now: Date.now(),
                  });
                  // Pointer click fires after pointerup, so unlock post-exit actions immediately for mouse/touch clicks
                  if (!isKeyboardClick) {
                    dispatch({ type: "AFTER_WALK_INPUT_RELEASED" });
                  }
                  setFreshFinishArmed(false);
                }}
              >
                둘러보기 마치기
              </button>
            </div>
          )}
        </div>
      )}

      {/* Story, Resident, Reverse Exit Pull-Out, and Returned Initial Screen Curtain */}
      {(effectivePhase === "story" ||
        effectivePhase === "resident" ||
        effectivePhase === "exiting" ||
        effectivePhase === "after_walk") && (
        <main
          className={`landing-curtain ${
            effectivePhase === "resident" ? "is-resident" : ""
          } ${effectivePhase === "exiting" ? "is-exiting" : ""} ${
            effectivePhase === "after_walk" ? "is-home-returned" : ""
          }`}
          style={{ opacity: curtainOpacity }}
          aria-label={
            effectivePhase === "after_walk"
              ? "시대경 처음 화면"
              : effectivePhase === "exiting"
                ? "시대경 2026년으로 복귀 중"
                : "시대경 도입 화면"
          }
        >
          {/* Outer full-bleed panorama backdrop with slow continuous camera push */}
          <div className="outer-backdrop" aria-hidden="true">
            <img
              src={PHOTO_SRC["2026"]}
              alt=""
              className={`outer-photo ${
                frame.outerPhoto === "2026" ? "is-visible" : "is-hidden"
              }`}
              style={{
                transform: `scale(${outerCameraScale.toFixed(4)}) translate3d(0, ${outerCameraPanY.toFixed(2)}%, 0)`,
              }}
            />
            <img
              src={PHOTO_SRC["1926"]}
              alt=""
              className="outer-photo outer-photo--mono"
              style={{
                opacity: outer1926Opacity,
                transform: `scale(${pastRoadScale.toFixed(4)})`,
              }}
            />
            <div className="outer-dim" />
            <div className="outer-scrim-left" />
            <div className="outer-vignette" />
          </div>

          {/* Top-Left Rakkojae-style Brand Header — readable from first paint */}
          <RakkojaeBrandHeader subCaption="1926년 경성 종로" />

          {/* Clear direct-entry skip control visible from first paint during story */}
          {effectivePhase === "story" && !isStaticPreview && (
            <button
              type="button"
              className="landing-skip-btn"
              onClick={handleSkipIntro}
            >
              종로로 바로 가기 →
            </button>
          )}

          {/* Centered Ancient Broken Bronze Mirror Portal */}
          {frame.ringScaleState !== "hidden" && (
            <div
              className={`mirror-portal-anchor ${
                frame.cut === "01" ? "is-opening" : "is-rewind-mirror"
              }`}
              style={
                {
                  "--anchor-top-p": anchorTopProgress.toFixed(4),
                } as React.CSSProperties
              }
              aria-label={
                frame.cut === "01"
                  ? "시대경 백 년 전 서울로"
                  : frame.yearLabel
                    ? `${frame.yearLabel}${frame.yearSuffix ?? ""} ${frame.cityLabel ?? ""}`
                    : "시대경 시간 역행"
              }
            >
              <div
                className={`mirror-ring-frame mirror-state--${frame.ringScaleState}`}
                style={ringProgressStyle}
              >
                {/* Soft antique bronze-gold halation aura behind the relic */}
                <div
                  className="mirror-halation"
                  style={{
                    opacity:
                      bronzeRevealProgress *
                      (0.32 + frame.transitionPulse * 0.38) *
                      bronzeFrameOpacity,
                  }}
                  aria-hidden="true"
                />

                {/* Era photos clipped cleanly to the jagged broken center aperture of the bronze mirror */}
                <div
                  className="mirror-lens"
                  style={{ opacity: lensAwakenProgress }}
                  aria-hidden="true"
                >
                  {/* Exact inverse transform of .mirror-ring-frame so the photo stage never drifts or scales with the aperture */}
                  <div
                    className="mirror-photo-counter"
                    style={{
                      transform: `translate3d(${(-frameShiftXPct).toFixed(3)}%, ${(-frameShiftYPct).toFixed(3)}%, 0) scale(${(1 / frameApertureScale).toFixed(5)})`,
                    }}
                  >
                    {/* Full-viewport photo stage with all 6 era photos persistently mounted for zero-flicker GPU crossfade */}
                    <div
                      className="mirror-photo-viewport"
                      style={{
                        transform: `translate3d(-50%, calc(-50% + ${anchorOffsetVh}vh), 0)`,
                      }}
                    >
                      {ALL_PHOTO_KEYS.map((photoKey) => {
                        const isCurr = frame.innerPhoto === photoKey;
                        const isPrev = frame.prevInnerPhoto === photoKey;
                        const opacity = isCurr
                          ? frame.prevInnerPhoto
                            ? frame.crossfadeProgress
                            : 1
                          : isPrev
                            ? 1 - frame.crossfadeProgress
                            : 0;
                        const transform = isCurr
                          ? `scale(${currLensScale.toFixed(4)}) translate3d(0, ${currLensPanY.toFixed(2)}%, 0)`
                          : isPrev
                            ? `scale(${prevLensScale.toFixed(4)})`
                            : "scale(1.04)";
                        return (
                          <img
                            key={photoKey}
                            src={PHOTO_SRC[photoKey]}
                            alt=""
                            loading="eager"
                            decoding="async"
                            className={`mirror-photo ${
                              isCurr
                                ? "mirror-photo--curr"
                                : isPrev
                                  ? "mirror-photo--prev"
                                  : "mirror-photo--standby"
                            } ${photoKey === "1926" ? "is-mono" : ""}`}
                            style={{
                              opacity,
                              transform,
                              zIndex: isCurr ? 2 : isPrev ? 1 : 0,
                              visibility: opacity > 0.001 ? "visible" : "hidden",
                            }}
                          />
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* Subtle glass glint confined inside the shattered aperture */}
                <div className="mirror-sheen-clip" aria-hidden="true">
                  <GlassLensOverlaySvg
                    transitionPulse={frame.transitionPulse}
                    opacity={glassSheenOpacity}
                  />
                </div>

                {/* Ancient excavated broken bronze mirror frame directly over the aperture */}
                <BronzeMirrorFrameLayer
                  opacity={bronzeFrameOpacity}
                  transitionPulse={frame.transitionPulse}
                />
              </div>

              {/* 01 Opening Hanja drawn in parallel over 3.0s (1.0s after circle), fades gently as zoom-in starts */}
              <OpeningCalligraphyReveal
                hanjaDrawProgress={frame.hanjaDrawProgress}
                opacity={frame.openingTitleOpacity}
              />
            </div>
          )}

          {/* Holodomor Hall-inspired Documentary Era HUD (02..08, completely clear of mirror) */}
          <DocumentaryEraHud
            visible={frame.showTicks}
            eraFloatIndex={frame.eraFloatIndex}
            eraProgress={frame.eraProgress}
            transitionPulse={frame.transitionPulse}
          />

          {/* 09 Centered Awakening Card: rolling 1926 -> 경성 + 일제강점기 문화통치 전성기 */}
          {frame.showResidentMessage && (
            <AwakeningYearCard
              elapsedMs={session.residentVisibleMs}
              settled={reducedMotion || previewCut === "09"}
              worldStatus={session.worldStatus}
              retryInFlight={session.retryInFlight}
              worldLoadProgress={worldLoadProgress}
              onRetry={handleRetryWorld}
            />
          )}

          {/* Returned Initial Screen Controls (shown gently after reverse bronze-mirror pull-out completes) */}
          {effectivePhase === "after_walk" && (
            <div
              className="home-return-actions"
              role="group"
              aria-label="처음 화면 이동 선택"
            >
              <button
                type="button"
                className="rk-outline-btn"
                disabled={session.awaitingReleaseAfterComplete}
                onClick={handleReturnToJongno}
              >
                종로 다시 들어가기
              </button>
              <button
                type="button"
                className="rk-outline-btn rk-outline-btn--subtle"
                disabled={session.awaitingReleaseAfterComplete}
                onClick={handleReplayIntro}
              >
                인트로 다시 보기
              </button>
            </div>
          )}
        </main>
      )}

      <CreditsModal open={creditsOpen} onClose={() => setCreditsOpen(false)} />

      {fallbackCardOpen && (
        <div
          className="landing-card-fallback-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="검수된 사료 카드 읽기"
          onClick={(e) => {
            if (e.target === e.currentTarget) setFallbackCardOpen(false);
          }}
        >
          <div className="landing-card-fallback-dialog">
            <EntityInspectorPanel
              selected={FALLBACK_VERIFIED_BOOK_OBJECT}
              onClose={() => setFallbackCardOpen(false)}
            />
          </div>
        </div>
      )}
    </div>
  );
}
