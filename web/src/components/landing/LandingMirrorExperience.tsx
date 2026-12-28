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
  computeStoryFrame,
  createInitialLandingState,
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

const PREVIEW_CUT_TIME: Record<string, number> = {
  "01": 1.2,
  "01b": 3.7,
  "02": 4.2,
  "03": 5.3,
  "04": 6.6,
  "05": 7.8,
  "06": 9.0,
  "07": 9.82,
  "08": 10.6,
  "09": 11.8,
};

interface RadialEraItem {
  key: TimelinePhotoKey;
  year: string;
  suffix?: string;
  city: string;
  angleDeg: number;
  align: "top" | "bottom" | "left" | "right";
}

const RADIAL_ERAS: readonly RadialEraItem[] = [
  { key: "2026", year: "2026", city: "서울", angleDeg: 0, align: "top" },
  { key: "2008", year: "2008", city: "서울", angleDeg: -60, align: "left" },
  { key: "1998", year: "1998", city: "서울", angleDeg: -120, align: "left" },
  { key: "1984", year: "1984", city: "서울", angleDeg: -180, align: "bottom" },
  { key: "1952", year: "1952", city: "서울", angleDeg: -240, align: "right" },
  {
    key: "1926",
    year: "1926",
    suffix: "년경",
    city: "경성",
    angleDeg: -300,
    align: "right",
  },
];

const DIAL_TICK_INDICES = Array.from({ length: 60 }, (_, idx) => idx);

/**
 * Shared organic hand-drawn contour in 240x240 space (and normalized 0..1
 * objectBoundingBox clipPath) so the transparent glass lens fills right up to
 * Rakkojae's crisp white brush circle with zero visible separate lens border.
 */
const ORGANIC_RING_PATH_240 =
  "M 122 16 C 178 13, 222 58, 224 118 C 226 179, 176 226, 118 224 C 56 222, 14 176, 16 122 C 18 60, 66 19, 122 16 Z";

const ORGANIC_CLIP_PATH_NORM =
  "M 0.50833 0.06667 C 0.74167 0.05417, 0.92500 0.24167, 0.93333 0.49167 C 0.94167 0.74583, 0.73333 0.94167, 0.49167 0.93333 C 0.23333 0.92500, 0.05833 0.73333, 0.06667 0.50833 C 0.07500 0.25000, 0.27500 0.07917, 0.50833 0.06667 Z";

function OrganicLensClipDefs() {
  return (
    <svg
      width="0"
      height="0"
      aria-hidden="true"
      style={{ position: "absolute", pointerEvents: "none" }}
    >
      <defs>
        <clipPath id="sgOrganicLensClip" clipPathUnits="objectBoundingBox">
          <path d={ORGANIC_CLIP_PATH_NORM} />
        </clipPath>
      </defs>
    </svg>
  );
}

/**
 * Crisp pure-white organic hand-brushed circle faithful to Rakkojae's minimal
 * white calligraphic contour (100% original geometry, expressive top/bottom
 * brush-tip overlap).
 */
function RakkojaeOrganicRingSvg({ isMirror }: { isMirror: boolean }) {
  return (
    <svg
      className={`mirror-brush-svg ${isMirror ? "is-mirror" : "is-opening"}`}
      viewBox="0 0 240 240"
      aria-hidden="true"
    >
      {/* Primary crisp pure-white Rakkojae brush contour */}
      <path
        d={ORGANIC_RING_PATH_240}
        fill="none"
        stroke="rgba(255, 255, 255, 0.96)"
        strokeWidth={isMirror ? "2.6" : "3.4"}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Natural brush pressure emphasis along left & lower-right sweeps */}
      <path
        d="M 223 112 C 226 168, 184 218, 126 224"
        fill="none"
        stroke="rgba(255, 255, 255, 0.92)"
        strokeWidth={isMirror ? "3.2" : "4.2"}
        strokeLinecap="round"
      />
      <path
        d="M 24 156 C 12 118, 22 68, 58 36"
        fill="none"
        stroke="rgba(255, 255, 255, 0.88)"
        strokeWidth={isMirror ? "3.0" : "3.9"}
        strokeLinecap="round"
      />
      {/* Expressive fine white brush-tip closure wisps at top & bottom */}
      <path
        d="M 88 21 C 114 10, 146 11, 169 24"
        fill="none"
        stroke="rgba(255, 255, 255, 0.72)"
        strokeWidth={isMirror ? "1.35" : "1.75"}
        strokeLinecap="round"
      />
      <path
        d="M 152 219 C 126 230, 96 229, 76 218"
        fill="none"
        stroke="rgba(255, 255, 255, 0.64)"
        strokeWidth={isMirror ? "1.2" : "1.55"}
        strokeLinecap="round"
      />
    </svg>
  );
}

/**
 * Borderless transparent optical glass sheen inside the organic white stroke.
 * No dark rim, no metallic outer ring — only pure translucent light reflection
 * and caustic glow so the white brush contour itself frames the crystal lens.
 */
function GlassLensOverlaySvg() {
  return (
    <svg
      className="mirror-glass-svg"
      viewBox="0 0 240 240"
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
          <stop offset="52%" stopColor="rgba(255, 255, 255, 0.42)" />
          <stop offset="86%" stopColor="rgba(255, 255, 255, 0.62)" />
          <stop offset="100%" stopColor="rgba(255, 255, 255, 0)" />
        </linearGradient>

        <filter id="sgGlassBlur" x="-20%" y="-20%" width="140%" height="140%">
          <feGaussianBlur stdDeviation="3.0" />
        </filter>
      </defs>

      {/* Subtle borderless convex light sheen */}
      <path d={ORGANIC_RING_PATH_240} fill="url(#sgPureLensSheen)" />

      {/* Upper-left curved studio specular reflection */}
      <path
        d="M 54 88 C 60 60, 81 42, 106 39 C 113 38, 117 45, 114 55 C 111 66, 105 73, 95 78 C 81 84, 71 90, 62 96 C 55 100, 52 94, 54 88 Z"
        fill="url(#sgSpecularTopLeft)"
        filter="url(#sgGlassBlur)"
      />

      {/* Delicate top-right optical micro-glint */}
      <path
        d="M 158 40 C 176 49, 190 64, 197 82"
        fill="none"
        stroke="rgba(255, 255, 255, 0.32)"
        strokeWidth="2.4"
        strokeLinecap="round"
        filter="url(#sgGlassBlur)"
      />

      {/* Lower-right internal white glass caustic crescent (no dark rim) */}
      <path
        d="M 136 208 C 171 202, 199 177, 209 144"
        fill="none"
        stroke="url(#sgCausticBottomRight)"
        strokeWidth="6.2"
        strokeLinecap="round"
        filter="url(#sgGlassBlur)"
      />
    </svg>
  );
}

/**
 * Centered radial time-dial surrounding the mirror during 02..08 rewind.
 * Renders subtle counter-clockwise hair-ticks, luminous sweeping highlight arc,
 * and all 6 upright eras radially around the circle with shifting active focus.
 */
function RadialEraDial({
  visible,
  tickRotationDeg,
  dialAngleDeg,
  activeYear,
}: {
  visible: boolean;
  tickRotationDeg: number;
  dialAngleDeg: number;
  activeYear: string | null;
}) {
  return (
    <div
      className={`radial-dial-layer ${visible ? "is-visible" : ""}`}
      aria-hidden={!visible}
    >
      <svg
        className="radial-dial-svg"
        viewBox="0 0 320 320"
        aria-hidden="true"
      >
        <defs>
          <filter id="sgDialGlow" x="-40%" y="-40%" width="180%" height="180%">
            <feGaussianBlur stdDeviation="2.4" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        {/* Whisper-thin circular orbital guide track */}
        <circle
          cx="160"
          cy="160"
          r="138"
          fill="none"
          stroke="rgba(255, 250, 240, 0.2)"
          strokeWidth="0.85"
        />

        {/* Delicate 60-notch hairline dial rotating counter-clockwise */}
        <g
          style={{
            transform: `rotate(${tickRotationDeg}deg)`,
            transformOrigin: "160px 160px",
          }}
        >
          {DIAL_TICK_INDICES.map((i) => {
            const isMajor = i % 5 === 0;
            const y1 = isMajor ? 22 : 24.5;
            const y2 = 29;
            return (
              <line
                key={i}
                x1="160"
                y1={y1}
                x2="160"
                y2={y2}
                stroke={
                  isMajor
                    ? "rgba(255, 250, 240, 0.42)"
                    : "rgba(255, 250, 240, 0.18)"
                }
                strokeWidth={isMajor ? 1.05 : 0.65}
                strokeLinecap="round"
                transform={`rotate(${i * 6} 160 160)`}
              />
            );
          })}
        </g>

        {/* 6 fixed orbital station dots */}
        {RADIAL_ERAS.map((era) => {
          const rad = (era.angleDeg * Math.PI) / 180;
          const cx = 160 + Math.sin(rad) * 138;
          const cy = 160 - Math.cos(rad) * 138;
          const isActive = activeYear === era.year;
          return (
            <circle
              key={era.key}
              cx={cx}
              cy={cy}
              r={isActive ? 3.2 : 1.7}
              fill={isActive ? "#fffaf0" : "rgba(255, 250, 240, 0.36)"}
            />
          );
        })}

        {/* Luminous sweeping highlight arc + active indicator dot */}
        <g
          style={{
            transform: `rotate(${dialAngleDeg}deg)`,
            transformOrigin: "160px 160px",
          }}
        >
          {/* Short glowing arc centered on 12 o'clock (rotated by dialAngleDeg) */}
          <path
            d="M 124.28 26.71 A 138 138 0 0 1 195.72 26.71"
            fill="none"
            stroke="rgba(255, 250, 240, 0.88)"
            strokeWidth="2.0"
            strokeLinecap="round"
            filter="url(#sgDialGlow)"
          />
          <circle
            cx="160"
            cy="22"
            r="4.0"
            fill="#fffaf0"
            filter="url(#sgDialGlow)"
          />
        </g>
      </svg>

      {/* 6 upright radial year labels around the circle */}
      {RADIAL_ERAS.map((era) => {
        const rad = (era.angleDeg * Math.PI) / 180;
        const leftPct = 50 + Math.sin(rad) * 63.5;
        const topPct = 50 - Math.cos(rad) * 63.5;
        const isActive = activeYear === era.year;

        return (
          <div
            key={era.key}
            className={`radial-era-node radial-era--${era.align} ${
              isActive ? "is-active" : ""
            }`}
            style={{
              left: `${leftPct.toFixed(3)}%`,
              top: `${topPct.toFixed(3)}%`,
            }}
            aria-current={isActive ? "step" : undefined}
          >
            <span className="radial-era-year">
              {era.year}
              {era.suffix && isActive && (
                <span className="radial-era-suffix">{era.suffix}</span>
              )}
            </span>
            <span
              className={`radial-era-city ${isActive ? "is-visible" : ""}`}
            >
              {era.city}
            </span>
          </div>
        );
      })}
    </div>
  );
}

function RakkojaeBrandHeader({ subCaption }: { subCaption: string }) {
  return (
    <header className="rk-brand-header">
      <div className="rk-brand-en">SIDAEGYEONG</div>
      <div className="rk-brand-en-sub">SEOUL TO GYEONGSEONG</div>
      <div className="rk-brand-ko-stack">
        <span className="rk-brand-ko">시대경</span>
        <span className="rk-brand-ko-sub">{subCaption}</span>
      </div>
      <div className="rk-brand-hairline" aria-hidden="true" />
    </header>
  );
}

export function LandingMirrorExperience() {
  const searchParams = useSearchParams();
  const previewCut = searchParams.get("previewCut");
  const isStaticPreview = Boolean(
    previewCut && (previewCut in PREVIEW_CUT_TIME || previewCut === "11"),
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
  const [elapsedSec, setElapsedSec] = useState(0);
  const [creditsOpen, setCreditsOpen] = useState(false);
  const [clientOrigin, setClientOrigin] = useState("");
  const [freshFinishArmed, setFreshFinishArmed] = useState(false);

  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const worldLayerRef = useRef<HTMLDivElement | null>(null);
  const sessionRef = useRef(session);
  sessionRef.current = session;

  // Detect client origin & prefers-reduced-motion
  useEffect(() => {
    setClientOrigin(window.location.origin);
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReducedMotion(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  // Preload all 6 verified images immediately so transitions start once 2026 is visible
  useEffect(() => {
    let cancelled = false;
    const first = new Image();
    first.onload = () => {
      if (!cancelled) setFirstImageReady(true);
    };
    first.onerror = () => {
      if (!cancelled) setFirstImageReady(true);
    };
    first.src = PHOTO_SRC["2026"];
    if (first.complete) {
      setFirstImageReady(true);
    }

    for (const key of ALL_PHOTO_KEYS) {
      if (key === "2026") continue;
      const img = new Image();
      img.src = PHOTO_SRC[key];
    }

    return () => {
      cancelled = true;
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
          dispatch({
            type: "COMPLETE_WALK",
            inputId: "world:finish",
            freshInput: msg.freshInput,
            isRepeat: false,
            now,
          });
          break;
      }
    };

    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [expectedWorldOrigin, isStaticPreview]);

  // Notify embedded world once parent actually uncovers it (entered -> true)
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
    } else if (session.phase === "after_walk") {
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

  // Long-wait timeout guard per attempt (never opens world on timeout; offers retry)
  useEffect(() => {
    if (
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
  }, [isStaticPreview, session.attemptId, session.entered, session.worldStatus]);

  // Mark retry iframe mounted so rapid duplicate retries are prevented cleanly
  useEffect(() => {
    if (!session.retryInFlight) return;
    const id = window.requestAnimationFrame(() => {
      dispatch({ type: "RETRY_FRAME_MOUNTED", attemptId: session.attemptId });
    });
    return () => window.cancelAnimationFrame(id);
  }, [session.retryInFlight, session.attemptId]);

  // Story & resident visible clock (starts once first image 2026 is visible, pauses when tab hidden)
  useEffect(() => {
    if (isStaticPreview || !firstImageReady) return;
    if (session.phase === "world" || session.phase === "after_walk") return;

    let rafId = 0;
    let lastTs = performance.now();
    const storyLimit = reducedMotion
      ? REDUCED_MOTION_STORY_END_SEC
      : STORY_END_SEC;

    const tick = (nowTs: number) => {
      const deltaMs = Math.min(100, Math.max(0, nowTs - lastTs));
      lastTs = nowTs;

      const cur = sessionRef.current;
      if (cur.isTabVisible) {
        if (cur.phase === "story") {
          setElapsedSec((prev) => {
            const next = prev + deltaMs / 1000;
            if (next >= storyLimit) {
              dispatch({ type: "STORY_REACHED_RESIDENT", now: Date.now() });
              return storyLimit;
            }
            return next;
          });
        } else if (cur.phase === "resident") {
          dispatch({
            type: "TICK_RESIDENT_VISIBLE",
            deltaMs,
            now: Date.now(),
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
    previewCut === "11"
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

  const frame: StoryFrameView = useMemo(
    () =>
      computeStoryFrame(
        effectiveElapsedSec,
        previewCut ? false : reducedMotion,
      ),
    [effectiveElapsedSec, previewCut, reducedMotion],
  );

  const iframeSrc = useMemo(() => {
    if (!clientOrigin || isStaticPreview) return "";
    return buildEmbeddedWorldUrl(
      configuredWorldUrl,
      session.attemptId,
      JONGNO_SPAWN_ID,
      clientOrigin,
    );
  }, [clientOrigin, isStaticPreview, configuredWorldUrl, session.attemptId]);

  const handleRetryWorld = useCallback(() => {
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
    dispatch({
      type: "RETURN_TO_JONGNO",
      newAttemptId: needsFreshAttempt
        ? createAttemptId(cur.attemptSeq + 1)
        : undefined,
      now: Date.now(),
    });
  }, []);

  const residentSubtitle =
    session.worldStatus === "error"
      ? "종로를 불러오지 못했습니다"
      : session.residentVisibleMs >= RESIDENT_MIN_VISIBLE_MS
        ? "종로를 준비하고 있습니다"
        : "종로로 들어갑니다";

  const ringProgressStyle = {
    "--ring-progress": String(frame.ringTransitionProgress),
  } as React.CSSProperties;

  return (
    <div
      className="sidaegyeong-root"
      data-phase={effectivePhase}
      data-cut={frame.cut}
      data-attempt-id={session.attemptId}
    >
      <OrganicLensClipDefs />
      {/* Parallel real-size 3D Jongno world mounted beneath the landing curtain */}
      {!isStaticPreview && iframeSrc && (
        <div
          ref={worldLayerRef}
          className={`world-embed-layer ${
            effectivePhase === "world" ? "is-active" : "is-covered"
          }`}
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
                  dispatch({
                    type: "COMPLETE_WALK",
                    inputId,
                    freshInput: freshFinishArmed || event.isTrusted,
                    isRepeat: false,
                    now: Date.now(),
                  });
                  setFreshFinishArmed(false);
                }}
              >
                둘러보기 마치기
              </button>
            </div>
          )}
        </div>
      )}

      {/* Story & Resident Curtain (01 -> 01b -> 02..08 -> 09) */}
      {(effectivePhase === "story" || effectivePhase === "resident") && (
        <main
          className={`landing-curtain ${
            effectivePhase === "resident" ? "is-resident" : ""
          }`}
          aria-label="시대경 서울에서 경성으로 도입 화면"
        >
          {/* Outer full-bleed panorama backdrop */}
          <div className="outer-backdrop" aria-hidden="true">
            <img
              src={PHOTO_SRC["2026"]}
              alt=""
              className={`outer-photo ${
                frame.outerPhoto === "2026" ? "is-visible" : "is-hidden"
              }`}
            />
            <img
              src={PHOTO_SRC["1926"]}
              alt=""
              className={`outer-photo outer-photo--mono ${
                frame.outerPhoto === "1926" ? "is-visible" : "is-hidden"
              }`}
            />
            <div className="outer-dim" />
            <div className="outer-scrim-left" />
            <div className="outer-vignette" />
          </div>

          {/* Top-Left Rakkojae-style Brand Header (Korean 시대경 anchored from 01) */}
          <RakkojaeBrandHeader
            subCaption={
              frame.cut === "01" ? "백 년 전 서울로" : "서울에서 경성으로"
            }
          />

          {/* Centered Rakkojae Organic White Borderless Lens + Opening 時代鏡 / Rewind Radial Era Dial */}
          {frame.ringScaleState !== "hidden" && (
            <div
              className={`mirror-portal-anchor ${
                frame.cut === "01" ? "is-opening" : "is-rewind-mirror"
              }`}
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
                {/* Radial time-dial surrounding the centered circle during 02..08 (時代鏡 hidden) */}
                <RadialEraDial
                  visible={frame.showTicks}
                  tickRotationDeg={frame.tickRotationDeg}
                  dialAngleDeg={frame.dialAngleDeg}
                  activeYear={frame.yearLabel}
                />

                {/* Borderless convex glass lens clipped seamlessly inside Rakkojae's white contour */}
                <div className="mirror-lens" aria-hidden="true">
                  {frame.prevInnerPhoto && (
                    <img
                      src={PHOTO_SRC[frame.prevInnerPhoto]}
                      alt=""
                      className="mirror-photo mirror-photo--prev"
                      style={{ opacity: 1 - frame.crossfadeProgress }}
                    />
                  )}
                  <img
                    src={PHOTO_SRC[frame.innerPhoto]}
                    alt=""
                    className={`mirror-photo mirror-photo--curr ${
                      frame.innerPhoto === "1926" ? "is-mono" : ""
                    }`}
                    style={{
                      opacity: frame.prevInnerPhoto
                        ? frame.crossfadeProgress
                        : 1,
                    }}
                  />
                  <GlassLensOverlaySvg />
                </div>

                {/* Pure crisp white Rakkojae organic brush circle — the sole visible boundary */}
                <RakkojaeOrganicRingSvg isMirror={frame.cut !== "01"} />
              </div>

              {/* 01 Opening Hanja directly below centered organic white glass circle (fades before rewind) */}
              {frame.cut === "01" && (
                <div
                  className={`opening-emblem-caption ${
                    frame.showOpeningTitle ? "is-visible" : ""
                  }`}
                >
                  <h1
                    className="brush-hanja brush-hanja--opening"
                    aria-label="시대경"
                  >
                    時代鏡
                  </h1>
                  <p className="opening-en-sub">Sidaegyeong Seoul</p>
                  <p className="opening-ko-sub">백 년 전 서울로</p>
                </div>
              )}
            </div>
          )}

          {/* 09 Resident Transition Message */}
          {frame.showResidentMessage && (
            <section
              className="resident-stage"
              aria-live="polite"
              aria-atomic="true"
            >
              <h1 className="resident-title">
                경성의 주민이
                <br className="resident-mobile-break" /> 되었습니다
              </h1>
              <p className="resident-subtitle">{residentSubtitle}</p>
              {session.worldStatus === "error" && (
                <div className="resident-error-actions">
                  <button
                    type="button"
                    className="rk-outline-btn"
                    onClick={handleRetryWorld}
                    disabled={session.retryInFlight}
                  >
                    다시 시도
                  </button>
                </div>
              )}
            </section>
          )}
        </main>
      )}

      {/* 11 After-Walk Overlay ("다음 산책") */}
      {effectivePhase === "after_walk" && (
        <section
          className="after-walk-overlay"
          aria-label="다음 산책 지역 안내"
        >
          <div className="outer-backdrop" aria-hidden="true">
            <img
              src={PHOTO_SRC["1926"]}
              alt=""
              className="outer-photo outer-photo--mono is-visible"
            />
            <div className="outer-dim outer-dim--deep" />
            <div className="outer-scrim-left" />
            <div className="outer-vignette" />
          </div>

          <RakkojaeBrandHeader subCaption="1926년 경성 종로" />

          <div className="after-walk-center">
            <h1 className="after-walk-title">다음 산책</h1>
            <ul
              className="after-walk-districts"
              aria-label="준비 중인 지역 목록"
            >
              <li aria-disabled="true">북촌</li>
              <li aria-disabled="true">본정</li>
              <li aria-disabled="true">광화문통</li>
            </ul>
            <p className="after-walk-note">준비 중</p>
            <button
              type="button"
              className="rk-outline-btn"
              disabled={session.awaitingReleaseAfterComplete}
              onClick={handleReturnToJongno}
            >
              종로로 돌아가기
            </button>
          </div>
        </section>
      )}

      <CreditsModal open={creditsOpen} onClose={() => setCreditsOpen(false)} />
    </div>
  );
}
