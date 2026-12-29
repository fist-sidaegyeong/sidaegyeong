/**
 * Pure timeline calculation and session state machine for the
 * Sidaegyeong landing-to-Jongno flow (cuts 01 -> 01b -> 02..08 -> 09 -> 10 -> 11).
 */

import type { WorldRenderMode } from "./world-bridge.ts";

export const CROSSFADE_SEC = 0.48;
/**
 * Accelerating era-rewind leap durations (2026->2008, 2008->1998, 1998->1984, 1984->1952, 1952->1926).
 * Each subsequent leap speeds up toward 1926 Gyeongseong.
 */
export const ERA_LEAP_DURATIONS_SEC = [1.45, 1.15, 0.85, 0.6, 0.45] as const;
export const RESIDENT_MIN_VISIBLE_MS = 2_900;
export const CIRCLE_DRAW_START_SEC = 0.3;
export const CIRCLE_DRAW_DURATION_SEC = 1.8;
export const HANJA_DRAW_START_SEC = 0.8;
export const HANJA_DRAW_DURATION_SEC = 1.8;
export const OPENING_PAUSE_AFTER_DRAW_SEC = 0.7;
export const OPENING_HOLD_SEC =
  HANJA_DRAW_START_SEC + HANJA_DRAW_DURATION_SEC + OPENING_PAUSE_AFTER_DRAW_SEC; // 3.3s
export const ZOOM_TO_MIRROR_DURATION_SEC = 1.0;

/**
 * Accelerating era rewind pacing (cuts 02 -> 07): starts deliberate in 2026
 * and progressively speeds up as time rushes back toward 1926.
 */
export const ERA_STEP_DURATIONS_SEC = {
  cut02_2026: 1.65,
  cut03_2008: 1.45,
  cut04_1998: 1.15,
  cut05_1984: 0.85,
  cut06_1952: 0.6,
  cut07_1926Blend: 0.45,
  cut08_1926Hold: 1.05,
} as const;

export const ERA_CUT_END_SEC = {
  cut01b: 4.3,
  cut02: 5.95, // 4.30 + 1.65
  cut03: 7.4, // 5.95 + 1.45
  cut04: 8.55, // 7.40 + 1.15
  cut05: 9.4, // 8.55 + 0.85
  cut06: 10.0, // 9.40 + 0.60
  cut07: 10.45, // 10.00 + 0.45
  cut08: 11.5, // 10.45 + 1.05
} as const;

export const ZOOM_IN_DURATION_SEC = 1.8;
export const STORY_END_SEC = ERA_CUT_END_SEC.cut08 + ZOOM_IN_DURATION_SEC; // 13.3s
export const REDUCED_MOTION_STORY_END_SEC = 5.2;

export const EXIT_FADE_IN_SEC = 0.42;
export const EXIT_PULL_OUT_START_SEC = 0.28;
export const EXIT_PULL_OUT_DURATION_SEC = 1.62;
export const EXIT_ERAS_START_SEC =
  EXIT_PULL_OUT_START_SEC + EXIT_PULL_OUT_DURATION_SEC; // 1.90s
export const EXIT_ERA_STEP_SEC = 0.42;
export const EXIT_SETTLE_START_SEC = EXIT_ERAS_START_SEC + EXIT_ERA_STEP_SEC * 5; // 4.00s
export const EXIT_SETTLE_DURATION_SEC = 1.0;
export const EXIT_END_SEC = EXIT_SETTLE_START_SEC + EXIT_SETTLE_DURATION_SEC; // 5.00s
export const REDUCED_MOTION_EXIT_END_SEC = 0.45;

export interface ExitFrameView extends StoryFrameView {
  /** Smooth 0..1 curtain fade-in over the live 3D Jongno world at the start of exit. */
  curtainOpacity: number;
}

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
  /** Counter-clockwise orbital angle in degrees (legacy compat, 0 -> -300 deg). */
  dialAngleDeg: number;
  /** Continuous era position [0..5] across 2026(0), 2008(1), 1998(2), 1984(3), 1952(4), 1926(5). */
  eraFloatIndex: number;
  /** Normalized rewind progress [0..1] across the 6 eras. */
  eraProgress: number;
  /** Progress [0..1] within the current era hold for continuous Ken Burns lens drift. */
  eraLocalProgress: number;
  /** 0..1 optical pulse peaking mid-transition for focus-pull and lens glint. */
  transitionPulse: number;
  /** Continuous [0..1] story progress for slow outer-panorama camera push. */
  outerProgress: number;
  /** 0..1 brush draw-in progress for the pure-white Rakkojae organic circle (0.6s -> 3.6s). */
  circleDrawProgress: number;
  /** 0..1 brush draw-in progress for `時代鏡` calligraphy (1.6s -> 4.6s, 1s after circle). */
  hanjaDrawProgress: number;
  /** Smooth 0..1 opacity for the opening `時代鏡` block (fades out gently as slow zoom-in begins). */
  openingTitleOpacity: number;
  /** Whether the documentary kinetic era HUD & timeline rail are visible (02..08). */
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

function easeOutQuart(t: number): number {
  const x = clamp01(t);
  return 1 - Math.pow(1 - x, 4);
}

function pulseBell(fade01: number): number {
  const x = clamp01(fade01);
  return Math.sin(x * Math.PI);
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
  const outerProgress = clamp01(t / STORY_END_SEC);

  if (reducedMotion) {
    if (t < 3.5) {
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
        eraFloatIndex: 0,
        eraProgress: 0,
        eraLocalProgress: 0,
        transitionPulse: 0,
        outerProgress: 0,
        circleDrawProgress: 1,
        hanjaDrawProgress: 1,
        openingTitleOpacity: 1,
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
        eraFloatIndex: 5,
        eraProgress: 1,
        eraLocalProgress: 0,
        transitionPulse: 0,
        outerProgress: 0,
        circleDrawProgress: 1,
        hanjaDrawProgress: 1,
        openingTitleOpacity: 0,
        showTicks: true,
        showOpeningTitle: false,
        showTopRightLabel: false,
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
      eraFloatIndex: 5,
      eraProgress: 1,
      eraLocalProgress: 0,
      transitionPulse: 0,
      outerProgress: 1,
      circleDrawProgress: 1,
      hanjaDrawProgress: 1,
      openingTitleOpacity: 0,
      showTicks: false,
      showOpeningTitle: false,
      showTopRightLabel: false,
      yearLabel: null,
      yearSuffix: null,
      cityLabel: null,
      showResidentMessage: true,
    };
  }

  // 01: 0.00 - 5.60s
  // - 0.00 - 0.60s: pure 2026 Seoul + top-left SIDAEGYEONG/시대경 only
  // - 0.60 - 3.60s: Rakkojae white organic circle draws over 3.0s
  // - 1.60 - 4.60s: `時代鏡` calligraphy draws in parallel over 3.0s (1.0s delayed)
  // - 4.60 - 5.60s: 1.0s serene completed pause before slow zoom-in
  if (t < OPENING_HOLD_SEC) {
    const circleRaw = clamp01(
      (t - CIRCLE_DRAW_START_SEC) / CIRCLE_DRAW_DURATION_SEC,
    );
    const hanjaRaw = clamp01(
      (t - HANJA_DRAW_START_SEC) / HANJA_DRAW_DURATION_SEC,
    );
    const circleDrawProgress = easeInOutCubic(circleRaw);
    const hanjaDrawProgress = easeInOutCubic(hanjaRaw);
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
      eraFloatIndex: 0,
      eraProgress: 0,
      eraLocalProgress: clamp01(t / OPENING_HOLD_SEC),
      transitionPulse: 0,
      outerProgress,
      circleDrawProgress,
      hanjaDrawProgress,
      openingTitleOpacity: hanjaRaw > 0 ? 1 : 0,
      showTicks: false,
      showOpeningTitle: t >= HANJA_DRAW_START_SEC,
      showTopRightLabel: false,
      yearLabel: null,
      yearSuffix: null,
      cityLabel: null,
      showResidentMessage: false,
    };
  }

  // 01b: 3.30 - 4.30s (1.00s smooth zoom-in while `時代鏡` gently fades away)
  if (t < 4.3) {
    const raw = clamp01((t - OPENING_HOLD_SEC) / ZOOM_TO_MIRROR_DURATION_SEC);
    const p = easeInOutCubic(raw);
    const fadeOutTitle = 1 - clamp01((t - OPENING_HOLD_SEC) / 0.45);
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
      eraFloatIndex: 0,
      eraProgress: 0,
      eraLocalProgress: p,
      transitionPulse: pulseBell(raw) * 0.35,
      outerProgress,
      circleDrawProgress: 1,
      hanjaDrawProgress: 1,
      openingTitleOpacity: fadeOutTitle,
      showTicks: false,
      showOpeningTitle: false,
      showTopRightLabel: false,
      yearLabel: null,
      yearSuffix: null,
      cityLabel: null,
      showResidentMessage: false,
    };
  }

  // 02: 4.30 - 5.95s (2026 / 서울, 1.65s — deliberate opening pace)
  if (t < ERA_CUT_END_SEC.cut02) {
    const dur = ERA_STEP_DURATIONS_SEC.cut02_2026;
    const local = clamp01((t - ERA_CUT_END_SEC.cut01b) / dur);
    const hideBeforeNext = t >= ERA_CUT_END_SEC.cut02 - 0.08;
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
      eraFloatIndex: 0,
      eraProgress: 0,
      eraLocalProgress: local,
      transitionPulse: 0,
      outerProgress,
      circleDrawProgress: 1,
      hanjaDrawProgress: 1,
      openingTitleOpacity: 0,
      showTicks: true,
      showOpeningTitle: false,
      showTopRightLabel: false,
      yearLabel: hideBeforeNext ? null : "2026",
      yearSuffix: null,
      cityLabel: hideBeforeNext ? null : "서울",
      showResidentMessage: false,
    };
  }

  // 03: 5.95 - 7.40s (2008 / 서울, 1.45s, 0.50s crossfade)
  if (t < ERA_CUT_END_SEC.cut03) {
    const start = ERA_CUT_END_SEC.cut02;
    const dur = ERA_STEP_DURATIONS_SEC.cut03_2008;
    const fadeSec = 0.5;
    const fade = clamp01((t - start) / fadeSec);
    const eased = easeOutQuart(fade);
    const inFade = fade < 1;
    const hideBeforeNext = t >= ERA_CUT_END_SEC.cut03 - 0.08;
    const eraFloat = eased;
    return {
      cut: "03",
      outerPhoto: "2026",
      innerPhoto: "2008",
      prevInnerPhoto: inFade ? "2026" : null,
      crossfadeProgress: eased,
      ringScaleState: "mirror",
      ringTransitionProgress: 1,
      tickRotationDeg: -6 * eased,
      dialAngleDeg: -60 * eased,
      eraFloatIndex: eraFloat,
      eraProgress: eraFloat / 5,
      eraLocalProgress: clamp01((t - start) / dur),
      transitionPulse: inFade ? pulseBell(fade) : 0,
      outerProgress,
      circleDrawProgress: 1,
      hanjaDrawProgress: 1,
      openingTitleOpacity: 0,
      showTicks: true,
      showOpeningTitle: false,
      showTopRightLabel: false,
      yearLabel: inFade || hideBeforeNext ? null : "2008",
      yearSuffix: null,
      cityLabel: inFade || hideBeforeNext ? null : "서울",
      showResidentMessage: false,
    };
  }

  // 04: 7.40 - 8.55s (1998 / 서울, 1.15s — picking up speed, 0.40s crossfade)
  if (t < ERA_CUT_END_SEC.cut04) {
    const start = ERA_CUT_END_SEC.cut03;
    const dur = ERA_STEP_DURATIONS_SEC.cut04_1998;
    const fadeSec = 0.4;
    const fade = clamp01((t - start) / fadeSec);
    const eased = easeOutQuart(fade);
    const inFade = fade < 1;
    const hideBeforeNext = t >= ERA_CUT_END_SEC.cut04 - 0.06;
    const eraFloat = 1 + eased;
    return {
      cut: "04",
      outerPhoto: "2026",
      innerPhoto: "1998",
      prevInnerPhoto: inFade ? "2008" : null,
      crossfadeProgress: eased,
      ringScaleState: "mirror",
      ringTransitionProgress: 1,
      tickRotationDeg: -6 - 6 * eased,
      dialAngleDeg: -60 - 60 * eased,
      eraFloatIndex: eraFloat,
      eraProgress: eraFloat / 5,
      eraLocalProgress: clamp01((t - start) / dur),
      transitionPulse: inFade ? pulseBell(fade) : 0,
      outerProgress,
      circleDrawProgress: 1,
      hanjaDrawProgress: 1,
      openingTitleOpacity: 0,
      showTicks: true,
      showOpeningTitle: false,
      showTopRightLabel: false,
      yearLabel: inFade || hideBeforeNext ? null : "1998",
      yearSuffix: null,
      cityLabel: inFade || hideBeforeNext ? null : "서울",
      showResidentMessage: false,
    };
  }

  // 05: 8.55 - 9.40s (1984 / 서울, 0.85s — faster, 0.32s crossfade)
  if (t < ERA_CUT_END_SEC.cut05) {
    const start = ERA_CUT_END_SEC.cut04;
    const dur = ERA_STEP_DURATIONS_SEC.cut05_1984;
    const fadeSec = 0.32;
    const fade = clamp01((t - start) / fadeSec);
    const eased = easeOutQuart(fade);
    const inFade = fade < 1;
    const hideBeforeNext = t >= ERA_CUT_END_SEC.cut05 - 0.05;
    const eraFloat = 2 + eased;
    return {
      cut: "05",
      outerPhoto: "2026",
      innerPhoto: "1984",
      prevInnerPhoto: inFade ? "1998" : null,
      crossfadeProgress: eased,
      ringScaleState: "mirror",
      ringTransitionProgress: 1,
      tickRotationDeg: -12 - 6 * eased,
      dialAngleDeg: -120 - 60 * eased,
      eraFloatIndex: eraFloat,
      eraProgress: eraFloat / 5,
      eraLocalProgress: clamp01((t - start) / dur),
      transitionPulse: inFade ? pulseBell(fade) : 0,
      outerProgress,
      circleDrawProgress: 1,
      hanjaDrawProgress: 1,
      openingTitleOpacity: 0,
      showTicks: true,
      showOpeningTitle: false,
      showTopRightLabel: false,
      yearLabel: inFade || hideBeforeNext ? null : "1984",
      yearSuffix: null,
      cityLabel: inFade || hideBeforeNext ? null : "서울",
      showResidentMessage: false,
    };
  }

  // 06: 9.40 - 10.00s (1952 / 서울, 0.60s — rapid rewind, 0.24s crossfade)
  if (t < ERA_CUT_END_SEC.cut06) {
    const start = ERA_CUT_END_SEC.cut05;
    const dur = ERA_STEP_DURATIONS_SEC.cut06_1952;
    const fadeSec = 0.24;
    const fade = clamp01((t - start) / fadeSec);
    const eased = easeOutQuart(fade);
    const inFade = fade < 1;
    const hideBeforeNext = t >= ERA_CUT_END_SEC.cut06 - 0.04;
    const eraFloat = 3 + eased;
    return {
      cut: "06",
      outerPhoto: "2026",
      innerPhoto: "1952",
      prevInnerPhoto: inFade ? "1984" : null,
      crossfadeProgress: eased,
      ringScaleState: "mirror",
      ringTransitionProgress: 1,
      tickRotationDeg: -18 - 6 * eased,
      dialAngleDeg: -180 - 60 * eased,
      eraFloatIndex: eraFloat,
      eraProgress: eraFloat / 5,
      eraLocalProgress: clamp01((t - start) / dur),
      transitionPulse: inFade ? pulseBell(fade) : 0,
      outerProgress,
      circleDrawProgress: 1,
      hanjaDrawProgress: 1,
      openingTitleOpacity: 0,
      showTicks: true,
      showOpeningTitle: false,
      showTopRightLabel: false,
      yearLabel: inFade || hideBeforeNext ? null : "1952",
      yearSuffix: null,
      cityLabel: inFade || hideBeforeNext ? null : "서울",
      showResidentMessage: false,
    };
  }

  // 07: 10.00 - 10.45s (0.45s rapid monochrome 1952 -> 1926 threshold rush)
  if (t < ERA_CUT_END_SEC.cut07) {
    const start = ERA_CUT_END_SEC.cut06;
    const dur = ERA_STEP_DURATIONS_SEC.cut07_1926Blend;
    const fade = clamp01((t - start) / dur);
    const eased = easeInOutCubic(fade);
    const eraFloat = 4 + eased;
    return {
      cut: "07",
      outerPhoto: "2026",
      innerPhoto: "1926",
      prevInnerPhoto: "1952",
      crossfadeProgress: eased,
      ringScaleState: "mirror",
      ringTransitionProgress: 1,
      tickRotationDeg: -24 - 6 * eased,
      dialAngleDeg: -240 - 60 * eased,
      eraFloatIndex: eraFloat,
      eraProgress: eraFloat / 5,
      eraLocalProgress: fade,
      transitionPulse: pulseBell(fade),
      outerProgress,
      circleDrawProgress: 1,
      hanjaDrawProgress: 1,
      openingTitleOpacity: 0,
      showTicks: true,
      showOpeningTitle: false,
      showTopRightLabel: false,
      yearLabel: null,
      yearSuffix: null,
      cityLabel: null,
      showResidentMessage: false,
    };
  }

  // 08: 10.45 - 11.50s (1.05s arrival beat on monochrome 1926년경 / 경성)
  if (t < ERA_CUT_END_SEC.cut08) {
    const start = ERA_CUT_END_SEC.cut07;
    const dur = ERA_STEP_DURATIONS_SEC.cut08_1926Hold;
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
      eraFloatIndex: 5,
      eraProgress: 1,
      eraLocalProgress: clamp01((t - start) / dur),
      transitionPulse: 0,
      outerProgress,
      circleDrawProgress: 1,
      hanjaDrawProgress: 1,
      openingTitleOpacity: 0,
      showTicks: true,
      showOpeningTitle: false,
      showTopRightLabel: false,
      yearLabel: "1926",
      yearSuffix: "년경",
      cityLabel: "경성",
      showResidentMessage: false,
    };
  }

  // 08_expand: 11.50 - 13.30s (smooth 1.80s cinematic zoom-in into 1926 Gyeongseong)
  if (t < STORY_END_SEC) {
    const p = easeInOutCubic((t - ERA_CUT_END_SEC.cut08) / ZOOM_IN_DURATION_SEC);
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
      eraFloatIndex: 5,
      eraProgress: 1,
      eraLocalProgress: p,
      transitionPulse: 0,
      outerProgress,
      circleDrawProgress: 1,
      hanjaDrawProgress: 1,
      openingTitleOpacity: 0,
      showTicks: false,
      showOpeningTitle: false,
      showTopRightLabel: false,
      yearLabel: null,
      yearSuffix: null,
      cityLabel: null,
      showResidentMessage: false,
    };
  }

  // 09: 13.30s+ (monochrome full panorama + centered 1926 Gyeongseong awakening card)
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
    eraFloatIndex: 5,
    eraProgress: 1,
    eraLocalProgress: 1,
    transitionPulse: 0,
    outerProgress: 1,
    circleDrawProgress: 1,
    hanjaDrawProgress: 1,
    openingTitleOpacity: 0,
    showTicks: false,
    showOpeningTitle: false,
    showTopRightLabel: false,
    yearLabel: null,
    yearSuffix: null,
    cityLabel: null,
    showResidentMessage: true,
  };
}

const EXIT_ERA_TRANSITIONS: readonly {
  cut: StoryCutId;
  from: TimelinePhotoKey;
  to: TimelinePhotoKey;
  year: string;
  city: string;
}[] = [
  { cut: "06", from: "1926", to: "1952", year: "1952", city: "서울" },
  { cut: "05", from: "1952", to: "1984", year: "1984", city: "서울" },
  { cut: "04", from: "1984", to: "1998", year: "1998", city: "서울" },
  { cut: "03", from: "1998", to: "2008", year: "2008", city: "서울" },
  { cut: "02", from: "2008", to: "2026", year: "2026", city: "서울" },
];

/**
 * Computes deterministic reverse "pulling back out" visual state when leaving
 * 1926 Jongno back to the initial 2026 Seoul bronze-mirror screen:
 *  - 0.00 - 0.42s: dissolve from live 3D Jongno into monochrome 1926
 *  - 0.28 - 1.90s: reverse 08_expand (broken bronze mirror pulls back out from viewport edges)
 *  - 1.90 - 4.00s: fast forward time-return across all 6 eras (1926 -> 1952 -> 1984 -> 1998 -> 2008 -> 2026)
 *  - 4.00 - 5.00s: reverse 01b (bronze mirror glides up to opening size & `時代鏡` fades back in)
 */
export function computeExitFrame(
  exitElapsedSec: number,
  reducedMotion: boolean,
): ExitFrameView {
  const t = Math.max(0, exitElapsedSec);

  if (reducedMotion) {
    const curtainOpacity = easeOutQuart(clamp01(t / REDUCED_MOTION_EXIT_END_SEC));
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
      eraFloatIndex: 0,
      eraProgress: 0,
      eraLocalProgress: 1,
      transitionPulse: 0,
      outerProgress: 0,
      circleDrawProgress: 1,
      hanjaDrawProgress: 1,
      openingTitleOpacity: 1,
      showTicks: false,
      showOpeningTitle: true,
      showTopRightLabel: false,
      yearLabel: null,
      yearSuffix: null,
      cityLabel: null,
      showResidentMessage: false,
      curtainOpacity,
    };
  }

  const curtainOpacity = easeOutQuart(clamp01(t / EXIT_FADE_IN_SEC));
  const outerProgress = 1 - clamp01(t / EXIT_END_SEC);

  // Beat 1 & 2 (0.00 - 1.90s): Reverse of 08_expand (pull back out through broken bronze mirror)
  if (t < EXIT_ERAS_START_SEC) {
    const pullRaw = clamp01(
      (t - EXIT_PULL_OUT_START_SEC) / EXIT_PULL_OUT_DURATION_SEC,
    );
    const p = 1 - easeInOutCubic(pullRaw);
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
      eraFloatIndex: 5,
      eraProgress: 1,
      eraLocalProgress: p,
      transitionPulse: pulseBell(pullRaw) * 0.35,
      outerProgress,
      circleDrawProgress: 1,
      hanjaDrawProgress: 1,
      openingTitleOpacity: 0,
      showTicks: false,
      showOpeningTitle: false,
      showTopRightLabel: false,
      yearLabel: null,
      yearSuffix: null,
      cityLabel: null,
      showResidentMessage: false,
      curtainOpacity,
    };
  }

  // Beat 3 (1.90 - 4.00s): Fast forward return 1926 -> 1952 -> 1984 -> 1998 -> 2008 -> 2026
  if (t < EXIT_SETTLE_START_SEC) {
    const rel = t - EXIT_ERAS_START_SEC;
    const stepIdx = Math.min(
      EXIT_ERA_TRANSITIONS.length - 1,
      Math.floor(rel / EXIT_ERA_STEP_SEC),
    );
    const stepRaw = clamp01(
      (rel - stepIdx * EXIT_ERA_STEP_SEC) / EXIT_ERA_STEP_SEC,
    );
    const eased = easeOutQuart(stepRaw);
    const step = EXIT_ERA_TRANSITIONS[stepIdx];
    const eraFloat = Math.max(0, 5 - (stepIdx + eased));
    const inFade = stepRaw < 0.82;

    return {
      cut: step.cut,
      outerPhoto: "2026",
      innerPhoto: step.to,
      prevInnerPhoto: inFade ? step.from : null,
      crossfadeProgress: inFade ? easeOutQuart(clamp01(stepRaw / 0.82)) : 1,
      ringScaleState: "mirror",
      ringTransitionProgress: 1,
      tickRotationDeg: -6 * eraFloat,
      dialAngleDeg: -60 * eraFloat,
      eraFloatIndex: eraFloat,
      eraProgress: eraFloat / 5,
      eraLocalProgress: stepRaw,
      transitionPulse: pulseBell(stepRaw) * 0.85,
      outerProgress,
      circleDrawProgress: 1,
      hanjaDrawProgress: 1,
      openingTitleOpacity: 0,
      showTicks: true,
      showOpeningTitle: false,
      showTopRightLabel: false,
      yearLabel: inFade ? null : step.year,
      yearSuffix: null,
      cityLabel: inFade ? null : step.city,
      showResidentMessage: false,
      curtainOpacity: 1,
    };
  }

  // Beat 4 (4.00 - 5.00s): Reverse of 01b — bronze mirror glides back to opening emblem & `時代鏡` returns
  if (t < EXIT_END_SEC) {
    const settleRaw = clamp01(
      (t - EXIT_SETTLE_START_SEC) / EXIT_SETTLE_DURATION_SEC,
    );
    const p = 1 - easeInOutCubic(settleRaw);
    const titleOpacity = clamp01((settleRaw - 0.35) / 0.65);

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
      eraFloatIndex: 0,
      eraProgress: 0,
      eraLocalProgress: 1 - settleRaw,
      transitionPulse: pulseBell(settleRaw) * 0.3,
      outerProgress,
      circleDrawProgress: 1,
      hanjaDrawProgress: 1,
      openingTitleOpacity: titleOpacity,
      showTicks: false,
      showOpeningTitle: titleOpacity > 0.001,
      showTopRightLabel: false,
      yearLabel: null,
      yearSuffix: null,
      cityLabel: null,
      showResidentMessage: false,
      curtainOpacity: 1,
    };
  }

  // Resting initial opening screen (2026 Seoul + bronze mirror + `時代鏡`)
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
    eraFloatIndex: 0,
    eraProgress: 0,
    eraLocalProgress: 1,
    transitionPulse: 0,
    outerProgress: 0,
    circleDrawProgress: 1,
    hanjaDrawProgress: 1,
    openingTitleOpacity: 1,
    showTicks: false,
    showOpeningTitle: true,
    showTopRightLabel: false,
    yearLabel: null,
    yearSuffix: null,
    cityLabel: null,
    showResidentMessage: false,
    curtainOpacity: 1,
  };
}

export type SessionPhase =
  | "story"
  | "resident"
  | "world"
  | "exiting"
  | "after_walk";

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
  | { type: "EXIT_COMPLETE"; now: number }
  | { type: "AFTER_WALK_INPUT_RELEASED" }
  | { type: "RETURN_TO_JONGNO"; newAttemptId?: string; now: number }
  | { type: "REPLAY_INTRO"; now: number };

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
        phase: "exiting",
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

    case "EXIT_COMPLETE": {
      if (state.phase !== "exiting") return state;
      return {
        ...state,
        phase: "after_walk",
      };
    }

    case "AFTER_WALK_INPUT_RELEASED": {
      if (!state.awaitingReleaseAfterComplete) return state;
      return { ...state, awaitingReleaseAfterComplete: false };
    }

    case "REPLAY_INTRO": {
      if (state.phase !== "after_walk" || state.awaitingReleaseAfterComplete) {
        return state;
      }
      return {
        ...state,
        phase: "story",
        entered: false,
        residentVisibleMs: 0,
        residentShown: false,
        completionConsumed: false,
        awaitingReleaseAfterComplete: false,
      };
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
