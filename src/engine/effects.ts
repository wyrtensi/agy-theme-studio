import { validateSvgFragment } from "./sanitizer.ts";
import type { RenderedSvgParts } from "./layers.ts";
import type {
  AnimationKind,
  BaseStatus,
  ChatStageOptions,
  EffectPlacement,
  EffectPulse,
  SurfaceKey,
  ThemeRecipe,
  TriggerConfig,
  TriggerKey,
} from "../shared/types.ts";

export interface StatusEffectOptions {
  baseStatus: BaseStatus;
  pulse: EffectPulse | null;
  recipe: ThemeRecipe;
  surface: SurfaceKey;
  chatStage?: ChatStageOptions;
}

const SAFE_HEX_RE =
  /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return Math.min(max, Math.max(min, v));
}

function num(v: number, digits = 3): string {
  if (!Number.isFinite(v)) return "0";
  const rounded = Number(v.toFixed(digits));
  return Object.is(rounded, -0) ? "0" : String(rounded);
}

function safeColor(color: string | undefined, fallback: string): string {
  if (color && SAFE_HEX_RE.test(color.trim())) {
    return color.trim();
  }
  return fallback;
}

/** Shifts a hex color's hue smoothly in HSL space for chromatic optical dispersion & aurora harmonics. */
export function shiftHexHue(hex: string, degShift: number, lightDelta = 0): string {
  const clean = hex.trim().replace(/^#/, "");
  let r = 128;
  let g = 160;
  let b = 220;
  if (clean.length === 3 || clean.length === 4) {
    r = Number.parseInt(clean[0] + clean[0], 16);
    g = Number.parseInt(clean[1] + clean[1], 16);
    b = Number.parseInt(clean[2] + clean[2], 16);
  } else if (clean.length === 6 || clean.length === 8) {
    r = Number.parseInt(clean.slice(0, 2), 16);
    g = Number.parseInt(clean.slice(2, 4), 16);
    b = Number.parseInt(clean.slice(4, 6), 16);
  }
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  const l = clamp((max + min) / 2 + lightDelta, 0.08, 0.94);
  const s = d === 0 ? 0.42 : clamp(d / (1 - Math.abs(2 * ((max + min) / 2) - 1)), 0.28, 0.88);
  let h = 0;
  if (d > 0) {
    if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) / 6;
    else if (max === gn) h = ((bn - rn) / d + 2) / 6;
    else h = ((rn - gn) / d + 4) / 6;
  }
  const nh = (((h + degShift / 360) % 1) + 1) % 1;
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const h2c = (tIn: number): number => {
    let t = tIn;
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  const toByte = (v: number) =>
    Math.round(clamp(v * 255, 0, 255))
      .toString(16)
      .padStart(2, "0");
  return `#${toByte(h2c(nh + 1 / 3))}${toByte(h2c(nh))}${toByte(h2c(nh - 1 / 3))}`;
}

export function fallbackColorForTrigger(
  trigger: TriggerKey,
  recipe: ThemeRecipe,
): string {
  switch (trigger) {
    case "turnDone":
    case "subagentFinished":
    case "otherSessionDone":
    case "testPassed":
      return recipe.seeds.success;
    case "turnError":
    case "toolError":
    case "otherSessionError":
    case "testFailed":
      return recipe.seeds.error;
    case "otherSessionSignal":
    case "toolCall:search":
    case "toolCall:mcp":
    case "planReady":
      return recipe.seeds.link;
    case "turnCanceled":
    case "contextHigh":
    case "longRunMilestone":
    case "checkpointCompacted":
      return recipe.seeds.warning;
    case "messageSent":
    case "thinkingTurn":
    case "sessionStart":
    case "chatSwitched":
    case "agentCustom":
    case "firstPromptOfDay":
    case "burstActivity":
    case "toolCall:command":
    case "toolCall:edit":
    case "toolCall:browser":
    case "toolCall:subagent":
    case "toolCall:git":
    case "toolCall:test":
    case "swarmActivity":
      return recipe.seeds.primary;
  }
}

interface EffectPrimitiveInput {
  idPrefix: string;
  animation: AnimationKind;
  color: string;
  intensity: number;
  durationMs: number;
  oneShot: boolean;
  placement?: EffectPlacement;
  customSvgFragment?: string;
}

function renderWaterRippleUp(input: EffectPrimitiveInput): RenderedSvgParts {
  const { idPrefix: pfx, color, intensity, durationMs, oneShot } = input;
  const dur = clamp(durationMs, 600, 30000);
  const peak = clamp(intensity, 0.08, 1);
  const iter = oneShot ? "1" : "infinite";
  const fillMode = oneShot ? "forwards" : "both";

  const chromaCool = shiftHexHue(color, 34, 0.08);
  const chromaWarm = shiftHexHue(color, -32, 0.06);

  const swellGrad = `${pfx}-sw`;
  const veilGrad = `${pfx}-vl`;
  const causticGradC = `${pfx}-ccw`;
  const glintGrad = `${pfx}-gl`;
  const chromaCoolGrad = `${pfx}-cc`;
  const chromaWarmGrad = `${pfx}-cw`;
  const railGrad = `${pfx}-rl`;

  // Pure native-HiDPI vector refracted caustic wave front rising from the composer:
  // Zero <feTurbulence>/<feDisplacementMap> raster bottlenecks and zero <circle>/<ellipse>.
  // 1) Multi-stop smooth volumetric swell & feathered caustic ribbon fills
  // 2) Razor-crisp chromatic dispersion hairlines (cool + white core + warm fringe)
  // 3) Subtle vertical column rail reflections along the outer margins
  // 4) Smooth exponential ease-out deceleration cubic-bezier(0.22, 1, 0.36, 1)
  const defs = [
    `<linearGradient id="${swellGrad}" x1="0%" y1="0%" x2="0%" y2="100%">` +
      `<stop offset="0%" stop-color="${color}" stop-opacity="0"/>` +
      `<stop offset="10%" stop-color="${chromaCool}" stop-opacity="${num(peak * 0.14)}"/>` +
      `<stop offset="22%" stop-color="${color}" stop-opacity="${num(peak * 0.32)}"/>` +
      `<stop offset="44%" stop-color="${color}" stop-opacity="${num(peak * 0.18)}"/>` +
      `<stop offset="72%" stop-color="${color}" stop-opacity="${num(peak * 0.06)}"/>` +
      `<stop offset="100%" stop-color="${color}" stop-opacity="0"/>` +
    `</linearGradient>`,
    `<linearGradient id="${veilGrad}" x1="0%" y1="0%" x2="0%" y2="100%">` +
      `<stop offset="0%" stop-color="#ffffff" stop-opacity="0"/>` +
      `<stop offset="14%" stop-color="#ffffff" stop-opacity="${num(peak * 0.1)}"/>` +
      `<stop offset="34%" stop-color="${color}" stop-opacity="${num(peak * 0.2)}"/>` +
      `<stop offset="62%" stop-color="${chromaWarm}" stop-opacity="${num(peak * 0.07)}"/>` +
      `<stop offset="100%" stop-color="${color}" stop-opacity="0"/>` +
    `</linearGradient>`,
    `<linearGradient id="${causticGradC}" x1="0%" y1="0%" x2="100%" y2="0%">` +
      `<stop offset="0%" stop-color="${color}" stop-opacity="0"/>` +
      `<stop offset="22%" stop-color="${chromaWarm}" stop-opacity="${num(peak * 0.24)}"/>` +
      `<stop offset="52%" stop-color="#ffffff" stop-opacity="${num(peak * 0.26)}"/>` +
      `<stop offset="80%" stop-color="${chromaCool}" stop-opacity="${num(peak * 0.24)}"/>` +
      `<stop offset="100%" stop-color="${color}" stop-opacity="0"/>` +
    `</linearGradient>`,
    `<linearGradient id="${glintGrad}" x1="0%" y1="0%" x2="100%" y2="0%">` +
      `<stop offset="0%" stop-color="${color}" stop-opacity="0"/>` +
      `<stop offset="14%" stop-color="${color}" stop-opacity="${num(peak * 0.42)}"/>` +
      `<stop offset="50%" stop-color="#ffffff" stop-opacity="${num(clamp(peak * 0.78, 0, 0.86))}"/>` +
      `<stop offset="86%" stop-color="${color}" stop-opacity="${num(peak * 0.42)}"/>` +
      `<stop offset="100%" stop-color="${color}" stop-opacity="0"/>` +
    `</linearGradient>`,
    `<linearGradient id="${chromaCoolGrad}" x1="0%" y1="0%" x2="100%" y2="0%">` +
      `<stop offset="0%" stop-color="${chromaCool}" stop-opacity="0"/>` +
      `<stop offset="22%" stop-color="${chromaCool}" stop-opacity="${num(peak * 0.5)}"/>` +
      `<stop offset="78%" stop-color="${chromaCool}" stop-opacity="${num(peak * 0.38)}"/>` +
      `<stop offset="100%" stop-color="${chromaCool}" stop-opacity="0"/>` +
    `</linearGradient>`,
    `<linearGradient id="${chromaWarmGrad}" x1="0%" y1="0%" x2="100%" y2="0%">` +
      `<stop offset="0%" stop-color="${chromaWarm}" stop-opacity="0"/>` +
      `<stop offset="22%" stop-color="${chromaWarm}" stop-opacity="${num(peak * 0.38)}"/>` +
      `<stop offset="78%" stop-color="${chromaWarm}" stop-opacity="${num(peak * 0.5)}"/>` +
      `<stop offset="100%" stop-color="${chromaWarm}" stop-opacity="0"/>` +
    `</linearGradient>`,
    `<linearGradient id="${railGrad}" x1="0%" y1="0%" x2="0%" y2="100%">` +
      `<stop offset="0%" stop-color="${chromaCool}" stop-opacity="0"/>` +
      `<stop offset="42%" stop-color="#ffffff" stop-opacity="${num(clamp(peak * 0.44, 0, 0.52))}"/>` +
      `<stop offset="68%" stop-color="${color}" stop-opacity="${num(peak * 0.3)}"/>` +
      `<stop offset="100%" stop-color="${color}" stop-opacity="0"/>` +
    `</linearGradient>`,
  ].join("\n");

  const css = [
    `@keyframes ${pfx}-swell { 0% { opacity: 0; transform: translate(0px, 130px) scaleY(0.86); } 12% { opacity: 0.94; } 46% { opacity: 0.62; transform: translate(4px, -332px) scaleY(1.06); } 100% { opacity: 0; transform: translate(-4px, -824px) scaleY(1.24); } }`,
    `@keyframes ${pfx}-caust-a { 0% { opacity: 0; transform: translate(-8px, 132px); } 14% { opacity: 0.92; } 48% { opacity: 0.56; transform: translate(8px, -342px); } 100% { opacity: 0; transform: translate(16px, -834px); } }`,
    `@keyframes ${pfx}-caust-b { 0% { opacity: 0; transform: translate(12px, 152px); } 18% { opacity: 0.8; } 54% { opacity: 0.44; transform: translate(-10px, -318px); } 100% { opacity: 0; transform: translate(-18px, -808px); } }`,
    `@keyframes ${pfx}-caust-c { 0% { opacity: 0; transform: translate(-4px, 140px); } 16% { opacity: 0.72; } 52% { opacity: 0.4; transform: translate(6px, -334px); } 100% { opacity: 0; transform: translate(-8px, -818px); } }`,
    `@keyframes ${pfx}-glint { 0% { opacity: 0; transform: translate(-4px, 128px); } 12% { opacity: 0.96; } 46% { opacity: 0.54; transform: translate(6px, -342px); } 100% { opacity: 0; transform: translate(-2px, -834px); } }`,
    `@keyframes ${pfx}-rail { 0% { opacity: 0; transform: translateY(200px); } 16% { opacity: 0.86; } 64% { opacity: 0.4; transform: translateY(-280px); } 100% { opacity: 0; transform: translateY(-760px); } }`,
    `.${pfx}-s { opacity: 0; animation: ${pfx}-swell ${Math.round(dur)}ms cubic-bezier(0.22, 1, 0.36, 1) 0ms ${iter} ${fillMode}; }`,
    `.${pfx}-a { opacity: 0; animation: ${pfx}-caust-a ${Math.round(dur * 0.96)}ms cubic-bezier(0.22, 1, 0.36, 1) ${Math.round(dur * 0.01)}ms ${iter} ${fillMode}; }`,
    `.${pfx}-b { opacity: 0; animation: ${pfx}-caust-b ${Math.round(dur * 1.08)}ms cubic-bezier(0.22, 1, 0.36, 1) ${Math.round(dur * 0.04)}ms ${iter} ${fillMode}; }`,
    `.${pfx}-c { opacity: 0; animation: ${pfx}-caust-c ${Math.round(dur * 1.02)}ms cubic-bezier(0.22, 1, 0.36, 1) ${Math.round(dur * 0.025)}ms ${iter} ${fillMode}; }`,
    `.${pfx}-g { opacity: 0; animation: ${pfx}-glint ${Math.round(dur * 0.94)}ms cubic-bezier(0.22, 1, 0.36, 1) 0ms ${iter} ${fillMode}; }`,
    `.${pfx}-gc { opacity: 0; animation: ${pfx}-glint ${Math.round(dur * 0.935)}ms cubic-bezier(0.22, 1, 0.36, 1) 0ms ${iter} ${fillMode}; }`,
    `.${pfx}-gw { opacity: 0; animation: ${pfx}-glint ${Math.round(dur * 0.945)}ms cubic-bezier(0.22, 1, 0.36, 1) ${Math.round(dur * 0.008)}ms ${iter} ${fillMode}; }`,
    `.${pfx}-r { opacity: 0; animation: ${pfx}-rail ${Math.round(dur * 0.96)}ms cubic-bezier(0.22, 1, 0.36, 1) ${Math.round(dur * 0.02)}ms ${iter} ${fillMode}; }`,
    `@media (prefers-reduced-motion: reduce) { .${pfx}-root { display: none; } }`,
  ].join("\n");

  const swellPath =
    "M -120 936 C 95 920 245 944 430 928 C 615 912 790 940 960 926 C 1030 920 1080 924 1120 928 L 1120 1245 L -120 1245 Z";
  const veilPath =
    "M -120 942 C 140 956 310 922 520 938 C 720 952 885 924 1120 938 L 1120 1190 L -120 1190 Z";
  const ribbonA =
    "M -100 926 C 130 912 300 936 500 918 C 700 900 870 930 1100 916 L 1100 976 C 870 990 700 960 500 978 C 300 996 130 972 -100 986 Z";
  const ribbonB =
    "M -100 944 C 175 958 350 924 575 942 C 780 958 930 928 1100 942 L 1100 998 C 930 984 780 1014 575 998 C 350 980 175 1014 -100 1000 Z";
  const causticPathC =
    "M -100 948 C 160 934 335 960 540 942 C 745 924 900 956 1100 940";
  const glintPath =
    "M -80 940 C 145 928 295 948 490 932 C 690 916 855 942 1080 928";
  const glintCoolPath =
    "M -80 938 C 145 926 295 946 490 930 C 690 914 855 940 1080 926";
  const glintWarmPath =
    "M -80 942 C 145 930 295 950 490 934 C 690 918 855 944 1080 930";

  const body =
    `<g class="${pfx}-root" data-effect-animation="waterRippleUp">` +
      `<svg x="0" y="0" width="100%" height="100%" viewBox="0 0 1000 1000" preserveAspectRatio="none">` +
        `<g class="${pfx}-s">` +
          `<path d="${swellPath}" fill="url(#${swellGrad})"/>` +
          `<path d="${veilPath}" fill="url(#${veilGrad})"/>` +
        `</g>` +
        `<path class="${pfx}-a" d="${ribbonA}" fill="url(#${swellGrad})" fill-opacity="0.72"/>` +
        `<path class="${pfx}-b" d="${ribbonB}" fill="url(#${veilGrad})" fill-opacity="0.62"/>` +
        `<path class="${pfx}-c" d="${causticPathC}" fill="none" stroke="url(#${causticGradC})" stroke-width="1.6" stroke-linecap="round"/>` +
        `<g fill="none" stroke-linecap="round">` +
          `<path class="${pfx}-gc" d="${glintCoolPath}" stroke="url(#${chromaCoolGrad})" stroke-width="1.1"/>` +
          `<path class="${pfx}-gw" d="${glintWarmPath}" stroke="url(#${chromaWarmGrad})" stroke-width="1.1"/>` +
          `<path class="${pfx}-g" d="${glintPath}" stroke="url(#${glintGrad})" stroke-width="1.35"/>` +
        `</g>` +
        `<g class="${pfx}-r" data-column-rails="true">` +
          `<rect x="1.5" y="640" width="2.0" height="320" fill="url(#${railGrad})"/>` +
          `<rect x="996.5" y="640" width="2.0" height="320" fill="url(#${railGrad})"/>` +
        `</g>` +
      `</svg>` +
    `</g>`;

  return { defs, css, body };
}

function renderSweep(input: EffectPrimitiveInput): RenderedSvgParts {
  const { idPrefix: pfx, color, intensity, durationMs, oneShot } = input;
  const dur = clamp(durationMs, 400, 30000);
  const peak = clamp(intensity, 0.08, 1);
  const washGrad = `${pfx}-swg`;
  const prismGrad = `${pfx}-swp`;
  const glintGrad = `${pfx}-swl`;
  const iter = oneShot ? "1" : "infinite";
  const fillMode = oneShot ? "forwards" : "both";

  // Crisp native-HiDPI anamorphic architectural light sweep (zero filter rasterization bottlenecks):
  // 1) Wide multi-stop feathered diagonal bloom wash
  // 2) Layered cubic-Bezier glass prism ribbon with bright specular core
  // 3) Trailing micro-glint light needles drifting along the sweep wake
  const defs = [
    `<linearGradient id="${washGrad}" x1="0%" y1="0%" x2="100%" y2="12%">` +
      `<stop offset="0%" stop-color="${color}" stop-opacity="0"/>` +
      `<stop offset="22%" stop-color="${color}" stop-opacity="${num(peak * 0.08)}"/>` +
      `<stop offset="38%" stop-color="${color}" stop-opacity="${num(peak * 0.22)}"/>` +
      `<stop offset="50%" stop-color="${color}" stop-opacity="${num(peak * 0.34)}"/>` +
      `<stop offset="64%" stop-color="${color}" stop-opacity="${num(peak * 0.2)}"/>` +
      `<stop offset="82%" stop-color="${color}" stop-opacity="${num(peak * 0.06)}"/>` +
      `<stop offset="100%" stop-color="${color}" stop-opacity="0"/>` +
    `</linearGradient>`,
    `<linearGradient id="${prismGrad}" x1="0%" y1="0%" x2="100%" y2="8%">` +
      `<stop offset="0%" stop-color="${color}" stop-opacity="0"/>` +
      `<stop offset="28%" stop-color="${color}" stop-opacity="${num(peak * 0.14)}"/>` +
      `<stop offset="44%" stop-color="${color}" stop-opacity="${num(peak * 0.3)}"/>` +
      `<stop offset="50%" stop-color="#ffffff" stop-opacity="${num(clamp(peak * 0.4, 0, 0.52))}"/>` +
      `<stop offset="56%" stop-color="${color}" stop-opacity="${num(peak * 0.3)}"/>` +
      `<stop offset="72%" stop-color="${color}" stop-opacity="${num(peak * 0.12)}"/>` +
      `<stop offset="100%" stop-color="${color}" stop-opacity="0"/>` +
    `</linearGradient>`,
    `<linearGradient id="${glintGrad}" x1="0%" y1="0%" x2="100%" y2="0%">` +
      `<stop offset="0%" stop-color="${color}" stop-opacity="0"/>` +
      `<stop offset="55%" stop-color="#ffffff" stop-opacity="${num(clamp(peak * 0.58, 0, 0.68))}"/>` +
      `<stop offset="100%" stop-color="${color}" stop-opacity="0"/>` +
    `</linearGradient>`,
  ].join("\n");

  const css = [
    `@keyframes ${pfx}-sw { 0% { opacity: 0; transform: translateX(-62%) skewX(-12deg); } 16% { opacity: 0.96; } 74% { opacity: 0.64; } 100% { opacity: 0; transform: translateX(132%) skewX(-12deg); } }`,
    `@keyframes ${pfx}-sp { 0% { opacity: 0; transform: translateX(-48%); } 22% { opacity: 0.88; } 78% { opacity: 0.45; } 100% { opacity: 0; transform: translateX(126%); } }`,
    `.${pfx}-wash { opacity: 0; animation: ${pfx}-sw ${Math.round(dur)}ms cubic-bezier(0.22, 1, 0.36, 1) 0ms ${iter} ${fillMode}; }`,
    `.${pfx}-prism { opacity: 0; animation: ${pfx}-sw ${Math.round(dur * 0.94)}ms cubic-bezier(0.22, 1, 0.36, 1) ${Math.round(dur * 0.03)}ms ${iter} ${fillMode}; }`,
    `.${pfx}-sp1 { opacity: 0; animation: ${pfx}-sp ${Math.round(dur * 1.06)}ms cubic-bezier(0.22, 1, 0.36, 1) ${Math.round(dur * 0.06)}ms ${iter} ${fillMode}; }`,
    `.${pfx}-sp2 { opacity: 0; animation: ${pfx}-sp ${Math.round(dur * 1.14)}ms cubic-bezier(0.22, 1, 0.36, 1) ${Math.round(dur * 0.12)}ms ${iter} ${fillMode}; }`,
    `@media (prefers-reduced-motion: reduce) { .${pfx}-root { display: none; } }`,
  ].join("\n");

  const body =
    `<g class="${pfx}-root" data-effect-animation="sweep">` +
      `<rect class="${pfx}-wash" x="0" y="-12%" width="52%" height="124%" fill="url(#${washGrad})"/>` +
      `<rect class="${pfx}-prism" x="0" y="-12%" width="22%" height="124%" fill="url(#${prismGrad})"/>` +
      `<svg x="0" y="0" width="100%" height="100%" viewBox="0 0 1000 1000" preserveAspectRatio="none">` +
        `<g class="${pfx}-prism">` +
          `<path d="M 105 -40 C 122 280 94 640 112 1040" fill="none" stroke="url(#${glintGrad})" stroke-width="1.35" stroke-opacity="0.72"/>` +
        `</g>` +
        `<g class="${pfx}-sp1">` +
          `<path d="M 120 210 L 210 202" stroke="url(#${glintGrad})" stroke-width="1.3" stroke-linecap="round"/>` +
          `<path d="M 160 540 L 275 532" stroke="url(#${glintGrad})" stroke-width="1.1" stroke-linecap="round"/>` +
          `<path d="M 95 790 L 185 782" stroke="url(#${glintGrad})" stroke-width="1.2" stroke-linecap="round"/>` +
        `</g>` +
        `<g class="${pfx}-sp2">` +
          `<path d="M 60 360 L 145 352" stroke="url(#${glintGrad})" stroke-width="0.95" stroke-linecap="round"/>` +
          `<path d="M 190 680 L 268 672" stroke="url(#${glintGrad})" stroke-width="1" stroke-linecap="round"/>` +
        `</g>` +
      `</svg>` +
    `</g>`;

  return { defs, css, body };
}

function renderHalo(input: EffectPrimitiveInput): RenderedSvgParts {
  const { idPrefix: pfx, color, intensity, durationMs, oneShot } = input;
  const dur = clamp(durationMs, 400, 30000);
  const peak = clamp(intensity, 0.08, 1);
  const iter = oneShot ? "1" : "infinite";
  const fillMode = oneShot ? "forwards" : "both";

  const vigId = `${pfx}-hv`;
  const rimGradH = `${pfx}-hrh`;
  const rimGradV = `${pfx}-hrv`;

  // Seamless optical perimeter vignette + delicate architectural glass rim (zero filter pixelation)
  const defs = [
    `<radialGradient id="${vigId}" cx="50%" cy="50%" r="64%">` +
      `<stop offset="56%" stop-color="${color}" stop-opacity="0"/>` +
      `<stop offset="82%" stop-color="${color}" stop-opacity="${num(peak * 0.14)}"/>` +
      `<stop offset="94%" stop-color="${color}" stop-opacity="${num(peak * 0.34)}"/>` +
      `<stop offset="100%" stop-color="${color}" stop-opacity="${num(peak * 0.48)}"/>` +
    `</radialGradient>`,
    `<linearGradient id="${rimGradH}" x1="0%" y1="0%" x2="100%" y2="0%">` +
      `<stop offset="0%" stop-color="${color}" stop-opacity="${num(peak * 0.2)}"/>` +
      `<stop offset="50%" stop-color="#ffffff" stop-opacity="${num(clamp(peak * 0.46, 0, 0.52))}"/>` +
      `<stop offset="100%" stop-color="${color}" stop-opacity="${num(peak * 0.2)}"/>` +
    `</linearGradient>`,
    `<linearGradient id="${rimGradV}" x1="0%" y1="0%" x2="0%" y2="100%">` +
      `<stop offset="0%" stop-color="${color}" stop-opacity="${num(peak * 0.2)}"/>` +
      `<stop offset="50%" stop-color="${color}" stop-opacity="${num(peak * 0.44)}"/>` +
      `<stop offset="100%" stop-color="${color}" stop-opacity="${num(peak * 0.2)}"/>` +
    `</linearGradient>`,
  ].join("\n");

  const kf = oneShot
    ? `@keyframes ${pfx}-hlkf { 0% { opacity: 0; } 20% { opacity: 1; } 70% { opacity: 0.68; } 100% { opacity: 0; } }`
    : `@keyframes ${pfx}-hlkf { 0%, 100% { opacity: 0.36; } 50% { opacity: 0.94; } }`;

  const css = [
    kf,
    `.${pfx}-halo { animation: ${pfx}-hlkf ${Math.round(dur)}ms ease-in-out ${iter} ${fillMode}; }`,
    `@media (prefers-reduced-motion: reduce) { .${pfx}-halo { animation: none; opacity: 0.36; } }`,
  ].join("\n");

  const body =
    `<g class="${pfx}-root ${pfx}-halo" data-effect-animation="halo">` +
      `<rect x="0" y="0" width="100%" height="100%" fill="url(#${vigId})"/>` +
      `<rect x="0" y="0" width="100%" height="1.5" fill="url(#${rimGradH})"/>` +
      `<rect x="0" y="99.7%" width="100%" height="1.5" fill="url(#${rimGradH})"/>` +
      `<rect x="0" y="0" width="1.5" height="100%" fill="url(#${rimGradV})"/>` +
      `<rect x="99.8%" y="0" width="1.5" height="100%" fill="url(#${rimGradV})"/>` +
    `</g>`;

  return { defs, css, body };
}

function renderBreathe(input: EffectPrimitiveInput): RenderedSvgParts {
  const { idPrefix: pfx, color, intensity, durationMs, oneShot } = input;
  const dur = clamp(durationMs, 800, 30000);
  const peak = clamp(intensity, 0.08, 1);
  const topLobe = `${pfx}-btl`;
  const botLobe = `${pfx}-bbl`;
  const rimId = `${pfx}-brim`;
  const iter = oneShot ? "1" : "infinite";
  const fillMode = oneShot ? "forwards" : "both";

  // Living volumetric optical edge-breathing: smooth radial lobes + whisper horizon hairline (zero blur filter)
  const defs = [
    `<radialGradient id="${topLobe}" cx="50%" cy="0%" r="58%">` +
      `<stop offset="0%" stop-color="#ffffff" stop-opacity="${num(peak * 0.14)}"/>` +
      `<stop offset="28%" stop-color="${color}" stop-opacity="${num(peak * 0.32)}"/>` +
      `<stop offset="66%" stop-color="${color}" stop-opacity="${num(peak * 0.09)}"/>` +
      `<stop offset="100%" stop-color="${color}" stop-opacity="0"/>` +
    `</radialGradient>`,
    `<radialGradient id="${botLobe}" cx="50%" cy="100%" r="56%">` +
      `<stop offset="0%" stop-color="#ffffff" stop-opacity="${num(peak * 0.12)}"/>` +
      `<stop offset="28%" stop-color="${color}" stop-opacity="${num(peak * 0.3)}"/>` +
      `<stop offset="66%" stop-color="${color}" stop-opacity="${num(peak * 0.08)}"/>` +
      `<stop offset="100%" stop-color="${color}" stop-opacity="0"/>` +
    `</radialGradient>`,
    `<linearGradient id="${rimId}" x1="0%" y1="0%" x2="100%" y2="0%">` +
      `<stop offset="0%" stop-color="${color}" stop-opacity="0"/>` +
      `<stop offset="22%" stop-color="${color}" stop-opacity="${num(peak * 0.28)}"/>` +
      `<stop offset="50%" stop-color="#ffffff" stop-opacity="${num(clamp(peak * 0.42, 0, 0.48))}"/>` +
      `<stop offset="78%" stop-color="${color}" stop-opacity="${num(peak * 0.28)}"/>` +
      `<stop offset="100%" stop-color="${color}" stop-opacity="0"/>` +
    `</linearGradient>`,
  ].join("\n");

  const kfA = oneShot
    ? `@keyframes ${pfx}-bra { 0% { opacity: 0; transform: translateX(-4%) scaleX(0.92); } 38% { opacity: 1; transform: translateX(2%) scaleX(1.04); } 100% { opacity: 0; transform: translateX(4%) scaleX(0.96); } }`
    : `@keyframes ${pfx}-bra { 0%, 100% { opacity: 0.26; transform: translateX(-4%) scaleX(0.94); } 50% { opacity: 0.94; transform: translateX(4%) scaleX(1.06); } }`;
  const kfB = oneShot
    ? `@keyframes ${pfx}-brb { 0% { opacity: 0; transform: translateX(4%) scaleX(0.94); } 44% { opacity: 0.96; transform: translateX(-2%) scaleX(1.05); } 100% { opacity: 0; transform: translateX(-4%) scaleX(0.94); } }`
    : `@keyframes ${pfx}-brb { 0%, 100% { opacity: 0.32; transform: translateX(4%) scaleX(0.95); } 50% { opacity: 0.9; transform: translateX(-4%) scaleX(1.05); } }`;

  const css = [
    kfA,
    kfB,
    `.${pfx}-ta { animation: ${pfx}-bra ${Math.round(dur)}ms ease-in-out ${iter} ${fillMode}; transform-box: fill-box; transform-origin: 50% 0%; }`,
    `.${pfx}-tb { animation: ${pfx}-brb ${Math.round(dur * 1.24)}ms ease-in-out ${iter} ${fillMode}; transform-box: fill-box; transform-origin: 50% 100%; }`,
    `@media (prefers-reduced-motion: reduce) { .${pfx}-ta, .${pfx}-tb { animation: none; opacity: 0.36; } }`,
  ].join("\n");

  const body =
    `<g class="${pfx}-root" data-effect-animation="breathe">` +
      `<rect class="${pfx}-ta" x="-6%" y="-4%" width="112%" height="28%" fill="url(#${topLobe})"/>` +
      `<rect class="${pfx}-tb" x="-6%" y="76%" width="112%" height="28%" fill="url(#${botLobe})"/>` +
      `<rect class="${pfx}-ta" x="0" y="0" width="100%" height="1.4" fill="url(#${rimId})"/>` +
      `<rect class="${pfx}-tb" x="0" y="99.8%" width="100%" height="1.4" fill="url(#${rimId})"/>` +
    `</g>`;

  return { defs, css, body };
}

function renderCrossfade(input: EffectPrimitiveInput): RenderedSvgParts {
  const { idPrefix: pfx, color, intensity, durationMs, oneShot } = input;
  const dur = clamp(durationMs, 300, 30000);
  const peak = clamp(intensity * 0.34, 0.04, 0.42);
  const gradA = `${pfx}-cfa`;
  const gradB = `${pfx}-cfb`;
  const iter = oneShot ? "1" : "infinite";
  const fillMode = oneShot ? "forwards" : "both";

  // Soft cinematic lens-pull atmospheric wash (pure radial gradients, zero blur filter)
  const defs = [
    `<radialGradient id="${gradA}" cx="15%" cy="15%" r="72%">` +
      `<stop offset="0%" stop-color="${color}" stop-opacity="${num(peak)}"/>` +
      `<stop offset="55%" stop-color="${color}" stop-opacity="${num(peak * 0.3)}"/>` +
      `<stop offset="100%" stop-color="${color}" stop-opacity="0"/>` +
    `</radialGradient>`,
    `<radialGradient id="${gradB}" cx="85%" cy="85%" r="72%">` +
      `<stop offset="0%" stop-color="${color}" stop-opacity="${num(peak * 0.88)}"/>` +
      `<stop offset="55%" stop-color="${color}" stop-opacity="${num(peak * 0.24)}"/>` +
      `<stop offset="100%" stop-color="${color}" stop-opacity="0"/>` +
    `</radialGradient>`,
  ].join("\n");

  const kf = oneShot
    ? `@keyframes ${pfx}-cfkf { 0% { opacity: 0; transform: scale(0.96); } 26% { opacity: 1; transform: scale(1.01); } 100% { opacity: 0; transform: scale(1.04); } }`
    : `@keyframes ${pfx}-cfkf { 0%, 100% { opacity: 0.28; transform: scale(0.98); } 50% { opacity: 0.85; transform: scale(1.03); } }`;

  const css = [
    kf,
    `.${pfx}-cf { animation: ${pfx}-cfkf ${Math.round(dur)}ms cubic-bezier(0.22, 1, 0.36, 1) ${iter} ${fillMode}; transform-box: fill-box; transform-origin: center; }`,
    `@media (prefers-reduced-motion: reduce) { .${pfx}-cf { animation: none; opacity: 0.22; } }`,
  ].join("\n");

  const body =
    `<g class="${pfx}-root ${pfx}-cf" data-effect-animation="crossfade">` +
      `<rect width="100%" height="100%" fill="url(#${gradA})"/>` +
      `<rect width="100%" height="100%" fill="url(#${gradB})"/>` +
    `</g>`;

  return { defs, css, body };
}

function renderDualPulse(input: EffectPrimitiveInput): RenderedSvgParts {
  const { idPrefix: pfx, color, intensity, durationMs, oneShot } = input;
  const dur = clamp(durationMs, 400, 30000);
  const peak = clamp(intensity, 0.08, 1);
  const gL = `${pfx}-dpl`;
  const gR = `${pfx}-dpr`;
  const rimV = `${pfx}-dpv`;
  const iter = oneShot ? "1" : "infinite";
  const fillMode = oneShot ? "forwards" : "both";

  // Twin acoustic/optical curved edge shockwaves (pure native-HiDPI vector, zero displacement filter)
  const defs = [
    `<linearGradient id="${gL}" x1="0%" y1="0%" x2="100%" y2="0%">` +
      `<stop offset="0%" stop-color="${color}" stop-opacity="${num(peak * 0.44)}"/>` +
      `<stop offset="36%" stop-color="${color}" stop-opacity="${num(peak * 0.22)}"/>` +
      `<stop offset="72%" stop-color="${color}" stop-opacity="${num(peak * 0.06)}"/>` +
      `<stop offset="100%" stop-color="${color}" stop-opacity="0"/>` +
    `</linearGradient>`,
    `<linearGradient id="${gR}" x1="100%" y1="0%" x2="0%" y2="0%">` +
      `<stop offset="0%" stop-color="${color}" stop-opacity="${num(peak * 0.44)}"/>` +
      `<stop offset="36%" stop-color="${color}" stop-opacity="${num(peak * 0.22)}"/>` +
      `<stop offset="72%" stop-color="${color}" stop-opacity="${num(peak * 0.06)}"/>` +
      `<stop offset="100%" stop-color="${color}" stop-opacity="0"/>` +
    `</linearGradient>`,
    `<linearGradient id="${rimV}" x1="0%" y1="0%" x2="0%" y2="100%">` +
      `<stop offset="0%" stop-color="${color}" stop-opacity="0"/>` +
      `<stop offset="28%" stop-color="${color}" stop-opacity="${num(peak * 0.56)}"/>` +
      `<stop offset="50%" stop-color="#ffffff" stop-opacity="${num(clamp(peak * 0.52, 0, 0.58))}"/>` +
      `<stop offset="72%" stop-color="${color}" stop-opacity="${num(peak * 0.56)}"/>` +
      `<stop offset="100%" stop-color="${color}" stop-opacity="0"/>` +
    `</linearGradient>`,
  ].join("\n");

  const css = [
    `@keyframes ${pfx}-dplk { 0% { opacity: 0; transform: translateX(-28px); } 18% { opacity: 0.96; transform: translateX(6px); } 48% { opacity: 0.24; transform: translateX(18px); } 72% { opacity: 0.84; transform: translateX(10px); } 100% { opacity: 0; transform: translateX(34px); } }`,
    `@keyframes ${pfx}-dprk { 0% { opacity: 0; transform: translateX(28px); } 18% { opacity: 0.96; transform: translateX(-6px); } 48% { opacity: 0.24; transform: translateX(-18px); } 72% { opacity: 0.84; transform: translateX(-10px); } 100% { opacity: 0; transform: translateX(-34px); } }`,
    `.${pfx}-l { opacity: 0; animation: ${pfx}-dplk ${Math.round(dur)}ms cubic-bezier(0.22, 1, 0.36, 1) 0ms ${iter} ${fillMode}; }`,
    `.${pfx}-r { opacity: 0; animation: ${pfx}-dprk ${Math.round(dur)}ms cubic-bezier(0.22, 1, 0.36, 1) ${Math.round(dur * 0.1)}ms ${iter} ${fillMode}; }`,
    `@media (prefers-reduced-motion: reduce) { .${pfx}-root { display: none; } }`,
  ].join("\n");

  const body =
    `<g class="${pfx}-root" data-effect-animation="dualPulse">` +
      `<svg x="0" y="0" width="100%" height="100%" viewBox="0 0 1000 1000" preserveAspectRatio="none">` +
        `<g class="${pfx}-l">` +
          `<path d="M 0 0 L 165 0 C 102 280 102 720 165 1000 L 0 1000 Z" fill="url(#${gL})"/>` +
          `<path d="M 122 60 C 74 310 74 690 122 940" fill="none" stroke="url(#${rimV})" stroke-width="8" stroke-opacity="0.22" stroke-linecap="round"/>` +
          `<path d="M 118 80 C 78 320 78 680 118 920" fill="none" stroke="url(#${rimV})" stroke-width="1.8" stroke-linecap="round"/>` +
          `<path d="M 92 140 C 58 360 58 640 92 860" fill="none" stroke="url(#${rimV})" stroke-width="1.1" stroke-opacity="0.52" stroke-linecap="round"/>` +
        `</g>` +
        `<g class="${pfx}-r">` +
          `<path d="M 1000 0 L 835 0 C 898 280 898 720 835 1000 L 1000 1000 Z" fill="url(#${gR})"/>` +
          `<path d="M 878 60 C 926 310 926 690 878 940" fill="none" stroke="url(#${rimV})" stroke-width="8" stroke-opacity="0.22" stroke-linecap="round"/>` +
          `<path d="M 882 80 C 922 320 922 680 882 920" fill="none" stroke="url(#${rimV})" stroke-width="1.8" stroke-linecap="round"/>` +
          `<path d="M 908 140 C 942 360 942 640 908 860" fill="none" stroke="url(#${rimV})" stroke-width="1.1" stroke-opacity="0.52" stroke-linecap="round"/>` +
        `</g>` +
      `</svg>` +
    `</g>`;

  return { defs, css, body };
}

function renderCustomSvgEffect(input: EffectPrimitiveInput): RenderedSvgParts {
  const { idPrefix: pfx, durationMs, intensity, oneShot, customSvgFragment } = input;
  if (!customSvgFragment || customSvgFragment.trim().length === 0) {
    return renderHalo({ ...input, animation: "halo" });
  }

  const check = validateSvgFragment(customSvgFragment);
  if (!check.ok) {
    throw new Error(
      `Invalid customSvgEffect fragment: ${check.errors.join("; ")}`,
    );
  }

  const dur = clamp(durationMs, 300, 30000);
  const peak = clamp(intensity, 0.08, 1);
  const iter = oneShot ? "1" : "infinite";
  const fillMode = oneShot ? "forwards" : "both";

  const kf = oneShot
    ? `@keyframes ${pfx}-custkf { 0% { opacity: 0; } 20% { opacity: ${num(peak)}; } 75% { opacity: ${num(peak * 0.8)}; } 100% { opacity: 0; } }`
    : `@keyframes ${pfx}-custkf { 0%, 100% { opacity: ${num(peak * 0.45)}; } 50% { opacity: ${num(peak)}; } }`;

  const css = [
    kf,
    `.${pfx}-cust { animation: ${pfx}-custkf ${Math.round(dur)}ms ease-in-out ${iter} ${fillMode}; }`,
    `@media (prefers-reduced-motion: reduce) { .${pfx}-cust { animation: none; opacity: ${num(peak * 0.4)}; } }`,
  ].join("\n");

  const body =
    `<g class="${pfx}-root ${pfx}-cust" data-effect-animation="customSvgEffect">` +
      `<svg x="0" y="0" width="100%" height="100%" viewBox="0 0 1000 1000" preserveAspectRatio="none">${customSvgFragment}</svg>` +
    `</g>`;

  return { defs: "", css, body };
}

function renderPrismRefraction(input: EffectPrimitiveInput): RenderedSvgParts {
  const { idPrefix: pfx, color, intensity, durationMs, oneShot } = input;
  const dur = clamp(durationMs, 450, 30000);
  const peak = clamp(intensity, 0.08, 1);
  const iter = oneShot ? "1" : "infinite";
  const fillMode = oneShot ? "forwards" : "both";

  const warmBand = shiftHexHue(color, -42, 0.04);
  const coolBand = shiftHexHue(color, 46, 0.04);

  const gWarm = `${pfx}-prw`;
  const gMid = `${pfx}-prm`;
  const gCool = `${pfx}-prc`;
  const gGlint = `${pfx}-prg`;

  // Pure native-HiDPI multi-band chromatic dispersion ribbons (zero filter pixelation)
  const defs = [
    `<linearGradient id="${gWarm}" x1="0%" y1="0%" x2="100%" y2="8%">` +
      `<stop offset="0%" stop-color="${warmBand}" stop-opacity="0"/>` +
      `<stop offset="30%" stop-color="${warmBand}" stop-opacity="${num(peak * 0.14)}"/>` +
      `<stop offset="50%" stop-color="${warmBand}" stop-opacity="${num(peak * 0.34)}"/>` +
      `<stop offset="70%" stop-color="${warmBand}" stop-opacity="${num(peak * 0.14)}"/>` +
      `<stop offset="100%" stop-color="${warmBand}" stop-opacity="0"/>` +
    `</linearGradient>`,
    `<linearGradient id="${gMid}" x1="0%" y1="0%" x2="100%" y2="8%">` +
      `<stop offset="0%" stop-color="${color}" stop-opacity="0"/>` +
      `<stop offset="28%" stop-color="${color}" stop-opacity="${num(peak * 0.16)}"/>` +
      `<stop offset="50%" stop-color="${color}" stop-opacity="${num(peak * 0.4)}"/>` +
      `<stop offset="72%" stop-color="${color}" stop-opacity="${num(peak * 0.16)}"/>` +
      `<stop offset="100%" stop-color="${color}" stop-opacity="0"/>` +
    `</linearGradient>`,
    `<linearGradient id="${gCool}" x1="0%" y1="0%" x2="100%" y2="8%">` +
      `<stop offset="0%" stop-color="${coolBand}" stop-opacity="0"/>` +
      `<stop offset="30%" stop-color="${coolBand}" stop-opacity="${num(peak * 0.14)}"/>` +
      `<stop offset="50%" stop-color="${coolBand}" stop-opacity="${num(peak * 0.34)}"/>` +
      `<stop offset="70%" stop-color="${coolBand}" stop-opacity="${num(peak * 0.14)}"/>` +
      `<stop offset="100%" stop-color="${coolBand}" stop-opacity="0"/>` +
    `</linearGradient>`,
    `<linearGradient id="${gGlint}" x1="0%" y1="0%" x2="100%" y2="0%">` +
      `<stop offset="0%" stop-color="#ffffff" stop-opacity="0"/>` +
      `<stop offset="46%" stop-color="#ffffff" stop-opacity="${num(clamp(peak * 0.56, 0, 0.68))}"/>` +
      `<stop offset="54%" stop-color="#ffffff" stop-opacity="${num(clamp(peak * 0.56, 0, 0.68))}"/>` +
      `<stop offset="100%" stop-color="#ffffff" stop-opacity="0"/>` +
    `</linearGradient>`,
  ].join("\n");

  const css = [
    `@keyframes ${pfx}-prsw { 0% { opacity: 0; transform: translateX(-58%) skewX(-14deg); } 16% { opacity: 0.96; } 76% { opacity: 0.58; } 100% { opacity: 0; transform: translateX(134%) skewX(-14deg); } }`,
    `.${pfx}-pw { opacity: 0; animation: ${pfx}-prsw ${Math.round(dur)}ms cubic-bezier(0.22, 1, 0.36, 1) 0ms ${iter} ${fillMode}; }`,
    `.${pfx}-pm { opacity: 0; animation: ${pfx}-prsw ${Math.round(dur * 0.97)}ms cubic-bezier(0.22, 1, 0.36, 1) ${Math.round(dur * 0.035)}ms ${iter} ${fillMode}; }`,
    `.${pfx}-pc { opacity: 0; animation: ${pfx}-prsw ${Math.round(dur * 0.94)}ms cubic-bezier(0.22, 1, 0.36, 1) ${Math.round(dur * 0.07)}ms ${iter} ${fillMode}; }`,
    `.${pfx}-pg { opacity: 0; animation: ${pfx}-prsw ${Math.round(dur * 0.95)}ms cubic-bezier(0.22, 1, 0.36, 1) ${Math.round(dur * 0.04)}ms ${iter} ${fillMode}; }`,
    `@media (prefers-reduced-motion: reduce) { .${pfx}-root { display: none; } }`,
  ].join("\n");

  const body =
    `<g class="${pfx}-root" data-effect-animation="prismRefraction">` +
      `<rect class="${pfx}-pw" x="0" y="-12%" width="24%" height="124%" fill="url(#${gWarm})"/>` +
      `<rect class="${pfx}-pm" x="0" y="-12%" width="22%" height="124%" fill="url(#${gMid})"/>` +
      `<rect class="${pfx}-pc" x="0" y="-12%" width="24%" height="124%" fill="url(#${gCool})"/>` +
      `<rect class="${pfx}-pg" x="0" y="-12%" width="3.2%" height="124%" fill="url(#${gGlint})"/>` +
      `<svg x="0" y="0" width="100%" height="100%" viewBox="0 0 1000 1000" preserveAspectRatio="none">` +
        `<path class="${pfx}-pg" d="M 18 -40 C 38 300 4 680 28 1040" fill="none" stroke="#ffffff" stroke-width="1.3" stroke-opacity="${num(clamp(peak * 0.62, 0, 0.72))}"/>` +
      `</svg>` +
    `</g>`;

  return { defs, css, body };
}

function renderEmberRise(input: EffectPrimitiveInput): RenderedSvgParts {
  const { idPrefix: pfx, color, intensity, durationMs, oneShot } = input;
  const dur = clamp(durationMs, 600, 30000);
  const peak = clamp(intensity, 0.08, 1);
  const iter = oneShot ? "1" : "infinite";
  const fillMode = oneShot ? "forwards" : "both";

  const warmEdge = shiftHexHue(color, -18, -0.06);
  const emberGrad = `${pfx}-erg`;
  const thermalGrad = `${pfx}-ertg`;
  const thermalGradB = `${pfx}-ertgb`;

  // Pure native-HiDPI thermal plume gradients + crisp dual-core ember particles (zero displacement filter)
  const defs = [
    `<radialGradient id="${emberGrad}" cx="50%" cy="50%" r="50%">` +
      `<stop offset="0%" stop-color="#ffffff" stop-opacity="${num(clamp(peak * 0.96, 0.4, 1))}"/>` +
      `<stop offset="28%" stop-color="${color}" stop-opacity="${num(clamp(peak * 0.85, 0.35, 0.96))}"/>` +
      `<stop offset="64%" stop-color="${warmEdge}" stop-opacity="${num(peak * 0.4)}"/>` +
      `<stop offset="100%" stop-color="${warmEdge}" stop-opacity="0"/>` +
    `</radialGradient>`,
    `<linearGradient id="${thermalGrad}" x1="0%" y1="100%" x2="0%" y2="0%">` +
      `<stop offset="0%" stop-color="${color}" stop-opacity="${num(peak * 0.28)}"/>` +
      `<stop offset="48%" stop-color="${warmEdge}" stop-opacity="${num(peak * 0.14)}"/>` +
      `<stop offset="82%" stop-color="${warmEdge}" stop-opacity="${num(peak * 0.04)}"/>` +
      `<stop offset="100%" stop-color="${warmEdge}" stop-opacity="0"/>` +
    `</linearGradient>`,
    `<linearGradient id="${thermalGradB}" x1="0%" y1="100%" x2="0%" y2="0%">` +
      `<stop offset="0%" stop-color="${warmEdge}" stop-opacity="${num(peak * 0.22)}"/>` +
      `<stop offset="56%" stop-color="${color}" stop-opacity="${num(peak * 0.09)}"/>` +
      `<stop offset="100%" stop-color="${color}" stop-opacity="0"/>` +
    `</linearGradient>`,
  ].join("\n");

  const cssParts: string[] = [
    `@keyframes ${pfx}-therm { 0% { opacity: 0; transform: translateY(34px); } 20% { opacity: 0.92; } 72% { opacity: 0.48; transform: translateY(-22px); } 100% { opacity: 0; transform: translateY(-56px); } }`,
    `.${pfx}-th { opacity: 0; animation: ${pfx}-therm ${Math.round(dur)}ms cubic-bezier(0.22, 1, 0.36, 1) 0ms ${iter} ${fillMode}; }`,
  ];

  // 14 staggered dual-core embers rising organically with S-curve horizontal drift
  const emberSpecs = [
    { x: 95, y: 992, r: 3.1, rise: 660, sway: 32, delayFrac: 0.0, durScale: 0.94 },
    { x: 168, y: 1012, r: 2.4, rise: 780, sway: -28, delayFrac: 0.08, durScale: 1.04 },
    { x: 238, y: 984, r: 3.8, rise: 610, sway: 38, delayFrac: 0.04, durScale: 0.9 },
    { x: 304, y: 1020, r: 2.2, rise: 840, sway: -24, delayFrac: 0.14, durScale: 1.1 },
    { x: 376, y: 996, r: 3.3, rise: 720, sway: 26, delayFrac: 0.06, durScale: 0.98 },
    { x: 438, y: 1008, r: 2.6, rise: 690, sway: -34, delayFrac: 0.18, durScale: 1.02 },
    { x: 498, y: 988, r: 4.1, rise: 760, sway: 22, delayFrac: 0.02, durScale: 0.92 },
    { x: 562, y: 1018, r: 2.5, rise: 820, sway: -30, delayFrac: 0.12, durScale: 1.08 },
    { x: 624, y: 990, r: 3.4, rise: 640, sway: 36, delayFrac: 0.09, durScale: 0.96 },
    { x: 688, y: 1010, r: 2.3, rise: 790, sway: -26, delayFrac: 0.2, durScale: 1.06 },
    { x: 752, y: 986, r: 3.7, rise: 700, sway: 28, delayFrac: 0.05, durScale: 0.94 },
    { x: 816, y: 1014, r: 2.6, rise: 750, sway: -36, delayFrac: 0.16, durScale: 1.04 },
    { x: 874, y: 994, r: 3.2, rise: 670, sway: 24, delayFrac: 0.1, durScale: 0.98 },
    { x: 928, y: 1006, r: 2.4, rise: 730, sway: -22, delayFrac: 0.22, durScale: 1.02 },
  ];

  const emberEls: string[] = [];
  for (let i = 0; i < emberSpecs.length; i += 1) {
    const e = emberSpecs[i];
    const eCls = `${pfx}-em${i}`;
    const eDur = Math.round(dur * e.durScale);
    const eDelay = Math.round(dur * e.delayFrac);
    cssParts.push(
      `@keyframes ${eCls}-kf { 0% { opacity: 0; transform: translate(0px, 20px) scale(0.7); } 14% { opacity: 0.96; } 44% { opacity: 0.84; transform: translate(${num(e.sway)}px, ${num(-e.rise * 0.44)}px) scale(1.08); } 74% { opacity: 0.62; transform: translate(${num(-e.sway * 0.72)}px, ${num(-e.rise * 0.78)}px) scale(0.86); } 100% { opacity: 0; transform: translate(${num(e.sway * 0.35)}px, ${num(-e.rise)}px) scale(0.42); } }`,
      `.${eCls} { opacity: 0; transform-box: fill-box; transform-origin: center; animation: ${eCls}-kf ${eDur}ms cubic-bezier(0.22, 1, 0.36, 1) ${eDelay}ms ${iter} ${fillMode}; }`,
    );
    emberEls.push(
      `<g class="${eCls}" data-ember-index="${i}">` +
        `<circle cx="${num(e.x)}" cy="${num(e.y)}" r="${num(e.r * 3.4)}" fill="url(#${emberGrad})"/>` +
        `<circle cx="${num(e.x)}" cy="${num(e.y)}" r="${num(e.r * 0.65)}" fill="#ffffff" fill-opacity="${num(clamp(peak * 0.92, 0.45, 0.98))}"/>` +
      `</g>`,
    );
  }

  cssParts.push(`@media (prefers-reduced-motion: reduce) { .${pfx}-root { display: none; } }`);

  const body =
    `<g class="${pfx}-root" data-effect-animation="emberRise">` +
      `<svg x="0" y="0" width="100%" height="100%" viewBox="0 0 1000 1000" preserveAspectRatio="none">` +
        `<path class="${pfx}-th" d="M -80 855 C 180 828 420 874 680 842 C 860 822 980 858 1080 846 L 1080 1060 L -80 1060 Z" fill="url(#${thermalGrad})"/>` +
        `<path class="${pfx}-th" d="M -80 888 C 210 912 480 864 740 892 C 900 908 1010 876 1080 884 L 1080 1060 L -80 1060 Z" fill="url(#${thermalGradB})"/>` +
        `<g data-ember-particles="14">${emberEls.join("")}</g>` +
      `</svg>` +
    `</g>`;

  return { defs, css: cssParts.join("\n"), body };
}

function renderAuroraCurtain(input: EffectPrimitiveInput): RenderedSvgParts {
  const { idPrefix: pfx, color, intensity, durationMs, oneShot } = input;
  const dur = clamp(durationMs, 800, 30000);
  const peak = clamp(intensity, 0.08, 1);
  const iter = oneShot ? "1" : "infinite";
  const fillMode = oneShot ? "forwards" : "both";

  const harmonicA = shiftHexHue(color, 38, 0.02);
  const harmonicB = shiftHexHue(color, -32, 0.04);

  const gradA = `${pfx}-aca`;
  const gradB = `${pfx}-acb`;
  const gradC = `${pfx}-acc`;
  const rimGrad = `${pfx}-acrim`;

  // Pure native-HiDPI multi-layered silk aurora cubic-Bezier folds (zero filter pixelation)
  const defs = [
    `<linearGradient id="${gradA}" x1="0%" y1="0%" x2="0%" y2="100%">` +
      `<stop offset="0%" stop-color="${color}" stop-opacity="${num(peak * 0.42)}"/>` +
      `<stop offset="32%" stop-color="${harmonicA}" stop-opacity="${num(peak * 0.34)}"/>` +
      `<stop offset="68%" stop-color="${color}" stop-opacity="${num(peak * 0.12)}"/>` +
      `<stop offset="100%" stop-color="${color}" stop-opacity="0"/>` +
    `</linearGradient>`,
    `<linearGradient id="${gradB}" x1="0%" y1="0%" x2="0%" y2="100%">` +
      `<stop offset="0%" stop-color="${harmonicB}" stop-opacity="${num(peak * 0.36)}"/>` +
      `<stop offset="40%" stop-color="${color}" stop-opacity="${num(peak * 0.28)}"/>` +
      `<stop offset="76%" stop-color="${harmonicB}" stop-opacity="${num(peak * 0.08)}"/>` +
      `<stop offset="100%" stop-color="${color}" stop-opacity="0"/>` +
    `</linearGradient>`,
    `<linearGradient id="${gradC}" x1="0%" y1="0%" x2="0%" y2="100%">` +
      `<stop offset="0%" stop-color="#ffffff" stop-opacity="${num(clamp(peak * 0.22, 0, 0.28))}"/>` +
      `<stop offset="28%" stop-color="${harmonicA}" stop-opacity="${num(peak * 0.32)}"/>` +
      `<stop offset="70%" stop-color="${harmonicA}" stop-opacity="${num(peak * 0.08)}"/>` +
      `<stop offset="100%" stop-color="${harmonicA}" stop-opacity="0"/>` +
    `</linearGradient>`,
    `<linearGradient id="${rimGrad}" x1="0%" y1="0%" x2="100%" y2="0%">` +
      `<stop offset="0%" stop-color="${color}" stop-opacity="0"/>` +
      `<stop offset="28%" stop-color="${harmonicA}" stop-opacity="${num(peak * 0.44)}"/>` +
      `<stop offset="68%" stop-color="${color}" stop-opacity="${num(peak * 0.46)}"/>` +
      `<stop offset="100%" stop-color="${color}" stop-opacity="0"/>` +
    `</linearGradient>`,
  ].join("\n");

  const kfA = oneShot
    ? `@keyframes ${pfx}-aca-kf { 0% { opacity: 0; transform: translate(-24px, -28px) scaleY(0.82); } 26% { opacity: 0.96; transform: translate(12px, 0px) scaleY(1.04); } 100% { opacity: 0; transform: translate(32px, -16px) scaleY(0.9); } }`
    : `@keyframes ${pfx}-aca-kf { 0%, 100% { opacity: 0.42; transform: translate(-22px, -10px) scaleY(0.94); } 50% { opacity: 0.96; transform: translate(24px, 8px) scaleY(1.06); } }`;
  const kfB = oneShot
    ? `@keyframes ${pfx}-acb-kf { 0% { opacity: 0; transform: translate(24px, -24px) scaleY(0.84); } 34% { opacity: 0.9; transform: translate(-14px, 4px) scaleY(1.05); } 100% { opacity: 0; transform: translate(-32px, -18px) scaleY(0.88); } }`
    : `@keyframes ${pfx}-acb-kf { 0%, 100% { opacity: 0.38; transform: translate(22px, -6px) scaleY(0.95); } 50% { opacity: 0.9; transform: translate(-22px, 10px) scaleY(1.05); } }`;

  const css = [
    kfA,
    kfB,
    `.${pfx}-ca { transform-origin: 50% 0%; animation: ${pfx}-aca-kf ${Math.round(dur)}ms cubic-bezier(0.22, 1, 0.36, 1) 0ms ${iter} ${fillMode}; }`,
    `.${pfx}-cb { transform-origin: 50% 0%; animation: ${pfx}-acb-kf ${Math.round(dur * 1.18)}ms cubic-bezier(0.22, 1, 0.36, 1) ${Math.round(dur * 0.06)}ms ${iter} ${fillMode}; }`,
    `.${pfx}-cc { transform-origin: 50% 0%; animation: ${pfx}-aca-kf ${Math.round(dur * 1.32)}ms cubic-bezier(0.22, 1, 0.36, 1) ${Math.round(dur * 0.12)}ms ${iter} ${fillMode}; }`,
    `@media (prefers-reduced-motion: reduce) { .${pfx}-ca, .${pfx}-cb, .${pfx}-cc { animation: none; opacity: 0.34; } }`,
  ].join("\n");

  const body =
    `<g class="${pfx}-root" data-effect-animation="auroraCurtain">` +
      `<svg x="0" y="0" width="100%" height="100%" viewBox="0 0 1000 1000" preserveAspectRatio="none">` +
        `<path class="${pfx}-ca" d="M -40 -20 L 420 -20 C 380 150 320 290 250 390 C 145 315 65 265 -40 325 Z" fill="url(#${gradA})"/>` +
        `<path class="${pfx}-cb" d="M 240 -20 L 790 -20 C 750 170 675 335 580 435 C 460 355 350 295 230 370 Z" fill="url(#${gradB})"/>` +
        `<path class="${pfx}-cc" d="M 590 -20 L 1040 -20 L 1040 325 C 915 265 815 340 705 405 C 655 275 620 130 590 -20 Z" fill="url(#${gradC})"/>` +
        `<path class="${pfx}-ca" d="M -20 18 C 220 96 480 40 760 112 C 880 142 960 98 1020 72" fill="none" stroke="url(#${rimGrad})" stroke-width="1.6" stroke-opacity="0.62"/>` +
        `<path class="${pfx}-cb" d="M 40 2 C 280 18 680 12 960 2" fill="none" stroke="url(#${rimGrad})" stroke-width="1.8"/>` +
      `</svg>` +
    `</g>`;

  return { defs, css, body };
}

function renderSonarPing(input: EffectPrimitiveInput): RenderedSvgParts {
  const { idPrefix: pfx, color, intensity, durationMs, oneShot } = input;
  const dur = clamp(durationMs, 450, 30000);
  const peak = clamp(intensity, 0.08, 1);
  const iter = oneShot ? "1" : "infinite";
  const fillMode = oneShot ? "forwards" : "both";

  const waveGrad = `${pfx}-spwg`;
  const echoGrad = `${pfx}-speg`;
  const reticleGrad = `${pfx}-sprg`;

  // Architectural feathered optical wave ring (pure radial gradients, zero filter pixelation)
  // plus precision corner/axis micro-reticle hairlines — never a solid cartoon circle.
  const defs = [
    `<radialGradient id="${waveGrad}" cx="50%" cy="50%" r="50%">` +
      `<stop offset="72%" stop-color="${color}" stop-opacity="0"/>` +
      `<stop offset="86%" stop-color="${color}" stop-opacity="${num(peak * 0.24)}"/>` +
      `<stop offset="93%" stop-color="#ffffff" stop-opacity="${num(clamp(peak * 0.44, 0, 0.52))}"/>` +
      `<stop offset="97%" stop-color="${color}" stop-opacity="${num(peak * 0.34)}"/>` +
      `<stop offset="100%" stop-color="${color}" stop-opacity="0"/>` +
    `</radialGradient>`,
    `<radialGradient id="${echoGrad}" cx="50%" cy="50%" r="50%">` +
      `<stop offset="78%" stop-color="${color}" stop-opacity="0"/>` +
      `<stop offset="91%" stop-color="${color}" stop-opacity="${num(peak * 0.26)}"/>` +
      `<stop offset="100%" stop-color="${color}" stop-opacity="0"/>` +
    `</radialGradient>`,
    `<linearGradient id="${reticleGrad}" x1="0%" y1="0%" x2="100%" y2="0%">` +
      `<stop offset="0%" stop-color="${color}" stop-opacity="0"/>` +
      `<stop offset="50%" stop-color="#ffffff" stop-opacity="${num(clamp(peak * 0.52, 0, 0.6))}"/>` +
      `<stop offset="100%" stop-color="${color}" stop-opacity="0"/>` +
    `</linearGradient>`,
  ].join("\n");

  const css = [
    `@keyframes ${pfx}-spw1 { 0% { opacity: 0; transform: scale(0.18); } 16% { opacity: 0.96; } 72% { opacity: 0.42; } 100% { opacity: 0; transform: scale(1.22); } }`,
    `@keyframes ${pfx}-spw2 { 0% { opacity: 0; transform: scale(0.14); } 22% { opacity: 0.72; } 78% { opacity: 0.28; } 100% { opacity: 0; transform: scale(1.14); } }`,
    `@keyframes ${pfx}-sprt { 0% { opacity: 0; transform: scale(0.92); } 18% { opacity: 0.76; transform: scale(1); } 68% { opacity: 0.44; transform: scale(1.02); } 100% { opacity: 0; transform: scale(1.06); } }`,
    `.${pfx}-w1 { opacity: 0; transform-origin: 500px 500px; animation: ${pfx}-spw1 ${Math.round(dur)}ms cubic-bezier(0.22, 1, 0.36, 1) 0ms ${iter} ${fillMode}; }`,
    `.${pfx}-w2 { opacity: 0; transform-origin: 500px 500px; animation: ${pfx}-spw2 ${Math.round(dur * 1.1)}ms cubic-bezier(0.22, 1, 0.36, 1) ${Math.round(dur * 0.14)}ms ${iter} ${fillMode}; }`,
    `.${pfx}-rt { opacity: 0; transform-origin: 500px 500px; animation: ${pfx}-sprt ${Math.round(dur * 0.88)}ms cubic-bezier(0.22, 1, 0.36, 1) 0ms ${iter} ${fillMode}; }`,
    `@media (prefers-reduced-motion: reduce) { .${pfx}-root { display: none; } }`,
  ].join("\n");

  const body =
    `<g class="${pfx}-root" data-effect-animation="sonarPing">` +
      `<svg x="0" y="0" width="100%" height="100%" viewBox="0 0 1000 1000" preserveAspectRatio="xMidYMid meet">` +
        `<g class="${pfx}-w1">` +
          `<rect x="60" y="60" width="880" height="880" fill="url(#${waveGrad})"/>` +
        `</g>` +
        `<g class="${pfx}-w2">` +
          `<rect x="60" y="60" width="880" height="880" fill="url(#${echoGrad})"/>` +
        `</g>` +
        `<g class="${pfx}-rt" fill="none" stroke-linecap="round">` +
          `<path d="M 462 500 L 486 500 M 514 500 L 538 500 M 500 462 L 500 486 M 500 514 L 500 538" stroke="${color}" stroke-width="1.15" stroke-opacity="${num(peak * 0.65)}"/>` +
          `<path d="M 380 412 L 380 380 L 412 380 M 588 380 L 620 380 L 620 412 M 620 588 L 620 620 L 588 620 M 412 620 L 380 620 L 380 588" stroke="url(#${reticleGrad})" stroke-width="1.1"/>` +
        `</g>` +
      `</svg>` +
    `</g>`;

  return { defs, css, body };
}

function renderPetalDrift(input: EffectPrimitiveInput): RenderedSvgParts {
  const { idPrefix: pfx, color, intensity, durationMs, oneShot } = input;
  const dur = clamp(durationMs, 600, 30000);
  const peak = clamp(intensity, 0.08, 1);
  const iter = oneShot ? "1" : "infinite";
  const fillMode = oneShot ? "forwards" : "both";

  const softTint = shiftHexHue(color, 14, 0.14);
  const deepTint = shiftHexHue(color, -12, -0.06);
  const blurNear = `${pfx}-pdnb`;
  const gradA = `${pfx}-pdga`;
  const gradB = `${pfx}-pdgb`;

  const defs = [
    `<filter id="${blurNear}" x="-45%" y="-45%" width="190%" height="190%" color-interpolation-filters="sRGB"><feGaussianBlur stdDeviation="1.9"/></filter>`,
    `<linearGradient id="${gradA}" x1="0%" y1="0%" x2="100%" y2="100%">` +
      `<stop offset="0%" stop-color="#ffffff" stop-opacity="${num(clamp(peak * 0.62, 0.25, 0.8))}"/>` +
      `<stop offset="42%" stop-color="${softTint}" stop-opacity="${num(clamp(peak * 0.82, 0.35, 0.92))}"/>` +
      `<stop offset="100%" stop-color="${color}" stop-opacity="${num(peak * 0.42)}"/>` +
    `</linearGradient>`,
    `<linearGradient id="${gradB}" x1="10%" y1="0%" x2="90%" y2="100%">` +
      `<stop offset="0%" stop-color="${softTint}" stop-opacity="${num(clamp(peak * 0.78, 0.32, 0.88))}"/>` +
      `<stop offset="65%" stop-color="${color}" stop-opacity="${num(clamp(peak * 0.72, 0.28, 0.84))}"/>` +
      `<stop offset="100%" stop-color="${deepTint}" stop-opacity="${num(peak * 0.36)}"/>` +
    `</linearGradient>`,
  ].join("\n");

  // 9 delicate cubic-Bezier translucent petals drifting diagonally with gentle tumbling rotation
  const petals = [
    { x: -30, y: 120, sz: 11, dx: 640, dy: 420, rot: 210, delayFrac: 0.0, durScale: 0.94, near: false },
    { x: 90, y: -25, sz: 14, dx: 580, dy: 640, rot: -185, delayFrac: 0.07, durScale: 1.04, near: true },
    { x: 240, y: -30, sz: 9.5, dx: 520, dy: 720, rot: 245, delayFrac: 0.14, durScale: 1.1, near: false },
    { x: -20, y: 340, sz: 13, dx: 760, dy: 380, rot: -220, delayFrac: 0.04, durScale: 0.98, near: false },
    { x: 380, y: -20, sz: 16, dx: 540, dy: 760, rot: 175, delayFrac: 0.11, durScale: 0.92, near: true },
    { x: 120, y: 240, sz: 10.5, dx: 680, dy: 520, rot: -255, delayFrac: 0.18, durScale: 1.06, near: false },
    { x: 520, y: -25, sz: 12, dx: 480, dy: 680, rot: 195, delayFrac: 0.09, durScale: 1.0, near: false },
    { x: 20, y: 540, sz: 15, dx: 720, dy: 340, rot: -165, delayFrac: 0.16, durScale: 0.96, near: true },
    { x: 290, y: 160, sz: 9, dx: 620, dy: 560, rot: 270, delayFrac: 0.22, durScale: 1.08, near: false },
  ];

  const cssParts: string[] = [];
  const petalEls: string[] = [];

  for (let i = 0; i < petals.length; i += 1) {
    const p = petals[i];
    const pCls = `${pfx}-pd${i}`;
    const pDur = Math.round(dur * p.durScale);
    const pDelay = Math.round(dur * p.delayFrac);
    const rx = p.sz * 0.62;
    const ry = p.sz;
    const d = `M ${num(p.x)} ${num(p.y - ry)} C ${num(p.x + rx * 1.18)} ${num(p.y - ry * 0.48)} ${num(p.x + rx * 0.9)} ${num(p.y + ry * 0.64)} ${num(p.x + rx * 0.16)} ${num(p.y + ry)} C ${num(p.x)} ${num(p.y + ry * 0.72)} ${num(p.x)} ${num(p.y + ry * 0.72)} ${num(p.x - rx * 0.16)} ${num(p.y + ry)} C ${num(p.x - rx * 0.9)} ${num(p.y + ry * 0.64)} ${num(p.x - rx * 1.18)} ${num(p.y - ry * 0.48)} ${num(p.x)} ${num(p.y - ry)} Z`;

    cssParts.push(
      `@keyframes ${pCls}-kf { 0% { opacity: 0; transform: translate(0px, 0px) rotate(0deg) scaleX(0.96); } 14% { opacity: 0.92; } 48% { opacity: 0.84; transform: translate(${num(p.dx * 0.48)}px, ${num(p.dy * 0.44 - 24)}px) rotate(${num(p.rot * 0.5)}deg) scaleX(0.64); } 82% { opacity: 0.66; transform: translate(${num(p.dx * 0.84)}px, ${num(p.dy * 0.82 + 16)}px) rotate(${num(p.rot * 0.86)}deg) scaleX(1.04); } 100% { opacity: 0; transform: translate(${num(p.dx)}px, ${num(p.dy)}px) rotate(${num(p.rot)}deg) scaleX(0.76); } }`,
      `.${pCls} { opacity: 0; transform-box: fill-box; transform-origin: center; animation: ${pCls}-kf ${pDur}ms cubic-bezier(0.22, 1, 0.36, 1) ${pDelay}ms ${iter} ${fillMode}; }`,
    );

    const filterAttr = p.near ? ` filter="url(#${blurNear})"` : "";
    const fillGrad = i % 2 === 0 ? gradA : gradB;
    petalEls.push(
      `<path class="${pCls}"${filterAttr} data-petal-index="${i}" d="${d}" fill="url(#${fillGrad})"/>`,
    );
  }

  cssParts.push(`@media (prefers-reduced-motion: reduce) { .${pfx}-root { display: none; } }`);

  const body =
    `<g class="${pfx}-root" data-effect-animation="petalDrift">` +
      `<svg x="0" y="0" width="100%" height="100%" viewBox="0 0 1000 1000" preserveAspectRatio="none">` +
        `<g data-petal-count="9">${petalEls.join("")}</g>` +
      `</svg>` +
    `</g>`;

  return { defs, css: cssParts.join("\n"), body };
}

function renderEdgeBeacon(input: EffectPrimitiveInput): RenderedSvgParts {
  const { idPrefix: pfx, color, intensity, durationMs, oneShot } = input;
  const dur = Math.round(clamp(durationMs, 450, 30000));
  const peak = clamp(intensity, 0.08, 1);
  const iter = oneShot ? "1" : "infinite";
  const fm = oneShot ? "forwards" : "both";
  const gV = `${pfx}-ebv`, gH = `${pfx}-ebh`;
  const defs =
    `<linearGradient id="${gV}" x1="0%" y1="0%" x2="0%" y2="100%">` +
      `<stop offset="0%" stop-color="${color}" stop-opacity="0"/>` +
      `<stop offset="50%" stop-color="${color}" stop-opacity="${num(peak * 0.72)}"/>` +
      `<stop offset="100%" stop-color="${color}" stop-opacity="0"/>` +
    `</linearGradient>` +
    `<linearGradient id="${gH}" x1="0%" y1="0%" x2="100%" y2="0%">` +
      `<stop offset="0%" stop-color="${color}" stop-opacity="${num(peak * 0.34)}"/>` +
      `<stop offset="100%" stop-color="${color}" stop-opacity="0"/>` +
    `</linearGradient>`;
  const css =
    `@keyframes ${pfx}-eb { 0% { opacity: 0; transform: scaleY(0.2); } 18% { opacity: 1; transform: scaleY(1); } 70% { opacity: 0.55; } 100% { opacity: 0; transform: scaleY(1.08); } }\n` +
    `.${pfx}-b { transform-origin: 0% 50%; animation: ${pfx}-eb ${dur}ms cubic-bezier(0.22,1,0.36,1) ${iter} ${fm}; }\n` +
    `@media (prefers-reduced-motion: reduce) { .${pfx}-root { display: none; } }`;
  const body =
    `<g class="${pfx}-root" data-effect-animation="edgeBeacon">` +
      `<rect class="${pfx}-b" x="0" y="0" width="9%" height="100%" fill="url(#${gH})"/>` +
      `<rect class="${pfx}-b" x="0" y="6%" width="3" height="88%" fill="url(#${gV})"/>` +
    `</g>`;
  return { defs, css, body };
}

function renderCornerFlare(input: EffectPrimitiveInput): RenderedSvgParts {
  const { idPrefix: pfx, color, intensity, durationMs, oneShot } = input;
  const dur = Math.round(clamp(durationMs, 450, 30000));
  const peak = clamp(intensity, 0.08, 1);
  const iter = oneShot ? "1" : "infinite";
  const fm = oneShot ? "forwards" : "both";
  const gTR = `${pfx}-cftr`, gBL = `${pfx}-cfbl`;
  const defs =
    `<radialGradient id="${gTR}" cx="100%" cy="0%" r="44%">` +
      `<stop offset="0%" stop-color="#ffffff" stop-opacity="${num(peak * 0.28)}"/>` +
      `<stop offset="28%" stop-color="${color}" stop-opacity="${num(peak * 0.44)}"/>` +
      `<stop offset="100%" stop-color="${color}" stop-opacity="0"/>` +
    `</radialGradient>` +
    `<radialGradient id="${gBL}" cx="0%" cy="100%" r="40%">` +
      `<stop offset="0%" stop-color="${color}" stop-opacity="${num(peak * 0.36)}"/>` +
      `<stop offset="100%" stop-color="${color}" stop-opacity="0"/>` +
    `</radialGradient>`;
  const css =
    `@keyframes ${pfx}-cf { 0% { opacity: 0; transform: scale(0.86); } 20% { opacity: 1; transform: scale(1); } 100% { opacity: 0; transform: scale(1.1); } }\n` +
    `.${pfx}-c { transform-box: fill-box; transform-origin: center; animation: ${pfx}-cf ${dur}ms cubic-bezier(0.22,1,0.36,1) ${iter} ${fm}; }\n` +
    `@media (prefers-reduced-motion: reduce) { .${pfx}-root { display: none; } }`;
  const body =
    `<g class="${pfx}-root ${pfx}-c" data-effect-animation="cornerFlare">` +
      `<rect width="100%" height="100%" fill="url(#${gTR})"/>` +
      `<rect width="100%" height="100%" fill="url(#${gBL})"/>` +
    `</g>`;
  return { defs, css, body };
}

function renderHorizonShimmer(input: EffectPrimitiveInput): RenderedSvgParts {
  const { idPrefix: pfx, color, intensity, durationMs, oneShot } = input;
  const dur = Math.round(clamp(durationMs, 450, 30000));
  const peak = clamp(intensity, 0.08, 1);
  const iter = oneShot ? "1" : "infinite";
  const fm = oneShot ? "forwards" : "both";
  const gBand = `${pfx}-hsb`, gLine = `${pfx}-hsl`;
  const defs =
    `<linearGradient id="${gBand}" x1="0%" y1="0%" x2="0%" y2="100%">` +
      `<stop offset="0%" stop-color="${color}" stop-opacity="${num(peak * 0.34)}"/>` +
      `<stop offset="100%" stop-color="${color}" stop-opacity="0"/>` +
    `</linearGradient>` +
    `<linearGradient id="${gLine}" x1="0%" y1="0%" x2="100%" y2="0%">` +
      `<stop offset="0%" stop-color="${color}" stop-opacity="0"/>` +
      `<stop offset="50%" stop-color="#ffffff" stop-opacity="${num(clamp(peak * 0.72, 0, 0.85))}"/>` +
      `<stop offset="100%" stop-color="${color}" stop-opacity="0"/>` +
    `</linearGradient>`;
  const css =
    `@keyframes ${pfx}-hs { 0% { opacity: 0; transform: translateX(-55%); } 22% { opacity: 1; } 100% { opacity: 0; transform: translateX(55%); } }\n` +
    `.${pfx}-h { animation: ${pfx}-hs ${dur}ms cubic-bezier(0.22,1,0.36,1) ${iter} ${fm}; }\n` +
    `@media (prefers-reduced-motion: reduce) { .${pfx}-root { display: none; } }`;
  const body =
    `<g class="${pfx}-root" data-effect-animation="horizonShimmer">` +
      `<rect class="${pfx}-h" x="0" y="0" width="100%" height="6%" fill="url(#${gBand})"/>` +
      `<rect class="${pfx}-h" x="0" y="0" width="100%" height="2" fill="url(#${gLine})"/>` +
    `</g>`;
  return { defs, css, body };
}

function renderStarlightDrift(input: EffectPrimitiveInput): RenderedSvgParts {
  const { idPrefix: pfx, color, intensity, durationMs, oneShot } = input;
  const dur = Math.round(clamp(durationMs, 600, 30000));
  const peak = clamp(intensity, 0.08, 1);
  const iter = oneShot ? "1" : "infinite";
  const fm = oneShot ? "forwards" : "both";
  const gS = `${pfx}-sdg`;
  const defs =
    `<radialGradient id="${gS}" cx="50%" cy="50%" r="50%">` +
      `<stop offset="0%" stop-color="#ffffff" stop-opacity="${num(clamp(peak * 0.9, 0.35, 1))}"/>` +
      `<stop offset="45%" stop-color="${color}" stop-opacity="${num(peak * 0.52)}"/>` +
      `<stop offset="100%" stop-color="${color}" stop-opacity="0"/>` +
    `</radialGradient>`;
  const pts = [
    [42, 180, 9, 44, -95], [68, 520, 7, 36, -120], [34, 820, 11, 52, -140],
    [958, 220, 10, -48, -110], [932, 560, 7, -38, -135], [964, 810, 12, -54, -155],
    [160, 42, 8, 60, 26], [840, 38, 8, -58, 24],
  ];
  const cssParts: string[] = [];
  const els = pts.map(([x, y, r, dx, dy], i) => {
    const c = `${pfx}-s${i}`;
    cssParts.push(
      `@keyframes ${c}-k { 0% { opacity: 0; transform: translate(0,0) scale(0.5); } 25% { opacity: 1; } 100% { opacity: 0; transform: translate(${dx}px,${dy}px) scale(0.75); } }`,
      `.${c} { opacity: 0; transform-box: fill-box; transform-origin: center; animation: ${c}-k ${Math.round(dur * (0.88 + (i % 3) * 0.08))}ms cubic-bezier(0.22,1,0.36,1) ${i * 65}ms ${iter} ${fm}; }`,
    );
    return `<circle class="${c}" cx="${x}" cy="${y}" r="${r}" fill="url(#${gS})"/>`;
  });
  cssParts.push(`@media (prefers-reduced-motion: reduce) { .${pfx}-root { display: none; } }`);
  const body =
    `<g class="${pfx}-root" data-effect-animation="starlightDrift">` +
      `<svg x="0" y="0" width="100%" height="100%" viewBox="0 0 1000 1000" preserveAspectRatio="xMidYMid slice">${els.join("")}</svg>` +
    `</g>`;
  return { defs, css: cssParts.join("\n"), body };
}

function renderChromaticWave(input: EffectPrimitiveInput): RenderedSvgParts {
  const { idPrefix: pfx, color, intensity, durationMs, oneShot } = input;
  const dur = Math.round(clamp(durationMs, 450, 30000));
  const peak = clamp(intensity, 0.08, 1);
  const iter = oneShot ? "1" : "infinite";
  const fm = oneShot ? "forwards" : "both";
  const cool = shiftHexHue(color, 44, 0.06);
  const warm = shiftHexHue(color, -42, 0.05);
  const gBand = `${pfx}-cwg`;
  const defs =
    `<linearGradient id="${gBand}" x1="0%" y1="0%" x2="100%" y2="0%">` +
      `<stop offset="0%" stop-color="${cool}" stop-opacity="0"/>` +
      `<stop offset="28%" stop-color="${cool}" stop-opacity="${num(peak * 0.56)}"/>` +
      `<stop offset="50%" stop-color="#ffffff" stop-opacity="${num(clamp(peak * 0.68, 0, 0.8))}"/>` +
      `<stop offset="72%" stop-color="${warm}" stop-opacity="${num(peak * 0.56)}"/>` +
      `<stop offset="100%" stop-color="${warm}" stop-opacity="0"/>` +
    `</linearGradient>`;
  const css =
    `@keyframes ${pfx}-cw { 0% { opacity: 0; transform: translateY(110px); } 18% { opacity: 1; } 100% { opacity: 0; transform: translateY(-760px); } }\n` +
    `.${pfx}-w { opacity: 0; animation: ${pfx}-cw ${dur}ms cubic-bezier(0.22,1,0.36,1) ${iter} ${fm}; }\n` +
    `@media (prefers-reduced-motion: reduce) { .${pfx}-root { display: none; } }`;
  const p = "M -60 940 C 200 918 440 956 700 926 C 860 908 980 936 1060 924";
  const body =
    `<g class="${pfx}-root" data-effect-animation="chromaticWave">` +
      `<svg x="0" y="0" width="100%" height="100%" viewBox="0 0 1000 1000" preserveAspectRatio="none" fill="none" stroke-linecap="round">` +
        `<path class="${pfx}-w" d="${p}" stroke="${cool}" stroke-width="1.3" stroke-opacity="${num(peak * 0.68)}" transform="translate(0,-3)"/>` +
        `<path class="${pfx}-w" d="${p}" stroke="url(#${gBand})" stroke-width="2.1"/>` +
        `<path class="${pfx}-w" d="${p}" stroke="${warm}" stroke-width="1.3" stroke-opacity="${num(peak * 0.66)}" transform="translate(0,3)"/>` +
      `</svg>` +
    `</g>`;
  return { defs, css, body };
}

function renderLiquidCausticEdge(input: EffectPrimitiveInput): RenderedSvgParts {
  const { idPrefix: pfx, color, intensity, durationMs, oneShot } = input;
  const dur = Math.round(clamp(durationMs, 600, 30000));
  const peak = clamp(intensity, 0.08, 1);
  const iter = oneShot ? "1" : "infinite";
  const fm = oneShot ? "forwards" : "both";
  const tint = shiftHexHue(color, 28, 0.08);
  const gE = `${pfx}-lceg`;
  const defs =
    `<linearGradient id="${gE}" x1="0%" y1="0%" x2="0%" y2="100%">` +
      `<stop offset="0%" stop-color="${color}" stop-opacity="0"/>` +
      `<stop offset="35%" stop-color="${tint}" stop-opacity="${num(peak * 0.56)}"/>` +
      `<stop offset="65%" stop-color="#ffffff" stop-opacity="${num(clamp(peak * 0.44, 0, 0.58))}"/>` +
      `<stop offset="100%" stop-color="${color}" stop-opacity="0"/>` +
    `</linearGradient>`;
  const css =
    `@keyframes ${pfx}-lce { 0% { opacity: 0; transform: translateY(45px); } 24% { opacity: 0.96; } 74% { opacity: 0.62; } 100% { opacity: 0; transform: translateY(-45px); } }\n` +
    `.${pfx}-l { animation: ${pfx}-lce ${dur}ms cubic-bezier(0.22,1,0.36,1) ${iter} ${fm}; }\n` +
    `@media (prefers-reduced-motion: reduce) { .${pfx}-root { display: none; } }`;
  const body =
    `<g class="${pfx}-root" data-effect-animation="liquidCausticEdge">` +
      `<svg x="0" y="0" width="100%" height="100%" viewBox="0 0 1000 1000" preserveAspectRatio="none" fill="none">` +
        `<path class="${pfx}-l" d="M 10 -40 C 38 220 -6 480 32 740 C 44 860 18 960 14 1040" stroke="url(#${gE})" stroke-width="2.2"/>` +
        `<path class="${pfx}-l" d="M 990 -40 C 962 240 1006 500 968 760 C 956 870 982 960 986 1040" stroke="url(#${gE})" stroke-width="2.2"/>` +
        `<path class="${pfx}-l" d="M 28 -40 C 52 260 14 520 42 780 C 50 880 30 960 28 1040" stroke="${tint}" stroke-width="1" stroke-opacity="${num(peak * 0.42)}"/>` +
        `<path class="${pfx}-l" d="M 972 -40 C 948 260 986 520 958 780 C 950 880 970 960 972 1040" stroke="${tint}" stroke-width="1" stroke-opacity="${num(peak * 0.42)}"/>` +
      `</svg>` +
    `</g>`;
  return { defs, css, body };
}

function renderCometTrace(input: EffectPrimitiveInput): RenderedSvgParts {
  const { idPrefix: pfx, color, intensity, durationMs, oneShot } = input;
  const dur = Math.round(clamp(durationMs, 450, 30000));
  const peak = clamp(intensity, 0.08, 1);
  const iter = oneShot ? "1" : "infinite";
  const fm = oneShot ? "forwards" : "both";

  const coolTail = shiftHexHue(color, 36, 0.08);
  const warmTail = shiftHexHue(color, -30, 0.05);
  const gTail = `${pfx}-ctt`;
  const gHead = `${pfx}-cth`;
  const gChroma = `${pfx}-ctc`;

  const defs = [
    `<linearGradient id="${gTail}" x1="0%" y1="0%" x2="100%" y2="0%">` +
      `<stop offset="0%" stop-color="${coolTail}" stop-opacity="0"/>` +
      `<stop offset="42%" stop-color="${color}" stop-opacity="${num(peak * 0.36)}"/>` +
      `<stop offset="82%" stop-color="${color}" stop-opacity="${num(clamp(peak * 0.72, 0, 0.86))}"/>` +
      `<stop offset="100%" stop-color="#ffffff" stop-opacity="${num(clamp(peak * 0.9, 0.35, 0.96))}"/>` +
    `</linearGradient>`,
    `<linearGradient id="${gChroma}" x1="0%" y1="0%" x2="100%" y2="0%">` +
      `<stop offset="0%" stop-color="${warmTail}" stop-opacity="0"/>` +
      `<stop offset="65%" stop-color="${warmTail}" stop-opacity="${num(peak * 0.42)}"/>` +
      `<stop offset="100%" stop-color="${coolTail}" stop-opacity="${num(peak * 0.62)}"/>` +
    `</linearGradient>`,
    `<radialGradient id="${gHead}" cx="50%" cy="50%" r="50%">` +
      `<stop offset="0%" stop-color="#ffffff" stop-opacity="${num(clamp(peak * 0.94, 0.4, 1))}"/>` +
      `<stop offset="35%" stop-color="${color}" stop-opacity="${num(peak * 0.54)}"/>` +
      `<stop offset="100%" stop-color="${color}" stop-opacity="0"/>` +
    `</radialGradient>`,
  ].join("\n");

  const css = [
    `@keyframes ${pfx}-ct-run { 0% { opacity: 0; stroke-dashoffset: 1000; } 12% { opacity: 0.98; } 78% { opacity: 0.7; } 100% { opacity: 0; stroke-dashoffset: -420; } }`,
    `@keyframes ${pfx}-ct-head { 0% { opacity: 0; transform: translate(-60px, 140px) scale(0.7); } 16% { opacity: 1; } 78% { opacity: 0.72; } 100% { opacity: 0; transform: translate(1060px, -110px) scale(0.9); } }`,
    `.${pfx}-tr { stroke-dasharray: 290 1000; stroke-dashoffset: 1000; animation: ${pfx}-ct-run ${dur}ms cubic-bezier(0.22, 1, 0.36, 1) 0ms ${iter} ${fm}; }`,
    `.${pfx}-tr2 { stroke-dasharray: 210 1000; stroke-dashoffset: 1000; animation: ${pfx}-ct-run ${Math.round(dur * 1.08)}ms cubic-bezier(0.22, 1, 0.36, 1) ${Math.round(dur * 0.05)}ms ${iter} ${fm}; }`,
    `.${pfx}-hd { opacity: 0; animation: ${pfx}-ct-head ${dur}ms cubic-bezier(0.22, 1, 0.36, 1) 0ms ${iter} ${fm}; }`,
    `@media (prefers-reduced-motion: reduce) { .${pfx}-root { display: none; } }`,
  ].join("\n");

  const arcA = "M -60 840 C 220 790 540 690 1060 560";
  const arcB = "M -60 854 C 240 808 560 706 1060 578";
  const body =
    `<g class="${pfx}-root" data-effect-animation="cometTrace">` +
      `<svg x="0" y="0" width="100%" height="100%" viewBox="0 0 1000 1000" preserveAspectRatio="none" fill="none" stroke-linecap="round">` +
        `<path class="${pfx}-tr" pathLength="1000" d="${arcA}" stroke="url(#${gTail})" stroke-width="6.5" stroke-opacity="0.28"/>` +
        `<path class="${pfx}-tr" pathLength="1000" d="${arcA}" stroke="url(#${gTail})" stroke-width="2.2"/>` +
        `<path class="${pfx}-tr2" pathLength="1000" d="${arcB}" stroke="url(#${gChroma})" stroke-width="1.2"/>` +
        `<g class="${pfx}-hd">` +
          `<rect x="-22" y="680" width="44" height="44" fill="url(#${gHead})"/>` +
          `<path d="M 0 690 L 3 699 L 12 702 L 3 705 L 0 714 L -3 705 L -12 702 L -3 699 Z" fill="#ffffff" fill-opacity="${num(clamp(peak * 0.88, 0.35, 0.96))}"/>` +
        `</g>` +
      `</svg>` +
    `</g>`;

  return { defs, css, body };
}

function renderRippleRings(input: EffectPrimitiveInput): RenderedSvgParts {
  const { idPrefix: pfx, color, intensity, durationMs, oneShot } = input;
  const dur = Math.round(clamp(durationMs, 450, 30000));
  const peak = clamp(intensity, 0.08, 1);
  const iter = oneShot ? "1" : "infinite";
  const fm = oneShot ? "forwards" : "both";

  const harmonic = shiftHexHue(color, 34, 0.08);
  const gRingA = `${pfx}-rra`;
  const gRingB = `${pfx}-rrb`;
  const gCore = `${pfx}-rrc`;

  const defs = [
    `<linearGradient id="${gRingA}" x1="0%" y1="0%" x2="100%" y2="100%">` +
      `<stop offset="0%" stop-color="#ffffff" stop-opacity="${num(clamp(peak * 0.72, 0.25, 0.86))}"/>` +
      `<stop offset="50%" stop-color="${color}" stop-opacity="${num(peak * 0.62)}"/>` +
      `<stop offset="100%" stop-color="${harmonic}" stop-opacity="${num(peak * 0.42)}"/>` +
    `</linearGradient>`,
    `<linearGradient id="${gRingB}" x1="100%" y1="0%" x2="0%" y2="100%">` +
      `<stop offset="0%" stop-color="${harmonic}" stop-opacity="${num(peak * 0.5)}"/>` +
      `<stop offset="100%" stop-color="${color}" stop-opacity="${num(peak * 0.28)}"/>` +
    `</linearGradient>`,
    `<radialGradient id="${gCore}" cx="50%" cy="50%" r="50%">` +
      `<stop offset="0%" stop-color="#ffffff" stop-opacity="${num(peak * 0.26)}"/>` +
      `<stop offset="50%" stop-color="${color}" stop-opacity="${num(peak * 0.14)}"/>` +
      `<stop offset="100%" stop-color="${color}" stop-opacity="0"/>` +
    `</radialGradient>`,
  ].join("\n");

  const css = [
    `@keyframes ${pfx}-rr1 { 0% { opacity: 0; transform: scale(0.18); } 16% { opacity: 0.94; } 74% { opacity: 0.36; } 100% { opacity: 0; transform: scale(1.18); } }`,
    `@keyframes ${pfx}-rr2 { 0% { opacity: 0; transform: scale(0.14); } 20% { opacity: 0.78; } 76% { opacity: 0.26; } 100% { opacity: 0; transform: scale(1.12); } }`,
    `@keyframes ${pfx}-rr3 { 0% { opacity: 0; transform: scale(0.1); } 24% { opacity: 0.62; } 80% { opacity: 0.18; } 100% { opacity: 0; transform: scale(1.04); } }`,
    `.${pfx}-r1 { opacity: 0; transform-origin: 500px 500px; animation: ${pfx}-rr1 ${dur}ms cubic-bezier(0.22, 1, 0.36, 1) 0ms ${iter} ${fm}; }`,
    `.${pfx}-r2 { opacity: 0; transform-origin: 500px 500px; animation: ${pfx}-rr2 ${Math.round(dur * 1.06)}ms cubic-bezier(0.22, 1, 0.36, 1) ${Math.round(dur * 0.12)}ms ${iter} ${fm}; }`,
    `.${pfx}-r3 { opacity: 0; transform-origin: 500px 500px; animation: ${pfx}-rr3 ${Math.round(dur * 1.12)}ms cubic-bezier(0.22, 1, 0.36, 1) ${Math.round(dur * 0.24)}ms ${iter} ${fm}; }`,
    `@media (prefers-reduced-motion: reduce) { .${pfx}-root { display: none; } }`,
  ].join("\n");

  const body =
    `<g class="${pfx}-root" data-effect-animation="rippleRings">` +
      `<svg x="0" y="0" width="100%" height="100%" viewBox="0 0 1000 1000" preserveAspectRatio="xMidYMid meet" fill="none">` +
        `<rect class="${pfx}-r1" x="220" y="220" width="560" height="560" fill="url(#${gCore})"/>` +
        `<circle class="${pfx}-r1" cx="500" cy="500" r="360" stroke="url(#${gRingA})" stroke-width="2.2"/>` +
        `<circle class="${pfx}-r2" cx="500" cy="500" r="340" stroke="url(#${gRingB})" stroke-width="1.5" stroke-dasharray="14 10"/>` +
        `<circle class="${pfx}-r3" cx="500" cy="500" r="310" stroke="url(#${gRingA})" stroke-width="1.1" stroke-opacity="0.72"/>` +
      `</svg>` +
    `</g>`;

  return { defs, css, body };
}

function renderSilkVeil(input: EffectPrimitiveInput): RenderedSvgParts {
  const { idPrefix: pfx, color, intensity, durationMs, oneShot } = input;
  const dur = Math.round(clamp(durationMs, 600, 30000));
  const peak = clamp(intensity, 0.08, 1);
  const iter = oneShot ? "1" : "infinite";
  const fm = oneShot ? "forwards" : "both";

  const softTint = shiftHexHue(color, 26, 0.08);
  const warmTint = shiftHexHue(color, -24, 0.04);
  const gA = `${pfx}-sva`;
  const gB = `${pfx}-svb`;
  const gRim = `${pfx}-svr`;

  const defs = [
    `<linearGradient id="${gA}" x1="0%" y1="0%" x2="100%" y2="20%">` +
      `<stop offset="0%" stop-color="${color}" stop-opacity="0"/>` +
      `<stop offset="28%" stop-color="${softTint}" stop-opacity="${num(peak * 0.24)}"/>` +
      `<stop offset="52%" stop-color="${color}" stop-opacity="${num(peak * 0.34)}"/>` +
      `<stop offset="76%" stop-color="${warmTint}" stop-opacity="${num(peak * 0.18)}"/>` +
      `<stop offset="100%" stop-color="${color}" stop-opacity="0"/>` +
    `</linearGradient>`,
    `<linearGradient id="${gB}" x1="0%" y1="100%" x2="100%" y2="0%">` +
      `<stop offset="0%" stop-color="${warmTint}" stop-opacity="0"/>` +
      `<stop offset="44%" stop-color="${softTint}" stop-opacity="${num(peak * 0.26)}"/>` +
      `<stop offset="100%" stop-color="${color}" stop-opacity="0"/>` +
    `</linearGradient>`,
    `<linearGradient id="${gRim}" x1="0%" y1="0%" x2="100%" y2="0%">` +
      `<stop offset="0%" stop-color="${color}" stop-opacity="0"/>` +
      `<stop offset="50%" stop-color="#ffffff" stop-opacity="${num(clamp(peak * 0.6, 0.2, 0.72))}"/>` +
      `<stop offset="100%" stop-color="${color}" stop-opacity="0"/>` +
    `</linearGradient>`,
  ].join("\n");

  const css = [
    `@keyframes ${pfx}-sv1 { 0% { opacity: 0; transform: translate(-80px, 24px) scaleY(0.92); } 24% { opacity: 0.96; } 74% { opacity: 0.62; transform: translate(42px, -14px) scaleY(1.04); } 100% { opacity: 0; transform: translate(110px, -28px) scaleY(0.96); } }`,
    `@keyframes ${pfx}-sv2 { 0% { opacity: 0; transform: translate(80px, -18px) scaleY(0.94); } 28% { opacity: 0.88; } 76% { opacity: 0.54; transform: translate(-38px, 16px) scaleY(1.03); } 100% { opacity: 0; transform: translate(-96px, 26px) scaleY(0.95); } }`,
    `.${pfx}-v1 { opacity: 0; animation: ${pfx}-sv1 ${dur}ms cubic-bezier(0.22, 1, 0.36, 1) 0ms ${iter} ${fm}; }`,
    `.${pfx}-v2 { opacity: 0; animation: ${pfx}-sv2 ${Math.round(dur * 1.1)}ms cubic-bezier(0.22, 1, 0.36, 1) ${Math.round(dur * 0.06)}ms ${iter} ${fm}; }`,
    `@media (prefers-reduced-motion: reduce) { .${pfx}-root { display: none; } }`,
  ].join("\n");

  const bandA =
    "M -120 180 C 160 110 420 260 720 165 C 880 115 1010 155 1120 140 L 1120 380 C 960 410 760 320 500 390 C 260 455 60 355 -120 390 Z";
  const bandB =
    "M -120 650 C 210 590 480 730 780 635 C 920 590 1030 630 1120 615 L 1120 840 C 920 880 680 785 420 855 C 210 910 40 820 -120 845 Z";
  const crestA = "M -80 184 C 180 118 440 264 730 168 C 885 118 1005 156 1080 144";
  const crestB = "M -80 654 C 220 596 490 734 785 640 C 925 596 1030 632 1080 618";

  const body =
    `<g class="${pfx}-root" data-effect-animation="silkVeil">` +
      `<svg x="0" y="0" width="100%" height="100%" viewBox="0 0 1000 1000" preserveAspectRatio="none">` +
        `<g class="${pfx}-v1">` +
          `<path d="${bandA}" fill="url(#${gA})"/>` +
          `<path d="${crestA}" fill="none" stroke="url(#${gRim})" stroke-width="1.5"/>` +
        `</g>` +
        `<g class="${pfx}-v2">` +
          `<path d="${bandB}" fill="url(#${gB})"/>` +
          `<path d="${crestB}" fill="none" stroke="url(#${gRim})" stroke-width="1.35" stroke-opacity="0.78"/>` +
        `</g>` +
      `</svg>` +
    `</g>`;

  return { defs, css, body };
}

function renderLatticePulse(input: EffectPrimitiveInput): RenderedSvgParts {
  const { idPrefix: pfx, color, intensity, durationMs, oneShot } = input;
  const dur = Math.round(clamp(durationMs, 450, 30000));
  const peak = clamp(intensity, 0.08, 1);
  const iter = oneShot ? "1" : "infinite";
  const fm = oneShot ? "forwards" : "both";

  const accent = shiftHexHue(color, 32, 0.08);
  const gLine = `${pfx}-lpl`;
  const gNode = `${pfx}-lpn`;

  const defs = [
    `<linearGradient id="${gLine}" x1="0%" y1="0%" x2="100%" y2="100%">` +
      `<stop offset="0%" stop-color="${color}" stop-opacity="${num(peak * 0.56)}"/>` +
      `<stop offset="50%" stop-color="#ffffff" stop-opacity="${num(clamp(peak * 0.52, 0.18, 0.66))}"/>` +
      `<stop offset="100%" stop-color="${accent}" stop-opacity="${num(peak * 0.52)}"/>` +
    `</linearGradient>`,
    `<radialGradient id="${gNode}" cx="50%" cy="50%" r="50%">` +
      `<stop offset="0%" stop-color="#ffffff" stop-opacity="${num(clamp(peak * 0.94, 0.38, 1))}"/>` +
      `<stop offset="45%" stop-color="${color}" stop-opacity="${num(peak * 0.56)}"/>` +
      `<stop offset="100%" stop-color="${color}" stop-opacity="0"/>` +
    `</radialGradient>`,
  ].join("\n");

  const nodes: Array<[number, number, number]> = [
    [52, 140, 0],
    [118, 280, 0.06],
    [46, 460, 0.12],
    [112, 680, 0.18],
    [56, 860, 0.24],
    [948, 160, 0.04],
    [882, 320, 0.1],
    [954, 520, 0.16],
    [888, 720, 0.22],
    [944, 870, 0.28],
  ];

  const cssParts: string[] = [
    `@keyframes ${pfx}-lpe { 0% { opacity: 0; } 22% { opacity: 0.92; } 72% { opacity: 0.44; } 100% { opacity: 0; } }`,
    `.${pfx}-eg { opacity: 0; animation: ${pfx}-lpe ${dur}ms cubic-bezier(0.22, 1, 0.36, 1) 0ms ${iter} ${fm}; }`,
  ];

  const nodeEls = nodes.map(([x, y, delayFrac], i) => {
    const c = `${pfx}-nd${i}`;
    const dMs = Math.round(dur * delayFrac);
    cssParts.push(
      `@keyframes ${c}-k { 0% { opacity: 0; transform: scale(0.45); } 26% { opacity: 1; transform: scale(1.18); } 100% { opacity: 0; transform: scale(0.65); } }`,
      `.${c} { opacity: 0; transform-box: fill-box; transform-origin: center; animation: ${c}-k ${Math.round(dur * 0.86)}ms cubic-bezier(0.22, 1, 0.36, 1) ${dMs}ms ${iter} ${fm}; }`,
    );
    return (
      `<g class="${c}">` +
        `<circle cx="${x}" cy="${y}" r="14" fill="url(#${gNode})"/>` +
        `<path d="M ${x} ${y - 4.5} L ${x + 4.5} ${y} L ${x} ${y + 4.5} L ${x - 4.5} ${y} Z" fill="#ffffff" fill-opacity="${num(clamp(peak * 0.88, 0.35, 0.96))}"/>` +
      `</g>`
    );
  });

  cssParts.push(`@media (prefers-reduced-motion: reduce) { .${pfx}-root { display: none; } }`);

  const body =
    `<g class="${pfx}-root" data-effect-animation="latticePulse">` +
      `<svg x="0" y="0" width="100%" height="100%" viewBox="0 0 1000 1000" preserveAspectRatio="none">` +
        `<g class="${pfx}-eg" fill="none" stroke="url(#${gLine})" stroke-width="1.25" stroke-opacity="${num(peak * 0.64)}">` +
          `<path d="M 52 140 L 118 280 L 46 460 L 112 680 L 56 860"/>` +
          `<path d="M 52 140 L 46 460 L 56 860" stroke-dasharray="5 7" stroke-opacity="0.55"/>` +
          `<path d="M 948 160 L 882 320 L 954 520 L 888 720 L 944 870"/>` +
          `<path d="M 948 160 L 954 520 L 944 870" stroke-dasharray="5 7" stroke-opacity="0.55"/>` +
        `</g>` +
        `<g data-lattice-nodes="${nodes.length}">${nodeEls.join("")}</g>` +
      `</svg>` +
    `</g>`;

  return { defs, css: cssParts.join("\n"), body };
}

function renderPrismSpark(input: EffectPrimitiveInput): RenderedSvgParts {
  const { idPrefix: pfx, color, intensity, durationMs, oneShot } = input;
  const dur = Math.round(clamp(durationMs, 450, 30000));
  const peak = clamp(intensity, 0.08, 1);
  const iter = oneShot ? "1" : "infinite";
  const fm = oneShot ? "forwards" : "both";

  const cool = shiftHexHue(color, 44, 0.08);
  const warm = shiftHexHue(color, -40, 0.06);
  const gHalo = `${pfx}-psh`;
  const gRay = `${pfx}-psr`;

  const defs = [
    `<radialGradient id="${gHalo}" cx="50%" cy="50%" r="50%">` +
      `<stop offset="0%" stop-color="#ffffff" stop-opacity="${num(clamp(peak * 0.9, 0.38, 1))}"/>` +
      `<stop offset="36%" stop-color="${color}" stop-opacity="${num(peak * 0.48)}"/>` +
      `<stop offset="100%" stop-color="${color}" stop-opacity="0"/>` +
    `</radialGradient>`,
    `<linearGradient id="${gRay}" x1="0%" y1="0%" x2="100%" y2="0%">` +
      `<stop offset="0%" stop-color="${cool}" stop-opacity="0"/>` +
      `<stop offset="50%" stop-color="#ffffff" stop-opacity="${num(clamp(peak * 0.85, 0.32, 0.94))}"/>` +
      `<stop offset="100%" stop-color="${warm}" stop-opacity="0"/>` +
    `</linearGradient>`,
  ].join("\n");

  const sparks: Array<[number, number, number, number]> = [
    [96, 120, 18, 0],
    [906, 145, 21, 0.07],
    [138, 862, 19, 0.14],
    [872, 838, 22, 0.1],
    [68, 495, 15, 0.18],
    [934, 518, 16, 0.22],
    [510, 62, 17, 0.05],
    [492, 938, 16, 0.16],
  ];

  const cssParts: string[] = [];
  const sparkEls = sparks.map(([x, y, sz, delayFrac], i) => {
    const c = `${pfx}-ps${i}`;
    const dMs = Math.round(dur * delayFrac);
    const sDur = Math.round(dur * (0.82 + (i % 3) * 0.08));
    const inner = sz * 0.22;
    const starPath =
      `M ${num(x)} ${num(y - sz)} L ${num(x + inner)} ${num(y - inner)} ` +
      `L ${num(x + sz)} ${num(y)} L ${num(x + inner)} ${num(y + inner)} ` +
      `L ${num(x)} ${num(y + sz)} L ${num(x - inner)} ${num(y + inner)} ` +
      `L ${num(x - sz)} ${num(y)} L ${num(x - inner)} ${num(y - inner)} Z`;
    cssParts.push(
      `@keyframes ${c}-k { 0% { opacity: 0; transform: scale(0.35) rotate(-18deg); } 24% { opacity: 1; transform: scale(1.08) rotate(8deg); } 68% { opacity: 0.65; transform: scale(0.95) rotate(22deg); } 100% { opacity: 0; transform: scale(0.4) rotate(38deg); } }`,
      `.${c} { opacity: 0; transform-box: fill-box; transform-origin: center; animation: ${c}-k ${sDur}ms cubic-bezier(0.22, 1, 0.36, 1) ${dMs}ms ${iter} ${fm}; }`,
    );
    return (
      `<g class="${c}" data-spark-index="${i}">` +
        `<circle cx="${num(x)}" cy="${num(y)}" r="${num(sz * 1.45)}" fill="url(#${gHalo})"/>` +
        `<path d="M ${num(x - sz * 1.9)} ${num(y)} L ${num(x + sz * 1.9)} ${num(y)}" stroke="url(#${gRay})" stroke-width="1.15" stroke-linecap="round"/>` +
        `<path d="${starPath}" fill="#ffffff" fill-opacity="${num(clamp(peak * 0.9, 0.36, 0.96))}"/>` +
      `</g>`
    );
  });

  cssParts.push(`@media (prefers-reduced-motion: reduce) { .${pfx}-root { display: none; } }`);

  const body =
    `<g class="${pfx}-root" data-effect-animation="prismSpark">` +
      `<svg x="0" y="0" width="100%" height="100%" viewBox="0 0 1000 1000" preserveAspectRatio="xMidYMid slice">` +
        `<g data-prism-sparks="${sparks.length}">${sparkEls.join("")}</g>` +
      `</svg>` +
    `</g>`;

  return { defs, css: cssParts.join("\n"), body };
}

const BOTTOM_ORIGIN_ANIMATIONS: ReadonlySet<AnimationKind> = new Set([
  "waterRippleUp",
  "emberRise",
  "chromaticWave",
  "cometTrace",
]);

const TOP_ORIGIN_ANIMATIONS: ReadonlySet<AnimationKind> = new Set([
  "auroraCurtain",
  "horizonShimmer",
]);

/**
 * Applies zone-aware placement transforms and feathered SVG masking so effects
 * honor `composerBottom`, `topEdge`, `leftRail`, `rightRail`, `bothRails`,
 * `corners`, `topCorners`, `bottomCorners`, `perimeter`, and `ambientWash`.
 */
function applyEffectPlacement(
  parts: RenderedSvgParts,
  input: EffectPrimitiveInput,
): RenderedSvgParts {
  const placement = input.placement ?? "auto";
  if (placement === "auto" || !parts.body) {
    return parts;
  }

  if (placement === "ambientWash") {
    return {
      defs: parts.defs,
      css: parts.css,
      body: `<g data-effect-placement="ambientWash" opacity="0.68">${parts.body}</g>`,
    };
  }

  const pfx = `${input.idPrefix}-pl`;
  const maskId = `${pfx}-m`;
  const g = (n: number) => `${pfx}-g${n}`;
  const wrapMask = (content: string) =>
    `<mask id="${maskId}" maskUnits="userSpaceOnUse" x="0" y="0" width="1000" height="1000">${content}</mask>`;
  const rFull = (fill: string) =>
    `<rect x="0" y="0" width="1000" height="1000" fill="${fill}"/>`;
  const cornerGrad = (id: string, cx: string, cy: string, r: string) =>
    `<radialGradient id="${id}" cx="${cx}" cy="${cy}" r="${r}"><stop offset="0%" stop-color="#ffffff"/><stop offset="65%" stop-color="#ffffff"/><stop offset="100%" stop-color="#000000" stop-opacity="0"/></radialGradient>`;
  const linMask = (
    x2: string,
    y2: string,
    stops: ReadonlyArray<[string, string]>,
  ) =>
    `<linearGradient id="${g(1)}" x1="0%" y1="0%" x2="${x2}" y2="${y2}">` +
      stops.map(([o, c]) => `<stop offset="${o}" stop-color="${c}"/>`).join("") +
    `</linearGradient>` +
    wrapMask(rFull(`url(#${g(1)})`));

  let maskDefs = "";
  let innerTransform = "";

  switch (placement) {
    case "composerBottom":
      if (TOP_ORIGIN_ANIMATIONS.has(input.animation)) {
        innerTransform = "translate(0 1000) scale(1 -1)";
      }
      maskDefs = linMask("0%", "100%", [
        ["0%", "#000000"],
        ["52%", "#000000"],
        ["74%", "#ffffff"],
        ["100%", "#ffffff"],
      ]);
      break;

    case "topEdge":
      if (BOTTOM_ORIGIN_ANIMATIONS.has(input.animation)) {
        innerTransform = "translate(0 1000) scale(1 -1)";
      }
      maskDefs = linMask("0%", "100%", [
        ["0%", "#ffffff"],
        ["28%", "#ffffff"],
        ["48%", "#000000"],
        ["100%", "#000000"],
      ]);
      break;

    case "leftRail":
      if (
        BOTTOM_ORIGIN_ANIMATIONS.has(input.animation) ||
        TOP_ORIGIN_ANIMATIONS.has(input.animation)
      ) {
        innerTransform = "translate(1000 0) rotate(90)";
      }
      maskDefs = linMask("100%", "0%", [
        ["0%", "#ffffff"],
        ["16%", "#ffffff"],
        ["30%", "#000000"],
        ["100%", "#000000"],
      ]);
      break;

    case "rightRail":
      if (
        BOTTOM_ORIGIN_ANIMATIONS.has(input.animation) ||
        TOP_ORIGIN_ANIMATIONS.has(input.animation)
      ) {
        innerTransform = "translate(0 1000) rotate(-90)";
      }
      maskDefs = linMask("100%", "0%", [
        ["0%", "#000000"],
        ["70%", "#000000"],
        ["84%", "#ffffff"],
        ["100%", "#ffffff"],
      ]);
      break;

    case "bothRails":
      maskDefs = linMask("100%", "0%", [
        ["0%", "#ffffff"],
        ["15%", "#ffffff"],
        ["26%", "#000000"],
        ["74%", "#000000"],
        ["85%", "#ffffff"],
        ["100%", "#ffffff"],
      ]);
      break;

    case "corners":
      maskDefs =
        cornerGrad(g(1), "0%", "0%", "42%") +
        cornerGrad(g(2), "100%", "0%", "42%") +
        cornerGrad(g(3), "0%", "100%", "42%") +
        cornerGrad(g(4), "100%", "100%", "42%") +
        wrapMask(
          rFull("#000000") +
            rFull(`url(#${g(1)})`) +
            rFull(`url(#${g(2)})`) +
            rFull(`url(#${g(3)})`) +
            rFull(`url(#${g(4)})`),
        );
      break;

    case "topCorners":
      maskDefs =
        cornerGrad(g(1), "0%", "0%", "45%") +
        cornerGrad(g(2), "100%", "0%", "45%") +
        wrapMask(rFull("#000000") + rFull(`url(#${g(1)})`) + rFull(`url(#${g(2)})`));
      break;

    case "bottomCorners":
      maskDefs =
        cornerGrad(g(1), "0%", "100%", "45%") +
        cornerGrad(g(2), "100%", "100%", "45%") +
        wrapMask(rFull("#000000") + rFull(`url(#${g(1)})`) + rFull(`url(#${g(2)})`));
      break;

    case "perimeter":
      maskDefs =
        `<radialGradient id="${g(1)}" cx="50%" cy="50%" r="62%">` +
          `<stop offset="58%" stop-color="#000000"/>` +
          `<stop offset="82%" stop-color="#ffffff"/>` +
          `<stop offset="100%" stop-color="#ffffff"/>` +
        `</radialGradient>` +
        wrapMask(rFull(`url(#${g(1)})`));
      break;

    default:
      return parts;
  }

  const transformedBody = innerTransform
    ? `<g transform="${innerTransform}">${parts.body}</g>`
    : parts.body;

  const wrappedBody =
    `<g data-effect-placement="${placement}">` +
      `<svg x="0" y="0" width="100%" height="100%" viewBox="0 0 1000 1000" preserveAspectRatio="none">` +
        `<g mask="url(#${maskId})">${transformedBody}</g>` +
      `</svg>` +
    `</g>`;

  return {
    defs: [parts.defs, maskDefs].filter((s) => s.length > 0).join("\n"),
    css: parts.css,
    body: wrappedBody,
  };
}

function renderAnimationPrimitive(input: EffectPrimitiveInput): RenderedSvgParts {
  let parts: RenderedSvgParts;
  switch (input.animation) {
    case "none":
      return { defs: "", css: "", body: "" };
    case "waterRippleUp":
      parts = renderWaterRippleUp(input);
      break;
    case "sweep":
      parts = renderSweep(input);
      break;
    case "halo":
      parts = renderHalo(input);
      break;
    case "breathe":
      parts = renderBreathe(input);
      break;
    case "crossfade":
      parts = renderCrossfade(input);
      break;
    case "dualPulse":
      parts = renderDualPulse(input);
      break;
    case "customSvgEffect":
      parts = renderCustomSvgEffect(input);
      break;
    case "prismRefraction":
      parts = renderPrismRefraction(input);
      break;
    case "emberRise":
      parts = renderEmberRise(input);
      break;
    case "auroraCurtain":
      parts = renderAuroraCurtain(input);
      break;
    case "sonarPing":
      parts = renderSonarPing(input);
      break;
    case "petalDrift":
      parts = renderPetalDrift(input);
      break;
    case "edgeBeacon":
      parts = renderEdgeBeacon(input);
      break;
    case "cornerFlare":
      parts = renderCornerFlare(input);
      break;
    case "horizonShimmer":
      parts = renderHorizonShimmer(input);
      break;
    case "starlightDrift":
      parts = renderStarlightDrift(input);
      break;
    case "chromaticWave":
      parts = renderChromaticWave(input);
      break;
    case "liquidCausticEdge":
      parts = renderLiquidCausticEdge(input);
      break;
    case "cometTrace":
      parts = renderCometTrace(input);
      break;
    case "rippleRings":
      parts = renderRippleRings(input);
      break;
    case "silkVeil":
      parts = renderSilkVeil(input);
      break;
    case "latticePulse":
      parts = renderLatticePulse(input);
      break;
    case "prismSpark":
      parts = renderPrismSpark(input);
      break;
  }
  return applyEffectPlacement(parts, input);
}

function resolveBaseStatusTrigger(
  baseStatus: BaseStatus,
  recipe: ThemeRecipe,
): { trigger: TriggerKey; config: TriggerConfig; oneShot: boolean } | null {
  switch (baseStatus) {
    case "idle":
      return null;
    case "working": {
      const cfg = recipe.triggers.thinkingTurn;
      if (cfg && !cfg.enabled) return null;
      return {
        trigger: "thinkingTurn",
        config: cfg ?? {
          enabled: true,
          accentColor: recipe.seeds.primary,
          animation: "breathe",
          intensity: 0.32,
          durationMs: 4200,
        },
        oneShot: false,
      };
    }
    case "done": {
      const cfg = recipe.triggers.turnDone;
      if (cfg && !cfg.enabled) return null;
      return {
        trigger: "turnDone",
        config: cfg ?? {
          enabled: true,
          accentColor: recipe.seeds.success,
          animation: "sweep",
          intensity: 0.35,
          durationMs: 2600,
        },
        oneShot: true,
      };
    }
    case "error": {
      const cfg = recipe.triggers.turnError;
      if (cfg && !cfg.enabled) return null;
      return {
        trigger: "turnError",
        config: cfg ?? {
          enabled: true,
          accentColor: recipe.seeds.error,
          animation: "halo",
          intensity: 0.42,
          durationMs: 3200,
        },
        oneShot: false,
      };
    }
    case "canceled": {
      const cfg = recipe.triggers.turnCanceled;
      if (cfg && !cfg.enabled) return null;
      return {
        trigger: "turnCanceled",
        config: cfg ?? {
          enabled: true,
          accentColor: recipe.seeds.warning,
          animation: "crossfade",
          intensity: 0.3,
          durationMs: 2200,
        },
        oneShot: true,
      };
    }
  }
}

export function renderStatusEffect(opts: StatusEffectOptions): RenderedSvgParts {
  const { baseStatus, pulse, recipe, surface, chatStage } = opts;
  const defsList: string[] = [];
  const cssList: string[] = [];
  const bodyList: string[] = [];
  const boost =
    surface !== "home" && chatStage?.mode === "vividScrim"
      ? clamp(chatStage.effectBoost, 1, 2.2)
      : 1;
  const surfaceScale = (surface === "home" ? 0.72 : 1) * boost;

  // 1. Base status layer
  const baseResolved = resolveBaseStatusTrigger(baseStatus, recipe);
  if (baseResolved && baseResolved.config.animation !== "none") {
    const color = safeColor(
      baseResolved.config.accentColor,
      fallbackColorForTrigger(baseResolved.trigger, recipe),
    );
    const parts = renderAnimationPrimitive({
      idPrefix: `ef-base-${surface}`,
      animation: baseResolved.config.animation,
      color,
      intensity: clamp(baseResolved.config.intensity * surfaceScale, 0.08, 1),
      durationMs: baseResolved.config.durationMs,
      oneShot: baseResolved.oneShot,
      placement: baseResolved.config.placement,
      customSvgFragment: baseResolved.config.customSvgFragment,
    });
    if (parts.defs) defsList.push(parts.defs);
    if (parts.css) cssList.push(parts.css);
    if (parts.body) bodyList.push(parts.body);
  }

  // 2. Orthogonal one-shot pulse layer
  if (pulse && pulse.animation !== "none") {
    const trigCfg = recipe.triggers[pulse.trigger];
    const color = safeColor(
      pulse.color ?? trigCfg?.accentColor,
      fallbackColorForTrigger(pulse.trigger, recipe),
    );
    const rawIntensity = pulse.intensity ?? trigCfg?.intensity ?? 0.38;
    const parts = renderAnimationPrimitive({
      idPrefix: `ef-pulse-${surface}`,
      animation: pulse.animation,
      color,
      intensity: clamp(rawIntensity * surfaceScale, 0.08, 1),
      durationMs: pulse.durationMs || trigCfg?.durationMs || 2600,
      oneShot: true,
      placement: pulse.placement ?? trigCfg?.placement,
      customSvgFragment: pulse.customSvgFragment ?? trigCfg?.customSvgFragment,
    });
    if (parts.defs) defsList.push(parts.defs);
    if (parts.css) cssList.push(parts.css);
    if (parts.body) bodyList.push(parts.body);
  }

  return {
    defs: defsList.join("\n"),
    css: cssList.join("\n"),
    body: bodyList.join("\n"),
  };
}
