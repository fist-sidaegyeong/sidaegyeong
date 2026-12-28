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
  "01": 0.4,
  "01b": 1.78,
  "02": 2.2,
  "03": 3.3,
  "04": 4.6,
  "05": 5.8,
  "06": 7.0,
  "07": 7.8,
  "08": 8.5,
  "09": 9.6,
};

/**
 * Original organic translucent white hand-drawn contour evoking Rakkojae's
 * serene white circular line without any mechanical cogs or clock ticks.
 */
function RakkojaeOrganicRingSvg({ isMirror }: { isMirror: boolean }) {
  return (
    <svg
      className={`mirror-brush-svg ${isMirror ? "is-mirror" : "is-opening"}`}
      viewBox="0 0 240 240"
      aria-hidden="true"
    >
      {/* Primary translucent organic white contour */}
      <path
        d="M 116 14 C 174 11, 224 55, 226 117 C 228 178, 182 224, 121 226 C 60 228, 14 181, 15 119 C 16 62, 57 18, 111 14"
        fill="none"
        stroke="rgba(255, 255, 255, 0.78)"
        strokeWidth={isMirror ? "2.0" : "2.8"}
        strokeLinecap="round"
      />
      {/* Delicate secondary translucent wisp for organic hand-drawn feel */}
      <path
        d="M 129 17 C 183 22, 222 68, 221 124 C 220 179, 173 222, 115 221 C 61 220, 19 173, 21 116 C 22 65, 62 23, 118 16"
        fill="none"
        stroke="rgba(255, 255, 255, 0.34)"
        strokeWidth={isMirror ? "0.95" : "1.25"}
        strokeLinecap="round"
      />
    </svg>
  );
}

/**
 * Optical transparent crystal-lens reflection & refraction overlay
 * (upper-left soft window specular, subtle Fresnel edge ring, lower-right caustic arc).
 */
function GlassLensOverlaySvg() {
  return (
    <svg
      className="mirror-glass-svg"
      viewBox="0 0 240 240"
      aria-hidden="true"
    >
      <defs>
        <radialGradient id="sgLensDome" cx="38%" cy="32%" r="68%">
          <stop offset="0%" stopColor="rgba(255, 255, 255, 0.24)" />
          <stop offset="46%" stopColor="rgba(255, 255, 255, 0.04)" />
          <stop offset="78%" stopColor="rgba(14, 22, 32, 0.22)" />
          <stop offset="93%" stopColor="rgba(10, 15, 22, 0.44)" />
          <stop offset="100%" stopColor="rgba(255, 255, 255, 0.34)" />
        </radialGradient>

        <linearGradient id="sgSpecularTopLeft" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="rgba(255, 255, 255, 0.62)" />
          <stop offset="65%" stopColor="rgba(255, 255, 255, 0.22)" />
          <stop offset="100%" stopColor="rgba(255, 255, 255, 0)" />
        </linearGradient>

        <linearGradient id="sgCausticBottomRight" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="rgba(255, 255, 255, 0)" />
          <stop offset="45%" stopColor="rgba(255, 255, 255, 0.68)" />
          <stop offset="80%" stopColor="rgba(255, 255, 255, 0.84)" />
          <stop offset="100%" stopColor="rgba(255, 255, 255, 0.1)" />
        </linearGradient>

        <filter id="sgGlassBlur" x="-20%" y="-20%" width="140%" height="140%">
          <feGaussianBlur stdDeviation="2.4" />
        </filter>
      </defs>

      {/* Spherical glass dome shading & refractive rim */}
      <circle cx="120" cy="120" r="119" fill="url(#sgLensDome)" />

      {/* Outer crisp refractive silver-glass rim */}
      <circle
        cx="120"
        cy="120"
        r="116.5"
        fill="none"
        stroke="rgba(255, 255, 255, 0.42)"
        strokeWidth="2.4"
      />
      <circle
        cx="120"
        cy="120"
        r="111.5"
        fill="none"
        stroke="rgba(12, 18, 26, 0.34)"
        strokeWidth="5"
      />

      {/* Upper-left curved studio specular reflection (crystal sphere highlight) */}
      <path
        d="M 48 82 C 53 53, 76 34, 102 31 C 109 30, 113 38, 111 49 C 108 61, 102 68, 92 73 C 77 80, 66 86, 56 93 C 49 97, 46 90, 48 82 Z"
        fill="url(#sgSpecularTopLeft)"
        filter="url(#sgGlassBlur)"
      />

      {/* Secondary fine top-right specular glint */}
      <path
        d="M 160 32 C 181 42, 196 58, 204 78"
        fill="none"
        stroke="rgba(255, 255, 255, 0.42)"
        strokeWidth="2.8"
        strokeLinecap="round"
        filter="url(#sgGlassBlur)"
      />

      {/* Lower-right bright glass caustic crescent */}
      <path
        d="M 134 218 C 174 212, 206 184, 217 146"
        fill="none"
        stroke="url(#sgCausticBottomRight)"
        strokeWidth="7.5"
        strokeLinecap="round"
        filter="url(#sgGlassBlur)"
      />
      <path
        d="M 144 215 C 176 208, 202 184, 213 152"
        fill="none"
        stroke="rgba(255, 255, 255, 0.82)"
        strokeWidth="2.2"
        strokeLinecap="round"
      />
    </svg>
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

  const isRewindStage =
    frame.cut !== "01" && frame.cut !== "09" && frame.ringScaleState !== "hidden";

  const showCenterHanja =
    frame.cut !== "01b" &&
    frame.cut !== "08_expand" &&
    frame.cut !== "09" &&
    (frame.cut === "01" ? frame.showOpeningTitle : true);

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

          {/* Monumental Translucent Year Numeral Backdrop behind Central Hanja (02-08) */}
          {isRewindStage && (
            <div
              className={`era-backdrop-year ${
                frame.yearLabel ? "is-visible" : ""
              }`}
              aria-hidden="true"
            >
              <span className="era-backdrop-num">{frame.yearLabel ?? ""}</span>
            </div>
          )}

          {/* Right-Anchored Large Transparent Glass Lens framed by Rakkojae Organic White Line */}
          {frame.ringScaleState !== "hidden" && (
            <div
              className={`mirror-portal-anchor ${
                frame.cut === "01" ? "is-opening" : "is-right-mirror"
              }`}
            >
              <div
                className={`mirror-ring-frame mirror-state--${frame.ringScaleState}`}
                style={ringProgressStyle}
              >
                {/* Translucent organic white contour inspired by Rakkojae (no ticks/cogs) */}
                <RakkojaeOrganicRingSvg isMirror={frame.cut !== "01"} />

                {/* Transparent convex glass lens revealing Seoul -> Gyeongseong inside */}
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
              </div>

              {/* 01 Opening Hanja directly below organic white glass circle */}
              {frame.cut === "01" && (
                <div
                  className={`opening-emblem-caption ${
                    frame.showOpeningTitle ? "is-visible" : ""
                  }`}
                >
                  <h1 className="brush-hanja brush-hanja--opening" aria-label="시대경">
                    時代鏡
                  </h1>
                  <p className="opening-en-sub">Sidaegyeong Seoul</p>
                  <p className="opening-ko-sub">백 년 전 서울로</p>
                </div>
              )}
            </div>
          )}

          {/* Central Foreground Brush Calligraphy 時代鏡 + Clean Numeral Transition (02-08) */}
          {isRewindStage && (
            <section
              className={`center-calligraphy-stage ${
                showCenterHanja ? "is-visible" : ""
              }`}
              aria-label={
                frame.yearLabel
                  ? `시대경 ${frame.yearLabel}${frame.yearSuffix ?? ""} ${frame.cityLabel ?? ""}`
                  : "시대경 시간 역행"
              }
            >
              <h1 className="brush-hanja brush-hanja--center" aria-label="시대경">
                時代鏡
              </h1>

              <div
                className={`rewind-era-readout ${
                  frame.yearLabel ? "is-visible" : ""
                }`}
                aria-live="off"
                aria-hidden={!frame.yearLabel}
              >
                <span className="rewind-year-num">
                  {frame.yearLabel ?? ""}
                  {frame.yearSuffix && (
                    <span className="rewind-year-suffix">{frame.yearSuffix}</span>
                  )}
                </span>
                {frame.cityLabel && (
                  <>
                    <span className="rewind-era-sep" aria-hidden="true">
                      /
                    </span>
                    <span className="rewind-city-label">{frame.cityLabel}</span>
                  </>
                )}
              </div>
            </section>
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
