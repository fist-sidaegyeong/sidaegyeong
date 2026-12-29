"use client";

import { Html } from "@react-three/drei";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import {
  ACESFilmicToneMapping,
  PerspectiveCamera,
  Raycaster,
  Vector3,
  type Mesh,
  type Object3D,
} from "three";
import type { ResolvedGlbSelection } from "../../lib/id-validation.ts";
import { MIN_VERIFIED_FRAMES } from "../../lib/world-bridge.ts";
import { resolveJongnoBuildingCollision } from "../../lib/world-colliders.ts";
import {
  applyFreeLookDelta,
  isDoubleClickTap,
} from "../../lib/world-freelook.ts";
import { getWorldGlbLoadManager } from "../../lib/world-glb-loader.ts";
import {
  resolvePlayerNpcCollision,
  type NpcColliderBody,
} from "../../lib/world-npc-collision.ts";
import {
  ALL_EMBEDDED_ITEMS,
  BOOKSTORE_EMBEDDED_ITEMS,
  FIRST_PERSON_EYE_HEIGHT_M,
  GGC_PLAY_BUTTON_POSITION,
  JONGNO_VISIBLE_BASE_ASSETS,
  PLACE_BOOKSTORE_ASSET,
  WORLD_BUILDING_ASSETS,
  ZONE_HORIZON_GGC_HERO_ASSET,
  findWorldAssetByEntityId,
  localToWorldPoint,
  type CameraPreset,
  type WorldModelAsset,
  type WorldZoneId,
} from "../../lib/world-scene-catalog.ts";
import type {
  DiurnalPhase,
  WorldPlacementItem,
} from "../../types/sidaegyeong.ts";
import { AutumnSkyDome } from "./AutumnSkyDome.tsx";
import { NpcCrowdLayer } from "./NpcCrowdLayer.tsx";
import { PlacementMesh, type PlacementModelStatus } from "./PlacementMesh.tsx";
import {
  WorldModelNode,
  type EmbeddedPlacementInfo,
  type HoveredWorldItemInfo,
  type WorldAssetLoadStatus,
} from "./WorldModelNode.tsx";

export interface VerifiedFirstFrameInfo {
  canvasWidth: number;
  canvasHeight: number;
  frameCount: number;
  cameraValid: boolean;
}

interface WorldCanvasProps {
  placements: WorldPlacementItem[];
  embeddedPlacementIds: ReadonlySet<string>;
  inspectablePlacementIds: ReadonlySet<string>;
  selectedPlacementId: string | null;
  activePlaceId: string | null;
  activeZone: WorldZoneId;
  cameraPreset: CameraPreset;
  cameraPresetNonce: number;
  diurnalPhase: DiurnalPhase;
  isModalOpen: boolean;
  assetRetryNonces: Readonly<Record<string, number>>;
  placementRetryNonce: number;
  onSelectManifestPlacement: (
    selection: ResolvedGlbSelection,
    placement: WorldPlacementItem,
  ) => void;
  onSelectEmbeddedItem: (selection: ResolvedGlbSelection) => void;
  onHoverItemChange?: (item: HoveredWorldItemInfo | null) => void;
  onEnterPlace: (asset: WorldModelAsset) => void;
  onFocusExterior: (asset: WorldModelAsset) => void;
  onPlayGgcCutscene?: () => void;
  onAssetStatusChange: (
    assetId: string,
    status: WorldAssetLoadStatus,
    error?: string,
  ) => void;
  onEmbeddedPlacements: (
    assetId: string,
    items: EmbeddedPlacementInfo[],
  ) => void;
  onModelStatusChange?: (
    placementId: string,
    status: PlacementModelStatus,
  ) => void;
  onGlbError?: (placementId: string) => void;
  onCameraSettled?: (
    pos: [number, number, number],
    target: [number, number, number],
  ) => void;
  onFreeLookChange?: (active: boolean) => void;
  sceneReady?: boolean;
  onFirstFrameVerified?: (info: VerifiedFirstFrameInfo) => void;
  onRenderLost?: (reason: string) => void;
}

function DiurnalRendererSync({ exposure }: { exposure: number }) {
  const { gl } = useThree();
  useEffect(() => {
    gl.toneMappingExposure = exposure;
  }, [gl, exposure]);
  return null;
}

function FirstFrameReporter({
  sceneReady,
  onFirstFrameVerified,
  onRenderLost,
}: {
  sceneReady: boolean;
  onFirstFrameVerified?: (info: VerifiedFirstFrameInfo) => void;
  onRenderLost?: (reason: string) => void;
}) {
  const { gl } = useThree();
  const frameCountRef = useRef(0);
  const emittedRef = useRef(false);
  const contextLostRef = useRef(false);

  useEffect(() => {
    if (!sceneReady) {
      frameCountRef.current = 0;
      emittedRef.current = false;
    }
  }, [sceneReady]);

  useEffect(() => {
    const canvas = gl.domElement;
    const handleContextLost = () => {
      contextLostRef.current = true;
      frameCountRef.current = 0;
      emittedRef.current = false;
      onRenderLost?.("webglcontextlost");
    };
    const handleContextRestored = () => {
      contextLostRef.current = false;
      frameCountRef.current = 0;
      emittedRef.current = false;
    };

    canvas.addEventListener("webglcontextlost", handleContextLost);
    canvas.addEventListener("webglcontextrestored", handleContextRestored);
    return () => {
      canvas.removeEventListener("webglcontextlost", handleContextLost);
      canvas.removeEventListener("webglcontextrestored", handleContextRestored);
    };
  }, [gl, onRenderLost]);

  useFrame(({ gl: renderer, camera, scene }) => {
    if (
      !sceneReady ||
      emittedRef.current ||
      contextLostRef.current ||
      !onFirstFrameVerified
    ) {
      return;
    }

    const canvas = renderer.domElement;
    const hasCanvasSize =
      canvas.width > 0 &&
      canvas.height > 0 &&
      canvas.clientWidth > 0 &&
      canvas.clientHeight > 0;
    const cameraValid = Boolean(
      camera && (camera as { isCamera?: boolean }).isCamera,
    );
    const hasSceneContent = scene.children.length > 0;

    if (!hasCanvasSize || !cameraValid || !hasSceneContent) {
      return;
    }

    frameCountRef.current += 1;
    if (frameCountRef.current >= MIN_VERIFIED_FRAMES) {
      emittedRef.current = true;
      onFirstFrameVerified({
        canvasWidth: canvas.clientWidth,
        canvasHeight: canvas.clientHeight,
        frameCount: frameCountRef.current,
        cameraValid: true,
      });
    }
  });

  return null;
}

function isEditableKeyboardTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

const MOVE_KEY_CODES = new Set([
  "KeyW",
  "KeyA",
  "KeyS",
  "KeyD",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "ShiftLeft",
  "ShiftRight",
]);

const MIN_LOOK_PITCH_RAD = -0.58; // ~-33 deg downward
const MAX_LOOK_PITCH_RAD = 0.85;  // ~+49 deg upward (sky, Danseongsa, GGC dome)
const DEFAULT_CAMERA_FOV = 46;
const MIN_CAMERA_FOV = 32;
const MAX_CAMERA_FOV = 58;
const BG_WALL_PROBE_DIST_M = 0.72;
const BG_WALL_CLEARANCE_M = 0.52;

function normalizeAngleDelta(delta: number): number {
  let d = delta;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

function yawPitchFromLook(
  pos: readonly [number, number, number],
  target: readonly [number, number, number],
): { yaw: number; pitch: number } {
  const dx = target[0] - pos[0];
  const dy = target[1] - pos[1];
  const dz = target[2] - pos[2];
  const horiz = Math.hypot(dx, dz) || 1e-6;
  const yaw = Math.atan2(-dx, -dz);
  const pitch = Math.max(
    MIN_LOOK_PITCH_RAD,
    Math.min(MAX_LOOK_PITCH_RAD, Math.atan2(dy, horiz)),
  );
  return { yaw, pitch };
}

function isBackgroundWallMesh(obj: Object3D): obj is Mesh {
  const mesh = obj as Mesh;
  if (!mesh.isMesh || !mesh.visible) return false;
  const name = obj.name || "";
  return (
    name.includes("__houses_body") ||
    name.includes("__shops_body") ||
    name.includes("__shops_shutter_") ||
    name.includes("__wall") ||
    name.includes("__fence")
  );
}

/**
 * True First-Person Look-in-Place & Collision-Safe Pedestrian Controller:
 * - Double-click toggles Free-Look (mouse-follow) mode: moving the mouse turns the camera directly
 *   without holding a button (PointerLock with seamless cursor-delta fallback); double-click again
 *   or press Esc to release the cursor and click HUD buttons.
 * - Dragging while unlocked still rotates the protagonist's head in place (position 100% fixed).
 * - Mouse wheel smoothly zooms FOV (32..58 deg) without moving through walls.
 * - WASD / Arrow keys walk smoothly along the facing direction while preventing clipping through
 *   all 37 building OBBs (Layer A) and Tier-3 background wall meshes (Layer B).
 */
function CameraController({
  preset,
  nonce,
  isModalOpen,
  activePlaceId,
  npcCollidersRef,
  freeLookActiveRef,
  onCameraSettled,
  onFreeLookChange,
}: {
  preset: CameraPreset;
  nonce: number;
  isModalOpen: boolean;
  activePlaceId: string | null;
  npcCollidersRef: MutableRefObject<NpcColliderBody[]>;
  freeLookActiveRef: MutableRefObject<boolean>;
  onCameraSettled?: (
    pos: [number, number, number],
    target: [number, number, number],
  ) => void;
  onFreeLookChange?: (active: boolean) => void;
}) {
  const { camera, gl, scene } = useThree();
  const isInterior = activePlaceId !== null && preset.zone === "jongno";

  const animatingRef = useRef(false);
  const initializedRef = useRef(false);
  const prevZoneRef = useRef<WorldZoneId>(preset.zone);

  const desiredPosRef = useRef(new Vector3(...preset.position));
  const initialLook = yawPitchFromLook(preset.position, preset.target);
  const yawRef = useRef(initialLook.yaw);
  const pitchRef = useRef(initialLook.pitch);
  const targetYawRef = useRef(initialLook.yaw);
  const targetPitchRef = useRef(initialLook.pitch);
  const targetFovRef = useRef(DEFAULT_CAMERA_FOV);

  const pressedKeysRef = useRef<Set<string>>(new Set());
  const wasMovingRef = useRef(false);
  const draggingRef = useRef(false);
  const dragPointerIdRef = useRef<number | null>(null);
  const lastPointerRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const dragDistanceRef = useRef(0);
  const savedModalPoseRef = useRef<{
    pos: Vector3;
    yaw: number;
    pitch: number;
    fov: number;
  } | null>(null);
  const prevModalOpenRef = useRef(isModalOpen);
  const pointerLockGrantedRef = useRef(false);
  const freeLookLastPointerRef = useRef<{ x: number; y: number } | null>(null);
  const lastLeftDownRef = useRef<{ time: number; x: number; y: number } | null>(null);
  const lastFreeLookToggleMsRef = useRef(0);

  const forwardVecRef = useRef(new Vector3());
  const rightVecRef = useRef(new Vector3());
  const moveDeltaRef = useRef(new Vector3());
  const raycasterRef = useRef(new Raycaster());
  const rayOriginRef = useRef(new Vector3());
  const rayDirRef = useRef(new Vector3());
  const bgWallMeshesRef = useRef<Mesh[]>([]);
  const bgMeshScanTickRef = useRef(0);

  const reportCamera = () => {
    const yaw = yawRef.current;
    const pitch = pitchRef.current;
    const cosP = Math.cos(pitch);
    const lookX = camera.position.x - Math.sin(yaw) * cosP * 10;
    const lookY = camera.position.y + Math.sin(pitch) * 10;
    const lookZ = camera.position.z - Math.cos(yaw) * cosP * 10;

    const posTuple: [number, number, number] = [
      Number(camera.position.x.toFixed(3)),
      Number(camera.position.y.toFixed(3)),
      Number(camera.position.z.toFixed(3)),
    ];
    const targetTuple: [number, number, number] = [
      Number(lookX.toFixed(3)),
      Number(lookY.toFixed(3)),
      Number(lookZ.toFixed(3)),
    ];
    // Dynamically reprioritize unstarted deferred GLB fetches toward the active camera view
    getWorldGlbLoadManager().updateCameraFocus(posTuple, targetTuple);
    if (!onCameraSettled) return;
    onCameraSettled(posTuple, targetTuple);
  };

  useEffect(() => {
    camera.rotation.order = "YXZ";
    desiredPosRef.current.set(
      preset.position[0],
      preset.position[1],
      preset.position[2],
    );
    const nextLook = yawPitchFromLook(preset.position, preset.target);

    const zoneChanged = prevZoneRef.current !== preset.zone;
    prevZoneRef.current = preset.zone;
    targetFovRef.current = DEFAULT_CAMERA_FOV;
    // Any explicit preset or zone teleport (e.g. Historical Map -> GGC or Danseongsa)
    // invalidates the pre-modal camera snapshot so closing the map never snaps back to the old zone.
    savedModalPoseRef.current = null;

    if (!initializedRef.current || zoneChanged) {
      initializedRef.current = true;
      pressedKeysRef.current.clear();
      wasMovingRef.current = false;
      camera.position.copy(desiredPosRef.current);
      yawRef.current = nextLook.yaw;
      pitchRef.current = nextLook.pitch;
      targetYawRef.current = nextLook.yaw;
      targetPitchRef.current = nextLook.pitch;
      camera.rotation.set(pitchRef.current, yawRef.current, 0, "YXZ");
      if (camera instanceof PerspectiveCamera && camera.fov !== DEFAULT_CAMERA_FOV) {
        camera.fov = DEFAULT_CAMERA_FOV;
        camera.updateProjectionMatrix();
      }
      animatingRef.current = false;
      reportCamera();
      return;
    }

    targetYawRef.current = yawRef.current + normalizeAngleDelta(nextLook.yaw - yawRef.current);
    targetPitchRef.current = nextLook.pitch;
    animatingRef.current = true;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preset, nonce, camera]);

  const setFreeLookMode = (
    next: boolean,
    opts?: {
      requestLock?: boolean;
      skipExitLock?: boolean;
      initialPointer?: { x: number; y: number };
    },
  ) => {
    const canvas = gl.domElement;
    const prev = freeLookActiveRef.current;
    freeLookActiveRef.current = next;
    freeLookLastPointerRef.current = next ? (opts?.initialPointer ?? null) : null;
    draggingRef.current = false;
    dragPointerIdRef.current = null;

    if (next) {
      animatingRef.current = false;
      lastFreeLookToggleMsRef.current = performance.now();
      canvas.style.cursor = "crosshair";
      if (opts?.requestLock !== false && typeof canvas.requestPointerLock === "function") {
        try {
          const maybePromise = canvas.requestPointerLock() as unknown as Promise<void> | undefined;
          if (maybePromise && typeof maybePromise.catch === "function") {
            maybePromise.catch(() => {
              // Seamless fallback: cursor-delta mouse-follow remains active even if PointerLock is blocked.
            });
          }
        } catch {
          // Fallback mouse-follow stays active.
        }
      }
    } else {
      lastFreeLookToggleMsRef.current = performance.now();
      pointerLockGrantedRef.current = false;
      canvas.style.cursor = isModalOpen ? "default" : "grab";
      if (
        !opts?.skipExitLock &&
        typeof document !== "undefined" &&
        document.pointerLockElement === canvas &&
        typeof document.exitPointerLock === "function"
      ) {
        try {
          document.exitPointerLock();
        } catch {
          // Ignore exit errors.
        }
      }
      if (prev) {
        reportCamera();
      }
    }

    if (prev !== next) {
      onFreeLookChange?.(next);
    }
  };

  // Snapshot & restore exact camera pose across modal open/close transitions and clear stuck inputs.
  useEffect(() => {
    const wasOpen = prevModalOpenRef.current;
    prevModalOpenRef.current = isModalOpen;

    if (isModalOpen) {
      if (!wasOpen) {
        savedModalPoseRef.current = {
          pos: camera.position.clone(),
          yaw: yawRef.current,
          pitch: pitchRef.current,
          fov:
            camera instanceof PerspectiveCamera
              ? camera.fov
              : DEFAULT_CAMERA_FOV,
        };
      }
      pressedKeysRef.current.clear();
      wasMovingRef.current = false;
      draggingRef.current = false;
      dragPointerIdRef.current = null;
      if (freeLookActiveRef.current) {
        setFreeLookMode(false);
      }
      gl.domElement.style.cursor = "default";
    } else {
      if (wasOpen && savedModalPoseRef.current && !animatingRef.current) {
        const pose = savedModalPoseRef.current;
        camera.position.copy(pose.pos);
        yawRef.current = pose.yaw;
        pitchRef.current = pose.pitch;
        targetYawRef.current = pose.yaw;
        targetPitchRef.current = pose.pitch;
        targetFovRef.current = pose.fov;
        camera.rotation.set(pitchRef.current, yawRef.current, 0, "YXZ");
        if (camera instanceof PerspectiveCamera && camera.fov !== pose.fov) {
          camera.fov = pose.fov;
          camera.updateProjectionMatrix();
        }
      }
      savedModalPoseRef.current = null;
      gl.domElement.style.cursor = freeLookActiveRef.current ? "crosshair" : "grab";
    }
    reportCamera();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isModalOpen, gl]);

  // Pointer drag + double-click Free-Look mouse-follow + wheel FOV zoom + WASD/Arrow walking
  useEffect(() => {
    const canvas = gl.domElement;
    canvas.style.cursor = isModalOpen
      ? "default"
      : freeLookActiveRef.current
        ? "crosshair"
        : "grab";
    canvas.style.touchAction = "none";

    const clearInputs = () => {
      if (pressedKeysRef.current.size > 0) {
        pressedKeysRef.current.clear();
        if (wasMovingRef.current) {
          wasMovingRef.current = false;
          reportCamera();
        }
      }
      if (draggingRef.current) {
        draggingRef.current = false;
        dragPointerIdRef.current = null;
        canvas.style.cursor = isModalOpen ? "default" : "grab";
        reportCamera();
      }
      if (freeLookActiveRef.current) {
        setFreeLookMode(false);
      }
    };

    const onPointerDown = (event: PointerEvent) => {
      if (isModalOpen) return;
      if (event.pointerType === "mouse" && event.button !== 0) return;

      // Detect rapid double-click directly in pointerdown so exiting Free-Look works
      // reliably even in browsers that suppress native dblclick during PointerLock.
      if (event.pointerType === "mouse") {
        const now = performance.now();
        const isDbl = isDoubleClickTap(
          lastLeftDownRef.current,
          now,
          event.clientX,
          event.clientY,
          freeLookActiveRef.current,
        );
        if (isDbl && now - lastFreeLookToggleMsRef.current > 220) {
          lastLeftDownRef.current = null;
          setFreeLookMode(!freeLookActiveRef.current, {
            initialPointer: { x: event.clientX, y: event.clientY },
          });
          return;
        }
        lastLeftDownRef.current = { time: now, x: event.clientX, y: event.clientY };
      }

      if (freeLookActiveRef.current) {
        return;
      }

      if (
        document.activeElement instanceof HTMLElement &&
        document.activeElement !== canvas
      ) {
        document.activeElement.blur();
      }
      window.focus();

      draggingRef.current = true;
      dragPointerIdRef.current = event.pointerId;
      lastPointerRef.current = { x: event.clientX, y: event.clientY };
      dragDistanceRef.current = 0;
    };

    const onDoubleClick = (event: MouseEvent) => {
      if (isModalOpen) return;
      const now = performance.now();
      if (now - lastFreeLookToggleMsRef.current <= 260) {
        return;
      }
      event.preventDefault();
      lastLeftDownRef.current = null;
      setFreeLookMode(!freeLookActiveRef.current, {
        initialPointer: { x: event.clientX, y: event.clientY },
      });
    };

    const onFreeLookMouseMove = (event: MouseEvent) => {
      if (!freeLookActiveRef.current || isModalOpen) return;

      const isLocked = document.pointerLockElement === canvas;
      let dx = 0;
      let dy = 0;
      if (isLocked) {
        dx = event.movementX || 0;
        dy = event.movementY || 0;
      } else {
        if (!freeLookLastPointerRef.current) {
          freeLookLastPointerRef.current = { x: event.clientX, y: event.clientY };
          return;
        }
        dx = event.clientX - freeLookLastPointerRef.current.x;
        dy = event.clientY - freeLookLastPointerRef.current.y;
        freeLookLastPointerRef.current = { x: event.clientX, y: event.clientY };
      }

      if (dx === 0 && dy === 0) return;
      animatingRef.current = false;

      const fovScale =
        camera instanceof PerspectiveCamera
          ? camera.fov / DEFAULT_CAMERA_FOV
          : 1;
      const sensitivity = 0.0024 * fovScale;
      const next = applyFreeLookDelta(
        targetYawRef.current,
        targetPitchRef.current,
        dx,
        dy,
        sensitivity,
        MIN_LOOK_PITCH_RAD,
        MAX_LOOK_PITCH_RAD,
      );
      targetYawRef.current = next.yaw;
      targetPitchRef.current = next.pitch;
    };

    const onPointerLockChange = () => {
      const lockedToCanvas = document.pointerLockElement === canvas;
      if (lockedToCanvas) {
        pointerLockGrantedRef.current = true;
        canvas.style.cursor = "none";
      } else if (pointerLockGrantedRef.current) {
        pointerLockGrantedRef.current = false;
        if (freeLookActiveRef.current) {
          setFreeLookMode(false, { skipExitLock: true });
        }
      }
    };

    const onPointerMove = (event: PointerEvent) => {
      if (freeLookActiveRef.current) return;
      if (
        !draggingRef.current ||
        isModalOpen ||
        (dragPointerIdRef.current !== null &&
          event.pointerId !== dragPointerIdRef.current)
      ) {
        return;
      }

      const dx = event.clientX - lastPointerRef.current.x;
      const dy = event.clientY - lastPointerRef.current.y;
      lastPointerRef.current = { x: event.clientX, y: event.clientY };

      const step = Math.hypot(dx, dy);
      dragDistanceRef.current += step;
      if (dragDistanceRef.current > 4) {
        animatingRef.current = false;
        canvas.style.cursor = "grabbing";
      }

      const fovScale =
        camera instanceof PerspectiveCamera
          ? camera.fov / DEFAULT_CAMERA_FOV
          : 1;
      const sensitivity = 0.0036 * fovScale;
      // Intuitive panorama/head-look drag: position stays 100% fixed while head turns in place
      targetYawRef.current += dx * sensitivity;
      targetPitchRef.current = Math.max(
        MIN_LOOK_PITCH_RAD,
        Math.min(MAX_LOOK_PITCH_RAD, targetPitchRef.current + dy * sensitivity),
      );
    };

    const onPointerUp = (event: PointerEvent) => {
      if (
        !draggingRef.current ||
        (dragPointerIdRef.current !== null &&
          event.pointerId !== dragPointerIdRef.current)
      ) {
        return;
      }
      const moved = dragDistanceRef.current > 4;
      draggingRef.current = false;
      dragPointerIdRef.current = null;
      canvas.style.cursor = isModalOpen
        ? "default"
        : freeLookActiveRef.current
          ? "crosshair"
          : "grab";
      if (moved) {
        reportCamera();
      }
    };

    const onWheel = (event: WheelEvent) => {
      if (isModalOpen) return;
      event.preventDefault();
      targetFovRef.current = Math.max(
        MIN_CAMERA_FOV,
        Math.min(MAX_CAMERA_FOV, targetFovRef.current + event.deltaY * 0.025),
      );
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (isModalOpen) return;
      if (event.key === "Escape" && freeLookActiveRef.current) {
        event.preventDefault();
        setFreeLookMode(false);
        return;
      }
      if (event.isComposing || event.keyCode === 229) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (isEditableKeyboardTarget(event.target)) return;
      if (!MOVE_KEY_CODES.has(event.code)) return;

      if (
        event.code === "ArrowUp" ||
        event.code === "ArrowDown" ||
        event.code === "ArrowLeft" ||
        event.code === "ArrowRight"
      ) {
        event.preventDefault();
      }
      pressedKeysRef.current.add(event.code);
    };

    const onKeyUp = (event: KeyboardEvent) => {
      if (!MOVE_KEY_CODES.has(event.code)) return;
      pressedKeysRef.current.delete(event.code);
    };

    canvas.addEventListener("pointerdown", onPointerDown);
    canvas.addEventListener("dblclick", onDoubleClick);
    canvas.addEventListener("wheel", onWheel, { passive: false });
    window.addEventListener("mousemove", onFreeLookMouseMove);
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerUp);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", clearInputs);
    document.addEventListener("pointerlockchange", onPointerLockChange);
    document.addEventListener("visibilitychange", clearInputs);
    return () => {
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("dblclick", onDoubleClick);
      canvas.removeEventListener("wheel", onWheel);
      window.removeEventListener("mousemove", onFreeLookMouseMove);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", clearInputs);
      document.removeEventListener("pointerlockchange", onPointerLockChange);
      document.removeEventListener("visibilitychange", clearInputs);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isModalOpen, gl, camera]);

  useFrame((_, delta) => {
    if (isModalOpen) return;

    const clampedDelta = Math.min(delta, 0.1);

    // Smooth in-place head orientation (position never orbits!)
    const lookAlpha = 1 - Math.exp(-clampedDelta * 16);
    yawRef.current += (targetYawRef.current - yawRef.current) * lookAlpha;
    pitchRef.current += (targetPitchRef.current - pitchRef.current) * lookAlpha;
    camera.rotation.set(pitchRef.current, yawRef.current, 0, "YXZ");

    if (camera instanceof PerspectiveCamera) {
      const fovDiff = targetFovRef.current - camera.fov;
      if (Math.abs(fovDiff) > 0.02) {
        camera.fov += fovDiff * (1 - Math.exp(-clampedDelta * 12));
        camera.updateProjectionMatrix();
      }
    }

    const keys = pressedKeysRef.current;
    const forwardInput =
      (keys.has("KeyW") || keys.has("ArrowUp") ? 1 : 0) -
      (keys.has("KeyS") || keys.has("ArrowDown") ? 1 : 0);
    const strafeInput =
      (keys.has("KeyD") || keys.has("ArrowRight") ? 1 : 0) -
      (keys.has("KeyA") || keys.has("ArrowLeft") ? 1 : 0);

    if (forwardInput !== 0 || strafeInput !== 0) {
      animatingRef.current = false;
      wasMovingRef.current = true;

      const sinY = Math.sin(yawRef.current);
      const cosY = Math.cos(yawRef.current);
      const forward = forwardVecRef.current.set(-sinY, 0, -cosY);
      const right = rightVecRef.current.set(cosY, 0, -sinY);

      const moveDelta = moveDeltaRef.current.set(0, 0, 0);
      if (forwardInput !== 0) moveDelta.addScaledVector(forward, forwardInput);
      if (strafeInput !== 0) moveDelta.addScaledVector(right, strafeInput);
      if (moveDelta.lengthSq() > 1) moveDelta.normalize();

      const sprint = keys.has("ShiftLeft") || keys.has("ShiftRight");
      const baseSpeed = isInterior ? 2.8 : 6.4;
      const speed = sprint ? baseSpeed * 1.9 : baseSpeed;
      moveDelta.multiplyScalar(speed * clampedDelta);

      const minX = preset.zone === "ggc" ? -40 : -144;
      const maxX = preset.zone === "ggc" ? 40 : 144;
      const minZ = preset.zone === "ggc" ? 36 : -144;
      const maxZ = preset.zone === "ggc" ? 82 : 144;

      let nextX = Math.max(minX, Math.min(maxX, camera.position.x + moveDelta.x));
      let nextZ = Math.max(minZ, Math.min(maxZ, camera.position.z + moveDelta.z));

      if (preset.zone === "jongno") {
        // Layer A: Exact 2D OBB solid collision across all 37 Jongno buildings & fenced lots
        [nextX, nextZ] = resolveJongnoBuildingCollision(
          nextX,
          nextZ,
          activePlaceId,
        );

        // Layer B: Lightweight horizontal raycast against loaded Tier-3 background hanok/shop walls
        if (!activePlaceId) {
          bgMeshScanTickRef.current += 1;
          if (
            bgWallMeshesRef.current.length === 0 ||
            bgMeshScanTickRef.current % 90 === 0
          ) {
            const collected: Mesh[] = [];
            scene.traverse((obj) => {
              if (isBackgroundWallMesh(obj)) {
                collected.push(obj);
              }
            });
            bgWallMeshesRef.current = collected;
          }

          const stepX = nextX - camera.position.x;
          const stepZ = nextZ - camera.position.z;
          const stepLen = Math.hypot(stepX, stepZ);
          if (stepLen > 1e-4 && bgWallMeshesRef.current.length > 0) {
            const dirX = stepX / stepLen;
            const dirZ = stepZ / stepLen;
            const rc = raycasterRef.current;
            rc.near = 0.05;
            rc.far = Math.max(BG_WALL_PROBE_DIST_M, stepLen + BG_WALL_CLEARANCE_M);
            rayOriginRef.current.set(camera.position.x, 1.0, camera.position.z);

            let blocked = false;
            for (const angleOffset of [0, 0.45, -0.45]) {
              const ca = Math.cos(angleOffset);
              const sa = Math.sin(angleOffset);
              rayDirRef.current.set(
                dirX * ca - dirZ * sa,
                0,
                dirX * sa + dirZ * ca,
              );
              rc.set(rayOriginRef.current, rayDirRef.current);
              const hits = rc.intersectObjects(bgWallMeshesRef.current, false);
              if (
                hits.length > 0 &&
                hits[0].distance < stepLen + BG_WALL_CLEARANCE_M
              ) {
                blocked = true;
                break;
              }
            }

            if (blocked) {
              // Slide along X or Z independently if one axis stays clear
              let slideX = camera.position.x;
              let slideZ = camera.position.z;

              if (Math.abs(stepX) > 1e-4) {
                rayDirRef.current.set(Math.sign(stepX), 0, 0);
                rc.far = Math.abs(stepX) + BG_WALL_CLEARANCE_M;
                rc.set(rayOriginRef.current, rayDirRef.current);
                if (rc.intersectObjects(bgWallMeshesRef.current, false).length === 0) {
                  slideX = nextX;
                }
              }
              if (Math.abs(stepZ) > 1e-4) {
                rayDirRef.current.set(0, 0, Math.sign(stepZ));
                rc.far = Math.abs(stepZ) + BG_WALL_CLEARANCE_M;
                rc.set(rayOriginRef.current, rayDirRef.current);
                if (rc.intersectObjects(bgWallMeshesRef.current, false).length === 0) {
                  slideZ = nextZ;
                }
              }
              [nextX, nextZ] = resolveJongnoBuildingCollision(
                slideX,
                slideZ,
                activePlaceId,
              );
            }
          }
        }

        // Layer C: Solid NPC collision (walking pedestrians + static storefront/plaza/indoor NPCs)
        if (npcCollidersRef.current.length > 0) {
          const playerFootY = Math.max(
            0,
            preset.position[1] - FIRST_PERSON_EYE_HEIGHT_M,
          );
          [nextX, nextZ] = resolvePlayerNpcCollision(
            nextX,
            nextZ,
            playerFootY,
            npcCollidersRef.current,
            activePlaceId,
          );
        }
      }

      const eyeY = Math.max(
        preset.minCameraY,
        Math.min(preset.maxCameraY, preset.position[1]),
      );
      camera.position.set(nextX, eyeY, nextZ);
      return;
    }

    if (wasMovingRef.current) {
      wasMovingRef.current = false;
      reportCamera();
    }

    if (animatingRef.current) {
      const alpha = 1 - Math.exp(-clampedDelta * 5.2);
      camera.position.lerp(desiredPosRef.current, alpha);
      if (
        camera.position.distanceToSquared(desiredPosRef.current) < 0.002 &&
        Math.abs(targetYawRef.current - yawRef.current) < 0.003 &&
        Math.abs(targetPitchRef.current - pitchRef.current) < 0.003
      ) {
        camera.position.copy(desiredPosRef.current);
        yawRef.current = targetYawRef.current;
        pitchRef.current = targetPitchRef.current;
        camera.rotation.set(pitchRef.current, yawRef.current, 0, "YXZ");
        animatingRef.current = false;
        reportCamera();
      }
    }
  });

  return null;
}

const DISCOVERY_PROXIMITY_M = 6.5;

function resolveInspectableWorldPosition(
  placement: WorldPlacementItem,
): [number, number, number] {
  const embedded = ALL_EMBEDDED_ITEMS.find(
    (item) => item.placement_id === placement.placement_id,
  );
  if (embedded) {
    const parent = findWorldAssetByEntityId(embedded.place_id);
    if (parent) {
      const worldPt = localToWorldPoint(parent, [
        embedded.localPosition[0],
        embedded.localPosition[1] + 0.24,
        embedded.localPosition[2],
      ]);
      return [worldPt[0], worldPt[1], worldPt[2]];
    }
  }

  if (placement.place_id && placement.placement_scope === "interior") {
    const parent = findWorldAssetByEntityId(placement.place_id);
    if (parent) {
      const worldPt = localToWorldPoint(parent, [
        placement.position.x,
        placement.position.y + 0.24,
        placement.position.z,
      ]);
      return [worldPt[0], worldPt[1], worldPt[2]];
    }
  }

  return [
    placement.position.x,
    placement.position.y + 0.24,
    placement.position.z,
  ];
}

function shortDiscoveryLabel(placement: WorldPlacementItem): string {
  if (placement.placement_id === "item_book_nim__i_01") {
    return "『님의 침묵』 · 중앙 평대";
  }
  if (placement.placement_id === "item_book_nim__i_02") {
    return "『님의 침묵』 · 서가 진열본";
  }
  if (placement.placement_id === "item_arirang_flyer__i_01") {
    return "〈아리랑〉 선전지 · 단성사 앞";
  }
  if (placement.placement_id === "item_danseong_ticket_booth__i_01") {
    return "단성사 매표 창구";
  }
  if (placement.placement_id === "item_danseong_signboards__i_01") {
    return "단성사 5칸 그림 간판";
  }
  if (placement.placement_id === "item_danseong_seating__i_01") {
    return "단성사 1·2층 객석";
  }
  return placement.label_ko;
}

/**
 * Renders subtle white focus ring + short accessible label ONLY on nearby
 * server-verified inspectable placements (never on unmapped props, never forcing camera moves).
 */
function InspectableDiscoveryMarkers({
  placements,
  isModalOpen,
  selectedPlacementId,
  onSelectPlacement,
}: {
  placements: readonly WorldPlacementItem[];
  isModalOpen: boolean;
  selectedPlacementId: string | null;
  onSelectPlacement: (
    selection: ResolvedGlbSelection,
    placement: WorldPlacementItem,
  ) => void;
}) {
  const { camera } = useThree();
  const [nearbyIds, setNearbyIds] = useState<string[]>([]);
  const lastCheckRef = useRef(0);

  const markerTargets = useMemo(
    () =>
      placements
        .filter((p) => p.interactive && p.inspectable !== false)
        .map((placement) => ({
          placement,
          worldPos: resolveInspectableWorldPosition(placement),
        })),
    [placements],
  );

  useFrame(({ clock }) => {
    if (isModalOpen || markerTargets.length === 0) return;
    const now = clock.elapsedTime;
    if (now - lastCheckRef.current < 0.18) return;
    lastCheckRef.current = now;

    const nextIds: string[] = [];
    for (const item of markerTargets) {
      const dx = camera.position.x - item.worldPos[0];
      const dy = camera.position.y - item.worldPos[1];
      const dz = camera.position.z - item.worldPos[2];
      const dist = Math.hypot(dx, dy, dz);
      if (dist <= DISCOVERY_PROXIMITY_M) {
        nextIds.push(item.placement.placement_id);
      }
    }

    setNearbyIds((prev) => {
      if (
        prev.length === nextIds.length &&
        prev.every((id, i) => id === nextIds[i])
      ) {
        return prev;
      }
      return nextIds;
    });
  });

  if (isModalOpen || nearbyIds.length === 0) {
    return null;
  }

  return (
    <>
      {markerTargets
        .filter((item) => nearbyIds.includes(item.placement.placement_id))
        .map(({ placement, worldPos }) => {
          const isSelected = selectedPlacementId === placement.placement_id;
          return (
            <Html
              key={`discover_${placement.placement_id}`}
              position={worldPos}
              center
              zIndexRange={[16, 0]}
            >
              <button
                type="button"
                className={`world-discovery-marker ${isSelected ? "is-selected" : ""}`}
                data-discovery-placement={placement.placement_id}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectPlacement(
                    {
                      entity_id: placement.entity_id,
                      placement_id: placement.placement_id,
                      place_id: placement.place_id,
                      era_variant: placement.era_variant,
                      interactive: placement.interactive,
                      clicked_node_name: `${placement.placement_id}__p_cover`,
                      resolved_via: "extras_parent_walk",
                    },
                    placement,
                  );
                }}
                aria-label={`${shortDiscoveryLabel(placement)} 사료 카드 열기`}
              >
                <span className="world-discovery-ring" aria-hidden="true">
                  <span className="world-discovery-dot" />
                </span>
                <span className="world-discovery-label">
                  {shortDiscoveryLabel(placement)}
                </span>
              </button>
            </Html>
          );
        })}
    </>
  );
}

export function WorldCanvas({
  placements,
  embeddedPlacementIds,
  inspectablePlacementIds,
  selectedPlacementId,
  activePlaceId,
  activeZone,
  cameraPreset,
  cameraPresetNonce,
  diurnalPhase,
  isModalOpen,
  assetRetryNonces,
  placementRetryNonce,
  onSelectManifestPlacement,
  onSelectEmbeddedItem,
  onHoverItemChange,
  onEnterPlace,
  onFocusExterior,
  onPlayGgcCutscene,
  onAssetStatusChange,
  onEmbeddedPlacements,
  onModelStatusChange,
  onGlbError,
  onCameraSettled,
  onFreeLookChange,
  sceneReady = false,
  onFirstFrameVerified,
  onRenderLost,
}: WorldCanvasProps) {
  const isDay = diurnalPhase === "day";
  const npcCollidersRef = useRef<NpcColliderBody[]>([]);
  const freeLookActiveRef = useRef(false);

  // Never double-place a standalone book GLB when that placement_id is already embedded inside a loaded building GLB,
  // and never mount a standalone PlacementMesh for embedded-only placements that have no standalone GLB URL.
  const standalonePlacements = useMemo(
    () =>
      placements.filter(
        (p) => Boolean(p.glb_url) && !embeddedPlacementIds.has(p.placement_id),
      ),
    [placements, embeddedPlacementIds],
  );

  // Subtle warm interior fill light positioned inside place_bookstore ceiling so books & shelves are clearly legible.
  const bookstoreLightPos = useMemo(
    () => localToWorldPoint(PLACE_BOOKSTORE_ASSET, [0, 2.55, -0.4]),
    [],
  );

  // 1926-10-01 crystal-clear early-autumn sky fallback + clean far atmospheric perspective
  const skyColor = isDay ? "#2d82e0" : "#112d66";
  const fogColor = isDay ? "#8cc7f6" : "#234780";
  const fogNear = isDay ? 320 : 280;
  const fogFar = isDay ? 2100 : 1750;
  const exposure = isDay ? 1.04 : 1.18;

  return (
    <Canvas
      shadows
      dpr={[1, 1.5]}
      gl={{
        antialias: true,
        powerPreference: "high-performance",
        toneMapping: ACESFilmicToneMapping,
        toneMappingExposure: exposure,
      }}
      camera={{
        position: [
          cameraPreset.position[0],
          cameraPreset.position[1],
          cameraPreset.position[2],
        ],
        fov: 46,
        near: 0.1,
        far: 2600,
      }}
      style={{ width: "100%", height: "100%", background: skyColor }}
    >
      <DiurnalRendererSync exposure={exposure} />
      <color attach="background" args={[skyColor]} />
      <AutumnSkyDome diurnalPhase={diurnalPhase} />
      <fog attach="fog" args={[fogColor, fogNear, fogFar]} />

      {/* 1926-10-01 crystal-clear early-autumn afternoon vs cloudless luminous cobalt twilight & warm gaslit 19:30 evening */}
      <hemisphereLight
        args={[
          isDay ? "#8ecbff" : "#8cb8ff",
          isDay ? "#857058" : "#6d5843",
          isDay ? 0.95 : 1.15,
        ]}
      />
      <ambientLight
        intensity={isDay ? 0.34 : 0.62}
        color={isDay ? "#fff8ec" : "#dce8ff"}
      />
      <directionalLight
        position={isDay ? [85, 115, 65] : [-40, 60, -30]}
        intensity={isDay ? 1.95 : 1.15}
        color={isDay ? "#fff1d4" : "#c8dfff"}
        castShadow
        shadow-mapSize-width={1024}
        shadow-mapSize-height={1024}
        shadow-camera-near={10}
        shadow-camera-far={340}
        shadow-camera-left={-130}
        shadow-camera-right={130}
        shadow-camera-top={130}
        shadow-camera-bottom={-130}
      />
      {!isDay && (
        <directionalLight
          position={[60, 45, 50]}
          intensity={0.42}
          color="#ffcf94"
        />
      )}

      {/* Bookstore interior illumination & warm evening street/plaza gaslight pools (Jongno zone only) */}
      {activeZone === "jongno" && (
        <>
          <pointLight
            position={[
              bookstoreLightPos[0],
              bookstoreLightPos[1],
              bookstoreLightPos[2],
            ]}
            intensity={isDay ? 2.4 : 5.5}
            distance={isDay ? 11 : 13}
            decay={isDay ? 1.6 : 1.4}
            color="#ffe2b4"
          />
          {!isDay && (
            <>
              {/* Central Jongno intersection & bookstore frontage warm streetlamp glow */}
              <pointLight
                position={[24, 9.5, 4]}
                intensity={9.0}
                distance={85}
                decay={1.35}
                color="#ffd396"
              />
              {/* Jongno Night Market carbide gas lamps illuminating all 4 stalls & crowd */}
              <pointLight
                position={[-46, 5.2, 13.9]}
                intensity={14.0}
                distance={58}
                decay={1.35}
                color="#ffdf9e"
              />
              {/* Danseongsa front plaza & 〈Arirang〉 premiere marquee glow */}
              <pointLight
                position={[21, 7.5, -42]}
                intensity={14.0}
                distance={65}
                decay={1.35}
                color="#ffd99c"
              />
              {/* Danseongsa interior cinema ambient so 1F/2F audience & police dais read clearly */}
              <pointLight
                position={[21, 5.5, -57.5]}
                intensity={8.5}
                distance={30}
                decay={1.4}
                color="#ffe2b0"
              />
              {/* Donhwamun-ro west dining street (Seolleongtang, Seonsuljip, Myeongwolgwan) */}
              <pointLight
                position={[-36, 7.5, -50]}
                intensity={11.0}
                distance={68}
                decay={1.35}
                color="#ffd191"
              />
            </>
          )}
        </>
      )}

      {activeZone === "jongno" ? (
        <>
          {/* Real 300x300m Jongno terrain, Tier-3 quadrant backgrounds & mountain horizon (GGC omitted from intersection sightline) */}
          {JONGNO_VISIBLE_BASE_ASSETS.map((asset) => (
            <WorldModelNode
              key={asset.id}
              asset={asset}
              retryNonce={assetRetryNonces[asset.id] ?? 0}
              diurnalPhase={diurnalPhase}
              selectedPlacementId={selectedPlacementId}
              activePlaceId={activePlaceId}
              inspectablePlacementIds={inspectablePlacementIds}
              isFreeLookActiveRef={freeLookActiveRef}
              onStatusChange={onAssetStatusChange}
              onSelectItem={onSelectEmbeddedItem}
              onHoverItemChange={onHoverItemChange}
              onEnterPlace={onEnterPlace}
              onFocusExterior={onFocusExterior}
            />
          ))}

          {/* Real Tier 1 enterable buildings (bookstore, danseongsa, seolleongtang, ...) & Tier 2 exterior buildings */}
          {WORLD_BUILDING_ASSETS.map((asset) => (
            <WorldModelNode
              key={asset.id}
              asset={asset}
              retryNonce={assetRetryNonces[asset.id] ?? 0}
              diurnalPhase={diurnalPhase}
              selectedPlacementId={selectedPlacementId}
              activePlaceId={activePlaceId}
              inspectablePlacementIds={inspectablePlacementIds}
              isFreeLookActiveRef={freeLookActiveRef}
              onStatusChange={onAssetStatusChange}
              onEmbeddedPlacements={onEmbeddedPlacements}
              onSelectItem={onSelectEmbeddedItem}
              onHoverItemChange={onHoverItemChange}
              onEnterPlace={onEnterPlace}
              onFocusExterior={onFocusExterior}
            />
          ))}

          {/* Standalone manifest placements NOT already embedded inside a loaded building GLB */}
          {standalonePlacements.map((placement) => (
            <PlacementMesh
              key={placement.placement_id}
              placement={placement}
              retryNonce={placementRetryNonce}
              isSelected={placement.placement_id === selectedPlacementId}
              isFreeLookActiveRef={freeLookActiveRef}
              onSelect={onSelectManifestPlacement}
              onHoverItemChange={onHoverItemChange}
              onModelStatusChange={onModelStatusChange}
              onGlbError={onGlbError}
            />
          ))}

          {/* Crisp white focus ring + short label on nearby verified inspectable objects (0 forced camera moves) */}
          <InspectableDiscoveryMarkers
            placements={placements}
            isModalOpen={isModalOpen}
            selectedPlacementId={selectedPlacementId}
            onSelectPlacement={onSelectManifestPlacement}
          />

          {/* 1926 Jongno street pedestrians, storefront browsers, and Danseongsa audience/police seat */}
          <NpcCrowdLayer
            diurnalPhase={diurnalPhase}
            npcCollidersRef={npcCollidersRef}
          />
        </>
      ) : (
        <>
          {/* Full 1:1 Hero Plaza GLB for Joseon Government-General Building reached via Historical Map fast-travel */}
          <WorldModelNode
            key={ZONE_HORIZON_GGC_HERO_ASSET.id}
            asset={ZONE_HORIZON_GGC_HERO_ASSET}
            retryNonce={assetRetryNonces[ZONE_HORIZON_GGC_HERO_ASSET.id] ?? 0}
            diurnalPhase={diurnalPhase}
            selectedPlacementId={selectedPlacementId}
            activePlaceId={activePlaceId}
            inspectablePlacementIds={inspectablePlacementIds}
            onStatusChange={onAssetStatusChange}
            onSelectItem={onSelectEmbeddedItem}
            onHoverItemChange={onHoverItemChange}
            onEnterPlace={onEnterPlace}
            onFocusExterior={onFocusExterior}
          />
          {!isModalOpen && onPlayGgcCutscene && (
            <Html
              position={[
                GGC_PLAY_BUTTON_POSITION[0],
                GGC_PLAY_BUTTON_POSITION[1],
                GGC_PLAY_BUTTON_POSITION[2],
              ]}
              center
              zIndexRange={[18, 0]}
            >
              <button
                type="button"
                className="ggc-play-hotspot"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  onPlayGgcCutscene();
                }}
                aria-label="조선총독부 컷신 재생 (그 터의 백 년)"
                title="조선총독부 컷신 재생"
              >
                <span className="ggc-play-pulse" aria-hidden="true" />
                <span className="ggc-play-circle" aria-hidden="true">
                  <svg
                    width="28"
                    height="28"
                    viewBox="0 0 24 24"
                    fill="currentColor"
                  >
                    <path d="M8 5.14v13.72a1 1 0 0 0 1.53.85l10.6-6.86a1 1 0 0 0 0-1.7L9.53 4.29A1 1 0 0 0 8 5.14Z" />
                  </svg>
                </span>
                <span className="ggc-play-label">컷신 재생</span>
              </button>
            </Html>
          )}
          {isDay ? (
            /* Soft southern sunlit plaza bounce fill so the pale 1926 granite colonnade & portico stay luminous without losing balcony shadows */
            <directionalLight
              position={[-28, 22, 95]}
              intensity={0.32}
              color="#f2f7ff"
            />
          ) : (
            <pointLight
              position={[0, 14, 38]}
              intensity={10.5}
              distance={110}
              decay={1.3}
              color="#ffdca0"
            />
          )}
        </>
      )}

      <CameraController
        preset={cameraPreset}
        nonce={cameraPresetNonce}
        isModalOpen={isModalOpen}
        activePlaceId={activePlaceId}
        npcCollidersRef={npcCollidersRef}
        freeLookActiveRef={freeLookActiveRef}
        onCameraSettled={onCameraSettled}
        onFreeLookChange={onFreeLookChange}
      />

      <FirstFrameReporter
        sceneReady={sceneReady}
        onFirstFrameVerified={onFirstFrameVerified}
        onRenderLost={onRenderLost}
      />
    </Canvas>
  );
}
