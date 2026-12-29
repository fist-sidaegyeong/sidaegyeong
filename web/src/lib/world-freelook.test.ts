import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  applyFreeLookDelta,
  clampMouseStep,
  isDoubleClickTap,
} from "./world-freelook.ts";

describe("world-freelook (double-click mouse-follow camera helpers)", () => {
  it("turns gaze in the same direction the mouse moves (right -> right, up -> up)", () => {
    // Moving mouse right (dx > 0) decreases yaw (turns gaze toward +X when facing -Z)
    const lookRight = applyFreeLookDelta(0, 0, 100, 0, 0.0024, -0.58, 0.85);
    assert.ok(lookRight.yaw < 0);
    assert.equal(lookRight.pitch, 0);

    // Moving mouse left (dx < 0) increases yaw
    const lookLeft = applyFreeLookDelta(0, 0, -100, 0, 0.0024, -0.58, 0.85);
    assert.ok(lookLeft.yaw > 0);

    // Moving mouse up (dy < 0) increases pitch (looks upward)
    const lookUp = applyFreeLookDelta(0, 0, 0, -100, 0.0024, -0.58, 0.85);
    assert.ok(lookUp.pitch > 0);

    // Moving mouse down (dy > 0) decreases pitch (looks downward)
    const lookDown = applyFreeLookDelta(0, 0, 0, 100, 0.0024, -0.58, 0.85);
    assert.ok(lookDown.pitch < 0);
  });

  it("clamps pitch within vertical bounds and filters abnormal pointer-lock spike deltas", () => {
    const clampedUp = applyFreeLookDelta(0, 0.8, 0, -5000, 0.0024, -0.58, 0.85);
    assert.equal(clampedUp.pitch, 0.85);

    const clampedDown = applyFreeLookDelta(0, -0.5, 0, 5000, 0.0024, -0.58, 0.85);
    assert.equal(clampedDown.pitch, -0.58);

    // Spike clamping protects against sudden 2000px pointer-lock jump artifacts
    assert.equal(clampMouseStep(2000), 240);
    assert.equal(clampMouseStep(-2000), -240);
    assert.equal(clampMouseStep(Number.NaN), 0);
  });

  it("detects rapid double-click taps both while unlocked and while free-look is active", () => {
    const prev = { time: 1000, x: 300, y: 200 };
    assert.equal(isDoubleClickTap(prev, 1220, 304, 203, false), true);
    assert.equal(isDoubleClickTap(prev, 1500, 300, 200, false), false);
    assert.equal(isDoubleClickTap(prev, 1180, 420, 200, false), false);

    // While free-look is active, rapid second click exits regardless of screen cursor movement
    assert.equal(isDoubleClickTap(prev, 1220, 500, 400, true), true);
    assert.equal(isDoubleClickTap(prev, 1450, 500, 400, true), false);
    assert.equal(isDoubleClickTap(null, 1220, 300, 200, true), false);
  });
});
