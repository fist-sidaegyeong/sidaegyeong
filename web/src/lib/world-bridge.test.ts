import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildEmbeddedWorldUrl,
  JONGNO_SPAWN_ID,
  resolveExpectedOrigin,
  validateWorldMessage,
} from "./world-bridge.ts";

describe("world-bridge postMessage validation", () => {
  const fakeWindow = { id: "iframe-win-1" };
  const otherWindow = { id: "iframe-win-2" };
  const baseExpected = {
    expectedOrigin: "https://sidaegyeong.example",
    expectedSource: fakeWindow,
    expectedAttemptId: "att_1_abc",
    expectedSpawnId: JONGNO_SPAWN_ID,
  };

  const validFirstFrame = {
    type: "world:firstFrame",
    attemptId: "att_1_abc",
    spawnId: JONGNO_SPAWN_ID,
    sceneId: "seoul_danseongsa_1926_10_01",
    mode: "live",
    canvasWidth: 1440,
    canvasHeight: 900,
    frameCount: 2,
    cameraValid: true,
    timestamp: 12345,
  };

  it("accepts a valid world:firstFrame matching origin, window, attemptId, spawnId, canvas, and camera", () => {
    const res = validateWorldMessage(
      {
        origin: "https://sidaegyeong.example",
        source: fakeWindow,
        data: validFirstFrame,
      },
      baseExpected,
    );
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.message.type, "world:firstFrame");
    }
  });

  it("rejects mismatched origin, wildcard expected origin, and wrong contentWindow", () => {
    assert.equal(
      validateWorldMessage(
        { origin: "https://evil.example", source: fakeWindow, data: validFirstFrame },
        baseExpected,
      ).ok,
      false,
    );
    assert.equal(
      validateWorldMessage(
        { origin: "https://sidaegyeong.example", source: otherWindow, data: validFirstFrame },
        baseExpected,
      ).ok,
      false,
    );
    assert.equal(
      validateWorldMessage(
        { origin: "https://sidaegyeong.example", source: fakeWindow, data: validFirstFrame },
        { ...baseExpected, expectedOrigin: "*" },
      ).ok,
      false,
    );
  });

  it("rejects stale attemptId, wrong spawnId, zero-size canvas, single frame, invalid camera, and legacy sidaegyeong:back", () => {
    const badPayloads = [
      { ...validFirstFrame, attemptId: "att_0_old" },
      { ...validFirstFrame, spawnId: "other_spawn" },
      { ...validFirstFrame, canvasWidth: 0 },
      { ...validFirstFrame, canvasHeight: 0 },
      { ...validFirstFrame, frameCount: 1 },
      { ...validFirstFrame, cameraValid: false },
      { type: "sidaegyeong:back", attemptId: "att_1_abc", spawnId: JONGNO_SPAWN_ID },
    ];
    for (const payload of badPayloads) {
      const res = validateWorldMessage(
        { origin: "https://sidaegyeong.example", source: fakeWindow, data: payload },
        baseExpected,
      );
      assert.equal(res.ok, false, `Expected failure for ${JSON.stringify(payload)}`);
    }
  });

  it("builds embedded world URLs and resolves fixed origins safely", () => {
    assert.equal(
      resolveExpectedOrigin("/world", "https://app.sidaegyeong.kr"),
      "https://app.sidaegyeong.kr",
    );
    assert.equal(
      resolveExpectedOrigin("https://world.sidaegyeong.kr/jongno", "https://app.sidaegyeong.kr"),
      "https://world.sidaegyeong.kr",
    );
    const embedded = buildEmbeddedWorldUrl(
      "/world",
      "att_2",
      JONGNO_SPAWN_ID,
      "https://app.sidaegyeong.kr",
    );
    assert.match(embedded, /^\/world\?/);
    assert.match(embedded, /embed=1/);
    assert.match(embedded, /attemptId=att_2/);
    assert.match(embedded, /spawnId=jongno_danseongsa_start/);
  });

  it("validates world:progress messages for Stage 0 loading indicators", () => {
    const okRes = validateWorldMessage(
      {
        origin: "https://sidaegyeong.example",
        source: fakeWindow,
        data: {
          type: "world:progress",
          attemptId: "att_1_abc",
          spawnId: JONGNO_SPAWN_ID,
          loaded: 7,
          total: 12,
          failedCount: 0,
          timestamp: 12345,
        },
      },
      baseExpected,
    );
    assert.equal(okRes.ok, true);
    if (okRes.ok) {
      assert.equal(okRes.message.type, "world:progress");
    }

    const badRes = validateWorldMessage(
      {
        origin: "https://sidaegyeong.example",
        source: fakeWindow,
        data: {
          type: "world:progress",
          attemptId: "att_1_abc",
          spawnId: JONGNO_SPAWN_ID,
          loaded: 0,
          total: 0,
          failedCount: 0,
          timestamp: 12345,
        },
      },
      baseExpected,
    );
    assert.equal(badRes.ok, false);
  });
});
