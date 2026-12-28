"use client";

import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import { BackSide, Color, Mesh, ShaderMaterial, Vector3 } from "three";
import type { DiurnalPhase } from "../../types/sidaegyeong.ts";

/**
 * 1926-10-01 Gyeongseong (Seoul) crystal-clear early-autumn sky dome.
 * Renders a cloudless atmospheric gradient (deep azure zenith -> crisp clear horizon,
 * with a clean solar aureole by day and transparent royal-cobalt twilight + subtle western
 * afterglow + crisp upper-dome stars by evening). Uses `toneMapped: false` with
 * `#include <colorspace_fragment>` so ACES Filmic does not desaturate clear blue into grey.
 */

const SKY_VERTEX_SHADER = /* glsl */ `
varying vec3 vWorldDir;

void main() {
  vWorldDir = normalize(position);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const SKY_FRAGMENT_SHADER = /* glsl */ `
uniform vec3 uZenithColor;
uniform vec3 uMidColor;
uniform vec3 uHorizonColor;
uniform vec3 uGroundColor;
uniform vec3 uSunDir;
uniform vec3 uSunGlowColor;
uniform float uSunGlowStrength;
uniform vec3 uAfterglowDir;
uniform vec3 uAfterglowColor;
uniform float uAfterglowStrength;
uniform float uStarStrength;

varying vec3 vWorldDir;

float hash31(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}

vec3 hash33(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.xxy + p.yxx) * p.zyx);
}

void main() {
  vec3 dir = normalize(vWorldDir);
  float h = clamp(dir.y, -1.0, 1.0);

  vec3 col;
  if (h >= 0.0) {
    // Tuned for grounded pedestrian sightlines: crisp clear-air blue rises right above mountain ridges & roofs
    float tLow = pow(smoothstep(0.0, 0.22, h), 0.72);
    float tHigh = pow(smoothstep(0.14, 0.72, h), 0.82);
    col = mix(uHorizonColor, uMidColor, tLow);
    col = mix(col, uZenithColor, tHigh);
  } else {
    float tBelow = smoothstep(0.0, -0.25, h);
    col = mix(uHorizonColor, uGroundColor, tBelow);
  }

  // Daytime crisp clear-air solar aureole & subtle forward scatter
  if (uSunGlowStrength > 0.001 && h > -0.05) {
    float sunDot = max(dot(dir, normalize(uSunDir)), 0.0);
    float broadGlow = pow(sunDot, 10.0) * 0.18;
    float tightGlow = pow(sunDot, 140.0) * 0.55;
    float solarDisc = smoothstep(0.99915, 0.99975, sunDot) * 1.15;
    col += uSunGlowColor * (broadGlow + tightGlow + solarDisc) * uSunGlowStrength;
  }

  // Cloudless autumn evening delicate residual afterglow low on the western horizon
  if (uAfterglowStrength > 0.001 && h > -0.02) {
    vec2 horizDir = dir.xz;
    float horizLen = length(horizDir);
    if (horizLen > 0.0001) {
      vec2 westRef = normalize(uAfterglowDir.xz);
      float westDot = max(dot(horizDir / horizLen, westRef), 0.0);
      float horizonBand = exp(-max(h, 0.0) * 10.5);
      float westMask = pow(westDot, 2.4) * horizonBand;
      col = mix(col, uAfterglowColor, clamp(westMask * uAfterglowStrength, 0.0, 0.65));
    }
  }

  // Crisp autumn night pinpoint stars in the upper clear-air dome (3D cell grid: seam-free, no pole pinching)
  if (uStarStrength > 0.001 && h > 0.045) {
    vec3 grid = dir * 145.0;
    vec3 cell = floor(grid);
    vec3 local = fract(grid) - 0.5;
    float rnd = hash31(cell);
    if (rnd > 0.962) {
      vec3 jitter = (hash33(cell + 17.3) - 0.5) * 0.56;
      float d = length(local - jitter);
      float mag = smoothstep(0.962, 0.9995, rnd);
      float radius = mix(0.075, 0.13, mag);
      float point = smoothstep(radius, radius * 0.18, d);
      float elevFade = smoothstep(0.045, 0.22, h);
      vec3 starTint = mix(vec3(0.84, 0.93, 1.0), vec3(1.0, 0.94, 0.84), hash31(cell + 91.7));
      col += starTint * point * mix(0.45, 1.05, mag) * elevFade * uStarStrength;
    }
  }

  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}
`;

const DAY_PALETTE = {
  zenith: new Color("#1152b8"),
  mid: new Color("#2d82e0"),
  horizon: new Color("#8cc7f6"),
  ground: new Color("#74addb"),
  sunDir: new Vector3(85, 115, 65).normalize(),
  sunGlow: new Color("#fff8e3"),
  sunGlowStrength: 0.72,
  afterglowDir: new Vector3(-1, 0.05, 0.15).normalize(),
  afterglowColor: new Color("#e8c8a2"),
  afterglowStrength: 0.0,
  starStrength: 0.0,
};

const EVENING_PALETTE = {
  zenith: new Color("#071638"),
  mid: new Color("#112d66"),
  horizon: new Color("#254c8a"),
  ground: new Color("#1a3561"),
  sunDir: new Vector3(-40, 60, -30).normalize(),
  sunGlow: new Color("#c8deff"),
  sunGlowStrength: 0.0,
  afterglowDir: new Vector3(-1, 0.04, 0.12).normalize(),
  afterglowColor: new Color("#b06e50"),
  afterglowStrength: 0.38,
  starStrength: 0.95,
};

const NOOP_RAYCAST = () => {};

export function AutumnSkyDome({
  diurnalPhase,
}: {
  diurnalPhase: DiurnalPhase;
}) {
  const meshRef = useRef<Mesh | null>(null);
  const isDay = diurnalPhase === "day";

  const material = useMemo(() => {
    const p = DAY_PALETTE;
    return new ShaderMaterial({
      vertexShader: SKY_VERTEX_SHADER,
      fragmentShader: SKY_FRAGMENT_SHADER,
      side: BackSide,
      depthWrite: false,
      depthTest: false,
      fog: false,
      toneMapped: false,
      uniforms: {
        uZenithColor: { value: p.zenith.clone() },
        uMidColor: { value: p.mid.clone() },
        uHorizonColor: { value: p.horizon.clone() },
        uGroundColor: { value: p.ground.clone() },
        uSunDir: { value: p.sunDir.clone() },
        uSunGlowColor: { value: p.sunGlow.clone() },
        uSunGlowStrength: { value: p.sunGlowStrength },
        uAfterglowDir: { value: p.afterglowDir.clone() },
        uAfterglowColor: { value: p.afterglowColor.clone() },
        uAfterglowStrength: { value: p.afterglowStrength },
        uStarStrength: { value: p.starStrength },
      },
    });
  }, []);

  useEffect(() => {
    const p = isDay ? DAY_PALETTE : EVENING_PALETTE;
    material.uniforms.uZenithColor.value.copy(p.zenith);
    material.uniforms.uMidColor.value.copy(p.mid);
    material.uniforms.uHorizonColor.value.copy(p.horizon);
    material.uniforms.uGroundColor.value.copy(p.ground);
    material.uniforms.uSunDir.value.copy(p.sunDir);
    material.uniforms.uSunGlowColor.value.copy(p.sunGlow);
    material.uniforms.uSunGlowStrength.value = p.sunGlowStrength;
    material.uniforms.uAfterglowDir.value.copy(p.afterglowDir);
    material.uniforms.uAfterglowColor.value.copy(p.afterglowColor);
    material.uniforms.uAfterglowStrength.value = p.afterglowStrength;
    material.uniforms.uStarStrength.value = p.starStrength;
  }, [isDay, material]);

  useEffect(() => {
    return () => {
      material.dispose();
    };
  }, [material]);

  useFrame(({ camera }) => {
    if (meshRef.current) {
      meshRef.current.position.copy(camera.position);
    }
  });

  return (
    <mesh
      ref={meshRef}
      renderOrder={-1000}
      frustumCulled={false}
      raycast={NOOP_RAYCAST}
      material={material}
    >
      <sphereGeometry args={[120, 32, 20]} />
    </mesh>
  );
}
