import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { WorldGlbLoadManager } from "./world-glb-loader.ts";

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (err: Error) => void;
}

function makeDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (err: Error) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("WorldGlbLoadManager (progressive queue, concurrency cap, deduplication, hoisting)", () => {
  it("delays deferred GLB network requests until deferred loading is enabled and caps concurrency at 3", async () => {
    const started: string[] = [];
    const deferreds = new Map<string, Deferred<string>>();

    const manager = new WorldGlbLoadManager<string>({
      maxConcurrent: 3,
      dracoWorkerLimit: 2,
      fetchGlb: (url) => {
        started.push(url);
        const d = makeDeferred<string>();
        deferreds.set(url, d);
        return d.promise;
      },
    });

    // Enqueue 4 first_view assets + 2 deferred assets
    const fv1 = manager.load({ assetId: "world_terrain", url: "/models/world_terrain.v1.glb?v=1", stage: "first_view", priorityRank: 1 });
    const fv2 = manager.load({ assetId: "place_bookstore", url: "/models/place_bookstore.v1.glb?v=1", stage: "first_view", priorityRank: 2 });
    const fv3 = manager.load({ assetId: "place_danseongsa", url: "/models/place_danseongsa.v1.glb?v=1", stage: "first_view", priorityRank: 3 });
    const fv4 = manager.load({ assetId: "world_horizon", url: "/models/world_horizon.v1.glb?v=1", stage: "first_view", priorityRank: 4 });
    const def1 = manager.load({ assetId: "place_myeongwolgwan", url: "/models/place_myeongwolgwan.v1.glb?v=1", stage: "deferred", priorityRank: 80, position: [-54.5, 0, -41.5] });
    const def2 = manager.load({ assetId: "place_gugilgwan", url: "/models/place_gugilgwan.v1.glb?v=1", stage: "deferred", priorityRank: 82, position: [-85.0, 0, 138.0] });

    // Only 3 first_view requests should have started; 0 deferred!
    assert.deepEqual(started, [
      "/models/world_terrain.v1.glb?v=1",
      "/models/place_bookstore.v1.glb?v=1",
      "/models/place_danseongsa.v1.glb?v=1",
    ]);
    assert.equal(manager.getTelemetry().maxObservedConcurrency, 3);

    // Finish all 4 first_view assets
    deferreds.get("/models/world_terrain.v1.glb?v=1")!.resolve("terrain");
    await fv1.promise;
    assert.equal(started.includes("/models/world_horizon.v1.glb?v=1"), true);
    assert.equal(started.includes("/models/place_myeongwolgwan.v1.glb?v=1"), false);

    deferreds.get("/models/place_bookstore.v1.glb?v=1")!.resolve("bookstore");
    deferreds.get("/models/place_danseongsa.v1.glb?v=1")!.resolve("danseongsa");
    deferreds.get("/models/world_horizon.v1.glb?v=1")!.resolve("horizon");
    await Promise.all([fv2.promise, fv3.promise, fv4.promise]);

    // Still ZERO deferred requests until explicitly enabled after first frame!
    assert.equal(started.length, 4);

    // Enable deferred loading -> deferred assets now start
    manager.enableDeferredLoading();
    assert.equal(started.includes("/models/place_myeongwolgwan.v1.glb?v=1"), true);
    assert.equal(started.includes("/models/place_gugilgwan.v1.glb?v=1"), true);

    deferreds.get("/models/place_myeongwolgwan.v1.glb?v=1")!.resolve("mwg");
    deferreds.get("/models/place_gugilgwan.v1.glb?v=1")!.resolve("gig");
    assert.deepEqual(await Promise.all([def1.promise, def2.promise]), ["mwg", "gig"]);
    assert.equal(manager.getTelemetry().maxObservedConcurrency, 3);
  });

  it("deduplicates in-flight and cached requests per versioned URL", async () => {
    let fetchCount = 0;
    const d = makeDeferred<string>();
    const manager = new WorldGlbLoadManager<string>({
      maxConcurrent: 3,
      fetchGlb: () => {
        fetchCount += 1;
        return d.promise;
      },
    });

    const a = manager.load({ assetId: "place_bookstore", url: "/models/place_bookstore.v1.glb?v=aaa", stage: "first_view", priorityRank: 1 });
    const b = manager.load({ assetId: "place_bookstore", url: "/models/place_bookstore.v1.glb?v=aaa", stage: "first_view", priorityRank: 1 });
    assert.equal(fetchCount, 1);

    d.resolve("parsed_scene");
    assert.deepEqual(await Promise.all([a.promise, b.promise]), ["parsed_scene", "parsed_scene"]);

    const c = manager.load({ assetId: "place_bookstore", url: "/models/place_bookstore.v1.glb?v=aaa", stage: "first_view", priorityRank: 1 });
    assert.equal(await c.promise, "parsed_scene");
    assert.equal(fetchCount, 1);
    assert.equal(manager.getTelemetry().duplicatePreventedCount, 2);
  });

  it("hoists quick-nav target to the front of pending queue ahead of heavy or distant deferred models", async () => {
    const started: string[] = [];
    const deferreds = new Map<string, Deferred<string>>();

    const manager = new WorldGlbLoadManager<string>({
      maxConcurrent: 1,
      fetchGlb: (url) => {
        started.push(url);
        const d = makeDeferred<string>();
        deferreds.set(url, d);
        return d.promise;
      },
    });
    manager.enableDeferredLoading();

    const first = manager.load({ assetId: "a", url: "/models/a.glb", stage: "deferred", priorityRank: 10, position: [10, 0, 10] });
    const b = manager.load({ assetId: "place_seolleongtang", url: "/models/b.glb", stage: "deferred", priorityRank: 20, position: [20, 0, 20] });
    const hoistedTarget = manager.load({ assetId: "place_myeongwolgwan", url: "/models/mwg.glb", stage: "deferred", priorityRank: 90, position: [-54, 0, -41] });

    // User clicks quick-nav button for 명월관
    manager.hoistAssets(["place_myeongwolgwan"]);

    // Complete currently active slot -> hoisted target must start BEFORE `place_seolleongtang`
    deferreds.get("/models/a.glb")!.resolve("a");
    await first.promise;
    assert.equal(started[1], "/models/mwg.glb");

    deferreds.get("/models/mwg.glb")!.resolve("mwg");
    await hoistedTarget.promise;
    assert.equal(started[2], "/models/b.glb");
    deferreds.get("/models/b.glb")!.resolve("b");
    await b.promise;
  });

  it("reprioritizes unstarted deferred assets toward camera direction and deprioritizes far behind assets", async () => {
    const started: string[] = [];
    const deferreds = new Map<string, Deferred<string>>();

    const manager = new WorldGlbLoadManager<string>({
      maxConcurrent: 1,
      fetchGlb: (url) => {
        started.push(url);
        const d = makeDeferred<string>();
        deferreds.set(url, d);
        return d.promise;
      },
    });
    manager.enableDeferredLoading();

    const blocker = manager.load({ assetId: "blocker", url: "/models/blocker.glb", stage: "first_view", priorityRank: 1 });
    const behindFar = manager.load({ assetId: "place_behind", url: "/models/behind.glb", stage: "deferred", priorityRank: 30, position: [0, 0, -180] });
    const inFrontNear = manager.load({ assetId: "place_front", url: "/models/front.glb", stage: "deferred", priorityRank: 40, position: [0, 0, 25] });

    // Camera at origin looking toward +Z
    manager.updateCameraFocus([0, 3, 0], [0, 2, 20]);

    deferreds.get("/models/blocker.glb")!.resolve("ok");
    await blocker.promise;

    assert.equal(started[1], "/models/front.glb");
    deferreds.get("/models/front.glb")!.resolve("front");
    await inFrontNear.promise;
    assert.equal(started[2], "/models/behind.glb");
    deferreds.get("/models/behind.glb")!.resolve("behind");
    await behindFar.promise;
  });
});
