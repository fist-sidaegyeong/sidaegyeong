import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  computeExitFrame,
  computeStoryFrame,
  createInitialLandingState,
  ERA_CUT_END_SEC,
  ERA_LEAP_DURATIONS_SEC,
  ERA_STEP_DURATIONS_SEC,
  EXIT_END_SEC,
  REDUCED_MOTION_EXIT_END_SEC,
  reduceLandingSession,
  RESIDENT_MIN_VISIBLE_MS,
  STORY_END_SEC,
} from "./landing-timeline.ts";

describe("landing story timeline (cuts 01 -> 01b -> 02..08 -> 09)", () => {
  it("opens with Seoul only, draws white circle + parallel Hanja, pauses briefly, zooms into rewind across all 6 eras, and zooms into 1926", () => {
    // 0.00 - 0.30s: Seoul photo + top-left header only (no circle, no Hanja)
    const fBlank = computeStoryFrame(0.15, false);
    assert.equal(fBlank.cut, "01");
    assert.equal(fBlank.circleDrawProgress, 0);
    assert.equal(fBlank.hanjaDrawProgress, 0);
    assert.equal(fBlank.showOpeningTitle, false);

    // 0.6s: white circle drawing, Hanja not started yet (starts at 0.8s)
    const fCircleOnly = computeStoryFrame(0.6, false);
    assert.equal(fCircleOnly.cut, "01");
    assert.ok(fCircleOnly.circleDrawProgress > 0 && fCircleOnly.circleDrawProgress < 1);
    assert.equal(fCircleOnly.hanjaDrawProgress, 0);

    // 1.5s: both circle and Hanja drawing in parallel
    const fParallel = computeStoryFrame(1.5, false);
    assert.ok(fParallel.circleDrawProgress > 0.5 && fParallel.circleDrawProgress < 1);
    assert.ok(fParallel.hanjaDrawProgress > 0 && fParallel.hanjaDrawProgress < 0.6);

    // 3.0s: serene hold after both finished (2.6s -> 3.3s)
    const fHold = computeStoryFrame(3.0, false);
    assert.equal(fHold.cut, "01");
    assert.equal(fHold.circleDrawProgress, 1);
    assert.equal(fHold.hanjaDrawProgress, 1);
    assert.equal(fHold.openingTitleOpacity, 1);
    assert.equal(fHold.ringScaleState, "small");

    // 3.8s: smooth 1.0s zoom-in (3.3s -> 4.3s)
    const f01b = computeStoryFrame(3.8, false);
    assert.equal(f01b.cut, "01b");
    assert.equal(f01b.showOpeningTitle, false);
    assert.equal(f01b.openingTitleOpacity, 0);
    assert.equal(f01b.ringScaleState, "expanding_to_mirror");

    // Accelerating era rewind durations: slower early, faster toward 1926
    assert.ok(ERA_STEP_DURATIONS_SEC.cut02_2026 > ERA_STEP_DURATIONS_SEC.cut03_2008);
    assert.ok(ERA_STEP_DURATIONS_SEC.cut03_2008 > ERA_STEP_DURATIONS_SEC.cut04_1998);
    assert.ok(ERA_STEP_DURATIONS_SEC.cut04_1998 > ERA_STEP_DURATIONS_SEC.cut05_1984);
    assert.ok(ERA_STEP_DURATIONS_SEC.cut05_1984 > ERA_STEP_DURATIONS_SEC.cut06_1952);
    assert.ok(
      ERA_STEP_DURATIONS_SEC.cut06_1952 > ERA_STEP_DURATIONS_SEC.cut07_1926Blend,
    );

    const f02 = computeStoryFrame(5.1, false);
    assert.equal(f02.cut, "02");
    assert.equal(f02.yearLabel, "2026");
    assert.equal(f02.eraFloatIndex, 0);

    const f03Fade = computeStoryFrame(6.15, false);
    assert.equal(f03Fade.cut, "03");
    assert.equal(f03Fade.yearLabel, null);
    assert.equal(f03Fade.prevInnerPhoto, "2026");
    assert.ok(f03Fade.transitionPulse > 0);

    const f03Settled = computeStoryFrame(6.8, false);
    assert.equal(f03Settled.cut, "03");
    assert.equal(f03Settled.yearLabel, "2008");
    assert.equal(f03Settled.cityLabel, "서울");
    assert.equal(f03Settled.eraFloatIndex, 1);

    // Accelerating era leaps: each consecutive leap is strictly shorter than the previous one
    for (let i = 1; i < ERA_LEAP_DURATIONS_SEC.length; i++) {
      assert.ok(
        ERA_LEAP_DURATIONS_SEC[i] < ERA_LEAP_DURATIONS_SEC[i - 1],
        `Expected leap ${i} (${ERA_LEAP_DURATIONS_SEC[i]}s) < leap ${i - 1} (${ERA_LEAP_DURATIONS_SEC[i - 1]}s)`,
      );
    }

    const f04Settled = computeStoryFrame(8.0, false);
    assert.equal(f04Settled.cut, "04");
    assert.equal(f04Settled.yearLabel, "1998");

    const f05Settled = computeStoryFrame(9.0, false);
    assert.equal(f05Settled.cut, "05");
    assert.equal(f05Settled.yearLabel, "1984");

    const f06Settled = computeStoryFrame(9.75, false);
    assert.equal(f06Settled.cut, "06");
    assert.equal(f06Settled.yearLabel, "1952");

    const f07 = computeStoryFrame(10.22, false);
    assert.equal(f07.cut, "07");
    assert.equal(f07.yearLabel, null);
    assert.equal(f07.cityLabel, null);
    assert.ok(f07.eraFloatIndex > 4 && f07.eraFloatIndex < 5);

    const f08 = computeStoryFrame(10.95, false);
    assert.equal(f08.cut, "08");
    assert.equal(f08.yearLabel, "1926");
    assert.equal(f08.yearSuffix, "년경");
    assert.equal(f08.cityLabel, "경성");
    assert.equal(f08.eraFloatIndex, 5);

    // Smooth 1.8s zoom-in (11.5s -> 13.3s)
    const f08ExpandEarly = computeStoryFrame(ERA_CUT_END_SEC.cut08 + 0.4, false);
    assert.equal(f08ExpandEarly.cut, "08_expand");
    assert.equal(f08ExpandEarly.yearLabel, null);
    assert.equal(f08ExpandEarly.showTicks, false);
    assert.ok(f08ExpandEarly.ringTransitionProgress < 0.25);

    const f08ExpandMid = computeStoryFrame(ERA_CUT_END_SEC.cut08 + 0.9, false);
    assert.equal(f08ExpandMid.cut, "08_expand");
    assert.ok(
      f08ExpandMid.ringTransitionProgress > 0.4 &&
        f08ExpandMid.ringTransitionProgress < 0.6,
    );

    const f09 = computeStoryFrame(STORY_END_SEC + 0.2, false);
    assert.equal(f09.cut, "09");
    assert.equal(f09.outerPhoto, "1926");
    assert.equal(f09.showResidentMessage, true);
  });

  it("runs static cuts (오늘 -> 경성 -> 주민) without rotation or crossfades under prefers-reduced-motion", () => {
    const s1 = computeStoryFrame(1.5, true);
    assert.equal(s1.cut, "01");
    assert.equal(s1.circleDrawProgress, 1);
    assert.equal(s1.hanjaDrawProgress, 1);
    assert.equal(s1.tickRotationDeg, 0);
    assert.equal(s1.prevInnerPhoto, null);

    const s2 = computeStoryFrame(4.2, true);
    assert.equal(s2.cut, "08");
    assert.equal(s2.innerPhoto, "1926");
    assert.equal(s2.tickRotationDeg, 0);
    assert.equal(s2.prevInnerPhoto, null);

    const s3 = computeStoryFrame(5.5, true);
    assert.equal(s3.cut, "09");
    assert.equal(s3.showResidentMessage, true);
  });

  it("reverses the bronze-mirror portal pull-out cleanly back to the 2026 opening screen", () => {
    // 0.0s: curtain starts dissolving over live 3D Jongno at full zoom (ringTransitionProgress === 1)
    const eStart = computeExitFrame(0, false);
    assert.equal(eStart.cut, "08_expand");
    assert.equal(eStart.ringScaleState, "expanding_out");
    assert.equal(eStart.ringTransitionProgress, 1);
    assert.equal(eStart.curtainOpacity, 0);

    // 1.1s: mid pull-out through shattered bronze mirror
    const eMidPull = computeExitFrame(1.1, false);
    assert.equal(eMidPull.cut, "08_expand");
    assert.ok(
      eMidPull.ringTransitionProgress > 0.3 &&
        eMidPull.ringTransitionProgress < 0.7,
    );
    assert.equal(eMidPull.curtainOpacity, 1);

    // 2.9s: mid forward time-return across eras (between 1926 and 2026)
    const eMidEras = computeExitFrame(2.9, false);
    assert.equal(eMidEras.ringScaleState, "mirror");
    assert.equal(eMidEras.showTicks, true);
    assert.ok(eMidEras.eraFloatIndex > 1 && eMidEras.eraFloatIndex < 4);

    // 4.5s: reverse 01b gliding back up to opening emblem size while `時代鏡` fades in
    const eSettle = computeExitFrame(4.5, false);
    assert.equal(eSettle.cut, "01b");
    assert.equal(eSettle.ringScaleState, "expanding_to_mirror");
    assert.ok(
      eSettle.ringTransitionProgress > 0.2 &&
        eSettle.ringTransitionProgress < 0.8,
    );
    assert.ok(eSettle.openingTitleOpacity > 0);

    // 5.0s+: settled on exact initial 2026 opening screen
    const eDone = computeExitFrame(EXIT_END_SEC + 0.1, false);
    assert.equal(eDone.cut, "01");
    assert.equal(eDone.outerPhoto, "2026");
    assert.equal(eDone.innerPhoto, "2026");
    assert.equal(eDone.ringScaleState, "small");
    assert.equal(eDone.openingTitleOpacity, 1);
    assert.equal(eDone.showOpeningTitle, true);

    // Reduced motion settles cleanly on 2026 opening screen without mirror zoom
    const eReduced = computeExitFrame(REDUCED_MOTION_EXIT_END_SEC, true);
    assert.equal(eReduced.cut, "01");
    assert.equal(eReduced.ringScaleState, "small");
    assert.equal(eReduced.curtainOpacity, 1);
  });
});

describe("landing session state machine (검증.md criteria)", () => {
  it("enters exactly once only after BOTH residentShown (>=2s visible) and valid firstFrame (either order)", () => {
    // Order A: fast firstFrame arrives during story, then resident shows for 2s
    let s = createInitialLandingState("att_1", 0);
    s = reduceLandingSession(s, {
      type: "WORLD_FIRST_FRAME",
      attemptId: "att_1",
      mode: "live",
      now: 1000,
    });
    assert.equal(s.entered, false);
    assert.equal(s.phase, "story");

    s = reduceLandingSession(s, { type: "STORY_REACHED_RESIDENT", now: 9400 });
    s = reduceLandingSession(s, {
      type: "TICK_RESIDENT_VISIBLE",
      deltaMs: RESIDENT_MIN_VISIBLE_MS - 500,
      now: 10900,
    });
    assert.equal(s.entered, false);
    assert.equal(s.phase, "resident");

    s = reduceLandingSession(s, {
      type: "TICK_RESIDENT_VISIBLE",
      deltaMs: 500,
      now: 11400,
    });
    assert.equal(s.entered, true);
    assert.equal(s.entryCount, 1);
    assert.equal(s.phase, "world");

    // Duplicate firstFrame must not re-enter
    s = reduceLandingSession(s, {
      type: "WORLD_FIRST_FRAME",
      attemptId: "att_1",
      mode: "live",
      now: 12000,
    });
    assert.equal(s.entryCount, 1);
  });

  it("pauses resident visible timer while tab is hidden and holds resident screen on slow load", () => {
    let s = createInitialLandingState("att_1", 0);
    s = reduceLandingSession(s, { type: "STORY_REACHED_RESIDENT", now: 9400 });
    s = reduceLandingSession(s, { type: "SET_TAB_VISIBLE", visible: false });
    s = reduceLandingSession(s, {
      type: "TICK_RESIDENT_VISIBLE",
      deltaMs: 5000,
      now: 14400,
    });
    assert.equal(s.residentVisibleMs, 0);
    assert.equal(s.residentShown, false);

    s = reduceLandingSession(s, { type: "SET_TAB_VISIBLE", visible: true });
    s = reduceLandingSession(s, {
      type: "TICK_RESIDENT_VISIBLE",
      deltaMs: RESIDENT_MIN_VISIBLE_MS,
      now: 16400,
    });
    assert.equal(s.residentShown, true);
    // Still waiting on world -> must NOT enter on timer alone
    assert.equal(s.entered, false);
    assert.equal(s.phase, "resident");
  });

  it("invalidates failed attempt, deduplicates rapid retries, and ignores stale attempt success", () => {
    let s = createInitialLandingState("att_1", 0);
    s = reduceLandingSession(s, { type: "STORY_REACHED_RESIDENT", now: 9400 });
    s = reduceLandingSession(s, {
      type: "TICK_RESIDENT_VISIBLE",
      deltaMs: RESIDENT_MIN_VISIBLE_MS,
      now: 11400,
    });
    s = reduceLandingSession(s, {
      type: "WORLD_ERROR",
      attemptId: "att_1",
      detail: "network failure",
      now: 12000,
    });
    assert.equal(s.worldStatus, "error");
    assert.equal(s.entered, false);

    // Late success for invalidated att_1 must be ignored
    s = reduceLandingSession(s, {
      type: "WORLD_FIRST_FRAME",
      attemptId: "att_1",
      mode: "live",
      now: 12500,
    });
    assert.equal(s.entered, false);

    // First retry accepted, second rapid retry ignored while in flight
    s = reduceLandingSession(s, {
      type: "RETRY_WORLD",
      newAttemptId: "att_2",
      now: 13000,
    });
    assert.equal(s.attemptId, "att_2");
    assert.equal(s.residentShown, true); // Resident screen stays viewed; no story replay
    s = reduceLandingSession(s, {
      type: "RETRY_WORLD",
      newAttemptId: "att_3",
      now: 13050,
    });
    assert.equal(s.attemptId, "att_2");

    // Stale att_1 ignored, fresh att_2 enters once
    s = reduceLandingSession(s, {
      type: "WORLD_FIRST_FRAME",
      attemptId: "att_1",
      mode: "live",
      now: 13200,
    });
    assert.equal(s.entered, false);

    s = reduceLandingSession(s, {
      type: "WORLD_FIRST_FRAME",
      attemptId: "att_2",
      mode: "live",
      now: 14000,
    });
    assert.equal(s.entered, true);
    assert.equal(s.entryCount, 1);
    assert.equal(s.phase, "world");
  });

  it("cancels readiness on renderLost before entry and requires a new verified firstFrame", () => {
    let s = createInitialLandingState("att_1", 0);
    s = reduceLandingSession(s, {
      type: "WORLD_FIRST_FRAME",
      attemptId: "att_1",
      mode: "live",
      now: 1000,
    });
    s = reduceLandingSession(s, {
      type: "WORLD_RENDER_LOST",
      attemptId: "att_1",
      reason: "webglcontextlost",
      now: 2000,
    });
    assert.equal(s.firstFrameValid, false);

    s = reduceLandingSession(s, { type: "STORY_REACHED_RESIDENT", now: 9400 });
    s = reduceLandingSession(s, {
      type: "TICK_RESIDENT_VISIBLE",
      deltaMs: RESIDENT_MIN_VISIBLE_MS,
      now: 11400,
    });
    assert.equal(s.entered, false);

    // Restored frame enters cleanly
    s = reduceLandingSession(s, {
      type: "WORLD_FIRST_FRAME",
      attemptId: "att_1",
      mode: "live",
      now: 12000,
    });
    assert.equal(s.entered, true);
  });

  it("blocks carried-over pre-entry inputs and repeat keys from completing, consumes completion once, and resumes Jongno cleanly", () => {
    let s = createInitialLandingState("att_1", 0);
    s = reduceLandingSession(s, {
      type: "INPUT_DOWN_BEFORE_ENTRY",
      inputId: "key:Enter",
    });
    s = reduceLandingSession(s, { type: "STORY_REACHED_RESIDENT", now: 9400 });
    s = reduceLandingSession(s, {
      type: "TICK_RESIDENT_VISIBLE",
      deltaMs: RESIDENT_MIN_VISIBLE_MS,
      now: 11400,
    });
    s = reduceLandingSession(s, {
      type: "WORLD_FIRST_FRAME",
      attemptId: "att_1",
      mode: "live",
      now: 11500,
    });
    assert.equal(s.phase, "world");

    // Carried-over key still held -> must NOT complete
    s = reduceLandingSession(s, {
      type: "COMPLETE_WALK",
      inputId: "key:Enter",
      freshInput: true,
      isRepeat: false,
      now: 12000,
    });
    assert.equal(s.phase, "world");

    // Repeat key -> must NOT complete
    s = reduceLandingSession(s, { type: "INPUT_UP", inputId: "key:Enter" });
    s = reduceLandingSession(s, {
      type: "COMPLETE_WALK",
      inputId: "key:Enter",
      freshInput: true,
      isRepeat: true,
      now: 12100,
    });
    assert.equal(s.phase, "world");

    // Fresh non-repeat input -> enters reverse pull-out ("exiting") and locks next-screen action until input release
    s = reduceLandingSession(s, {
      type: "COMPLETE_WALK",
      inputId: "pointer:finish",
      freshInput: true,
      isRepeat: false,
      now: 12500,
    });
    assert.equal(s.phase, "exiting");
    assert.equal(s.awaitingReleaseAfterComplete, true);

    // Return blocked during exiting and before input release
    s = reduceLandingSession(s, { type: "RETURN_TO_JONGNO", now: 12550 });
    assert.equal(s.phase, "exiting");

    // Reverse pull-out completes -> arrives at resting initial screen ("after_walk")
    s = reduceLandingSession(s, { type: "EXIT_COMPLETE", now: 17500 });
    assert.equal(s.phase, "after_walk");

    // Still blocked before input release
    s = reduceLandingSession(s, { type: "RETURN_TO_JONGNO", now: 17550 });
    assert.equal(s.phase, "after_walk");

    // Release unlocks return, which resumes live Jongno without replaying story
    s = reduceLandingSession(s, { type: "AFTER_WALK_INPUT_RELEASED" });
    s = reduceLandingSession(s, { type: "RETURN_TO_JONGNO", now: 18000 });
    assert.equal(s.phase, "world");
    assert.equal(s.entered, true);
    assert.equal(s.entryCount, 1);

    // Also verify REPLAY_INTRO restarts story cleanly while keeping world ready
    s = reduceLandingSession(s, {
      type: "COMPLETE_WALK",
      inputId: "pointer:finish",
      freshInput: true,
      isRepeat: false,
      now: 19000,
    });
    s = reduceLandingSession(s, { type: "AFTER_WALK_INPUT_RELEASED" });
    s = reduceLandingSession(s, { type: "EXIT_COMPLETE", now: 24000 });
    s = reduceLandingSession(s, { type: "REPLAY_INTRO", now: 25000 });
    assert.equal(s.phase, "story");
    assert.equal(s.entered, false);
    assert.equal(s.firstFrameValid, true);
  });
});
