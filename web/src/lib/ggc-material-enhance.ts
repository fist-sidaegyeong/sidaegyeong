import {
  BackSide,
  CanvasTexture,
  Color,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  PMREMGenerator,
  RepeatWrapping,
  SRGBColorSpace,
  Scene,
  SphereGeometry,
  type Material,
  type Object3D,
  type Texture,
  type WebGLRenderer,
} from "three";
import type { DiurnalPhase } from "../types/sidaegyeong.ts";

export interface GraniteToneProfile {
  /** Additive lift toward crisp 1926 newly-quarried pale granite (0..255 sRGB). */
  lift: number;
  /** Multiplicative brightness scale applied before clamping. */
  gain: number;
  /** Desaturation blend (0 = original, 1 = pure neutral) to remove muddy olive cast. */
  neutralize: number;
  /** Gentle warm-ivory tint multiplier [R, G, B]. */
  ivoryTint: readonly [number, number, number];
  /** Bump relief strength for ashlar joints + fine quartz grain. */
  bumpScale: number;
  /** Roughness range [min, max] mapped per-pixel from dressed face to mortar joint. */
  roughnessRange: readonly [number, number];
}

export const GGC_GRANITE_PROFILES: Readonly<Record<string, GraniteToneProfile>> = {
  MAT_Granite_Light: {
    lift: 26,
    gain: 1.09,
    neutralize: 0.45,
    ivoryTint: [1.005, 1.0, 0.99],
    bumpScale: 0.028,
    roughnessRange: [0.7, 0.92],
  },
  MAT_Granite_Trim: {
    lift: 32,
    gain: 1.11,
    neutralize: 0.48,
    ivoryTint: [1.006, 1.002, 0.992],
    bumpScale: 0.024,
    roughnessRange: [0.64, 0.88],
  },
  MAT_Granite_Rusticated: {
    lift: 22,
    gain: 1.07,
    neutralize: 0.42,
    ivoryTint: [1.003, 0.998, 0.988],
    bumpScale: 0.038,
    roughnessRange: [0.75, 0.94],
  },
};

export interface GgcWindowStyle {
  colorHex: string;
  emissiveHex: string;
  emissiveIntensity: number;
  opacity: number;
  metalness: number;
  clearcoat: number;
  clearcoatRoughness: number;
  ior: number;
  reflectivity: number;
  envMapIntensity: number;
}

export function getGgcWindowStyle(diurnalPhase: DiurnalPhase): GgcWindowStyle {
  if (diurnalPhase === "day") {
    return {
      colorHex: "#92b4ce",
      emissiveHex: "#2a4968",
      emissiveIntensity: 0.04,
      opacity: 0.88,
      metalness: 0.24,
      clearcoat: 1.0,
      clearcoatRoughness: 0.05,
      ior: 1.52,
      reflectivity: 0.94,
      envMapIntensity: 1.25,
    };
  }
  return {
    colorHex: "#3c5068",
    emissiveHex: "#243448",
    emissiveIntensity: 0.08,
    opacity: 0.91,
    metalness: 0.2,
    clearcoat: 0.95,
    clearcoatRoughness: 0.08,
    ior: 1.52,
    reflectivity: 0.86,
    envMapIntensity: 0.55,
  };
}

/** Pure deterministic sRGB pixel lift toward pale newly-built 1926 ivory granite. */
export function liftGraniteRgb(
  r: number,
  g: number,
  b: number,
  profile: GraniteToneProfile,
  grainDelta = 0,
): [number, number, number] {
  const lum = 0.299 * r + 0.587 * g + 0.114 * b;
  const nr = r + (lum - r) * profile.neutralize;
  const ng = g + (lum - g) * profile.neutralize;
  const nb = b + (lum - b) * profile.neutralize;

  const outR = Math.min(246, Math.max(24, (nr * profile.gain + profile.lift + grainDelta) * profile.ivoryTint[0]));
  const outG = Math.min(244, Math.max(24, (ng * profile.gain + profile.lift + grainDelta) * profile.ivoryTint[1]));
  const outB = Math.min(240, Math.max(24, (nb * profile.gain + profile.lift + grainDelta) * profile.ivoryTint[2]));
  return [Math.round(outR), Math.round(outG), Math.round(outB)];
}

function hash2d(x: number, y: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function createGraniteTextureSet(
  sourceTex: Texture | null,
  profile: GraniteToneProfile,
): {
  albedoMap: CanvasTexture;
  bumpMap: CanvasTexture;
  roughnessMap: CanvasTexture;
} | null {
  if (typeof document === "undefined") return null;

  const img = sourceTex?.image as
    | HTMLImageElement
    | HTMLCanvasElement
    | ImageBitmap
    | undefined;
  const width = Math.min(512, Math.max(128, img && "width" in img && img.width ? img.width : 256));
  const height = Math.min(512, Math.max(128, img && "height" in img && img.height ? img.height : 256));

  const albedoCanvas = document.createElement("canvas");
  albedoCanvas.width = width;
  albedoCanvas.height = height;
  const albedoCtx = albedoCanvas.getContext("2d");
  if (!albedoCtx) return null;

  if (img) {
    albedoCtx.drawImage(img as CanvasImageSource, 0, 0, width, height);
  } else {
    albedoCtx.fillStyle = "#9e9a90";
    albedoCtx.fillRect(0, 0, width, height);
  }

  const srcData = albedoCtx.getImageData(0, 0, width, height);
  const bumpCanvas = document.createElement("canvas");
  bumpCanvas.width = width;
  bumpCanvas.height = height;
  const bumpCtx = bumpCanvas.getContext("2d");

  const roughCanvas = document.createElement("canvas");
  roughCanvas.width = width;
  roughCanvas.height = height;
  const roughCtx = roughCanvas.getContext("2d");
  if (!bumpCtx || !roughCtx) return null;

  const bumpImg = bumpCtx.createImageData(width, height);
  const roughImg = roughCtx.createImageData(width, height);
  const data = srcData.data;
  const bData = bumpImg.data;
  const rData = roughImg.data;

  const [rMin, rMax] = profile.roughnessRange;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];

      // Two-scale procedural granite mineral noise (broad mineral patch + fine quartz/mica grain)
      const coarse = (hash2d(Math.floor(x / 8), Math.floor(y / 8)) - 0.5) * 6.5;
      const fine = (hash2d(x, y) - 0.5) * 7.5;
      const grainDelta = coarse + fine;

      const [lr, lg, lb] = liftGraniteRgb(r, g, b, profile, grainDelta);
      data[idx] = lr;
      data[idx + 1] = lg;
      data[idx + 2] = lb;

      // Derive ashlar height/bump & per-pixel roughness from original luminance (joints are darker -> recessed & rougher)
      const origLum01 = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
      const bumpVal = Math.min(
        255,
        Math.max(0, Math.round((origLum01 * 0.78 + 0.22 + fine / 95) * 255)),
      );
      bData[idx] = bumpVal;
      bData[idx + 1] = bumpVal;
      bData[idx + 2] = bumpVal;
      bData[idx + 3] = 255;

      const rough01 = rMax - origLum01 * (rMax - rMin) + (fine / 160);
      const roughVal = Math.min(255, Math.max(0, Math.round(rough01 * 255)));
      rData[idx] = roughVal;
      rData[idx + 1] = roughVal;
      rData[idx + 2] = roughVal;
      rData[idx + 3] = 255;
    }
  }

  albedoCtx.putImageData(srcData, 0, 0);
  bumpCtx.putImageData(bumpImg, 0, 0);
  roughCtx.putImageData(roughImg, 0, 0);

  const configure = (canvas: HTMLCanvasElement, isColor: boolean): CanvasTexture => {
    const tex = new CanvasTexture(canvas);
    tex.wrapS = sourceTex?.wrapS ?? RepeatWrapping;
    tex.wrapT = sourceTex?.wrapT ?? RepeatWrapping;
    if (sourceTex) {
      tex.repeat.copy(sourceTex.repeat);
      tex.offset.copy(sourceTex.offset);
      tex.flipY = sourceTex.flipY;
    }
    if (isColor) {
      tex.colorSpace = SRGBColorSpace;
    }
    tex.needsUpdate = true;
    return tex;
  };

  return {
    albedoMap: configure(albedoCanvas, true),
    bumpMap: configure(bumpCanvas, false),
    roughnessMap: configure(roughCanvas, false),
  };
}

function createWindowGlassTextureSet(): {
  albedoMap: CanvasTexture;
  roughnessMap: CanvasTexture;
  bumpMap: CanvasTexture;
} | null {
  if (typeof document === "undefined") return null;

  const size = 256;
  const albedoCanvas = document.createElement("canvas");
  albedoCanvas.width = size;
  albedoCanvas.height = size;
  const albedoCtx = albedoCanvas.getContext("2d");

  const roughCanvas = document.createElement("canvas");
  roughCanvas.width = size;
  roughCanvas.height = size;
  const roughCtx = roughCanvas.getContext("2d");

  const bumpCanvas = document.createElement("canvas");
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bumpCtx = bumpCanvas.getContext("2d");

  if (!albedoCtx || !roughCtx || !bumpCtx) return null;

  // Translucent daylight architectural glass: crisp autumn sky reflection over deeper shadowed interior room depth
  const grad = albedoCtx.createLinearGradient(0, 0, size * 0.3, size);
  grad.addColorStop(0.0, "#5c85a8");
  grad.addColorStop(0.36, "#466987");
  grad.addColorStop(0.7, "#365068");
  grad.addColorStop(1.0, "#475c6d");
  albedoCtx.fillStyle = grad;
  albedoCtx.fillRect(0, 0, size, size);

  // Subtle diagonal daylight sky-streak reflection across window pane
  const streak = albedoCtx.createLinearGradient(0, size * 0.08, size, size * 0.82);
  streak.addColorStop(0.0, "rgba(235, 246, 255, 0)");
  streak.addColorStop(0.4, "rgba(210, 234, 252, 0.24)");
  streak.addColorStop(0.52, "rgba(246, 251, 255, 0.36)");
  streak.addColorStop(0.64, "rgba(195, 224, 248, 0.14)");
  streak.addColorStop(1.0, "rgba(235, 246, 255, 0)");
  albedoCtx.fillStyle = streak;
  albedoCtx.fillRect(0, 0, size, size);

  // Faint translucent interior room shadow band near lower sill & upper lintel
  albedoCtx.fillStyle = "rgba(18, 28, 38, 0.24)";
  albedoCtx.fillRect(0, 0, size, size * 0.1);
  albedoCtx.fillStyle = "rgba(24, 34, 44, 0.22)";
  albedoCtx.fillRect(0, size * 0.74, size, size * 0.26);

  // Hand-rolled 1926 sheet-glass per-pixel roughness (0.06..0.16) & gentle optical waviness bump
  const roughImg = roughCtx.createImageData(size, size);
  const bumpImg = bumpCtx.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const wave =
        Math.sin((x / size) * Math.PI * 4 + (y / size) * Math.PI * 2) * 0.5 +
        Math.cos((y / size) * Math.PI * 6) * 0.35;
      const micro = (hash2d(Math.floor(x / 4), Math.floor(y / 4)) - 0.5) * 0.2;

      const rough01 = Math.min(0.18, Math.max(0.05, 0.1 + wave * 0.025 + micro * 0.04));
      const rv = Math.round(rough01 * 255);
      roughImg.data[idx] = rv;
      roughImg.data[idx + 1] = rv;
      roughImg.data[idx + 2] = rv;
      roughImg.data[idx + 3] = 255;

      const bv = Math.min(255, Math.max(0, Math.round((0.5 + wave * 0.18 + micro * 0.08) * 255)));
      bumpImg.data[idx] = bv;
      bumpImg.data[idx + 1] = bv;
      bumpImg.data[idx + 2] = bv;
      bumpImg.data[idx + 3] = 255;
    }
  }
  roughCtx.putImageData(roughImg, 0, 0);
  bumpCtx.putImageData(bumpImg, 0, 0);

  const albedoMap = new CanvasTexture(albedoCanvas);
  albedoMap.wrapS = RepeatWrapping;
  albedoMap.wrapT = RepeatWrapping;
  albedoMap.colorSpace = SRGBColorSpace;
  albedoMap.needsUpdate = true;

  const roughnessMap = new CanvasTexture(roughCanvas);
  roughnessMap.wrapS = RepeatWrapping;
  roughnessMap.wrapT = RepeatWrapping;
  roughnessMap.needsUpdate = true;

  const bumpMap = new CanvasTexture(bumpCanvas);
  bumpMap.wrapS = RepeatWrapping;
  bumpMap.wrapT = RepeatWrapping;
  bumpMap.needsUpdate = true;

  return { albedoMap, roughnessMap, bumpMap };
}

/**
 * Generates a lightweight procedural sky + sunlit-plaza PMREM environment texture
 * so GGC windows reflect natural 1926 October daylight sky, horizon haze, and sun sheen.
 */
export function createGgcSkyEnvMap(
  renderer: WebGLRenderer,
  diurnalPhase: DiurnalPhase,
): Texture | null {
  if (typeof document === "undefined") return null;

  const width = 256;
  const height = 128;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  const isDay = diurnalPhase === "day";
  const skyGrad = ctx.createLinearGradient(0, 0, 0, height);
  if (isDay) {
    skyGrad.addColorStop(0.0, "#1c67c9"); // deep clear autumn zenith
    skyGrad.addColorStop(0.28, "#4b9ae8"); // crisp mid-sky azure
    skyGrad.addColorStop(0.47, "#bfe0f8"); // luminous clear horizon
    skyGrad.addColorStop(0.51, "#f2efe8"); // sunlit pale plaza horizon bounce
    skyGrad.addColorStop(0.7, "#cfc6b8"); // warm sunlit granite plaza bounce
    skyGrad.addColorStop(1.0, "#8f8576"); // ground bounce
  } else {
    skyGrad.addColorStop(0.0, "#0a1c44");
    skyGrad.addColorStop(0.35, "#193b78");
    skyGrad.addColorStop(0.5, "#315896");
    skyGrad.addColorStop(0.55, "#423a32");
    skyGrad.addColorStop(1.0, "#1c1814");
  }
  ctx.fillStyle = skyGrad;
  ctx.fillRect(0, 0, width, height);

  if (isDay) {
    // Crisp high-altitude October sun highlight + subtle soft daylight cirrus wisps for natural glass glint
    const sunGrad = ctx.createRadialGradient(
      width * 0.68,
      height * 0.24,
      2,
      width * 0.68,
      height * 0.24,
      46,
    );
    sunGrad.addColorStop(0.0, "rgba(255, 253, 240, 1.0)");
    sunGrad.addColorStop(0.25, "rgba(255, 246, 224, 0.72)");
    sunGrad.addColorStop(1.0, "rgba(255, 246, 224, 0.0)");
    ctx.fillStyle = sunGrad;
    ctx.fillRect(0, 0, width, height);

    // Secondary soft sky skylight reflection on south/front horizon so front-facing windows always catch light
    const frontSkylight = ctx.createRadialGradient(
      width * 0.3,
      height * 0.34,
      4,
      width * 0.3,
      height * 0.34,
      58,
    );
    frontSkylight.addColorStop(0.0, "rgba(235, 247, 255, 0.65)");
    frontSkylight.addColorStop(1.0, "rgba(235, 247, 255, 0.0)");
    ctx.fillStyle = frontSkylight;
    ctx.fillRect(0, 0, width, height);
  }

  const equirect = new CanvasTexture(canvas);
  equirect.colorSpace = SRGBColorSpace;
  equirect.needsUpdate = true;

  const pmrem = new PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();

  const envScene = new Scene();
  const sphereGeo = new SphereGeometry(10, 24, 16);
  const sphereMat = new MeshBasicMaterial({
    map: equirect,
    side: BackSide,
  });
  envScene.add(new Mesh(sphereGeo, sphereMat));

  const rt = pmrem.fromScene(envScene, 0.02);

  sphereGeo.dispose();
  sphereMat.dispose();
  equirect.dispose();
  pmrem.dispose();

  return rt.texture;
}

export interface GgcEnhancementHandle {
  updateDiurnal: (diurnalPhase: DiurnalPhase, envMap: Texture | null) => void;
  dispose: () => void;
}

/**
 * Enhances `zone_horizon_ggc` materials on a cloned GLTF scene in stack order:
 * 1) Pale 1926 Korean granite albedo lift + two-scale mineral grain + bump & roughness maps
 * 2) Translucent natural-light reflective window glass (MeshPhysicalMaterial + sky PMREM envMap + Fresnel)
 * 3) Crisp dark architectural bronze-iron window mullions
 */
export function enhanceGgcSceneMaterials(
  root: Object3D,
  initialPhase: DiurnalPhase,
  initialEnvMap: Texture | null,
): GgcEnhancementHandle {
  const disposableTextures: Texture[] = [];
  const disposableMaterials: Material[] = [];
  const graniteMaterials: MeshStandardMaterial[] = [];
  const windowMaterials: MeshPhysicalMaterial[] = [];
  const frameMaterials: MeshStandardMaterial[] = [];

  const graniteCache = new Map<string, MeshStandardMaterial>();
  let sharedWindowMat: MeshPhysicalMaterial | null = null;
  let sharedFrameMat: MeshStandardMaterial | null = null;

  const windowTextures = createWindowGlassTextureSet();
  if (windowTextures) {
    disposableTextures.push(
      windowTextures.albedoMap,
      windowTextures.roughnessMap,
      windowTextures.bumpMap,
    );
  }

  const upgradeMaterial = (orig: Material): Material => {
    const name = orig.name || "";

    // 1) Pale 1926 newly-built Korean granite facade (Light, Trim, Rusticated)
    const graniteProfile = GGC_GRANITE_PROFILES[name];
    if (graniteProfile && orig instanceof MeshStandardMaterial) {
      const existing = graniteCache.get(name);
      if (existing) return existing;

      const mat = orig.clone();
      const texSet = createGraniteTextureSet(orig.map ?? null, graniteProfile);
      if (texSet) {
        mat.map = texSet.albedoMap;
        mat.bumpMap = texSet.bumpMap;
        mat.bumpScale = graniteProfile.bumpScale;
        mat.roughnessMap = texSet.roughnessMap;
        mat.roughness = 1.0; // driven per-pixel by roughnessMap
        disposableTextures.push(
          texSet.albedoMap,
          texSet.bumpMap,
          texSet.roughnessMap,
        );
      } else {
        mat.color = new Color("#e6e2d8");
      }
      mat.metalness = 0.0;
      mat.envMap = initialEnvMap;
      mat.envMapIntensity = initialPhase === "day" ? 0.24 : 0.16;
      mat.needsUpdate = true;

      graniteCache.set(name, mat);
      graniteMaterials.push(mat);
      disposableMaterials.push(mat);
      return mat;
    }

    // 2) Translucent natural-light reflective window glass
    if (name === "MAT_Window_DarkGlass") {
      if (sharedWindowMat) return sharedWindowMat;

      const style = getGgcWindowStyle(initialPhase);
      const glass = new MeshPhysicalMaterial({
        name: "MAT_Window_NaturalGlass",
        color: new Color(style.colorHex),
        map: windowTextures?.albedoMap ?? null,
        roughnessMap: windowTextures?.roughnessMap ?? null,
        bumpMap: windowTextures?.bumpMap ?? null,
        bumpScale: 0.008,
        roughness: windowTextures ? 1.0 : 0.1,
        metalness: style.metalness,
        ior: style.ior,
        reflectivity: style.reflectivity,
        clearcoat: style.clearcoat,
        clearcoatRoughness: style.clearcoatRoughness,
        transparent: true,
        opacity: style.opacity,
        depthWrite: true,
        emissive: new Color(style.emissiveHex),
        emissiveIntensity: style.emissiveIntensity,
        envMap: initialEnvMap,
        envMapIntensity: style.envMapIntensity,
        side: orig.side,
      });

      sharedWindowMat = glass;
      windowMaterials.push(glass);
      disposableMaterials.push(glass);
      return glass;
    }

    // 3) Architectural bronze-charcoal window frames so mullions stay crisp against sunlit glass
    if (name === "MAT_Window_FrameDark" && orig instanceof MeshStandardMaterial) {
      if (sharedFrameMat) return sharedFrameMat;

      const frame = orig.clone();
      frame.color = new Color("#343a42");
      frame.roughness = 0.48;
      frame.metalness = 0.34;
      frame.envMap = initialEnvMap;
      frame.envMapIntensity = initialPhase === "day" ? 0.75 : 0.35;
      frame.needsUpdate = true;

      sharedFrameMat = frame;
      frameMaterials.push(frame);
      disposableMaterials.push(frame);
      return frame;
    }

    return orig;
  };

  root.traverse((node) => {
    const mesh = node as Mesh;
    if (!mesh.isMesh || !mesh.material) return;
    if (Array.isArray(mesh.material)) {
      mesh.material = mesh.material.map(upgradeMaterial);
    } else {
      mesh.material = upgradeMaterial(mesh.material);
    }
  });

  const updateDiurnal = (nextPhase: DiurnalPhase, nextEnvMap: Texture | null) => {
    const isDay = nextPhase === "day";
    const style = getGgcWindowStyle(nextPhase);

    for (const mat of graniteMaterials) {
      mat.envMap = nextEnvMap;
      mat.envMapIntensity = isDay ? 0.24 : 0.16;
      mat.needsUpdate = true;
    }
    for (const glass of windowMaterials) {
      glass.color.set(style.colorHex);
      glass.emissive.set(style.emissiveHex);
      glass.emissiveIntensity = style.emissiveIntensity;
      glass.opacity = style.opacity;
      glass.metalness = style.metalness;
      glass.clearcoat = style.clearcoat;
      glass.clearcoatRoughness = style.clearcoatRoughness;
      glass.reflectivity = style.reflectivity;
      glass.envMap = nextEnvMap;
      glass.envMapIntensity = style.envMapIntensity;
      glass.needsUpdate = true;
    }
    for (const frame of frameMaterials) {
      frame.envMap = nextEnvMap;
      frame.envMapIntensity = isDay ? 0.75 : 0.35;
      frame.needsUpdate = true;
    }
  };

  const dispose = () => {
    for (const tex of disposableTextures) {
      tex.dispose();
    }
    for (const mat of disposableMaterials) {
      mat.dispose();
    }
  };

  return { updateDiurnal, dispose };
}
