/**
 * Shared WebGL2 GLSL shader renderer for AGY Theme Studio.
 *
 * Used in both:
 * 1. Headless Chrome deterministic WebP baking (`src/server/baker.ts`)
 * 2. Live browser preview & thumbnails in the AGY Theme Studio UI (`src/ui/**`)
 *
 * Strictly browser-safe: NO Node.js imports so Vite & esbuild bundle cleanly.
 *
 * Third-party attribution (Apache License, Version 2.0):
 * Incorporates GLSL fragment shaders from `@paper-design/shaders`
 * (Paper Shaders, Copyright 2026 Paper, https://shaders.paper.design).
 * Licensed under the Apache License, Version 2.0.
 */

import {
  flutedGlassFragmentShader,
  godRaysFragmentShader,
  grainGradientFragmentShader,
  liquidMetalFragmentShader,
  meshGradientFragmentShader,
  neuroNoiseFragmentShader,
  smokeRingFragmentShader,
  warpFragmentShader,
  waterFragmentShader,
} from "@paper-design/shaders";
import type { ShaderKind, ShaderSurfaceConfig } from "../shared/types.ts";

export interface LiveShaderController {
  updateConfig(config: ShaderSurfaceConfig): void;
  setReducedMotion(reduced: boolean): void;
  renderAtPhase(phase01: number): void;
  dispose(): void;
}

const PERIODIC_SHADER_KINDS: ReadonlySet<ShaderKind> = new Set([
  "oklchAurora",
  "fluidCaustics",
  "rainWindow",
  "starlightHorizon",
  "sunlitCanopy",
  "oceanHorizon",
]);

export interface DualLoopParams {
  periodic: boolean;
  timeA: number;
  timeB: number;
  blendB: number;
}

/**
 * Computes forward-only seamless loop parameters for `phase01` in `[0, 1)`.
 * - Natively periodic shaders advance monotonically over `[0, 2*PI*cycles)`.
 * - Non-periodic shaders run two forward-moving phases half a cycle apart blended
 *   with a raised-cosine equal-power fade (zero ping-pong reversal).
 */
export function shaderDualLoopParams(
  kind: ShaderKind,
  phase01: number,
  speed: number,
): DualLoopParams {
  const safePhase = Number.isFinite(phase01) ? ((phase01 % 1) + 1) % 1 : 0;
  const safeSpeed = clamp(Number.isFinite(speed) ? speed : 0.5, 0.05, 2);

  if (PERIODIC_SHADER_KINDS.has(kind)) {
    const cycles = Math.max(1, Math.round(safeSpeed));
    return {
      periodic: true,
      timeA: safePhase * Math.PI * 2 * cycles,
      timeB: 0,
      blendB: 0,
    };
  }

  const T = clamp(3.6 * safeSpeed, 1.4, 7.2);
  return {
    periodic: false,
    timeA: safePhase * T,
    timeB: ((safePhase + 0.5) % 1) * T,
    blendB: 0.5 + 0.5 * Math.cos(safePhase * Math.PI * 2),
  };
}

export function shaderTimeForLoop(
  kind: ShaderKind,
  phase01: number,
  speed: number,
): number {
  return shaderDualLoopParams(kind, phase01, speed).timeA;
}

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return Math.min(max, Math.max(min, v));
}

function parseHexToRgba(hex: string | undefined, fallback: [number, number, number, number]): [number, number, number, number] {
  if (!hex || typeof hex !== "string") return [...fallback];
  const clean = hex.trim().replace(/^#/, "");
  if (clean.length === 3 || clean.length === 4) {
    const r = Number.parseInt(clean[0] + clean[0], 16);
    const g = Number.parseInt(clean[1] + clean[1], 16);
    const b = Number.parseInt(clean[2] + clean[2], 16);
    const a = clean.length === 4 ? Number.parseInt(clean[3] + clean[3], 16) : 255;
    if (![r, g, b, a].some(Number.isNaN)) {
      return [r / 255, g / 255, b / 255, a / 255];
    }
  } else if (clean.length === 6 || clean.length === 8) {
    const r = Number.parseInt(clean.slice(0, 2), 16);
    const g = Number.parseInt(clean.slice(2, 4), 16);
    const b = Number.parseInt(clean.slice(4, 6), 16);
    const a = clean.length === 8 ? Number.parseInt(clean.slice(6, 8), 16) : 255;
    if (![r, g, b, a].some(Number.isNaN)) {
      return [r / 255, g / 255, b / 255, a / 255];
    }
  }
  return [...fallback];
}

function readNumericParam(
  params: ShaderSurfaceConfig["params"],
  key: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const raw = params?.[key];
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return clamp(raw, min, max);
  }
  return fallback;
}

/* -------------------------------------------------------------------------- */
/* Vertex & Fragment GLSL Sources (WebGL2 / GLSL ES 3.00)                     */
/* -------------------------------------------------------------------------- */

/**
 * Vertex shader compatible with `@paper-design/shaders` fragment shaders
 * (Apache-2.0, derived from Paper Shaders vertex interface).
 */
const PAPER_COMPAT_VERTEX_SHADER = `#version 300 es
precision mediump float;

layout(location = 0) in vec4 a_position;

uniform vec2 u_resolution;
uniform float u_pixelRatio;
uniform float u_imageAspectRatio;
uniform float u_originX;
uniform float u_originY;
uniform float u_worldWidth;
uniform float u_worldHeight;
uniform float u_fit;
uniform float u_scale;
uniform float u_rotation;
uniform float u_offsetX;
uniform float u_offsetY;

out vec2 v_objectUV;
out vec2 v_objectBoxSize;
out vec2 v_responsiveUV;
out vec2 v_responsiveBoxGivenSize;
out vec2 v_patternUV;
out vec2 v_patternBoxSize;
out vec2 v_imageUV;
out vec2 v_uv;

vec3 getBoxSize(float boxRatio, vec2 givenBoxSize) {
  vec2 box = vec2(0.);
  box.x = boxRatio * min(givenBoxSize.x / boxRatio, givenBoxSize.y);
  float noFitBoxWidth = box.x;
  if (u_fit == 1.) {
    box.x = boxRatio * min(u_resolution.x / boxRatio, u_resolution.y);
  } else if (u_fit == 2.) {
    box.x = boxRatio * max(u_resolution.x / boxRatio, u_resolution.y);
  }
  box.y = box.x / boxRatio;
  return vec3(box, noFitBoxWidth);
}

void main() {
  gl_Position = a_position;
  v_uv = gl_Position.xy * 0.5 + 0.5;

  vec2 uv = gl_Position.xy * 0.5;
  vec2 boxOrigin = vec2(0.5 - u_originX, u_originY - 0.5);
  vec2 givenBoxSize = max(vec2(u_worldWidth, u_worldHeight), vec2(1.0)) * u_pixelRatio;
  float r = u_rotation * 3.14159265358979323846 / 180.0;
  mat2 graphicRotation = mat2(cos(r), sin(r), -sin(r), cos(r));
  vec2 graphicOffset = vec2(-u_offsetX, u_offsetY);

  float safeScale = max(0.05, u_scale);
  float safeAspect = max(0.05, u_imageAspectRatio);

  // Object UV
  vec2 fixedRatioBoxGivenSize = vec2(
    (u_worldWidth == 0.0) ? u_resolution.x : givenBoxSize.x,
    (u_worldHeight == 0.0) ? u_resolution.y : givenBoxSize.y
  );
  v_objectBoxSize = getBoxSize(1.0, fixedRatioBoxGivenSize).xy;
  vec2 objectWorldScale = u_resolution.xy / max(v_objectBoxSize, vec2(1.0));

  v_objectUV = uv * objectWorldScale;
  v_objectUV += boxOrigin * (objectWorldScale - 1.0);
  v_objectUV += graphicOffset;
  v_objectUV /= safeScale;
  v_objectUV = graphicRotation * v_objectUV;

  // Responsive UV
  v_responsiveBoxGivenSize = fixedRatioBoxGivenSize;
  float responsiveRatio = v_responsiveBoxGivenSize.x / max(1.0, v_responsiveBoxGivenSize.y);
  vec2 responsiveBoxSize = getBoxSize(responsiveRatio, v_responsiveBoxGivenSize).xy;
  vec2 responsiveBoxScale = u_resolution.xy / max(responsiveBoxSize, vec2(1.0));

  v_responsiveUV = uv * responsiveBoxScale;
  v_responsiveUV += boxOrigin * (responsiveBoxScale - 1.0);
  v_responsiveUV += graphicOffset;
  v_responsiveUV /= safeScale;
  v_responsiveUV.x *= responsiveRatio;
  v_responsiveUV = graphicRotation * v_responsiveUV;
  v_responsiveUV.x /= responsiveRatio;

  // Pattern UV
  float patternBoxRatio = fixedRatioBoxGivenSize.x / max(1.0, fixedRatioBoxGivenSize.y);
  vec3 boxSizeData = getBoxSize(patternBoxRatio, fixedRatioBoxGivenSize);
  v_patternBoxSize = boxSizeData.xy;
  float patternBoxNoFitBoxWidth = boxSizeData.z;
  vec2 patternBoxScale = u_resolution.xy / max(v_patternBoxSize, vec2(1.0));

  v_patternUV = uv;
  v_patternUV += graphicOffset / patternBoxScale;
  v_patternUV += boxOrigin;
  v_patternUV -= boxOrigin / patternBoxScale;
  v_patternUV *= u_resolution.xy;
  v_patternUV /= max(0.25, u_pixelRatio);
  if (u_fit > 0.0) {
    v_patternUV *= (patternBoxNoFitBoxWidth / max(1.0, v_patternBoxSize.x));
  }
  v_patternUV /= safeScale;
  v_patternUV = graphicRotation * v_patternUV;
  v_patternUV += boxOrigin / patternBoxScale;
  v_patternUV -= boxOrigin;
  v_patternUV *= 0.01;

  // Image UV
  vec2 imageBoxSize;
  if (u_fit == 1.0) {
    imageBoxSize.x = min(u_resolution.x / safeAspect, u_resolution.y) * safeAspect;
  } else if (u_fit == 2.0) {
    imageBoxSize.x = max(u_resolution.x / safeAspect, u_resolution.y) * safeAspect;
  } else {
    imageBoxSize.x = 10.0;
  }
  imageBoxSize.y = imageBoxSize.x / safeAspect;
  vec2 imageBoxScale = u_resolution.xy / max(imageBoxSize, vec2(1.0));

  v_imageUV = uv * imageBoxScale;
  v_imageUV += boxOrigin * (imageBoxScale - 1.0);
  v_imageUV += graphicOffset;
  v_imageUV /= safeScale;
  v_imageUV.x *= safeAspect;
  v_imageUV = graphicRotation * v_imageUV;
  v_imageUV.x /= safeAspect;
  v_imageUV += 0.5;
  v_imageUV.y = 1.0 - v_imageUV.y;
}
`;

const POST_VERTEX_SHADER = `#version 300 es
precision highp float;

layout(location = 0) in vec4 a_position;
out vec2 v_uv;

void main() {
  gl_Position = a_position;
  v_uv = a_position.xy * 0.5 + 0.5;
}
`;

/**
 * Post-processing pass applied uniformly to all 15 shader kinds:
 * - Optional dual-phase linear-light crossfade for forward-only seamless looping
 * - Premultiplied alpha composite over `u_colorBack`
 * - Elliptical calming vignette + optional reading-safe center corridor
 * - Static triangular-PDF filmic dithering (<= 0.012) to eliminate 8-bit banding
 */
const POST_FRAGMENT_SHADER = `#version 300 es
precision highp float;

uniform sampler2D u_source;
uniform sampler2D u_sourceB;
uniform float u_blendB;
uniform vec4 u_colorBack;
uniform float u_vignette;
uniform float u_readingCorridor;
uniform float u_grain;
uniform float u_seed;

in vec2 v_uv;
out vec4 fragColor;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

void main() {
  vec3 back = u_colorBack.rgb;
  vec4 srcA = texture(u_source, v_uv);
  vec3 colA = srcA.rgb + back * (1.0 - clamp(srcA.a, 0.0, 1.0));
  vec3 col = colA;
  if (u_blendB > 0.001) {
    vec4 srcB = texture(u_sourceB, v_uv);
    vec3 colB = srcB.rgb + back * (1.0 - clamp(srcB.a, 0.0, 1.0));
    vec3 linA = pow(max(colA, vec3(0.0)), vec3(2.2));
    vec3 linB = pow(max(colB, vec3(0.0)), vec3(2.2));
    col = pow(max(mix(linA, linB, clamp(u_blendB, 0.0, 1.0)), vec3(0.0)), vec3(1.0 / 2.2));
  }

  vec2 centered = (v_uv - 0.5) * vec2(1.42, 1.12);
  float centerWeight = 1.0 - smoothstep(0.16, 0.88, length(centered));
  float calm = clamp(u_vignette * (0.34 + 0.66 * centerWeight), 0.0, 0.92);
  col = mix(col, back, calm);

  if (u_readingCorridor > 0.001) {
    float dx = abs(v_uv.x - 0.5) * 2.0;
    float corridor = 1.0 - smoothstep(0.44, 0.92, dx);
    float vMask = smoothstep(0.0, 0.14, v_uv.y) * smoothstep(0.0, 0.14, 1.0 - v_uv.y);
    col = mix(col, back, clamp(u_readingCorridor, 0.0, 0.92) * corridor * (0.72 + 0.28 * vMask));
  }

  float n1 = hash12(gl_FragCoord.xy + vec2(u_seed * 13.7, 17.3));
  float n2 = hash12(gl_FragCoord.xy * 1.13 + vec2(u_seed * 29.1 + 7.1, 41.9));
  float tri = (n1 + n2) - 1.0;
  float ditherAmp = clamp(max(1.0 / 255.0, u_grain * 0.12), 1.0 / 255.0, 0.012);
  col = clamp(col + tri * ditherAmp, 0.0, 1.0);

  fragColor = vec4(col, 1.0);
}
`;

/**
 * Custom Shader #10: `oklchAurora`
 * Perceptual OKLab/OKLCh color interpolation with mathematically periodic
 * silk aurora curtains seamless over `u_time in [0, 2*PI)`.
 */
const OKLCH_AURORA_FRAGMENT_SHADER = `#version 300 es
precision mediump float;

uniform vec2 u_resolution;
uniform float u_time;
uniform vec4 u_colorBack;
uniform vec4 u_colors[6];
uniform float u_colorsCount;
uniform float u_scale;
uniform float u_distortion;
uniform float u_swirl;
uniform float u_softness;
uniform float u_seed;

in vec2 v_uv;
out vec4 fragColor;

vec3 srgbToLinear(vec3 c) {
  return mix(c / 12.92, pow(max(c + 0.055, vec3(0.0)) / 1.055, vec3(2.4)), step(vec3(0.04045), c));
}

vec3 linearToSrgb(vec3 c) {
  vec3 cl = max(c, vec3(0.0));
  return mix(cl * 12.92, 1.055 * pow(cl, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), cl));
}

vec3 linearSrgbToOklab(vec3 c) {
  float l = 0.4122214708 * c.r + 0.5363325363 * c.g + 0.0514459929 * c.b;
  float m = 0.2119034982 * c.r + 0.6806995451 * c.g + 0.1073969566 * c.b;
  float s = 0.0883024619 * c.r + 0.2817188376 * c.g + 0.6299787005 * c.b;
  float l_ = pow(max(l, 0.0), 1.0 / 3.0);
  float m_ = pow(max(m, 0.0), 1.0 / 3.0);
  float s_ = pow(max(s, 0.0), 1.0 / 3.0);
  return vec3(
    0.2104542553 * l_ + 0.7936177850 * m_ - 0.0040720468 * s_,
    1.9779984951 * l_ - 2.4285922050 * m_ + 0.4505937099 * s_,
    0.0259040371 * l_ + 0.7827717662 * m_ - 0.8086757660 * s_
  );
}

vec3 oklabToLinearSrgb(vec3 c) {
  float l_ = c.x + 0.3963377774 * c.y + 0.2158037573 * c.z;
  float m_ = c.x - 0.1055613458 * c.y - 0.0638541728 * c.z;
  float s_ = c.x - 0.0894841775 * c.y - 1.2914855480 * c.z;
  float l = l_ * l_ * l_;
  float m = m_ * m_ * m_;
  float s = s_ * s_ * s_;
  return vec3(
    +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s
  );
}

// Perceptual OKLCh blend (shortest hue arc + smooth chroma/lightness interpolation)
vec3 mixOklch(vec3 srgbA, vec3 srgbB, float t) {
  vec3 labA = linearSrgbToOklab(srgbToLinear(srgbA));
  vec3 labB = linearSrgbToOklab(srgbToLinear(srgbB));
  float cA = length(labA.yz);
  float cB = length(labB.yz);
  float hA = atan(labA.z, labA.y);
  float hB = atan(labB.z, labB.y);
  float dh = hB - hA;
  if (dh > 3.14159265) dh -= 6.2831853;
  if (dh < -3.14159265) dh += 6.2831853;
  float h = hA + dh * t;
  float c = mix(cA, cB, t);
  float L = mix(labA.x, labB.x, t);
  // Fall back to OKLab cartesian mix when either endpoint is near-achromatic
  vec3 lchLab = vec3(L, c * cos(h), c * sin(h));
  vec3 cartLab = mix(labA, labB, t);
  float chromaGate = smoothstep(0.005, 0.03, min(cA, cB));
  vec3 finalLab = mix(cartLab, lchLab, chromaGate);
  return clamp(linearToSrgb(oklabToLinearSrgb(finalLab)), 0.0, 1.0);
}

vec3 samplePaletteOklch(float t) {
  float cnt = max(2.0, u_colorsCount);
  float scaled = clamp(t, 0.0, 1.0) * (cnt - 1.0);
  int idx = int(floor(scaled));
  float f = fract(scaled);
  f = smoothstep(0.0, 1.0, f);
  vec3 c0 = u_colors[0].rgb;
  vec3 c1 = u_colors[1].rgb;
  if (idx == 1) { c0 = u_colors[1].rgb; c1 = u_colors[min(2, int(cnt) - 1)].rgb; }
  else if (idx == 2) { c0 = u_colors[2].rgb; c1 = u_colors[min(3, int(cnt) - 1)].rgb; }
  else if (idx == 3) { c0 = u_colors[3].rgb; c1 = u_colors[min(4, int(cnt) - 1)].rgb; }
  else if (idx >= 4) { c0 = u_colors[4].rgb; c1 = u_colors[min(5, int(cnt) - 1)].rgb; }
  return mixOklch(c0, c1, f);
}

void main() {
  float aspect = u_resolution.x / max(1.0, u_resolution.y);
  vec2 p = (v_uv - 0.5) * vec2(aspect, 1.0) * (1.15 / max(0.2, u_scale));

  float seedPhase = fract(u_seed * 0.1731) * 6.2831853;
  // Strictly 2*PI periodic time angle
  float th = u_time;

  // Domain warp using strictly periodic harmonic orbits (cos(k*th), sin(k*th))
  vec2 w = p;
  float distAmp = 0.28 * (0.35 + u_distortion);
  w.x += distAmp * sin(p.y * 2.4 + cos(th + seedPhase) * 1.6 + sin(2.0 * th) * 0.45);
  w.y += distAmp * cos(p.x * 2.1 + sin(th + seedPhase * 0.7) * 1.6 - cos(2.0 * th) * 0.35);

  float r = length(w);
  float swirlAng = u_swirl * 0.75 * exp(-r * 1.15) * (0.65 + 0.35 * sin(th));
  mat2 rot = mat2(cos(swirlAng), -sin(swirlAng), sin(swirlAng), cos(swirlAng));
  w = rot * w;

  // Three overlapping silk aurora curtains with periodic vertical sheen
  float curtain1 = sin(w.x * 2.8 + sin(w.y * 1.7 + th + seedPhase) * 1.4 + cos(th) * 0.9);
  float curtain2 = cos(w.x * 4.3 - w.y * 1.9 + cos(th * 2.0 + seedPhase * 1.3) * 0.85);
  float curtain3 = sin((w.x + w.y * 0.6) * 1.9 - sin(th + seedPhase * 2.1) * 1.3);

  float bandWidth = mix(0.22, 0.72, clamp(u_softness, 0.0, 1.0));
  float ribbonA = exp(-pow((w.y - 0.16 * curtain1 + 0.18) / bandWidth, 2.0));
  float ribbonB = exp(-pow((w.y - 0.22 * curtain2 - 0.12) / (bandWidth * 1.15), 2.0));
  float ribbonC = exp(-pow((w.y + 0.18 * curtain3) / (bandWidth * 1.35), 2.0));

  float shimmer = 0.5 + 0.5 * sin(w.x * 7.5 + curtain2 * 2.2 + sin(th) * 2.0);
  float energy = clamp(ribbonA * 0.58 + ribbonB * 0.48 + ribbonC * 0.36 + shimmer * 0.12 * ribbonA, 0.0, 1.0);

  float paletteT = clamp(0.5 + 0.34 * curtain1 + 0.24 * curtain3 + 0.18 * (v_uv.x - 0.5), 0.0, 1.0);
  // Smooth mirrored triangle offset avoids hard discontinuity seam where fract() wraps 1.0 -> 0.0
  float accentT = 1.0 - abs(1.0 - mod(paletteT + 0.32, 2.0));
  vec3 auroraCol = samplePaletteOklch(paletteT);
  vec3 accentCol = samplePaletteOklch(accentT);

  vec3 col = mixOklch(u_colorBack.rgb, auroraCol, clamp(energy * 0.82, 0.0, 0.95));
  col = mixOklch(col, accentCol, clamp(ribbonB * shimmer * 0.38, 0.0, 0.55));

  fragColor = vec4(col, 1.0);
}
`;

/**
 * Custom Shader #11: `fluidCaustics`
 * Seamless 4D-torus periodic domain-warped liquid caustics with Fresnel highlights
 * and perceptual OKLab blending. Strictly periodic over `u_time in [0, 2*PI)`.
 */
const FLUID_CAUSTICS_FRAGMENT_SHADER = `#version 300 es
precision mediump float;

uniform vec2 u_resolution;
uniform float u_time;
uniform vec4 u_colorBack;
uniform vec4 u_colors[6];
uniform float u_colorsCount;
uniform float u_scale;
uniform float u_distortion;
uniform float u_swirl;
uniform float u_softness;
uniform float u_seed;

in vec2 v_uv;
out vec4 fragColor;

// Smooth 4D periodic torus value noise: coordinates (p.x, p.y, cos(t), sin(t))
float hash41(vec4 p) {
  p = fract(p * vec4(0.1031, 0.1030, 0.0973, 0.1099));
  p += dot(p, p.wzxy + 33.33);
  return fract((p.x + p.y) * (p.z + p.w));
}

float noise4D(vec4 p) {
  vec4 i = floor(p);
  vec4 f = fract(p);
  vec4 u = f * f * (3.0 - 2.0 * f);

  float n0000 = hash41(i + vec4(0,0,0,0));
  float n1000 = hash41(i + vec4(1,0,0,0));
  float n0100 = hash41(i + vec4(0,1,0,0));
  float n1100 = hash41(i + vec4(1,1,0,0));
  float n0010 = hash41(i + vec4(0,0,1,0));
  float n1010 = hash41(i + vec4(1,0,1,0));
  float n0110 = hash41(i + vec4(0,1,1,0));
  float n1110 = hash41(i + vec4(1,1,1,0));

  float n0001 = hash41(i + vec4(0,0,0,1));
  float n1001 = hash41(i + vec4(1,0,0,1));
  float n0101 = hash41(i + vec4(0,1,0,1));
  float n1101 = hash41(i + vec4(1,1,0,1));
  float n0011 = hash41(i + vec4(0,0,1,1));
  float n1011 = hash41(i + vec4(1,0,1,1));
  float n0111 = hash41(i + vec4(0,1,1,1));
  float n1111 = hash41(i + vec4(1,1,1,1));

  float x000 = mix(n0000, n1000, u.x);
  float x100 = mix(n0100, n1100, u.x);
  float x010 = mix(n0010, n1010, u.x);
  float x110 = mix(n0110, n1110, u.x);
  float x001 = mix(n0001, n1001, u.x);
  float x101 = mix(n0101, n1101, u.x);
  float x011 = mix(n0011, n1011, u.x);
  float x111 = mix(n0111, n1111, u.x);

  float y00 = mix(x000, x100, u.y);
  float y10 = mix(x010, x110, u.y);
  float y01 = mix(x001, x101, u.y);
  float y11 = mix(x011, x111, u.y);

  float z0 = mix(y00, y10, u.z);
  float z1 = mix(y01, y11, u.z);

  return mix(z0, z1, u.w);
}

float torusFbm(vec2 uv, vec2 loopCircle, float seedShift) {
  float sum = 0.0;
  float norm = 0.0;
  float amp = 0.5;
  mat2 rot = mat2(0.8, -0.6, 0.6, 0.8);
  vec2 p = uv;
  vec2 tc = loopCircle;
  for (int i = 0; i < 4; i++) {
    sum += amp * noise4D(vec4(p + seedShift, tc));
    norm += amp;
    p = rot * p * 1.98 + vec2(3.1, 1.7);
    tc = tc * 1.28;
    amp *= 0.48;
  }
  return sum / norm;
}

vec3 samplePalette(float t) {
  float cnt = max(2.0, u_colorsCount);
  float scaled = clamp(t, 0.0, 1.0) * (cnt - 1.0);
  int idx = int(floor(scaled));
  float f = smoothstep(0.0, 1.0, fract(scaled));
  vec3 c0 = u_colors[0].rgb;
  vec3 c1 = u_colors[1].rgb;
  if (idx == 1) { c0 = u_colors[1].rgb; c1 = u_colors[min(2, int(cnt) - 1)].rgb; }
  else if (idx == 2) { c0 = u_colors[2].rgb; c1 = u_colors[min(3, int(cnt) - 1)].rgb; }
  else if (idx == 3) { c0 = u_colors[3].rgb; c1 = u_colors[min(4, int(cnt) - 1)].rgb; }
  else if (idx >= 4) { c0 = u_colors[4].rgb; c1 = u_colors[min(5, int(cnt) - 1)].rgb; }
  return mix(c0, c1, f);
}

float causticFilament(vec2 p, vec2 loopCircle, float seedShift, float sharpness) {
  float n = torusFbm(p, loopCircle, seedShift);
  // Stretch centered noise range so ridges carve crisp dark velvet valleys between ribbons
  float centered = clamp((n - 0.5) * 2.8, -1.0, 1.0);
  float ridge = 1.0 - abs(centered);
  return pow(clamp(ridge, 0.0, 1.0), sharpness);
}

void main() {
  float aspect = u_resolution.x / max(1.0, u_resolution.y);
  vec2 p = (v_uv - 0.5) * vec2(aspect, 1.0) * (2.6 / max(0.2, u_scale));

  float seedShift = fract(u_seed * 0.137) * 19.0;
  // 4D torus circles — 100% periodic over u_time in [0, 2*PI)
  vec2 loopA = vec2(cos(u_time), sin(u_time)) * 0.72;
  vec2 loopB = vec2(cos(u_time + 2.0943951), sin(u_time + 2.0943951)) * 0.68;

  // Dual-stage curl-like domain warp for silk refraction geometry
  float qx = torusFbm(p * 0.88, loopA, seedShift) - 0.5;
  float qy = torusFbm(p * 0.88 + vec2(4.2, 1.9), loopA, seedShift + 3.7) - 0.5;
  vec2 warp1 = vec2(qx, qy) * (1.85 * (0.38 + u_distortion));

  float r = length(p + warp1 * 0.35);
  float ang = u_swirl * 0.62 * exp(-r * 0.52);
  mat2 swirlMat = mat2(cos(ang), -sin(ang), sin(ang), cos(ang));
  vec2 wp = swirlMat * (p + warp1);

  float rx = torusFbm(wp * 1.15 + vec2(1.7, -2.3), loopB, seedShift + 9.4) - 0.5;
  float ry = torusFbm(wp * 1.15 + vec2(-3.1, 4.4), loopB, seedShift + 12.1) - 0.5;
  vec2 wp2 = wp + vec2(rx, ry) * (0.55 * (0.35 + u_distortion));

  // Crisp multi-layered intersecting optical caustic filaments (never blurry cloud blobs)
  float sharpnessA = mix(11.5, 4.2, clamp(u_softness, 0.0, 1.0));
  float sharpnessB = sharpnessA * 1.32;
  float cA = causticFilament(wp2 * 1.35, loopA, seedShift + 7.1, sharpnessA);
  float cB = causticFilament(wp2 * 1.62 + vec2(2.8, -1.6), loopB, seedShift + 15.3, sharpnessB);
  float cFine = causticFilament(wp2 * 2.15 - vec2(1.4, 3.2), loopA, seedShift + 21.7, sharpnessA * 1.55);

  // Fine analytic surface gradient for specular sheen & subtle chromatic rim dispersion
  float eps = 0.016;
  float h0 = torusFbm(wp2 * 1.45, loopA, seedShift + 7.1);
  float hx = torusFbm((wp2 + vec2(eps, 0.0)) * 1.45, loopA, seedShift + 7.1);
  float hy = torusFbm((wp2 + vec2(0.0, eps)) * 1.45, loopA, seedShift + 7.1);
  vec2 grad = vec2(hx - h0, hy - h0) / eps;

  // Chromatic caustic offset samples for optical dispersion along sharp ribbons
  vec2 disp = normalize(grad + vec2(0.0001)) * 0.032;
  float cCool = causticFilament((wp2 + disp) * 1.35, loopA, seedShift + 7.1, sharpnessA * 1.18);
  float cWarm = causticFilament((wp2 - disp) * 1.35, loopA, seedShift + 7.1, sharpnessA * 1.18);

  vec3 normal = normalize(vec3(-grad.x * 0.42, -grad.y * 0.42, 1.0));
  vec3 viewDir = vec3(0.0, 0.0, 1.0);
  vec3 lightDir = normalize(vec3(0.36 * cos(u_time) + 0.28, 0.42 + 0.18 * sin(u_time), 0.84));
  float spec = pow(max(0.0, dot(reflect(-lightDir, normal), viewDir)), 28.0);
  float fresnel = pow(1.0 - max(0.0, dot(normal, viewDir)), 3.2);

  // Deep matte velvet studio bed with focused luminous caustic ribbons
  float ambientBed = smoothstep(0.32, 0.78, h0) * 0.55;
  vec3 deepCol = mix(u_colorBack.rgb, samplePalette(0.18 + 0.26 * ambientBed + 0.1 * v_uv.y), 0.62);
  vec3 primaryCol = samplePalette(clamp(0.42 + 0.34 * cA + 0.14 * (v_uv.x - 0.5), 0.0, 1.0));
  vec3 cyanCol = samplePalette(clamp(0.76 + 0.2 * cB, 0.0, 1.0));
  vec3 rimCol = u_colors[int(max(1.0, u_colorsCount)) - 1].rgb;

  // Combine intersecting filaments with subtle optical edge glow
  float ribbonEnergy = clamp(cA * 0.78 + cB * 0.52 + cFine * 0.24, 0.0, 1.0);
  float causticCore = pow(cA, 2.2) * 0.55 + pow(cB, 2.4) * 0.38;

  // Soft spatial light pool so corners stay calm and margins hold crisp focal caustics
  float pool = 0.62 + 0.38 * smoothstep(1.35, 0.15, length((v_uv - vec2(0.54, 0.44)) * vec2(1.1, 1.25)));

  vec3 col = deepCol;
  col = mix(col, primaryCol, clamp(cA * 0.72 * pool, 0.0, 0.92));
  col = mix(col, cyanCol, clamp(cB * 0.58 * pool, 0.0, 0.85));
  col += primaryCol * (cFine * 0.22 * pool);
  // Subtle red/blue optical dispersion fringe
  col += vec3(0.09, 0.03, 0.16) * (cWarm * 0.32 * pool);
  col += vec3(0.04, 0.12, 0.18) * (cCool * 0.34 * pool);
  // Crisp incandescent studio filament core + specular highlight
  col += rimCol * ((causticCore * 0.42 + spec * 0.36 + fresnel * ribbonEnergy * 0.28) * pool);

  fragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

const RAIN_WINDOW_FRAGMENT_SHADER = `#version 300 es
precision highp float;
uniform vec2 u_resolution;
uniform float u_time;
uniform vec4 u_colorBack;
uniform vec4 u_colors[6];
uniform float u_colorsCount;
uniform float u_scale;
uniform float u_distortion;
uniform float u_softness;
uniform float u_seed;
in vec2 v_uv;
out vec4 fragColor;
float h21(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float rainLayer(vec2 uv, float cols, float speedMul, float ph){
  float colId=floor(uv.x*cols);
  float colOff=h21(vec2(colId,u_seed*0.37+2.1));
  vec2 g=vec2(uv.x*cols, uv.y*(cols*0.26)+ph*speedMul+colOff*5.0);
  vec2 id=floor(g), f=fract(g);
  float r=h21(id+u_seed*0.13);
  float x=0.2+0.6*r+0.09*sin(g.y*1.2+r*6.28318);
  float dx=abs(f.x-x);
  float drop=smoothstep(0.11,0.018,length(vec2(dx*1.5,(f.y-0.78)*0.6)));
  float trail=smoothstep(0.03,0.004,dx)*smoothstep(0.06,0.78,f.y)*smoothstep(0.92,0.78,f.y)*0.5;
  return step(0.46,r)*(drop*0.75+trail);
}
void main(){
  float asp=u_resolution.x/max(1.0,u_resolution.y);
  float ph=u_time/6.2831853;
  vec2 uv=v_uv;
  vec2 p=(uv-0.5)*vec2(asp,1.0)/max(0.4,u_scale);
  float s1=rainLayer(p*vec2(1.0,1.0), 18.0, 2.0, ph);
  float s2=rainLayer(p*vec2(1.15,1.0)+vec2(3.7,0.2), 28.0, 3.0, ph);
  float streak=clamp(s1+s2*0.65,0.0,1.2);
  vec2 refr=vec2(s1-s2, streak*0.4)*0.018*(0.5+u_distortion);
  vec2 bp=p+refr;
  vec3 cBack=u_colorBack.rgb;
  vec3 c1=u_colors[min(1,int(u_colorsCount)-1)].rgb;
  vec3 c2=u_colors[min(2,int(u_colorsCount)-1)].rgb;
  vec3 c3=u_colors[min(3,int(u_colorsCount)-1)].rgb;
  vec3 c4=u_colors[min(4,int(u_colorsCount)-1)].rgb;
  vec3 col=mix(cBack,c1,smoothstep(0.0,0.85,1.0-uv.y)*0.65);
  // Falling mist rain lines in background
  vec2 rg=vec2((uv.x+uv.y*0.1)*asp*95.0, uv.y*3.0+ph*12.0);
  float rl=smoothstep(0.18,0.0,abs(fract(rg.x)-0.5))*smoothstep(0.25,0.95,fract(rg.y+h21(floor(rg.x)*vec2(1.7,3.1))))*step(0.68,h21(vec2(floor(rg.x),u_seed)));
  col+=mix(c2,c4,0.5)*rl*0.12;
  // Soft refracted city bokeh orbs
  for(int i=0;i<10;i++){
    float fi=float(i);
    vec2 ctr=vec2((h21(vec2(fi,1.3+u_seed))-0.5)*asp*1.08, (h21(vec2(fi,7.1+u_seed))-0.5)*0.82);
    ctr.x+=0.03*cos(u_time+fi*1.7);
    ctr.y+=0.025*sin(u_time+fi*2.3);
    float rad=mix(0.06,0.175,h21(vec2(fi,4.4)));
    float d=length(bp-ctr);
    float orb=smoothstep(rad,rad*(0.24+0.35*u_softness),d);
    float rim=smoothstep(rad*0.18,0.0,abs(d-rad*0.86))*0.24;
    vec3 bc=(i==0||i==3||i==6||i==9)?c3:((i==1||i==4||i==7)?c2:c4);
    col+=bc*(orb*0.36+rim*0.2)*(0.6+0.4*h21(vec2(fi,9.2)));
  }
  col+=mix(c2,c3,0.45)*streak*0.2;
  col+=vec3(0.82,0.9,1.0)*pow(clamp(s1,0.0,1.0),2.0)*0.12;
  fragColor=vec4(clamp(col,0.0,1.0),1.0);
}`;

const STARLIGHT_HORIZON_FRAGMENT_SHADER = `#version 300 es
precision highp float;
uniform vec2 u_resolution;
uniform float u_time;
uniform vec4 u_colorBack;
uniform vec4 u_colors[6];
uniform float u_colorsCount;
uniform float u_scale;
uniform float u_softness;
uniform float u_seed;
in vec2 v_uv;
out vec4 fragColor;
float h21(vec2 p){p=fract(p*vec2(234.12,567.89));p+=dot(p,p+31.7);return fract(p.x*p.y);}
float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.0-2.0*f);return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x),f.y);}
float ridge(float x, float s){
  float v=0.0,a=0.5,fr=1.2;
  for(int i=0;i<4;i++){v+=a*(1.0-abs(2.0*noise(vec2(x*fr+s,s*0.3))-1.0));fr*=2.05;a*=0.48;}
  return v;
}
float stars(vec2 uv, float scale, float tw){
  vec2 g=uv*scale, id=floor(g), f=fract(g)-0.5;
  float r=h21(id+u_seed*0.17);
  vec2 o=(vec2(r,h21(id+19.3))-0.5)*0.65;
  float d=length(f-o);
  float blink=0.62+0.38*sin(tw+r*6.28318*3.0);
  return step(0.92,r)*smoothstep(0.11,0.008,d)*blink*(0.65+0.35*h21(id+7.7));
}
void main(){
  float asp=u_resolution.x/max(1.0,u_resolution.y);
  vec2 uv=v_uv;
  float hor=0.31;
  float inWater=step(uv.y,hor);
  float ry=mix(uv.y, hor+(hor-uv.y)*1.28, inWater);
  vec2 sky=vec2((uv.x-0.5)*asp/max(0.4,u_scale), ry);
  if(inWater>0.5){sky.x+=0.012*sin(uv.y*120.0+u_time*2.0+noise(vec2(uv.x*9.0,u_time*0.0))*2.0)*smoothstep(hor,0.0,uv.y);}
  vec3 c0=u_colorBack.rgb;
  vec3 c1=u_colors[min(1,int(u_colorsCount)-1)].rgb;
  vec3 c2=u_colors[min(2,int(u_colorsCount)-1)].rgb;
  vec3 c3=u_colors[min(3,int(u_colorsCount)-1)].rgb;
  vec3 col=mix(c1,c0,smoothstep(hor,0.98,ry));
  // Soft diagonal Milky Way band
  float mwCoord=(sky.x*0.62+sky.y*0.78)-0.36;
  float mwBand=exp(-mwCoord*mwCoord*11.0);
  float mwTex=noise(sky*vec2(3.6,4.2)+vec2(cos(u_time)*0.12,sin(u_time)*0.12));
  col+=mix(c2,c3,mwTex)*mwBand*smoothstep(hor-0.02,hor+0.22,ry)*0.34;
  // Horizon airglow
  col+=c2*exp(-pow((ry-hor)*6.5,2.0))*0.24;
  // Twinkling stars
  float st=stars(sky,34.0,u_time)+stars(sky+vec2(4.2,1.9),58.0,u_time*2.0)*0.7;
  col+=mix(vec3(0.88,0.93,1.0),c3,0.28)*st*smoothstep(hor,hor+0.08,ry)*(inWater>0.5?0.48:1.0);
  // 3 layered alpine mountain ridges
  float rFar=hor+0.05+0.13*ridge(sky.x*1.15,u_seed+1.3);
  float rMid=hor+0.02+0.105*ridge(sky.x*1.65+2.1,u_seed+4.7);
  float rNear=hor-0.005+0.075*ridge(sky.x*2.15+5.4,u_seed+9.1);
  if(ry<rFar){col=mix(c0,c1,0.34)+c2*smoothstep(rFar-0.012,rFar,ry)*0.16;}
  if(ry<rMid){col=mix(c0,c1,0.2)+c2*smoothstep(rMid-0.009,rMid,ry)*0.12;}
  if(ry<rNear){col=c0*0.9+c1*0.08;}
  if(inWater>0.5){
    float rip=0.5+0.5*sin(uv.y*160.0+u_time*2.0+sky.x*5.0);
    col=mix(c0*0.72,col,0.68)+c2*rip*0.04*smoothstep(0.0,hor,uv.y);
  }
  col+=c3*exp(-pow((uv.y-hor)*140.0,2.0))*0.12;
  fragColor=vec4(clamp(col,0.0,1.0),1.0);
}`;

const SUNLIT_CANOPY_FRAGMENT_SHADER = `#version 300 es
precision highp float;
uniform vec2 u_resolution;
uniform float u_time;
uniform vec4 u_colorBack;
uniform vec4 u_colors[6];
uniform float u_colorsCount;
uniform float u_scale;
uniform float u_softness;
uniform float u_seed;
in vec2 v_uv;
out vec4 fragColor;
float h21(vec2 p){p=fract(p*vec2(173.1,391.7));p+=dot(p,p+27.3);return fract(p.x*p.y);}
float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.0-2.0*f);return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x),f.y);}
float leafShape(vec2 p, vec2 c, float ang, float sz){
  vec2 d=p-c;
  float ca=cos(ang),sa=sin(ang);
  d=vec2(ca*d.x-sa*d.y,sa*d.x+ca*d.y)/sz;
  float w=0.4*(1.0-d.y*d.y)*smoothstep(-1.05,-0.45,d.y)*smoothstep(1.05,0.35,d.y);
  return smoothstep(w+0.11,w-0.09,abs(d.x))*smoothstep(1.04,0.68,abs(d.y));
}
void main(){
  float asp=u_resolution.x/max(1.0,u_resolution.y);
  vec2 uv=v_uv;
  vec2 p=(uv-0.5)*vec2(asp,1.0)/max(0.4,u_scale);
  vec3 linen=u_colorBack.rgb;
  vec3 sage=u_colors[min(1,int(u_colorsCount)-1)].rgb;
  vec3 moss=u_colors[min(2,int(u_colorsCount)-1)].rgb;
  vec3 gold=u_colors[min(3,int(u_colorsCount)-1)].rgb;
  vec3 col=mix(linen,gold,0.28*(1.0-length(uv-vec2(0.76,0.82))));
  // Diagonal warm golden morning rays
  float rayCoord=uv.x*0.72-uv.y*0.62;
  float rays=0.5+0.5*sin(rayCoord*14.0+noise(vec2(rayCoord*5.0,cos(u_time)*0.4))*1.8);
  rays=pow(rays,2.0)*smoothstep(0.05,0.92,uv.y*0.65+uv.x*0.45);
  col=mix(col,gold,rays*0.24);
  // Dappled sunlit canopy bokeh pools
  float swx=0.028*cos(u_time), swy=0.018*sin(u_time);
  float dapple=smoothstep(0.36,0.76,noise(p*3.1+vec2(swx*3.0,swy*3.0)+u_seed*0.03));
  col=mix(col,mix(linen,gold,0.42),dapple*0.26);
  // Translucent botanical leaf fronds swaying forward periodically along upper/side edges
  float leafShadow=0.0, leafRim=0.0;
  for(int i=0;i<10;i++){
    float fi=float(i);
    float side=i<5?-1.0:1.0;
    vec2 base=vec2(side*(0.46+0.36*h21(vec2(fi,1.2))), 0.16+0.32*h21(vec2(fi,3.4)));
    base.x+=0.024*cos(u_time+fi*0.9);
    base.y+=0.016*sin(u_time+fi*1.3);
    float ang=side*(0.65+0.55*h21(vec2(fi,5.6)))+0.09*sin(u_time+fi*1.1);
    float sz=0.25+0.16*h21(vec2(fi,8.9));
    float l=leafShape(p,base,ang,sz);
    leafShadow=max(leafShadow,l*(0.52+0.3*h21(vec2(fi,2.2))));
    leafRim=max(leafRim,l*smoothstep(0.55,1.0,uv.y));
  }
  col=mix(col,mix(sage,moss,0.52),leafShadow*(0.52+0.18*(1.0-u_softness)));
  col=mix(col,gold,leafRim*0.1);
  fragColor=vec4(clamp(col,0.0,1.0),1.0);
}`;

const OCEAN_HORIZON_FRAGMENT_SHADER = `#version 300 es
precision highp float;
uniform vec2 u_resolution;
uniform float u_time;
uniform vec4 u_colorBack;
uniform vec4 u_colors[6];
uniform float u_colorsCount;
uniform float u_scale;
uniform float u_distortion;
uniform float u_seed;
in vec2 v_uv;
out vec4 fragColor;
float h21(vec2 p){p=fract(p*vec2(191.3,419.7));p+=dot(p,p+43.2);return fract(p.x*p.y);}
void main(){
  float asp=u_resolution.x/max(1.0,u_resolution.y);
  vec2 uv=v_uv;
  float hor=0.46;
  vec3 c0=u_colorBack.rgb;
  vec3 c1=u_colors[min(1,int(u_colorsCount)-1)].rgb;
  vec3 c2=u_colors[min(2,int(u_colorsCount)-1)].rgb;
  vec3 c3=u_colors[min(3,int(u_colorsCount)-1)].rgb;
  vec3 moonCol=u_colors[min(4,int(u_colorsCount)-1)].rgb;
  vec2 moonPos=vec2(-0.48*asp,0.74);
  vec2 sp=vec2((uv.x-0.5)*asp,uv.y);
  vec3 col;
  if(uv.y>=hor){
    col=mix(c1,c0,smoothstep(hor,1.0,uv.y));
    float md=length(sp-moonPos);
    col+=c2*exp(-md*3.2)*0.28+moonCol*smoothstep(0.056,0.044,md)*0.95;
    // Stars
    vec2 g=sp*38.0, id=floor(g), f=fract(g)-0.5;
    float r=h21(id+u_seed*0.11);
    float tw=0.6+0.4*sin(u_time+r*18.8495);
    col+=vec3(0.86,0.92,1.0)*step(0.935,r)*smoothstep(0.1,0.01,length(f-(vec2(r,h21(id+7.3))-0.5)*0.6))*tw*smoothstep(hor,hor+0.12,uv.y);
    // Subtle distant lighthouse sweep from right headland
    vec2 lh=vec2(0.68*asp,hor+0.025);
    vec2 ld=sp-lh;
    float ang=sin(u_time)*0.52-0.25;
    float beam=exp(-pow((atan(ld.y,-ld.x)-ang)*9.5,2.0))*exp(-length(ld)*2.2)*step(0.0, -ld.x+0.1);
    col+=moonCol*beam*0.26;
    // Far headland silhouette
    float cape=hor+0.045*smoothstep(0.45*asp,0.78*asp,sp.x);
    if(uv.y<cape)col=c0*0.85;
  }else{
    float d=(hor-uv.y)/hor;
    float z=1.0/(d+0.08);
    float wave=sin(z*1.6+u_time*2.0+sin(sp.x*3.0+u_time)*0.7)+0.55*sin(z*3.1+u_time*3.0-sp.x*2.2);
    float crest=smoothstep(0.55,1.35,wave);
    col=mix(c1*0.92,c0*0.82,pow(d,0.68))+c2*crest*0.14*(1.0-d*0.55);
    // Shimmering silver-teal moonlight path across forward-rolling swells
    float pathW=0.055+d*0.32;
    float shimmer=exp(-pow((sp.x-moonPos.x)/pathW,2.0));
    float glint=pow(clamp(0.5+0.5*sin(z*4.8+u_time*3.0+wave*(1.2+u_distortion)),0.0,1.0),5.0);
    col+=mix(c3,moonCol,0.55)*shimmer*(0.24+0.78*glint)*(0.38+0.62*(1.0-d*0.6));
  }
  col+=c3*exp(-pow((uv.y-hor)*110.0,2.0))*0.2;
  fragColor=vec4(clamp(col,0.0,1.0),1.0);
}`;

function getFragmentShaderSource(kind: ShaderKind): string {
  switch (kind) {
    case "meshGradient":
      return meshGradientFragmentShader;
    case "grainGradient":
      return grainGradientFragmentShader;
    case "liquidMetal":
      return liquidMetalFragmentShader;
    case "godRays":
      return godRaysFragmentShader;
    case "water":
      return waterFragmentShader;
    case "flutedGlass":
      return flutedGlassFragmentShader;
    case "smokeRing":
      return smokeRingFragmentShader;
    case "neuroNoise":
      return neuroNoiseFragmentShader;
    case "warp":
      return warpFragmentShader;
    case "oklchAurora":
      return OKLCH_AURORA_FRAGMENT_SHADER;
    case "fluidCaustics":
      return FLUID_CAUSTICS_FRAGMENT_SHADER;
    case "rainWindow":
      return RAIN_WINDOW_FRAGMENT_SHADER;
    case "starlightHorizon":
      return STARLIGHT_HORIZON_FRAGMENT_SHADER;
    case "sunlitCanopy":
      return SUNLIT_CANOPY_FRAGMENT_SHADER;
    case "oceanHorizon":
      return OCEAN_HORIZON_FRAGMENT_SHADER;
  }
}

/* -------------------------------------------------------------------------- */
/* Deterministic Procedural Textures (Noise + Gradient Image)                 */
/* -------------------------------------------------------------------------- */

function mulberry32(seed: number): () => number {
  let state = (Math.floor(seed * 1000) ^ 0x9e3779b9) >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function buildSeededNoisePixels(size: number, seed: number): Uint8Array {
  const rng = mulberry32(seed);
  const out = new Uint8Array(size * size * 4);
  for (let i = 0; i < out.length; i += 4) {
    out[i] = Math.floor(rng() * 256);
    out[i + 1] = Math.floor(rng() * 256);
    out[i + 2] = Math.floor(rng() * 256);
    out[i + 3] = 255;
  }
  return out;
}

function buildProceduralGradientPixels(
  size: number,
  colors: readonly [number, number, number, number][],
  colorBack: [number, number, number, number],
  seed: number,
): Uint8Array {
  const palette = colors.length >= 2 ? colors : [colorBack, [0.4, 0.6, 0.95, 1]];
  const out = new Uint8Array(size * size * 4);
  const phase = (seed % 100) * 0.13;

  for (let y = 0; y < size; y += 1) {
    const ny = y / (size - 1);
    for (let x = 0; x < size; x += 1) {
      const nx = x / (size - 1);
      const wave =
        0.5 * nx +
        0.38 * ny +
        0.12 * Math.sin(nx * Math.PI * 2 + phase) * Math.cos(ny * Math.PI * 1.5 - phase);
      const t = clamp(wave, 0, 1) * (palette.length - 1);
      const i0 = Math.min(palette.length - 2, Math.floor(t));
      const f = t - i0;
      const sf = f * f * (3 - 2 * f);
      const c0 = palette[i0];
      const c1 = palette[i0 + 1];

      const idx = (y * size + x) * 4;
      out[idx] = Math.round(clamp(c0[0] + (c1[0] - c0[0]) * sf, 0, 1) * 255);
      out[idx + 1] = Math.round(clamp(c0[1] + (c1[1] - c0[1]) * sf, 0, 1) * 255);
      out[idx + 2] = Math.round(clamp(c0[2] + (c1[2] - c0[2]) * sf, 0, 1) * 255);
      out[idx + 3] = 255;
    }
  }
  return out;
}

/* -------------------------------------------------------------------------- */
/* WebGL2 Two-Pass Renderer Engine                                            */
/* -------------------------------------------------------------------------- */

function compileGlShader(
  gl: WebGL2RenderingContext,
  type: number,
  source: string,
): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) {
    throw new Error("WebGL2 failed to allocate shader object");
  }
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(shader) ?? "unknown compile error";
    gl.deleteShader(shader);
    throw new Error(`WebGL2 shader compile failed: ${info}`);
  }
  return shader;
}

function linkGlProgram(
  gl: WebGL2RenderingContext,
  vertSource: string,
  fragSource: string,
): WebGLProgram {
  // Promote lowp/mediump if device reports low fragment precision (same guard as Paper Shaders)
  const fmt = gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER, gl.MEDIUM_FLOAT);
  let vSrc = vertSource;
  let fSrc = fragSource;
  if (fmt && fmt.precision > 0 && fmt.precision < 23) {
    vSrc = vSrc.replace(/precision\s+(lowp|mediump)\s+float;/g, "precision highp float;");
    fSrc = fSrc
      .replace(/precision\s+(lowp|mediump)\s+float;/g, "precision highp float;")
      .replace(/\b(uniform|in|out)\s+(lowp|mediump)\s+(\w+)/g, "$1 highp $3");
  }

  const vs = compileGlShader(gl, gl.VERTEX_SHADER, vSrc);
  const fs = compileGlShader(gl, gl.FRAGMENT_SHADER, fSrc);
  const program = gl.createProgram();
  if (!program) {
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    throw new Error("WebGL2 failed to allocate program");
  }
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.detachShader(program, vs);
  gl.detachShader(program, fs);
  gl.deleteShader(vs);
  gl.deleteShader(fs);

  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const info = gl.getProgramInfoLog(program) ?? "unknown link error";
    gl.deleteProgram(program);
    throw new Error(`WebGL2 program link failed: ${info}`);
  }
  return program;
}

class ShaderRendererEngine {
  readonly canvas: HTMLCanvasElement;
  readonly gl: WebGL2RenderingContext;

  private readonly quadVbo: WebGLBuffer;
  private readonly quadVao: WebGLVertexArrayObject;
  private readonly programs = new Map<ShaderKind, WebGLProgram>();
  private readonly postProgram: WebGLProgram;

  private fbo: WebGLFramebuffer | null = null;
  private fboTex: WebGLTexture | null = null;
  private fboB: WebGLFramebuffer | null = null;
  private fboTexB: WebGLTexture | null = null;
  private fboWidth = 0;
  private fboHeight = 0;

  private noiseTex: WebGLTexture | null = null;
  private noiseSeedKey: number | null = null;

  private imageTex: WebGLTexture | null = null;
  private imageCacheKey: string | null = null;

  private disposed = false;

  constructor(canvas: HTMLCanvasElement, preserveDrawingBuffer: boolean) {
    this.canvas = canvas;
    const gl = canvas.getContext("webgl2", {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      premultipliedAlpha: true,
      preserveDrawingBuffer,
      powerPreference: "default",
    });
    if (!gl) {
      throw new Error("WebGL2 context unavailable");
    }
    this.gl = gl;

    const vao = gl.createVertexArray();
    const vbo = gl.createBuffer();
    if (!vao || !vbo) {
      throw new Error("WebGL2 failed to allocate quad geometry");
    }
    this.quadVao = vao;
    this.quadVbo = vbo;

    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
      gl.STATIC_DRAW,
    );
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);

    this.postProgram = linkGlProgram(gl, POST_VERTEX_SHADER, POST_FRAGMENT_SHADER);
  }

  private getProgram(kind: ShaderKind): WebGLProgram {
    const existing = this.programs.get(kind);
    if (existing) return existing;
    const prog = linkGlProgram(
      this.gl,
      PAPER_COMPAT_VERTEX_SHADER,
      getFragmentShaderSource(kind),
    );
    this.programs.set(kind, prog);
    return prog;
  }

  private ensureFbo(width: number, height: number): void {
    const gl = this.gl;
    if (
      this.fbo &&
      this.fboTex &&
      this.fboB &&
      this.fboTexB &&
      this.fboWidth === width &&
      this.fboHeight === height
    ) {
      return;
    }
    if (this.fboTex) gl.deleteTexture(this.fboTex);
    if (this.fbo) gl.deleteFramebuffer(this.fbo);
    if (this.fboTexB) gl.deleteTexture(this.fboTexB);
    if (this.fboB) gl.deleteFramebuffer(this.fboB);

    const createTarget = (): { fbo: WebGLFramebuffer; tex: WebGLTexture } => {
      const tex = gl.createTexture();
      const fbo = gl.createFramebuffer();
      if (!tex || !fbo) {
        throw new Error("WebGL2 failed to allocate offscreen FBO");
      }
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      return { fbo, tex };
    };

    const a = createTarget();
    const b = createTarget();
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    this.fbo = a.fbo;
    this.fboTex = a.tex;
    this.fboB = b.fbo;
    this.fboTexB = b.tex;
    this.fboWidth = width;
    this.fboHeight = height;
  }

  private ensureNoiseTexture(seed: number): WebGLTexture {
    const gl = this.gl;
    const normSeed = Math.floor(seed * 100);
    if (this.noiseTex && this.noiseSeedKey === normSeed) {
      return this.noiseTex;
    }
    if (!this.noiseTex) {
      this.noiseTex = gl.createTexture();
      if (!this.noiseTex) throw new Error("WebGL2 failed to allocate noise texture");
    }
    const size = 256;
    const pixels = buildSeededNoisePixels(size, normSeed);
    gl.bindTexture(gl.TEXTURE_2D, this.noiseTex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      size,
      size,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      pixels,
    );
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    this.noiseSeedKey = normSeed;
    return this.noiseTex;
  }

  private ensureImageTexture(
    colors: readonly [number, number, number, number][],
    colorBack: [number, number, number, number],
    seed: number,
  ): WebGLTexture {
    const gl = this.gl;
    const key = `${seed}|${colorBack.join(",")}|${colors.map((c) => c.join(",")).join(";")}`;
    if (this.imageTex && this.imageCacheKey === key) {
      return this.imageTex;
    }
    if (!this.imageTex) {
      this.imageTex = gl.createTexture();
      if (!this.imageTex) throw new Error("WebGL2 failed to allocate gradient image texture");
    }
    const size = 256;
    const pixels = buildProceduralGradientPixels(size, colors, colorBack, seed);
    gl.bindTexture(gl.TEXTURE_2D, this.imageTex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      size,
      size,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      pixels,
    );
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    this.imageCacheKey = key;
    return this.imageTex;
  }

  private setFloat(prog: WebGLProgram, name: string, value: number): void {
    const loc = this.gl.getUniformLocation(prog, name);
    if (loc) this.gl.uniform1f(loc, value);
  }

  private setInt(prog: WebGLProgram, name: string, value: number): void {
    const loc = this.gl.getUniformLocation(prog, name);
    if (loc) this.gl.uniform1i(loc, value);
  }

  private setVec2(prog: WebGLProgram, name: string, x: number, y: number): void {
    const loc = this.gl.getUniformLocation(prog, name);
    if (loc) this.gl.uniform2f(loc, x, y);
  }

  private setVec4(
    prog: WebGLProgram,
    name: string,
    v: readonly [number, number, number, number],
  ): void {
    const loc = this.gl.getUniformLocation(prog, name);
    if (loc) this.gl.uniform4f(loc, v[0], v[1], v[2], v[3]);
  }

  private setColorArray(
    prog: WebGLProgram,
    colors: readonly [number, number, number, number][],
    maxCount: number,
  ): void {
    const count = Math.min(maxCount, Math.max(1, colors.length));
    const flat = new Float32Array(maxCount * 4);
    for (let i = 0; i < maxCount; i += 1) {
      const c = colors[Math.min(i, colors.length - 1)] ?? [0.1, 0.12, 0.18, 1];
      flat[i * 4] = c[0];
      flat[i * 4 + 1] = c[1];
      flat[i * 4 + 2] = c[2];
      flat[i * 4 + 3] = c[3];
    }
    const loc = this.gl.getUniformLocation(prog, "u_colors");
    if (loc) this.gl.uniform4fv(loc, flat);
    this.setFloat(prog, "u_colorsCount", count);
  }

  render(config: ShaderSurfaceConfig, width: number, height: number, phase01: number): void {
    if (this.disposed) return;

    const w = Math.max(16, Math.round(width));
    const h = Math.max(16, Math.round(height));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }

    const gl = this.gl;
    this.ensureFbo(w, h);

    const parsedColors: [number, number, number, number][] = (
      config.colors.length >= 2 ? config.colors : ["#0e1018", "#4f7dff"]
    ).map((c) => parseHexToRgba(c, [0.12, 0.16, 0.28, 1]));
    const colorBack = parseHexToRgba(config.colorBack ?? config.colors[0], [0.055, 0.063, 0.094, 1]);

    const loop = shaderDualLoopParams(config.kind, phase01, config.speed);
    // Offset non-periodic shaders deterministically by seed so presets have distinct phase origins
    const seedTimeOffset = loop.periodic ? 0 : (Math.abs(config.seed) % 97) * 0.37;

    const scale = clamp(config.scale, 0.2, 4);
    const distortion = clamp(config.distortion, 0, 1.5);
    const swirl = clamp(config.swirl, 0, 1.5);
    const softness = clamp(config.softness, 0, 1);
    const grain = clamp(config.grain, 0, 0.35);
    const vignette = clamp(config.vignette, 0, 0.85);
    const readingCorridor = readNumericParam(config.params, "readingCorridor", 0, 0, 0.92);
    const rotation = readNumericParam(config.params, "rotation", 0, -360, 360);
    const offsetX = readNumericParam(config.params, "offsetX", 0, -1, 1);
    const offsetY = readNumericParam(config.params, "offsetY", 0, -1, 1);

    const prog = this.getProgram(config.kind);
    const noiseTex = this.ensureNoiseTexture(config.seed);
    const imageTex = this.ensureImageTexture(parsedColors, colorBack, config.seed);

    const renderPass = (targetFbo: WebGLFramebuffer | null, tPass: number): void => {
      gl.bindFramebuffer(gl.FRAMEBUFFER, targetFbo);
      gl.viewport(0, 0, w, h);
      gl.clearColor(colorBack[0], colorBack[1], colorBack[2], 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.useProgram(prog);
      gl.bindVertexArray(this.quadVao);

      this.setVec2(prog, "u_resolution", w, h);
      this.setFloat(prog, "u_pixelRatio", 1.0);
      this.setFloat(prog, "u_imageAspectRatio", w / h);
      this.setFloat(prog, "u_originX", 0.5);
      this.setFloat(prog, "u_originY", 0.5);
      this.setFloat(prog, "u_worldWidth", 0.0);
      this.setFloat(prog, "u_worldHeight", 0.0);
      this.setFloat(prog, "u_fit", 2.0);
      this.setFloat(prog, "u_scale", scale);
      this.setFloat(prog, "u_rotation", rotation);
      this.setFloat(prog, "u_offsetX", offsetX);
      this.setFloat(prog, "u_offsetY", offsetY);
      this.setFloat(prog, "u_time", tPass + seedTimeOffset);
      this.setVec4(prog, "u_colorBack", colorBack);

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, noiseTex);
      this.setInt(prog, "u_noiseTexture", 0);

      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, imageTex);
      this.setInt(prog, "u_image", 1);

      switch (config.kind) {
        case "meshGradient":
          this.setColorArray(prog, parsedColors, 10);
          this.setFloat(prog, "u_distortion", distortion);
          this.setFloat(prog, "u_swirl", swirl);
          this.setFloat(prog, "u_grainMixer", clamp(grain * 0.45, 0, 0.4));
          this.setFloat(prog, "u_grainOverlay", 0.0);
          break;

        case "grainGradient":
          this.setColorArray(prog, parsedColors, 7);
          this.setFloat(prog, "u_softness", softness);
          this.setFloat(prog, "u_intensity", clamp(0.25 + distortion * 0.75, 0, 1.2));
          this.setFloat(prog, "u_noise", clamp(0.12 + grain * 1.4, 0, 0.75));
          this.setFloat(prog, "u_shape", readNumericParam(config.params, "shape", 1, 1, 7));
          break;

        case "liquidMetal": {
          const tint = parsedColors[1] ?? parsedColors[0];
          this.setVec4(prog, "u_colorTint", tint);
          this.setFloat(prog, "u_softness", clamp(softness, 0.05, 1));
          this.setFloat(prog, "u_repetition", readNumericParam(config.params, "repetition", 2.4, 1, 10));
          this.setFloat(prog, "u_shiftRed", readNumericParam(config.params, "shiftRed", 0.25, -1, 1));
          this.setFloat(prog, "u_shiftBlue", readNumericParam(config.params, "shiftBlue", 0.3, -1, 1));
          this.setFloat(prog, "u_distortion", clamp(distortion * 0.45, 0, 1));
          this.setFloat(prog, "u_contour", readNumericParam(config.params, "contour", 0.45, 0, 1));
          this.setFloat(prog, "u_angle", readNumericParam(config.params, "angle", 35, -360, 360));
          this.setFloat(prog, "u_shape", readNumericParam(config.params, "shape", 0, 0, 4));
          this.setInt(prog, "u_isImage", 0);
          break;
        }

        case "godRays": {
          const bloomColor = parsedColors[parsedColors.length - 1] ?? parsedColors[0];
          this.setColorArray(prog, parsedColors, 5);
          this.setVec4(prog, "u_colorBloom", bloomColor);
          this.setFloat(prog, "u_density", readNumericParam(config.params, "density", 0.45, 0.05, 1));
          this.setFloat(prog, "u_spotty", readNumericParam(config.params, "spotty", 0.35, 0, 1));
          this.setFloat(prog, "u_midSize", readNumericParam(config.params, "midSize", 0.4, 0, 4));
          this.setFloat(prog, "u_midIntensity", readNumericParam(config.params, "midIntensity", 0.45, 0, 1));
          this.setFloat(prog, "u_intensity", clamp(0.45 + distortion * 0.4, 0.1, 1.2));
          this.setFloat(prog, "u_bloom", clamp(softness * 0.65, 0, 1));
          break;
        }

        case "water": {
          const hi = parsedColors[parsedColors.length - 1] ?? [0.7, 0.85, 1, 1];
          this.setVec4(prog, "u_colorHighlight", hi);
          this.setFloat(prog, "u_highlights", readNumericParam(config.params, "highlights", 0.48, 0, 1));
          this.setFloat(prog, "u_layering", readNumericParam(config.params, "layering", 0.55, 0, 1));
          this.setFloat(prog, "u_edges", readNumericParam(config.params, "edges", 0.5, 0, 1));
          this.setFloat(prog, "u_caustic", clamp(0.25 + distortion * 0.45, 0, 1.2));
          this.setFloat(prog, "u_waves", clamp(0.2 + swirl * 0.35, 0, 1));
          this.setFloat(prog, "u_size", clamp(scale, 0.2, 5));
          break;
        }

        case "flutedGlass": {
          const shadow = parsedColors[0] ?? colorBack;
          const hi = parsedColors[parsedColors.length - 1] ?? [0.9, 0.94, 1, 1];
          this.setVec4(prog, "u_colorShadow", shadow);
          this.setVec4(prog, "u_colorHighlight", hi);
          this.setFloat(prog, "u_shadows", readNumericParam(config.params, "shadows", 0.35, 0, 1));
          this.setFloat(prog, "u_highlights", readNumericParam(config.params, "highlights", 0.25, 0, 1));
          this.setFloat(prog, "u_size", clamp(0.45 / scale, 0.08, 1));
          this.setFloat(prog, "u_angle", readNumericParam(config.params, "angle", 12, -180, 180));
          this.setFloat(prog, "u_shape", readNumericParam(config.params, "shape", 1, 1, 5));
          this.setFloat(prog, "u_distortionShape", readNumericParam(config.params, "distortionShape", 2, 1, 5));
          this.setFloat(prog, "u_distortion", clamp(0.25 + distortion * 0.45, 0, 1));
          this.setFloat(prog, "u_shift", tPass * 0.22);
          this.setFloat(prog, "u_stretch", clamp(swirl * 0.35, 0, 1));
          this.setFloat(prog, "u_blur", clamp(softness * 0.25, 0, 0.6));
          this.setFloat(prog, "u_edges", 0.25);
          this.setFloat(prog, "u_marginLeft", 0.0);
          this.setFloat(prog, "u_marginRight", 0.0);
          this.setFloat(prog, "u_marginTop", 0.0);
          this.setFloat(prog, "u_marginBottom", 0.0);
          this.setFloat(prog, "u_grainMixer", 0.0);
          this.setFloat(prog, "u_grainOverlay", 0.0);
          break;
        }

        case "smokeRing":
          this.setColorArray(prog, parsedColors, 10);
          this.setFloat(prog, "u_thickness", readNumericParam(config.params, "thickness", 0.48, 0.05, 1));
          this.setFloat(prog, "u_radius", readNumericParam(config.params, "radius", 0.32, 0.05, 1));
          this.setFloat(prog, "u_innerShape", readNumericParam(config.params, "innerShape", 0.75, 0, 2));
          this.setFloat(prog, "u_noiseScale", clamp(1.2 + distortion * 1.4, 0.4, 4.5));
          this.setFloat(prog, "u_noiseIterations", readNumericParam(config.params, "noiseIterations", 5, 1, 8));
          break;

        case "neuroNoise": {
          const mid = parsedColors[1] ?? parsedColors[0];
          const front = parsedColors[parsedColors.length - 1] ?? mid;
          this.setVec4(prog, "u_colorFront", front);
          this.setVec4(prog, "u_colorMid", mid);
          this.setFloat(prog, "u_brightness", clamp(0.15 + softness * 0.5, 0, 1));
          this.setFloat(prog, "u_contrast", clamp(0.2 + distortion * 0.35, 0, 1));
          break;
        }

        case "warp":
          this.setColorArray(prog, parsedColors, 10);
          this.setFloat(prog, "u_proportion", readNumericParam(config.params, "proportion", 0.45, 0, 1));
          this.setFloat(prog, "u_softness", softness);
          this.setFloat(prog, "u_shape", readNumericParam(config.params, "shape", 0, 0, 2));
          this.setFloat(prog, "u_shapeScale", readNumericParam(config.params, "shapeScale", 0.35, 0.05, 2));
          this.setFloat(prog, "u_distortion", distortion);
          this.setFloat(prog, "u_swirl", swirl);
          this.setFloat(prog, "u_swirlIterations", readNumericParam(config.params, "swirlIterations", 8, 1, 16));
          break;

        case "oklchAurora":
        case "fluidCaustics":
        case "rainWindow":
        case "starlightHorizon":
        case "sunlitCanopy":
        case "oceanHorizon":
          this.setColorArray(prog, parsedColors, 6);
          this.setFloat(prog, "u_distortion", distortion);
          this.setFloat(prog, "u_swirl", swirl);
          this.setFloat(prog, "u_softness", softness);
          this.setFloat(prog, "u_seed", config.seed);
          break;
      }

      gl.drawArrays(gl.TRIANGLES, 0, 6);
    };

    if (loop.periodic) {
      renderPass(this.fbo, loop.timeA);
    } else {
      if (loop.blendB <= 0.999) {
        renderPass(this.fbo, loop.timeA);
      }
      if (loop.blendB >= 0.001) {
        renderPass(this.fboB, loop.timeB);
      }
    }

    // ----- PASS 2: Post-process FBO(s) -> Canvas (dual blend + corridor + filmic dither) -----
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, w, h);
    gl.useProgram(this.postProgram);
    gl.bindVertexArray(this.quadVao);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, loop.blendB > 0.999 ? this.fboTexB : this.fboTex);
    this.setInt(this.postProgram, "u_source", 0);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.fboTexB);
    this.setInt(this.postProgram, "u_sourceB", 1);

    this.setFloat(this.postProgram, "u_blendB", loop.periodic ? 0.0 : loop.blendB > 0.999 ? 0.0 : loop.blendB);
    this.setVec4(this.postProgram, "u_colorBack", colorBack);
    this.setFloat(this.postProgram, "u_vignette", vignette);
    this.setFloat(this.postProgram, "u_readingCorridor", readingCorridor);
    this.setFloat(this.postProgram, "u_grain", grain);
    this.setFloat(this.postProgram, "u_seed", config.seed);

    gl.drawArrays(gl.TRIANGLES, 0, 6);
    gl.bindVertexArray(null);
  }

  dispose(loseContext = true): void {
    if (this.disposed) return;
    this.disposed = true;
    const gl = this.gl;

    for (const prog of this.programs.values()) {
      gl.deleteProgram(prog);
    }
    this.programs.clear();
    gl.deleteProgram(this.postProgram);

    if (this.fboTex) gl.deleteTexture(this.fboTex);
    if (this.fbo) gl.deleteFramebuffer(this.fbo);
    if (this.fboTexB) gl.deleteTexture(this.fboTexB);
    if (this.fboB) gl.deleteFramebuffer(this.fboB);
    if (this.noiseTex) gl.deleteTexture(this.noiseTex);
    if (this.imageTex) gl.deleteTexture(this.imageTex);
    gl.deleteBuffer(this.quadVbo);
    gl.deleteVertexArray(this.quadVao);

    if (loseContext) {
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    }
  }
}

/* -------------------------------------------------------------------------- */
/* Singleton Offscreen Renderer for Thumbnails (`renderShaderToDataUrl`)      */
/* -------------------------------------------------------------------------- */

let sharedOffscreenEngine: ShaderRendererEngine | null = null;

function getSharedOffscreenEngine(): ShaderRendererEngine {
  if (sharedOffscreenEngine) {
    if (!sharedOffscreenEngine.gl.isContextLost()) {
      return sharedOffscreenEngine;
    }
    sharedOffscreenEngine.dispose(false);
    sharedOffscreenEngine = null;
  }
  if (typeof document === "undefined") {
    throw new Error("renderShaderToDataUrl requires a browser DOM environment");
  }
  const canvas = document.createElement("canvas");
  sharedOffscreenEngine = new ShaderRendererEngine(canvas, true);
  return sharedOffscreenEngine;
}

/**
 * Renders a single deterministic shader frame using strictly 1 shared offscreen
 * WebGL2 context across all thumbnail calls and returns a PNG data URL.
 */
export function renderShaderToDataUrl(
  config: ShaderSurfaceConfig,
  width: number,
  height: number,
  phase01 = 0.25,
): string {
  const engine = getSharedOffscreenEngine();
  engine.render(config, width, height, phase01);
  return engine.canvas.toDataURL("image/png");
}

/* -------------------------------------------------------------------------- */
/* Live Canvas Controller (`mountLiveShaderCanvas`)                           */
/* -------------------------------------------------------------------------- */

/**
 * Mounts a single live WebGL2 shader canvas controller with smooth rAF playback,
 * reduced-motion support, deterministic `renderAtPhase(phase01)`, and full cleanup.
 */
export function mountLiveShaderCanvas(
  canvas: HTMLCanvasElement,
  initialConfig: ShaderSurfaceConfig,
): LiveShaderController {
  const engine = new ShaderRendererEngine(canvas, true);
  let currentConfig: ShaderSurfaceConfig = {
    ...initialConfig,
    colors: [...initialConfig.colors],
    ...(initialConfig.params ? { params: { ...initialConfig.params } } : {}),
  };

  let reducedMotion =
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  let disposed = false;
  let rafId: number | null = null;
  let startTimeMs = typeof performance !== "undefined" ? performance.now() : Date.now();
  let lastPhase = 0;

  const getSize = (): { w: number; h: number } => {
    const rect = canvas.getBoundingClientRect();
    const dpr = typeof window !== "undefined" ? Math.min(2, Math.max(1, window.devicePixelRatio || 1)) : 1;
    const cssW = rect.width > 0 ? rect.width : canvas.width || 640;
    const cssH = rect.height > 0 ? rect.height : canvas.height || 400;
    return {
      w: Math.max(16, Math.round(cssW * (rect.width > 0 ? dpr : 1))),
      h: Math.max(16, Math.round(cssH * (rect.height > 0 ? dpr : 1))),
    };
  };

  const renderPhase = (phase01: number): void => {
    if (disposed) return;
    lastPhase = ((phase01 % 1) + 1) % 1;
    const { w, h } = getSize();
    engine.render(currentConfig, w, h, lastPhase);
  };

  const stopLoop = (): void => {
    if (rafId !== null && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
  };

  const tick = (nowMs: number): void => {
    if (disposed || reducedMotion) {
      rafId = null;
      return;
    }
    const elapsedSec = Math.max(0, (nowMs - startTimeMs) * 0.001);
    const loopDurationSec = 10.0; // smooth 10-second loop period in live preview
    const phase = (elapsedSec / loopDurationSec) % 1;
    renderPhase(phase);
    rafId = requestAnimationFrame(tick);
  };

  const startLoopIfAllowed = (): void => {
    if (disposed) return;
    if (reducedMotion || typeof requestAnimationFrame !== "function") {
      stopLoop();
      renderPhase(lastPhase);
      return;
    }
    if (rafId === null) {
      startTimeMs =
        (typeof performance !== "undefined" ? performance.now() : Date.now()) -
        lastPhase * 10000;
      rafId = requestAnimationFrame(tick);
    }
  };

  let resizeObserver: ResizeObserver | null = null;
  if (typeof ResizeObserver !== "undefined") {
    resizeObserver = new ResizeObserver(() => {
      if (!disposed) {
        renderPhase(lastPhase);
      }
    });
    resizeObserver.observe(canvas);
  }

  startLoopIfAllowed();

  return {
    updateConfig(next: ShaderSurfaceConfig): void {
      if (disposed) return;
      currentConfig = {
        ...next,
        colors: [...next.colors],
        ...(next.params ? { params: { ...next.params } } : {}),
      };
      renderPhase(lastPhase);
    },
    setReducedMotion(reduced: boolean): void {
      if (disposed) return;
      reducedMotion = Boolean(reduced);
      if (reducedMotion) {
        stopLoop();
        renderPhase(lastPhase);
      } else {
        startLoopIfAllowed();
      }
    },
    renderAtPhase(phase01: number): void {
      stopLoop();
      renderPhase(phase01);
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      stopLoop();
      if (resizeObserver) {
        resizeObserver.disconnect();
        resizeObserver = null;
      }
      engine.dispose(true);
    },
  };
}
