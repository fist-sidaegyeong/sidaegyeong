"use client";

import { useEffect, useState } from "react";

interface EyeWakeOverlayProps {
  /** Increment to play a fresh waking-up eye-blink sequence (landing -> Jongno, Jongno -> GGC). */
  wakeNonce: number;
  /** Hold eyelids shut before the scene is exposed so there is never a 1-frame flash before blinking open. */
  holdClosed?: boolean;
}

const WAKE_DURATION_MS = 2750;

/**
 * First-person waking-up eye-blink transition:
 * Eyes start shut in darkness, slowly crack open into a drowsy soft-focus gaze,
 * blink naturally twice while focus sharpens, and sweep wide open into 1926 Gyeongseong.
 * Strictly `pointer-events: none` so it never blocks controls or world readiness signals.
 */
export function EyeWakeOverlay({
  wakeNonce,
  holdClosed = false,
}: EyeWakeOverlayProps) {
  const [activeNonce, setActiveNonce] = useState<number>(0);

  useEffect(() => {
    if (wakeNonce <= 0) return;
    setActiveNonce(wakeNonce);
    const timer = window.setTimeout(() => {
      setActiveNonce((curr) => (curr === wakeNonce ? 0 : curr));
    }, WAKE_DURATION_MS);
    return () => window.clearTimeout(timer);
  }, [wakeNonce]);

  if (holdClosed) {
    return (
      <div
        className="eye-wake-overlay eye-wake-overlay--closed"
        aria-hidden="true"
      >
        <div className="eye-wake-blur" />
        <div className="eye-wake-lid eye-wake-lid--top" />
        <div className="eye-wake-lid eye-wake-lid--bottom" />
        <div className="eye-wake-vignette" />
      </div>
    );
  }

  if (activeNonce <= 0) return null;

  return (
    <div
      key={activeNonce}
      className="eye-wake-overlay eye-wake-overlay--waking"
      aria-hidden="true"
    >
      <div className="eye-wake-blur" />
      <div className="eye-wake-lid eye-wake-lid--top" />
      <div className="eye-wake-lid eye-wake-lid--bottom" />
      <div className="eye-wake-vignette" />
    </div>
  );
}
