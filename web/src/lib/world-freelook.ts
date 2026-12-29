/**
 * Pure helpers for double-click toggled FPS mouse-follow ("free-look") mode.
 *
 * Coordinate convention in `WorldCanvas`:
 * - Forward vector is `(-sin(yaw), 0, -cos(yaw))`, so decreasing `yaw` rotates gaze RIGHT
 *   and increasing `yaw` rotates gaze LEFT.
 * - Positive `pitch` tilts gaze UP; moving the mouse UP produces negative `dy`, so
 *   `pitch - dy * sensitivity` looks UP.
 */

export const FREELOOK_DOUBLE_CLICK_MS = 340;
export const FREELOOK_MAX_UNLOCKED_CLICK_DIST_PX = 16;
export const FREELOOK_MAX_STEP_PX = 240;

export function clampMouseStep(deltaPx: number, maxStepPx = FREELOOK_MAX_STEP_PX): number {
  if (!Number.isFinite(deltaPx)) return 0;
  return Math.max(-maxStepPx, Math.min(maxStepPx, deltaPx));
}

export function applyFreeLookDelta(
  yaw: number,
  pitch: number,
  dx: number,
  dy: number,
  sensitivity: number,
  minPitchRad: number,
  maxPitchRad: number,
): { yaw: number; pitch: number } {
  const safeDx = clampMouseStep(dx);
  const safeDy = clampMouseStep(dy);
  const nextYaw = yaw - safeDx * sensitivity;
  const nextPitch = Math.max(
    minPitchRad,
    Math.min(maxPitchRad, pitch - safeDy * sensitivity),
  );
  return { yaw: nextYaw, pitch: nextPitch };
}

export function isDoubleClickTap(
  prevClick: { time: number; x: number; y: number } | null,
  nowMs: number,
  x: number,
  y: number,
  isFreeLookActive: boolean,
  thresholdMs = FREELOOK_DOUBLE_CLICK_MS,
  maxUnlockedDistPx = FREELOOK_MAX_UNLOCKED_CLICK_DIST_PX,
): boolean {
  if (!prevClick) return false;
  const dt = nowMs - prevClick.time;
  if (dt < 0 || dt > thresholdMs) return false;
  // While pointer-locked / free-looking, pointer coordinates stay fixed or jump across screen;
  // only the tap cadence matters to exit cleanly.
  if (isFreeLookActive) return true;
  return Math.hypot(x - prevClick.x, y - prevClick.y) <= maxUnlockedDistPx;
}
