/**
 * Strict postMessage bridge between the Sidaegyeong landing shell (`/`)
 * and the Jongno 3D world (`/world` or configured WORLD_URL).
 *
 * Follows WHATWG Web Messaging verification rules:
 * - Fixed origin match (never wildcard `*`)
 * - Exact current iframe `contentWindow` match
 * - Validated schema, `attemptId`, and `spawnId`
 * - Rejects `iframe.onload`, empty canvas, or non-rendered signals
 */

export const JONGNO_SPAWN_ID = "jongno_danseongsa_start" as const;
export const WORLD_LOAD_TIMEOUT_MS = 30_000;
export const MIN_VERIFIED_FRAMES = 2;

export type WorldRenderMode = "live" | "preview";

export interface WorldFirstFrameMessage {
  type: "world:firstFrame";
  attemptId: string;
  spawnId: string;
  sceneId: string;
  mode: WorldRenderMode;
  canvasWidth: number;
  canvasHeight: number;
  frameCount: number;
  cameraValid: boolean;
  timestamp: number;
}

export interface WorldRenderLostMessage {
  type: "world:renderLost";
  attemptId: string;
  spawnId: string;
  reason: string;
  timestamp: number;
}

export interface WorldErrorMessage {
  type: "world:error";
  attemptId: string;
  spawnId: string;
  detail: string;
  timestamp: number;
}

export interface WorldFirstControlMessage {
  type: "world:firstControl";
  attemptId: string;
  spawnId: string;
  controlType: "pointer" | "keyboard" | "permission_denied_fallback";
  timestamp: number;
}

export interface WorldOpenCreditsMessage {
  type: "world:openCredits";
  attemptId: string;
  spawnId: string;
}

export interface WorldProgressMessage {
  type: "world:progress";
  attemptId: string;
  spawnId: string;
  loaded: number;
  total: number;
  failedCount: number;
  timestamp: number;
}

export interface WorldRequestFinishMessage {
  type: "world:requestFinish";
  attemptId: string;
  spawnId: string;
  freshInput: boolean;
  timestamp: number;
}

export type IncomingWorldMessage =
  | WorldFirstFrameMessage
  | WorldProgressMessage
  | WorldRenderLostMessage
  | WorldErrorMessage
  | WorldFirstControlMessage
  | WorldOpenCreditsMessage
  | WorldRequestFinishMessage;

export type OutgoingParentMessage =
  | { type: "parent:entered"; attemptId: string; timestamp: number }
  | { type: "parent:resume"; attemptId: string; timestamp: number }
  | { type: "parent:pause"; attemptId: string; timestamp: number };

export interface BridgeExpectation {
  expectedOrigin: string;
  expectedSource: unknown;
  expectedAttemptId: string;
  expectedSpawnId: string;
}

export interface MessageEventLike {
  origin: string;
  source: unknown;
  data: unknown;
}

export type BridgeValidationResult =
  | { ok: true; message: IncomingWorldMessage }
  | { ok: false; reason: string };

export function createAttemptId(seq: number, now = Date.now()): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `att_${seq}_${now.toString(36)}_${rand}`;
}

export function resolveExpectedOrigin(
  worldUrl: string,
  fallbackOrigin: string,
): string {
  try {
    const parsed = new URL(worldUrl, fallbackOrigin);
    if (parsed.origin && parsed.origin !== "null") {
      return parsed.origin;
    }
  } catch {
    // Fall through to fallbackOrigin
  }
  return fallbackOrigin;
}

export function buildEmbeddedWorldUrl(
  baseWorldUrl: string,
  attemptId: string,
  spawnId: string = JONGNO_SPAWN_ID,
  parentOrigin?: string,
): string {
  const isAbsolute = /^https?:\/\//i.test(baseWorldUrl);
  const url = new URL(
    baseWorldUrl || "/world",
    isAbsolute ? undefined : "http://local.sidaegyeong",
  );
  url.searchParams.set("embed", "1");
  url.searchParams.set("attemptId", attemptId);
  url.searchParams.set("spawnId", spawnId);
  if (parentOrigin) {
    url.searchParams.set("parentOrigin", parentOrigin);
  }
  return isAbsolute ? url.toString() : `${url.pathname}${url.search}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Strictly validates every incoming `postMessage` from the embedded world iframe.
 * Rejects legacy `sidaegyeong:back`, wildcard/mismatched origins, stale attempts,
 * wrong windows, wrong spawn IDs, zero-sized canvases, or invalid cameras.
 */
export function validateWorldMessage(
  event: MessageEventLike,
  expected: BridgeExpectation,
): BridgeValidationResult {
  if (!expected.expectedOrigin || expected.expectedOrigin === "*") {
    return { ok: false, reason: "invalid_expected_origin" };
  }
  if (event.origin !== expected.expectedOrigin) {
    return { ok: false, reason: "origin_mismatch" };
  }
  if (!expected.expectedSource || event.source !== expected.expectedSource) {
    return { ok: false, reason: "source_window_mismatch" };
  }
  if (!isRecord(event.data)) {
    return { ok: false, reason: "non_object_payload" };
  }

  const { type, attemptId, spawnId } = event.data;
  if (typeof type !== "string") {
    return { ok: false, reason: "missing_type" };
  }
  if (type === "sidaegyeong:back") {
    return { ok: false, reason: "legacy_back_ignored" };
  }
  if (typeof attemptId !== "string" || attemptId !== expected.expectedAttemptId) {
    return { ok: false, reason: "attempt_id_mismatch" };
  }
  if (typeof spawnId !== "string" || spawnId !== expected.expectedSpawnId) {
    return { ok: false, reason: "spawn_id_mismatch" };
  }

  if (type === "world:firstFrame") {
    const {
      sceneId,
      mode,
      canvasWidth,
      canvasHeight,
      frameCount,
      cameraValid,
      timestamp,
    } = event.data;
    if (typeof sceneId !== "string" || !sceneId.trim()) {
      return { ok: false, reason: "missing_scene_id" };
    }
    if (mode !== "live" && mode !== "preview") {
      return { ok: false, reason: "invalid_mode" };
    }
    if (
      typeof canvasWidth !== "number" ||
      typeof canvasHeight !== "number" ||
      !Number.isFinite(canvasWidth) ||
      !Number.isFinite(canvasHeight) ||
      canvasWidth <= 0 ||
      canvasHeight <= 0
    ) {
      return { ok: false, reason: "invalid_canvas_size" };
    }
    if (
      typeof frameCount !== "number" ||
      !Number.isFinite(frameCount) ||
      frameCount < MIN_VERIFIED_FRAMES
    ) {
      return { ok: false, reason: "insufficient_rendered_frames" };
    }
    if (cameraValid !== true) {
      return { ok: false, reason: "invalid_camera" };
    }
    if (typeof timestamp !== "number" || !Number.isFinite(timestamp)) {
      return { ok: false, reason: "invalid_timestamp" };
    }
    return {
      ok: true,
      message: {
        type: "world:firstFrame",
        attemptId,
        spawnId,
        sceneId,
        mode,
        canvasWidth,
        canvasHeight,
        frameCount,
        cameraValid: true,
        timestamp,
      },
    };
  }

  if (type === "world:renderLost") {
    const { reason, timestamp } = event.data;
    if (typeof reason !== "string" || typeof timestamp !== "number") {
      return { ok: false, reason: "invalid_render_lost_payload" };
    }
    return {
      ok: true,
      message: { type: "world:renderLost", attemptId, spawnId, reason, timestamp },
    };
  }

  if (type === "world:error") {
    const { detail, timestamp } = event.data;
    if (typeof detail !== "string" || typeof timestamp !== "number") {
      return { ok: false, reason: "invalid_error_payload" };
    }
    return {
      ok: true,
      message: { type: "world:error", attemptId, spawnId, detail, timestamp },
    };
  }

  if (type === "world:firstControl") {
    const { controlType, timestamp } = event.data;
    if (
      controlType !== "pointer" &&
      controlType !== "keyboard" &&
      controlType !== "permission_denied_fallback"
    ) {
      return { ok: false, reason: "invalid_control_type" };
    }
    if (typeof timestamp !== "number") {
      return { ok: false, reason: "invalid_timestamp" };
    }
    return {
      ok: true,
      message: {
        type: "world:firstControl",
        attemptId,
        spawnId,
        controlType,
        timestamp,
      },
    };
  }

  if (type === "world:progress") {
    const { loaded, total, failedCount, timestamp } = event.data;
    if (
      typeof loaded !== "number" ||
      typeof total !== "number" ||
      typeof failedCount !== "number" ||
      typeof timestamp !== "number" ||
      !Number.isFinite(loaded) ||
      !Number.isFinite(total) ||
      total <= 0
    ) {
      return { ok: false, reason: "invalid_progress_payload" };
    }
    return {
      ok: true,
      message: {
        type: "world:progress",
        attemptId,
        spawnId,
        loaded,
        total,
        failedCount,
        timestamp,
      },
    };
  }

  if (type === "world:openCredits") {
    return {
      ok: true,
      message: { type: "world:openCredits", attemptId, spawnId },
    };
  }

  if (type === "world:requestFinish") {
    const { freshInput, timestamp } = event.data;
    if (freshInput !== true || typeof timestamp !== "number") {
      return { ok: false, reason: "unverified_finish_request" };
    }
    return {
      ok: true,
      message: {
        type: "world:requestFinish",
        attemptId,
        spawnId,
        freshInput: true,
        timestamp,
      },
    };
  }

  return { ok: false, reason: "unknown_message_type" };
}
