/**
 * Progressive Priority GLB Loader + Shared Draco Decoder + Frame-Spliced Mount Scheduler.
 *
 * Key guarantees:
 * 1. Delays actual network fetches for `deferred` assets until Stage 0 (`first_view`) completes
 *    and the first 3D frame is verified (hiding meshes is NOT enough — requests are queued before fetch).
 * 2. Caps concurrent GLB network/decode operations (default: 3) and shares a SINGLE
 *    `GLTFLoader` + `DRACOLoader` with `setWorkerLimit(2)` across the entire scene.
 * 3. Deduplicates in-flight fetches & caches parsed GLTF results keyed by versioned URL (`?v=<hash>`).
 * 4. Dynamically reprioritizes unstarted requests based on camera position/view direction
 *    and immediately hoists quick-nav targets (+ nearby assets) to the front of the queue.
 * 5. Splices Three.js scene mounting across animation frames so background buildings never stall FPS.
 */

import type { GLTF } from "three-stdlib";
import {
  DRACO_DECODER_PATH,
  HEAVY_DEFERRED_ASSET_IDS,
  type Vec3Tuple,
  type WorldAssetLoadStage,
} from "./world-scene-catalog.ts";

export const DEFAULT_MAX_CONCURRENT_GLB_REQUESTS = 3;
export const DEFAULT_DRACO_WORKER_LIMIT = 2;

export interface GlbLoadTaskSpec {
  assetId: string;
  url: string;
  stage: WorldAssetLoadStage;
  priorityRank: number;
  position?: Vec3Tuple;
}

export interface GlbLoaderTelemetry {
  maxConcurrencyLimit: number;
  dracoWorkerLimit: number;
  deferredEnabled: boolean;
  activeCount: number;
  queuedCount: number;
  cachedCount: number;
  maxObservedConcurrency: number;
  startedRequestsCount: number;
  duplicatePreventedCount: number;
  failedCount: number;
}

type FetchGlbFn<T> = (url: string) => Promise<T>;

interface QueueEntry<T> {
  assetId: string;
  url: string;
  stage: WorldAssetLoadStage;
  priorityRank: number;
  position: Vec3Tuple | null;
  hoistEpoch: number;
  enqueuedOrder: number;
  cameraScore: number;
  resolve: (value: T) => void;
  reject: (err: Error) => void;
  cancelled: boolean;
}

interface CameraState {
  pos: Vec3Tuple;
  fwdX: number;
  fwdZ: number;
}

function computeCameraScore(
  assetId: string,
  pos: Vec3Tuple | null,
  cam: CameraState | null,
  baseRank: number,
): number {
  if (!pos || !cam) return baseRank * 10;
  const dx = pos[0] - cam.pos[0];
  const dz = pos[2] - cam.pos[2];
  const dist = Math.hypot(dx, dz);
  const inv = dist > 0.001 ? 1 / dist : 0;
  const dot = (dx * cam.fwdX + dz * cam.fwdZ) * inv;

  // Strongly favor assets in front of camera (`dot > 0.25`) and close; deprioritize far/behind assets.
  const directionPenalty =
    dot >= 0.45 ? 0 : dot >= 0.0 ? 45 : dot >= -0.4 ? 120 : 210;
  const heavyPenalty = HEAVY_DEFERRED_ASSET_IDS.has(assetId) ? 140 : 0;
  return dist + directionPenalty + heavyPenalty + baseRank * 0.5;
}

export class WorldGlbLoadManager<T = GLTF> {
  private readonly maxConcurrent: number;
  private readonly dracoWorkerLimit: number;
  private readonly fetchGlb: FetchGlbFn<T>;

  private deferredEnabled = false;
  private activeCount = 0;
  private maxObservedConcurrency = 0;
  private startedRequestsCount = 0;
  private duplicatePreventedCount = 0;
  private failedCount = 0;
  private enqueueSeq = 0;
  private hoistSeq = 0;

  private readonly parsedCache = new Map<string, T>();
  private readonly inFlightByUrl = new Map<string, Promise<T>>();
  private readonly pendingByUrl = new Map<string, QueueEntry<T>>();
  private readonly hoistedAssets = new Map<string, number>();
  private cameraState: CameraState | null = null;

  constructor(options: {
    fetchGlb: FetchGlbFn<T>;
    maxConcurrent?: number;
    dracoWorkerLimit?: number;
  }) {
    this.fetchGlb = options.fetchGlb;
    this.maxConcurrent = Math.max(
      1,
      options.maxConcurrent ?? DEFAULT_MAX_CONCURRENT_GLB_REQUESTS,
    );
    this.dracoWorkerLimit = Math.max(
      1,
      options.dracoWorkerLimit ?? DEFAULT_DRACO_WORKER_LIMIT,
    );
  }

  getCached(url: string): T | undefined {
    return this.parsedCache.get(url);
  }

  isDeferredEnabled(): boolean {
    return this.deferredEnabled;
  }

  enableDeferredLoading(): void {
    if (this.deferredEnabled) return;
    this.deferredEnabled = true;
    this.pump();
  }

  /**
   * Update camera pose to dynamically reprioritize all unstarted deferred requests:
   * near & in-front models rise, far & behind models drop.
   */
  updateCameraFocus(pos: Vec3Tuple, target: Vec3Tuple): void {
    const dx = target[0] - pos[0];
    const dz = target[2] - pos[2];
    const len = Math.hypot(dx, dz) || 1;
    this.cameraState = {
      pos,
      fwdX: dx / len,
      fwdZ: dz / len,
    };

    for (const entry of this.pendingByUrl.values()) {
      entry.cameraScore = computeCameraScore(
        entry.assetId,
        entry.position,
        this.cameraState,
        entry.priorityRank,
      );
    }
  }

  /**
   * Hoists specific asset IDs (e.g., quick-nav target + immediate surroundings)
   * to the very front of the queue, allowing them to start immediately even if
   * general deferred streaming hasn't finished yet.
   */
  hoistAssets(assetIds: readonly string[]): void {
    if (assetIds.length === 0) return;
    const baseEpoch = ++this.hoistSeq * 1000;
    assetIds.forEach((id, idx) => {
      // Earlier entries in `assetIds` get a larger boost so the target building beats its neighbors.
      this.hoistedAssets.set(id, baseEpoch + (assetIds.length - idx));
    });

    for (const entry of this.pendingByUrl.values()) {
      const boost = this.hoistedAssets.get(entry.assetId);
      if (boost !== undefined) {
        entry.hoistEpoch = boost;
      }
    }
    this.pump();
  }

  /**
   * Clears cached/failed state for a single URL so per-asset retry fetches cleanly
   * without discarding any already loaded scene models.
   */
  invalidateUrl(url: string): void {
    this.parsedCache.delete(url);
  }

  /**
   * Requests a GLB asset through the priority queue.
   * Deduplicates against both `parsedCache` and `inFlightByUrl` / `pendingByUrl`.
   */
  load(spec: GlbLoadTaskSpec): {
    promise: Promise<T>;
    cancel: () => void;
  } {
    const cached = this.parsedCache.get(spec.url);
    if (cached !== undefined) {
      this.duplicatePreventedCount += 1;
      return {
        promise: Promise.resolve(cached),
        cancel: () => {},
      };
    }

    const inFlight = this.inFlightByUrl.get(spec.url);
    if (inFlight) {
      this.duplicatePreventedCount += 1;
      let cancelled = false;
      return {
        promise: inFlight.then((val) => {
          if (cancelled) throw new Error("GLB_LOAD_CANCELLED");
          return val;
        }),
        cancel: () => {
          cancelled = true;
        },
      };
    }

    // If an identical URL is already queued, upgrade its priority if needed and share its promise
    const existingPending = this.pendingByUrl.get(spec.url);
    if (existingPending && !existingPending.cancelled) {
      this.duplicatePreventedCount += 1;
      if (spec.stage === "first_view") {
        existingPending.stage = "first_view";
      }
      if (spec.priorityRank < existingPending.priorityRank) {
        existingPending.priorityRank = spec.priorityRank;
      }
      let cancelled = false;
      const shared = new Promise<T>((resolve, reject) => {
        const prevResolve = existingPending.resolve;
        const prevReject = existingPending.reject;
        existingPending.resolve = (v) => {
          prevResolve(v);
          if (!cancelled) resolve(v);
        };
        existingPending.reject = (e) => {
          prevReject(e);
          if (!cancelled) reject(e);
        };
      });
      this.pump();
      return {
        promise: shared,
        cancel: () => {
          cancelled = true;
        },
      };
    }

    let entry!: QueueEntry<T>;
    const promise = new Promise<T>((resolve, reject) => {
      const hoistEpoch = this.hoistedAssets.get(spec.assetId) ?? 0;
      entry = {
        assetId: spec.assetId,
        url: spec.url,
        stage: spec.stage,
        priorityRank: spec.priorityRank,
        position: spec.position ?? null,
        hoistEpoch,
        enqueuedOrder: ++this.enqueueSeq,
        cameraScore: computeCameraScore(
          spec.assetId,
          spec.position ?? null,
          this.cameraState,
          spec.priorityRank,
        ),
        resolve,
        reject,
        cancelled: false,
      };
      this.pendingByUrl.set(spec.url, entry);
    });

    this.pump();

    return {
      promise,
      cancel: () => {
        if (this.pendingByUrl.get(spec.url) === entry) {
          entry.cancelled = true;
          this.pendingByUrl.delete(spec.url);
        }
      },
    };
  }

  private pickNextEligible(): QueueEntry<T> | null {
    let best: QueueEntry<T> | null = null;
    for (const entry of this.pendingByUrl.values()) {
      if (entry.cancelled) continue;
      const eligible =
        entry.stage === "first_view" ||
        entry.hoistEpoch > 0 ||
        this.deferredEnabled;
      if (!eligible) continue;

      if (!best || this.comparePriority(entry, best) < 0) {
        best = entry;
      }
    }
    return best;
  }

  private comparePriority(a: QueueEntry<T>, b: QueueEntry<T>): number {
    // 1. Explicitly hoisted destinations (quick-nav clicks) come first (higher hoistEpoch wins)
    if (a.hoistEpoch !== b.hoistEpoch) {
      return b.hoistEpoch - a.hoistEpoch;
    }
    // 2. Stage 0 (`first_view`) always beats `deferred`
    if (a.stage !== b.stage) {
      return a.stage === "first_view" ? -1 : 1;
    }
    // 3. Within `first_view`, honor strict deterministic priorityRank order
    if (a.stage === "first_view") {
      if (a.priorityRank !== b.priorityRank) {
        return a.priorityRank - b.priorityRank;
      }
      return a.enqueuedOrder - b.enqueuedOrder;
    }
    // 4. Within `deferred`, honor dynamic cameraScore (near & in-front first, far/behind & heavy last)
    if (Math.abs(a.cameraScore - b.cameraScore) > 0.01) {
      return a.cameraScore - b.cameraScore;
    }
    if (a.priorityRank !== b.priorityRank) {
      return a.priorityRank - b.priorityRank;
    }
    return a.enqueuedOrder - b.enqueuedOrder;
  }

  private pump(): void {
    while (this.activeCount < this.maxConcurrent) {
      const next = this.pickNextEligible();
      if (!next) break;
      this.pendingByUrl.delete(next.url);
      this.startEntry(next);
    }
  }

  private startEntry(entry: QueueEntry<T>): void {
    this.activeCount += 1;
    this.startedRequestsCount += 1;
    if (this.activeCount > this.maxObservedConcurrency) {
      this.maxObservedConcurrency = this.activeCount;
    }

    const reqPromise = this.fetchGlb(entry.url)
      .then((gltf) => {
        this.parsedCache.set(entry.url, gltf);
        return gltf;
      })
      .catch((err) => {
        this.failedCount += 1;
        throw err instanceof Error ? err : new Error(String(err));
      })
      .finally(() => {
        this.inFlightByUrl.delete(entry.url);
        this.activeCount = Math.max(0, this.activeCount - 1);
        this.pump();
      });

    this.inFlightByUrl.set(entry.url, reqPromise);
    reqPromise.then(
      (gltf) => entry.resolve(gltf),
      (err) => entry.reject(err),
    );
  }

  getTelemetry(): GlbLoaderTelemetry {
    return {
      maxConcurrencyLimit: this.maxConcurrent,
      dracoWorkerLimit: this.dracoWorkerLimit,
      deferredEnabled: this.deferredEnabled,
      activeCount: this.activeCount,
      queuedCount: this.pendingByUrl.size,
      cachedCount: this.parsedCache.size,
      maxObservedConcurrency: this.maxObservedConcurrency,
      startedRequestsCount: this.startedRequestsCount,
      duplicatePreventedCount: this.duplicatePreventedCount,
      failedCount: this.failedCount,
    };
  }
}

/**
 * Frame-spliced mount scheduler: spreads Three.js scene attachment across animation frames
 * so loading multiple deferred buildings never triggers a long main-thread stall.
 */
interface MountJob {
  stage: WorldAssetLoadStage;
  cancelled: boolean;
  run: () => void;
}

class FrameMountScheduler {
  private readonly queue: MountJob[] = [];
  private rafId: number | null = null;

  schedule(stage: WorldAssetLoadStage, run: () => void): () => void {
    if (typeof window === "undefined" || typeof window.requestAnimationFrame !== "function") {
      run();
      return () => {};
    }
    const job: MountJob = { stage, cancelled: false, run };
    if (stage === "first_view") {
      // Insert ahead of deferred jobs while preserving FIFO among first_view jobs
      const firstDeferredIdx = this.queue.findIndex((j) => j.stage === "deferred");
      if (firstDeferredIdx === -1) {
        this.queue.push(job);
      } else {
        this.queue.splice(firstDeferredIdx, 0, job);
      }
    } else {
      this.queue.push(job);
    }
    this.ensureScheduled();
    return () => {
      job.cancelled = true;
    };
  }

  private ensureScheduled(): void {
    if (this.rafId !== null) return;
    this.rafId = window.requestAnimationFrame(() => {
      this.rafId = null;
      this.flushFrame();
    });
  }

  private flushFrame(): void {
    let mountedThisFrame = 0;
    let deferredMounted = 0;
    const frameStart = performance.now();

    while (this.queue.length > 0) {
      const next = this.queue[0];
      if (next.cancelled) {
        this.queue.shift();
        continue;
      }
      // At most 1 deferred model per animation frame, and up to 2 first_view models per frame
      if (next.stage === "deferred" && (deferredMounted >= 1 || mountedThisFrame >= 1)) {
        break;
      }
      if (next.stage === "first_view" && mountedThisFrame >= 2) {
        break;
      }
      // Respect frame budget (~6ms) after mounting at least 1 model
      if (mountedThisFrame > 0 && performance.now() - frameStart > 6) {
        break;
      }

      this.queue.shift();
      mountedThisFrame += 1;
      if (next.stage === "deferred") {
        deferredMounted += 1;
      }
      next.run();
    }

    if (this.queue.length > 0) {
      this.ensureScheduled();
    }
  }
}

let sharedManager: WorldGlbLoadManager<GLTF> | null = null;
let sharedLoaderPromise: Promise<{
  loadAsync: (url: string) => Promise<GLTF>;
}> | null = null;

export const frameMountScheduler = new FrameMountScheduler();

async function getSharedThreeGltfLoader(): Promise<{
  loadAsync: (url: string) => Promise<GLTF>;
}> {
  if (!sharedLoaderPromise) {
    sharedLoaderPromise = (async () => {
      const [{ GLTFLoader }, { DRACOLoader }] = await Promise.all([
        import("three/examples/jsm/loaders/GLTFLoader.js"),
        import("three/examples/jsm/loaders/DRACOLoader.js"),
      ]);
      const dracoLoader = new DRACOLoader();
      dracoLoader.setDecoderPath(DRACO_DECODER_PATH);
      dracoLoader.setWorkerLimit(DEFAULT_DRACO_WORKER_LIMIT);
      dracoLoader.preload();

      const gltfLoader = new GLTFLoader();
      gltfLoader.setDRACOLoader(dracoLoader);
      gltfLoader.setCrossOrigin("anonymous");
      return {
        loadAsync: (url: string) =>
          gltfLoader.loadAsync(url) as unknown as Promise<GLTF>,
      };
    })();
  }
  return sharedLoaderPromise;
}

export function getWorldGlbLoadManager(): WorldGlbLoadManager<GLTF> {
  if (!sharedManager) {
    sharedManager = new WorldGlbLoadManager<GLTF>({
      maxConcurrent: DEFAULT_MAX_CONCURRENT_GLB_REQUESTS,
      dracoWorkerLimit: DEFAULT_DRACO_WORKER_LIMIT,
      fetchGlb: async (url: string) => {
        const loader = await getSharedThreeGltfLoader();
        return loader.loadAsync(url);
      },
    });
  }
  return sharedManager;
}
