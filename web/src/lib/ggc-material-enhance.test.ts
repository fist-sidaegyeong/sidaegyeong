import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  BoxGeometry,
  Group,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
} from "three";
import {
  GGC_GRANITE_PROFILES,
  enhanceGgcSceneMaterials,
  getGgcWindowStyle,
  liftGraniteRgb,
} from "./ggc-material-enhance.ts";

describe("ggc-material-enhance (pale 1926 granite & translucent sky-reflective glass)", () => {
  it("lifts muddy olive granite RGB cleanly toward pale warm ivory without clipping to flat white", () => {
    const [r, g, b] = liftGraniteRgb(118, 114, 100, GGC_GRANITE_PROFILES.MAT_Granite_Light, 0);
    assert.ok(r > 145 && r < 220, `expected lifted R in (145..220), got ${r}`);
    assert.ok(g > 140 && g < 218, `expected lifted G in (140..218), got ${g}`);
    assert.ok(b > 135 && b < 212, `expected lifted B in (135..212), got ${b}`);
    // Neutralization reduces the murky olive yellow-green cast while retaining subtle warm ivory
    assert.ok(r - b < 16, `expected clean ivory tone (r-b < 16), got ${r - b}`);
  });

  it("upgrades MAT_Window_DarkGlass to translucent sky-reflective MeshPhysicalMaterial and updates cleanly for evening", () => {
    const root = new Group();
    const glassMesh = new Mesh(
      new BoxGeometry(1, 1, 1),
      new MeshStandardMaterial({ name: "MAT_Window_DarkGlass", color: "#050607" }),
    );
    const graniteMesh = new Mesh(
      new BoxGeometry(1, 1, 1),
      new MeshStandardMaterial({ name: "MAT_Granite_Light", color: "#777368" }),
    );
    const frameMesh = new Mesh(
      new BoxGeometry(1, 1, 1),
      new MeshStandardMaterial({ name: "MAT_Window_FrameDark", color: "#090909" }),
    );
    root.add(glassMesh, graniteMesh, frameMesh);

    const handle = enhanceGgcSceneMaterials(root, "day", null);

    assert.ok(
      glassMesh.material instanceof MeshPhysicalMaterial,
      "Expected window material to upgrade to MeshPhysicalMaterial",
    );
    const dayGlass = glassMesh.material as MeshPhysicalMaterial;
    const dayStyle = getGgcWindowStyle("day");
    assert.equal(dayGlass.transparent, true);
    assert.equal(dayGlass.opacity, dayStyle.opacity);
    assert.ok(dayGlass.clearcoat >= 0.95);
    assert.ok(dayGlass.envMapIntensity > 1.2);

    handle.updateDiurnal("evening", null);
    const eveningStyle = getGgcWindowStyle("evening");
    assert.equal(dayGlass.opacity, eveningStyle.opacity);
    assert.equal(dayGlass.envMapIntensity, eveningStyle.envMapIntensity);

    handle.dispose();
  });
});
