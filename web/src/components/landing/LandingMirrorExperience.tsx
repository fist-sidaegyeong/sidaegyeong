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

const TICK_INDICES = Array.from({ length: 60 }, (_, idx) => idx);

function ClockTickSvg({
  rotationDeg,
  visible,
}: {
  rotationDeg: number;
  visible: boolean;
}) {
  return (
    <svg
      className={`mirror-ticks-svg ${visible ? "is-visible" : ""}`}
      viewBox="0 0 200 200"
      aria-hidden="true"
    >
      <g
        style={{
          transform: `rotate(${rotationDeg}deg)`,
          transformOrigin: "100px 100px",
        }}
      >
        {TICK_INDICES.map((i) => {
          const isMajor = i % 5 === 0;
          const y1 = 4;
          const y2 = isMajor ? 12.5 : 8.5;
          return (
            <line
              key={i}
              x1="100"
              y1={y1}
              x2="100"
              y2={y2}
              stroke="rgba(255, 250, 240, 0.82)"
              strokeWidth={isMajor ? 1.25 : 0.75}
              strokeLinecap="round"
              transform={`rotate(${i * 6} 100 100)`}
            />
          );
        })}
      </g>
    </svg>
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

  // Compute mirror diameter scale smoothly across 01 -> 01b -> 02..08 -> 08_expand
  const mirrorClassName = [
    "mirror-ring-frame",
    `mirror-state--${frame.ringScaleState}`,
  ].join(" ");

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
          {/* Outer panorama background */}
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
            <div className="outer-vignette" />
          </div>

          {/* Persistent corner chrome: Korean 시대경 anchored top-left from 01 */}
          <header className="landing-corner-top">
            <span className="corner-brand-ko">시대경</span>
            <span
              className={`corner-route-ko ${
                frame.showTopRightLabel ? "is-visible" : ""
              }`}
              aria-hidden={!frame.showTopRightLabel}
            >
              서울에서 경성으로
            </span>
          </header>

          {/* Central Mirror Stage (01 -> 08_expand) */}
          {frame.ringScaleState !== "hidden" && (
            <section
              className={`mirror-stage ${
                frame.cut === "01" ? "is-opening" : "is-rewind"
              }`}
              aria-label={
                frame.cut === "01"
                  ? "시대경, 백 년 전 서울로"
                  : frame.yearLabel
                    ? `${frame.yearLabel}${frame.yearSuffix ?? ""} ${frame.cityLabel ?? ""}`
                    : "시간 역행 전환"
              }
            >
              <div className={mirrorClassName} style={ringProgressStyle}>
                {/* 60-tick counter-clockwise ring */}
                <ClockTickSvg
                  rotationDeg={frame.tickRotationDeg}
                  visible={frame.showTicks}
                />

                {/* Double white ring & 12 o'clock vermilion diamond */}
                <div className="mirror-double-ring" aria-hidden="true">
                  <span className="mirror-diamond" />
                </div>

                {/* Circular lens showing era photos with 0.32s image-only crossfade */}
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
                </div>
              </div>

              {/* 01 Opening Hanja title (Rakkojae proportion below ring) + Korean subtitle */}
              <div
                className={`opening-title-block ${
                  frame.showOpeningTitle ? "is-visible" : ""
                }`}
                aria-hidden={!frame.showOpeningTitle}
              >
                <h1 className="opening-hanja" aria-label="시대경">
                  時代鏡
                </h1>
                <p className="opening-subtitle">백 년 전 서울로</p>
              </div>

              {/* Single external year text node for 02-08 (never baked into image) */}
              <div
                className={`rewind-year-block ${
                  frame.yearLabel ? "is-visible" : ""
                }`}
                aria-live="off"
                aria-hidden={!frame.yearLabel}
              >
                <div className="rewind-year-row">
                  <span className="rewind-red-dot" aria-hidden="true" />
                  <span className="rewind-year-value">
                    {frame.yearLabel ?? ""}
                    {frame.yearSuffix && (
                      <span className="rewind-year-suffix">
                        {frame.yearSuffix}
                      </span>
                    )}
                  </span>
                </div>
                <p className="rewind-city-label">{frame.cityLabel ?? ""}</p>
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
                    className="resident-retry-btn"
                    onClick={handleRetryWorld}
                    disabled={session.retryInFlight}
                  >
                    다시 시도
                  </button>
                </div>
              )}
            </section>
          )}

          {/* Bottom-right Photo Credits button */}
          <footer className="landing-corner-bottom">
            <button
              type="button"
              className="corner-credits-btn"
              onClick={() => setCreditsOpen(true)}
            >
              사진 출처
            </button>
          </footer>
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
            <div className="outer-vignette" />
          </div>

          <header className="landing-corner-top">
            <span className="corner-brand-ko">종로</span>
            <span className="corner-route-ko is-visible">
              1926년 경성 산책
            </span>
          </header>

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
              className="after-walk-return-btn"
              disabled={session.awaitingReleaseAfterComplete}
              onClick={handleReturnToJongno}
            >
              종로로 돌아가기
            </button>
          </div>

          <footer className="landing-corner-bottom">
            <button
              type="button"
              className="corner-credits-btn"
              onClick={() => setCreditsOpen(true)}
            >
              사진 출처
            </button>
          </footer>
        </section>
      )}

      <CreditsModal open={creditsOpen} onClose={() => setCreditsOpen(false)} />
    </div>
  );
}
