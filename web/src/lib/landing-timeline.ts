/**
 * Pure timeline calculation and session state machine for the
 * Sidaegyeong landing-to-Jongno flow (cuts 01 -> 01b -> 02..08 -> 09 -> 10 -> 11).
 */

import type { WorldRenderMode } from "./world-bridge.ts";

export const CROSSFADE_SEC = 0.32;
export const RESIDENT_MIN_VISIBLE_MS = 2_000;
export const OPENING_HOLD_SEC = 3.5;
export const STORY_END_SEC = 11.55;
export const REDUCED_MOTION_STORY_END_SEC = 5.2;

export type StoryCutId =
  | "01"
  | "01b"
  | "02"
  | "03"
  | "04"
  | "05"
  | "06"
  | "07"
  | "08"
  | "08_expand"
  | "09";

export type TimelinePhotoKey =
  | "2026"
  | "2008"
  | "1998"
  | "1984"
  | "1952"
  | "1926";

export interface StoryFrameView {
  cut: StoryCutId;
  /** Outer background photo key (always 2026 during 01-08, 1926 in 09). */
  outerPhoto: "2026" | "1926";
  /** Primary inner mirror photo key. */
  innerPhoto: TimelinePhotoKey;
  /** Optional outgoing photo key during 0.32s crossfade (or 07 blend). */
  prevInnerPhoto: TimelinePhotoKey | null;
  /** Crossfade progress [0, 1] when blending prevInnerPhoto -> innerPhoto. */
  crossfadeProgress: number;
  /** 0 = small 01 ring, 1 = expanded 02-08 mirror, >1 = expanding past viewport (08_expand). */
  ringScaleState: "small" | "expanding_to_mirror" | "mirror" | "expanding_out" | "hidden";
  /** Smooth 0..1 progress for ring transitions (`01b` and `08_expand`). */
  ringTransitionProgress: number;
  /** Counter-clockwise rotation angle in degrees for the 60-tick ring (-6 deg per notch). */
  tickRotationDeg: number;
  /** Counter-clockwise orbital angle in degrees for the 6-era radial dial (0 -> -300 deg). */
  dialAngleDeg: number;
  /** Whether the radial time dial & 60-tick ring are visible. */
  showTicks: boolean;
  /** Whether central 01 Hanja title & subtitle are visible. */
  showOpeningTitle: boolean;
  /** Whether top-right "서울에서 경성으로" is shown. */
  showTopRightLabel: boolean;
  /** Single external year text node (hidden during transitions / 01 / 01b / 07 / 08_expand). */
  yearLabel: string | null;
  /** Optional suffix ("년경") rendered in serif next to 1926. */
  yearSuffix: string | null;
  /** City label beneath year ("서울" or "경성"). */
  cityLabel: string | null;
  /** Whether resident message (09) is visible. */
  showResidentMessage: boolean;
}

function clamp01(n: number): number {
  if (n <= 0) return 0;
  if (n >= 1) return 1;
  return n;
}

function easeInOutCubic(t: number): number {
  const x = clamp01(t);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

/**
 * Computes deterministic visual state for the story elapsed time (in seconds).
 * Supports both full motion and `prefers-reduced-motion` static-cut progression.
 */
export function computeStoryFrame(
  elapsedSec: number,
  reducedMotion: boolean,
): StoryFrameView {
  const t = Math.max(0, elapsedSec);

  if (reducedMotion) {
    if (t < OPENING_HOLD_SEC) {
      return {
        cut: "01",
        outerPhoto: "2026",
        innerPhoto: "2026",
        prevInnerPhoto: null,
        crossfadeProgress: 1,
        ringScaleState: "small",
        ringTransitionProgress: 0,
        tickRotationDeg: 0,
        dialAngleDeg: 0,
        showTicks: false,
        showOpeningTitle: true,
        showTopRightLabel: false,
        yearLabel: null,
        yearSuffix: null,
        cityLabel: null,
        showResidentMessage: false,
      };
    }
    if (t < REDUCED_MOTION_STORY_END_SEC) {
      return {
        cut: "08",
        outerPhoto: "2026",
        innerPhoto: "1926",
        prevInnerPhoto: null,
        crossfadeProgress: 1,
        ringScaleState: "mirror",
        ringTransitionProgress: 1,
        tickRotationDeg: 0,
        dialAngleDeg: -300,
        showTicks: true,
        showOpeningTitle: false,
        showTopRightLabel: true,
        yearLabel: "1926",
        yearSuffix: "년경",
        cityLabel: "경성",
        showResidentMessage: false,
      };
    }
    return {
      cut: "09",
      outerPhoto: "1926",
      innerPhoto: "1926",
      prevInnerPhoto: null,
      crossfadeProgress: 1,
      ringScaleState: "hidden",
      ringTransitionProgress: 1,
      tickRotationDeg: 0,
      dialAngleDeg: -300,
      showTicks: false,
      showOpeningTitle: false,
      showTopRightLabel: true,
      yearLabel: null,
      yearSuffix: null,
      cityLabel: null,
      showResidentMessage: true,
    };
  }

  // 01: 0.00 - 3.50s (3.5s serene opening pause: centered Rakkojae white lens + 時代鏡)
  if (t < OPENING_HOLD_SEC) {
    return {
      cut: "01",
      outerPhoto: "2026",
      innerPhoto: "2026",
      prevInnerPhoto: null,
      crossfadeProgress: 1,
      ringScaleState: "small",
      ringTransitionProgress: 0,
      tickRotationDeg: 0,
      dialAngleDeg: 0,
      showTicks: false,
      showOpeningTitle: t < 3.32,
      showTopRightLabel: false,
      yearLabel: null,
      yearSuffix: null,
      cityLabel: null,
      showResidentMessage: false,
    };
  }

  // 01b: 3.50 - 3.90s (clear opening Hanja first, expand centered circle cleanly)
  if (t < 3.9) {
    const p = easeInOutCubic((t - OPENING_HOLD_SEC) / 0.4);
    return {
      cut: "01b",
      outerPhoto: "2026",
      innerPhoto: "2026",
      prevInnerPhoto: null,
      crossfadeProgress: 1,
      ringScaleState: "expanding_to_mirror",
      ringTransitionProgress: p,
      tickRotationDeg: 0,
      dialAngleDeg: 0,
      showTicks: false,
      showOpeningTitle: false,
      showTopRightLabel: p > 0.55,
      yearLabel: null,
      yearSuffix: null,
      cityLabel: null,
      showResidentMessage: false,
    };
  }

  // 02: 3.90 - 4.70s (2026 / 서울 at 12 o'clock)
  if (t < 4.7) {
    const hideBeforeNext = t >= 4.62;
    return {
      cut: "02",
      outerPhoto: "2026",
      innerPhoto: "2026",
      prevInnerPhoto: null,
      crossfadeProgress: 1,
      ringScaleState: "mirror",
      ringTransitionProgress: 1,
      tickRotationDeg: 0,
      dialAngleDeg: 0,
      showTicks: true,
      showOpeningTitle: false,
      showTopRightLabel: true,
      yearLabel: hideBeforeNext ? null : "2026",
      yearSuffix: null,
      cityLabel: hideBeforeNext ? null : "서울",
      showResidentMessage: false,
    };
  }

  // 03: 4.70 - 6.00s (2008 / 서울 at 10 o'clock, 0.32s image crossfade)
  if (t < 6.0) {
    const fade = clamp01((t - 4.7) / CROSSFADE_SEC);
    const eased = easeInOutCubic(fade);
    const inFade = fade < 1;
    const hideBeforeNext = t >= 5.92;
    return {
      cut: "03",
      outerPhoto: "2026",
      innerPhoto: "2008",
      prevInnerPhoto: inFade ? "2026" : null,
      crossfadeProgress: fade,
      ringScaleState: "mirror",
      ringTransitionProgress: 1,
      tickRotationDeg: -6 * eased,
      dialAngleDeg: -60 * eased,
      showTicks: true,
      showOpeningTitle: false,
      showTopRightLabel: true,
      yearLabel: inFade || hideBeforeNext ? null : "2008",
      yearSuffix: null,
      cityLabel: inFade || hideBeforeNext ? null : "서울",
      showResidentMessage: false,
    };
  }

  // 04: 6.00 - 7.20s (1998 / 서울 at 8 o'clock)
  if (t < 7.2) {
    const fade = clamp01((t - 6.0) / CROSSFADE_SEC);
    const eased = easeInOutCubic(fade);
    const inFade = fade < 1;
    const hideBeforeNext = t >= 7.12;
    return {
      cut: "04",
      outerPhoto: "2026",
      innerPhoto: "1998",
      prevInnerPhoto: inFade ? "2008" : null,
      crossfadeProgress: fade,
      ringScaleState: "mirror",
      ringTransitionProgress: 1,
      tickRotationDeg: -6 - 6 * eased,
      dialAngleDeg: -60 - 60 * eased,
      showTicks: true,
      showOpeningTitle: false,
      showTopRightLabel: true,
      yearLabel: inFade || hideBeforeNext ? null : "1998",
      yearSuffix: null,
      cityLabel: inFade || hideBeforeNext ? null : "서울",
      showResidentMessage: false,
    };
  }

  // 05: 7.20 - 8.40s (1984 / 서울 at 6 o'clock)
  if (t < 8.4) {
    const fade = clamp01((t - 7.2) / CROSSFADE_SEC);
    const eased = easeInOutCubic(fade);
    const inFade = fade < 1;
    const hideBeforeNext = t >= 8.32;
    return {
      cut: "05",
      outerPhoto: "2026",
      innerPhoto: "1984",
      prevInnerPhoto: inFade ? "1998" : null,
      crossfadeProgress: fade,
      ringScaleState: "mirror",
      ringTransitionProgress: 1,
      tickRotationDeg: -12 - 6 * eased,
      dialAngleDeg: -120 - 60 * eased,
      showTicks: true,
      showOpeningTitle: false,
      showTopRightLabel: true,
      yearLabel: inFade || hideBeforeNext ? null : "1984",
      yearSuffix: null,
      cityLabel: inFade || hideBeforeNext ? null : "서울",
      showResidentMessage: false,
    };
  }

  // 06: 8.40 - 9.60s (1952 / 서울 at 4 o'clock)
  if (t < 9.6) {
    const fade = clamp01((t - 8.4) / CROSSFADE_SEC);
    const eased = easeInOutCubic(fade);
    const inFade = fade < 1;
    const hideBeforeNext = t >= 9.52;
    return {
      cut: "06",
      outerPhoto: "2026",
      innerPhoto: "1952",
      prevInnerPhoto: inFade ? "1984" : null,
      crossfadeProgress: fade,
      ringScaleState: "mirror",
      ringTransitionProgress: 1,
      tickRotationDeg: -18 - 6 * eased,
      dialAngleDeg: -180 - 60 * eased,
      showTicks: true,
      showOpeningTitle: false,
      showTopRightLabel: true,
      yearLabel: inFade || hideBeforeNext ? null : "1952",
      yearSuffix: null,
      cityLabel: inFade || hideBeforeNext ? null : "서울",
      showResidentMessage: false,
    };
  }

  // 07: 9.60 - 10.05s (1952 -> monochrome 1926 blend; year & city blank)
  if (t < 10.05) {
    const fade = clamp01((t - 9.6) / 0.45);
    const eased = easeInOutCubic(fade);
    return {
      cut: "07",
      outerPhoto: "2026",
      innerPhoto: "1926",
      prevInnerPhoto: "1952",
      crossfadeProgress: fade,
      ringScaleState: "mirror",
      ringTransitionProgress: 1,
      tickRotationDeg: -24 - 6 * eased,
      dialAngleDeg: -240 - 60 * eased,
      showTicks: true,
      showOpeningTitle: false,
      showTopRightLabel: true,
      yearLabel: null,
      yearSuffix: null,
      cityLabel: null,
      showResidentMessage: false,
    };
  }

  // 08: 10.05 - 11.20s (1926년경 / 경성 at 2 o'clock)
  if (t < 11.2) {
    return {
      cut: "08",
      outerPhoto: "2026",
      innerPhoto: "1926",
      prevInnerPhoto: null,
      crossfadeProgress: 1,
      ringScaleState: "mirror",
      ringTransitionProgress: 1,
      tickRotationDeg: -30,
      dialAngleDeg: -300,
      showTicks: true,
      showOpeningTitle: false,
      showTopRightLabel: true,
      yearLabel: "1926",
      yearSuffix: "년경",
      cityLabel: "경성",
      showResidentMessage: false,
    };
  }

  // 08_expand: 11.20 - 11.55s (clear dial & text first, expand empty circle past viewport)
  if (t < STORY_END_SEC) {
    const p = easeInOutCubic((t - 11.2) / (STORY_END_SEC - 11.2));
    return {
      cut: "08_expand",
      outerPhoto: "2026",
      innerPhoto: "1926",
      prevInnerPhoto: null,
      crossfadeProgress: 1,
      ringScaleState: "expanding_out",
      ringTransitionProgress: p,
      tickRotationDeg: -30,
      dialAngleDeg: -300,
      showTicks: false,
      showOpeningTitle: false,
      showTopRightLabel: true,
      yearLabel: null,
      yearSuffix: null,
      cityLabel: null,
      showResidentMessage: false,
    };
  }

  // 09: 11.55s+ (monochrome full panorama + resident message)
  return {
    cut: "09",
    outerPhoto: "1926",
    innerPhoto: "1926",
    prevInnerPhoto: null,
    crossfadeProgress: 1,
    ringScaleState: "hidden",
    ringTransitionProgress: 1,
    tickRotationDeg: -30,
    dialAngleDeg: -300,
    showTicks: false,
    showOpeningTitle: false,
    showTopRightLabel: true,
    yearLabel: null,
    yearSuffix: null,
    cityLabel: null,
    showResidentMessage: true,
  };
}

export type SessionPhase = "story" | "resident" | "world" | "after_walk";

export interface AttemptTelemetry {
  attemptId: string;
  startedAt: number;
  residentEnteredAt: number | null;
  residentShownAt: number | null;
  firstFrameAt: number | null;
  enteredAt: number | null;
  firstControlAt: number | null;
  completedAt: number | null;
  renderLostCount: number;
  rejectedSignalCount: number;
  errorDetail: string | null;
}

export interface LandingSessionState {
  phase: SessionPhase;
  attemptSeq: number;
  attemptId: string;
  isTabVisible: boolean;
  residentVisibleMs: number;
  residentShown: boolean;
  firstFrameValid: boolean;
  worldMode: WorldRenderMode | null;
  worldStatus: "preparing" | "ready" | "error" | "render_lost";
  worldError: string | null;
  entered: boolean;
  entryCount: number;
  retryInFlight: boolean;
  completionConsumed: boolean;
  awaitingReleaseAfterComplete: boolean;
  /** Keys/pointers held down before world entry; ignored until released. */
  heldInputsBeforeEntry: string[];
  telemetry: AttemptTelemetry[];
}

export type LandingSessionAction =
  | { type: "STORY_REACHED_RESIDENT"; now: number }
  | { type: "TICK_RESIDENT_VISIBLE"; deltaMs: number; now: number }
  | { type: "SET_TAB_VISIBLE"; visible: boolean }
  | {
      type: "WORLD_FIRST_FRAME";
      attemptId: string;
      mode: WorldRenderMode;
      now: number;
    }
  | {
      type: "WORLD_RENDER_LOST";
      attemptId: string;
      reason: string;
      now: number;
    }
  | { type: "WORLD_ERROR"; attemptId: string; detail: string; now: number }
  | { type: "WORLD_TIMEOUT"; attemptId: string; now: number }
  | { type: "RETRY_WORLD"; newAttemptId: string; now: number }
  | { type: "RETRY_FRAME_MOUNTED"; attemptId: string }
  | { type: "SIGNAL_REJECTED" }
  | { type: "INPUT_DOWN_BEFORE_ENTRY"; inputId: string }
  | { type: "INPUT_UP"; inputId: string }
  | { type: "WORLD_FIRST_CONTROL"; now: number }
  | {
      type: "COMPLETE_WALK";
      inputId: string;
      freshInput: boolean;
      isRepeat: boolean;
      now: number;
    }
  | { type: "AFTER_WALK_INPUT_RELEASED" }
  | { type: "RETURN_TO_JONGNO"; newAttemptId?: string; now: number };

function updateCurrentTelemetry(
  list: AttemptTelemetry[],
  attemptId: string,
  updater: (t: AttemptTelemetry) => AttemptTelemetry,
): AttemptTelemetry[] {
  return list.map((item) =>
    item.attemptId === attemptId ? updater(item) : item,
  );
}

export function createInitialLandingState(
  attemptId: string,
  now = 0,
): LandingSessionState {
  return {
    phase: "story",
    attemptSeq: 1,
    attemptId,
    isTabVisible: true,
    residentVisibleMs: 0,
    residentShown: false,
    firstFrameValid: false,
    worldMode: null,
    worldStatus: "preparing",
    worldError: null,
    entered: false,
    entryCount: 0,
    retryInFlight: false,
    completionConsumed: false,
    awaitingReleaseAfterComplete: false,
    heldInputsBeforeEntry: [],
    telemetry: [
      {
        attemptId,
        startedAt: now,
        residentEnteredAt: null,
        residentShownAt: null,
        firstFrameAt: null,
        enteredAt: null,
        firstControlAt: null,
        completedAt: null,
        renderLostCount: 0,
        rejectedSignalCount: 0,
        errorDetail: null,
      },
    ],
  };
}

function maybeEnterWorld(
  state: LandingSessionState,
  now: number,
): LandingSessionState {
  if (
    state.entered ||
    !state.residentShown ||
    !state.firstFrameValid ||
    state.worldStatus !== "ready"
  ) {
    return state;
  }

  return {
    ...state,
    // Set `entered` first and uncover once.
    entered: true,
    entryCount: state.entryCount + 1,
    phase: "world",
    retryInFlight: false,
    telemetry: updateCurrentTelemetry(state.telemetry, state.attemptId, (t) => ({
      ...t,
      enteredAt: t.enteredAt ?? now,
    })),
  };
}

export function reduceLandingSession(
  state: LandingSessionState,
  action: LandingSessionAction,
): LandingSessionState {
  switch (action.type) {
    case "SET_TAB_VISIBLE":
      return { ...state, isTabVisible: action.visible };

    case "STORY_REACHED_RESIDENT": {
      if (state.phase !== "story") return state;
      return {
        ...state,
        phase: "resident",
        telemetry: updateCurrentTelemetry(
          state.telemetry,
          state.attemptId,
          (t) => ({
            ...t,
            residentEnteredAt: t.residentEnteredAt ?? action.now,
          }),
        ),
      };
    }

    case "TICK_RESIDENT_VISIBLE": {
      if (
        state.phase !== "resident" ||
        !state.isTabVisible ||
        action.deltaMs <= 0
      ) {
        return state;
      }
      const nextMs = state.residentVisibleMs + action.deltaMs;
      const reached = state.residentShown || nextMs >= RESIDENT_MIN_VISIBLE_MS;
      const nextState: LandingSessionState = {
        ...state,
        residentVisibleMs: nextMs,
        residentShown: reached,
        telemetry:
          reached && !state.residentShown
            ? updateCurrentTelemetry(state.telemetry, state.attemptId, (t) => ({
                ...t,
                residentShownAt: t.residentShownAt ?? action.now,
              }))
            : state.telemetry,
      };
      return maybeEnterWorld(nextState, action.now);
    }

    case "WORLD_FIRST_FRAME": {
      if (action.attemptId !== state.attemptId) {
        return {
          ...state,
          telemetry: updateCurrentTelemetry(
            state.telemetry,
            state.attemptId,
            (t) => ({ ...t, rejectedSignalCount: t.rejectedSignalCount + 1 }),
          ),
        };
      }
      // Once already entered, ignore duplicate firstFrame signals
      if (state.entered && state.worldStatus === "ready") {
        return state;
      }
      if (state.worldStatus === "error") {
        // Failed attempt is invalidated; ignore late success
        return {
          ...state,
          telemetry: updateCurrentTelemetry(
            state.telemetry,
            state.attemptId,
            (t) => ({ ...t, rejectedSignalCount: t.rejectedSignalCount + 1 }),
          ),
        };
      }
      const nextState: LandingSessionState = {
        ...state,
        firstFrameValid: true,
        worldMode: action.mode,
        worldStatus: "ready",
        worldError: null,
        retryInFlight: false,
        telemetry: updateCurrentTelemetry(
          state.telemetry,
          state.attemptId,
          (t) => ({
            ...t,
            firstFrameAt: t.firstFrameAt ?? action.now,
          }),
        ),
      };
      return maybeEnterWorld(nextState, action.now);
    }

    case "WORLD_RENDER_LOST": {
      if (action.attemptId !== state.attemptId) return state;
      return {
        ...state,
        firstFrameValid: false,
        worldStatus: "render_lost",
        telemetry: updateCurrentTelemetry(
          state.telemetry,
          state.attemptId,
          (t) => ({ ...t, renderLostCount: t.renderLostCount + 1 }),
        ),
      };
    }

    case "WORLD_ERROR": {
      if (action.attemptId !== state.attemptId) return state;
      if (state.entered) return state;
      return {
        ...state,
        firstFrameValid: false,
        worldStatus: "error",
        worldError: action.detail,
        retryInFlight: false,
        telemetry: updateCurrentTelemetry(
          state.telemetry,
          state.attemptId,
          (t) => ({ ...t, errorDetail: action.detail }),
        ),
      };
    }

    case "WORLD_TIMEOUT": {
      if (action.attemptId !== state.attemptId) return state;
      if (state.entered || state.firstFrameValid) return state;
      return {
        ...state,
        firstFrameValid: false,
        worldStatus: "error",
        worldError: "종로 월드 응답이 지연되어 불러오지 못했습니다.",
        retryInFlight: false,
        telemetry: updateCurrentTelemetry(
          state.telemetry,
          state.attemptId,
          (t) => ({ ...t, errorDetail: "timeout" }),
        ),
      };
    }

    case "RETRY_WORLD": {
      // Prevent duplicate rapid clicks; allow retry only from error/render_lost
      if (state.retryInFlight) return state;
      if (state.worldStatus !== "error" && state.worldStatus !== "render_lost") {
        return state;
      }
      const nextSeq = state.attemptSeq + 1;
      return {
        ...state,
        attemptSeq: nextSeq,
        attemptId: action.newAttemptId,
        firstFrameValid: false,
        worldMode: null,
        worldStatus: "preparing",
        worldError: null,
        retryInFlight: true,
        // Preserve already-viewed residentShown without replaying the intro story
        telemetry: [
          ...state.telemetry,
          {
            attemptId: action.newAttemptId,
            startedAt: action.now,
            residentEnteredAt: state.phase === "resident" ? action.now : null,
            residentShownAt: state.residentShown ? action.now : null,
            firstFrameAt: null,
            enteredAt: null,
            firstControlAt: null,
            completedAt: null,
            renderLostCount: 0,
            rejectedSignalCount: 0,
            errorDetail: null,
          },
        ],
      };
    }

    case "RETRY_FRAME_MOUNTED": {
      if (action.attemptId !== state.attemptId) return state;
      return { ...state, retryInFlight: false };
    }

    case "SIGNAL_REJECTED": {
      return {
        ...state,
        telemetry: updateCurrentTelemetry(
          state.telemetry,
          state.attemptId,
          (t) => ({ ...t, rejectedSignalCount: t.rejectedSignalCount + 1 }),
        ),
      };
    }

    case "INPUT_DOWN_BEFORE_ENTRY": {
      if (state.entered) return state;
      if (state.heldInputsBeforeEntry.includes(action.inputId)) return state;
      return {
        ...state,
        heldInputsBeforeEntry: [...state.heldInputsBeforeEntry, action.inputId],
      };
    }

    case "INPUT_UP": {
      if (!state.heldInputsBeforeEntry.includes(action.inputId)) return state;
      return {
        ...state,
        heldInputsBeforeEntry: state.heldInputsBeforeEntry.filter(
          (id) => id !== action.inputId,
        ),
      };
    }

    case "WORLD_FIRST_CONTROL": {
      if (!state.entered) return state;
      return {
        ...state,
        telemetry: updateCurrentTelemetry(
          state.telemetry,
          state.attemptId,
          (t) => ({
            ...t,
            firstControlAt: t.firstControlAt ?? action.now,
          }),
        ),
      };
    }

    case "COMPLETE_WALK": {
      if (
        state.phase !== "world" ||
        !state.entered ||
        state.completionConsumed ||
        !action.freshInput ||
        action.isRepeat ||
        state.heldInputsBeforeEntry.includes(action.inputId)
      ) {
        return state;
      }
      return {
        ...state,
        phase: "after_walk",
        completionConsumed: true,
        awaitingReleaseAfterComplete: true,
        telemetry: updateCurrentTelemetry(
          state.telemetry,
          state.attemptId,
          (t) => ({
            ...t,
            completedAt: t.completedAt ?? action.now,
          }),
        ),
      };
    }

    case "AFTER_WALK_INPUT_RELEASED": {
      if (!state.awaitingReleaseAfterComplete) return state;
      return { ...state, awaitingReleaseAfterComplete: false };
    }

    case "RETURN_TO_JONGNO": {
      if (state.phase !== "after_walk" || state.awaitingReleaseAfterComplete) {
        return state;
      }
      // If world is still alive and ready, resume immediately without replaying story.
      if (state.worldStatus === "ready" && state.firstFrameValid) {
        return {
          ...state,
          phase: "world",
          completionConsumed: false,
        };
      }
      // If world was lost/destroyed, stay in resident/loading gate with a new attempt until re-rendered (never replay story).
      if (action.newAttemptId) {
        const nextSeq = state.attemptSeq + 1;
        return {
          ...state,
          phase: "resident",
          entered: false,
          attemptSeq: nextSeq,
          attemptId: action.newAttemptId,
          firstFrameValid: false,
          worldStatus: "preparing",
          worldError: null,
          completionConsumed: false,
          telemetry: [
            ...state.telemetry,
            {
              attemptId: action.newAttemptId,
              startedAt: action.now,
              residentEnteredAt: action.now,
              residentShownAt: action.now,
              firstFrameAt: null,
              enteredAt: null,
              firstControlAt: null,
              completedAt: null,
              renderLostCount: 0,
              rejectedSignalCount: 0,
              errorDetail: null,
            },
          ],
        };
      }
      return {
        ...state,
        phase: "world",
        completionConsumed: false,
      };
    }
  }
}
