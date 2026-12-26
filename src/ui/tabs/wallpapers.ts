import { checkReadabilityGuard, validateSvgXml } from "../../engine/sanitizer.ts";
import {
  mountLiveShaderCanvas,
  renderShaderToDataUrl,
  type LiveShaderController,
} from "../../engine/shader-renderer.ts";
import {
  LAYER_TYPES,
  SHADER_KINDS,
  SURFACE_KEYS,
  type ArchitecturalSceneLayer,
  type AuroraMeshLayer,
  type BundledAssetRef,
  type CelestialBodyLayer,
  type CustomAssetRef,
  type DotGridLayer,
  type FloatingBokehLayer,
  type GlidingStreaksLayer,
  type LayerBlendMode,
  type LayerResponsiveConfig,
  type LayerSpec,
  type LayerType,
  type OrbitalAstrolabeLayer,
  type PixelArtSceneLayer,
  type PixelBlock,
  type ReadingVeilLayer,
  type SceneElementSpec,
  type ScenicLandscapeLayer,
  type ShaderKind,
  type ShaderSurfaceConfig,
  type SilkRibbonsLayer,
  type StarfieldLayer,
  type SurfaceKey,
  type SurfaceMode,
  type SvgFragmentLayer,
  type ThemeRecipe,
  type TopographicContoursLayer,
  type WallpaperRendering,
  type WaterSurfaceLayer,
  type WeatherAtmosphereLayer,
} from "../../shared/types.ts";
import {
  compileSvgLocal,
  createSwitch,
  el,
  formatBytes,
  icon,
  normalizePickerHex,
  requestShaderThumbnail,
  svgToDataUrl,
  syncRangeTrack,
  type StudioContext,
} from "../app.ts";
import type { I18nKey } from "../i18n.ts";

type StageViewportPreset = "wide" | "split" | "compact";

const STAGE_WIDTHS: Record<StageViewportPreset, number> = {
  wide: 1280,
  split: 760,
  compact: 380,
};

let activeSurface: SurfaceKey = "home";
let selectedLayerId: string | null = null;
let addLayerChoice: LayerType = "auroraMesh";
let stagePreset: StageViewportPreset = "wide";
let chatOverlayPreview = false;
let reducedMotionPreview =
  typeof window !== "undefined" &&
  typeof window.matchMedia === "function" &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;
let bakeAnimated = true;
let bakingInProgress = false;
let lastBakeNotice: string | null = null;

const BLEND_MODES: readonly LayerBlendMode[] = [
  "normal",
  "screen",
  "lighten",
  "multiply",
  "soft-light",
  "overlay",
];

function defaultShaderConfig(recipe: ThemeRecipe): ShaderSurfaceConfig {
  const isLight = recipe.mode === "light";
  return {
    kind: "meshGradient",
    colors: isLight
      ? [recipe.seeds.background, recipe.seeds.primary, recipe.seeds.link, recipe.seeds.card]
      : [recipe.seeds.background, recipe.seeds.primary, recipe.seeds.link, recipe.seeds.success],
    colorBack: recipe.seeds.background,
    speed: 0.45,
    scale: 1.0,
    distortion: 0.48,
    swirl: 0.35,
    softness: 0.65,
    grain: 0.08,
    vignette: activeSurface === "chat" ? 0.56 : 0.24,
    seed: 17,
  };
}

function uniqueLayerId(prefix: string, existing: LayerSpec[]): string {
  const taken = new Set(existing.map((l) => l.id));
  for (let i = 1; i < 1000; i += 1) {
    const id = `${prefix}-${i}`;
    if (!taken.has(id)) return id;
  }
  return `${prefix}-${Date.now()}`;
}

function createDefaultLayer(
  type: LayerType,
  recipe: ThemeRecipe,
  existing: LayerSpec[],
): LayerSpec {
  const accent = recipe.seeds.primary;
  const secondary = recipe.seeds.link;
  const bg = recipe.seeds.background;
  const id = uniqueLayerId(type, existing);
  const base = {
    id,
    name: type,
    enabled: true,
    opacity: 0.75,
    x: 50,
    y: 50,
    scale: 1,
    rotation: 0,
    colors: [accent, secondary],
    speed: 0.8,
  };

  switch (type) {
    case "auroraMesh":
      return {
        ...base,
        type: "auroraMesh",
        name: "Aurora Glow",
        softness: 0.8,
        pastelMode: recipe.mode === "light",
        blobs: [
          {
            id: "b1",
            cx: 22,
            cy: 24,
            rx: 38,
            ry: 28,
            color: accent,
            opacity: 0.18,
            driftX: 4,
            driftY: 3,
            durationSec: 26,
            phaseSec: 0,
          },
          {
            id: "b2",
            cx: 82,
            cy: 76,
            rx: 34,
            ry: 26,
            color: secondary,
            opacity: 0.14,
            driftX: -4,
            driftY: 2,
            durationSec: 32,
            phaseSec: 5,
          },
        ],
      };
    case "dotGrid":
      return {
        ...base,
        type: "dotGrid",
        name: "Breathing Dot Grid",
        opacity: 0.32,
        spacingPx: 26,
        dotRadius: 1.15,
        mask: activeSurface === "chat" ? "margins" : "focus",
        waveEnabled: true,
        waveColor: secondary,
        waveDurationSec: 14,
        waveDirection: "diagonal",
        waveBandWidth: 24,
      };
    case "orbitalAstrolabe":
      return {
        ...base,
        type: "orbitalAstrolabe",
        name: "Orbital Astrolabe",
        opacity: 0.45,
        x: 78,
        y: 26,
        orbits: [
          { id: "o1", radius: 110, strokeWidth: 1, dashArray: "4 6", color: accent, opacity: 0.45, tiltDeg: 0 },
          { id: "o2", radius: 170, strokeWidth: 0.8, dashArray: "2 8", color: secondary, opacity: 0.32, tiltDeg: 18 },
        ],
        satellites: [
          { id: "s1", orbitIndex: 0, radius: 3.2, angleDeg: 35, color: accent, durationSec: 28, reverse: false },
        ],
        constellationPoints: 18,
        showTicks: true,
        centerMarker: true,
      };
    case "celestialBody":
      return {
        ...base,
        type: "celestialBody",
        name: "Celestial Body",
        opacity: 0.65,
        x: 76,
        y: 24,
        kind: "planet",
        radius: 64,
        atmosphereColor: accent,
        atmosphereSpread: 34,
        shadowAngleDeg: 35,
        hasRing: true,
        ringColor: secondary,
        ringTiltDeg: -16,
        floatAmplitude: 6,
        floatDurationSec: 24,
      };
    case "scenicLandscape":
      return {
        ...base,
        type: "scenicLandscape",
        name: "Scenic Horizon",
        opacity: 0.85,
        sceneKind: "mountains",
        horizonY: 72,
        silhouettes: [
          { id: "sil1", kind: "ridge", yOffset: 0, height: 22, color: recipe.seeds.card, opacity: 0.72, seed: 11, density: 12, driftSpeed: 0 },
          { id: "sil2", kind: "peaks", yOffset: 6, height: 18, color: bg, opacity: 0.9, seed: 29, density: 14, driftSpeed: 0 },
        ],
        water: {
          enabled: true,
          y: 78,
          color: accent,
          reflectionOpacity: 0.2,
          shimmerSpeed: 1,
          rippleCount: 7,
        },
        clouds: [
          { id: "cl1", x: 24, y: 26, width: 22, height: 6, color: secondary, opacity: 0.14, driftDurationSec: 55 },
        ],
        lights: [
          { id: "lt1", x: 68, y: 74, size: 2.5, color: recipe.seeds.warning, flicker: true },
        ],
      };
    case "pixelArtScene":
      return {
        ...base,
        type: "pixelArtScene",
        name: "Pixel Skyline",
        opacity: 0.88,
        gridWidth: 64,
        gridHeight: 36,
        pixelSize: 4,
        palette: [bg, recipe.seeds.card, accent, recipe.seeds.warning],
        skyGradient: [bg, recipe.seeds.sidebar],
        twinkleStars: true,
        blocks: [
          { id: "px1", kind: "moon", x: 48, y: 5, width: 4, height: 4, color: recipe.seeds.foreground },
          { id: "px2", kind: "building", x: 6, y: 20, width: 8, height: 16, color: recipe.seeds.card },
          { id: "px3", kind: "window", x: 8, y: 23, width: 2, height: 2, color: recipe.seeds.warning, blink: true },
          { id: "px4", kind: "star", x: 18, y: 7, width: 1, height: 1, color: secondary, blink: true },
        ],
      };
    case "silkRibbons":
      return {
        ...base,
        type: "silkRibbons",
        name: "Silk Ribbons",
        opacity: 0.55,
        region: activeSurface === "chat" ? "edges" : "full",
        photonsEnabled: true,
        photonColor: secondary,
        photonDurationSec: 12,
        ribbons: [
          { id: "r1", yStart: 24, yEnd: 34, amplitude: 14, frequency: 2, strokeWidth: 2, color: accent, opacity: 0.45, durationSec: 22, phaseOffset: 0 },
          { id: "r2", yStart: 66, yEnd: 58, amplitude: 12, frequency: 2.5, strokeWidth: 1.5, color: secondary, opacity: 0.35, durationSec: 28, phaseOffset: 2 },
        ],
      };
    case "topographicContours":
      return {
        ...base,
        type: "topographicContours",
        name: "Topographic Contours",
        opacity: 0.32,
        ringCount: 10,
        strokeWidth: 1,
        amplitude: 16,
        seed: 7,
        breatheDurationSec: 26,
        region: activeSurface === "chat" ? "corners" : "full",
      };
    case "starfield":
      return {
        ...base,
        type: "starfield",
        name: "Starfield",
        opacity: 0.65,
        density: 42,
        zone: activeSurface === "chat" ? "edges" : "top",
        minRadius: 0.6,
        maxRadius: 1.8,
        seed: 19,
        twinkleDurationSec: 7,
        stars: [],
      };
    case "floatingBokeh":
      return {
        ...base,
        type: "floatingBokeh",
        name: "Floating Bokeh",
        opacity: 0.48,
        zone: "edges",
        softBlur: 6,
        particles: [
          { id: "p1", x: 14, y: 72, radius: 14, color: accent, opacity: 0.25, driftX: 4, driftY: -8, durationSec: 20 },
          { id: "p2", x: 86, y: 30, radius: 18, color: secondary, opacity: 0.2, driftX: -5, driftY: -6, durationSec: 26 },
        ],
      };
    case "glidingStreaks":
      return {
        ...base,
        type: "glidingStreaks",
        name: "Gliding Streaks",
        opacity: 0.55,
        zone: "top",
        streaks: [
          { id: "st1", xStart: 12, yStart: 14, angleDeg: 22, length: 140, strokeWidth: 1.4, color: secondary, durationSec: 9, delaySec: 2 },
        ],
      };
    case "readingVeil":
      return {
        ...base,
        type: "readingVeil",
        name: "Reading Veil",
        opacity: 0.48,
        speed: 0,
        centerWidthPct: 68,
        veilColor: bg,
        featherPct: 14,
        edgeThreads: true,
        edgeThreadColor: accent,
        edgeThreadOpacity: 0.14,
      };
    case "svgFragment":
      return {
        ...base,
        type: "svgFragment",
        name: "Custom SVG Fragment",
        opacity: 0.5,
        speed: 0,
        viewBox: "0 0 400 200",
        preserveAspectRatio: "xMidYMid meet",
        fragment: `<g fill="none" stroke="${accent}" stroke-width="1.2" opacity="0.5"><path d="M20 140 Q 200 40 380 140"/></g>`,
      };
    case "weatherAtmosphere":
      return {
        ...base,
        type: "weatherAtmosphere",
        name: "Weather Atmosphere",
        opacity: activeSurface === "chat" ? 0.28 : 0.48,
        kind: "rain",
        density: activeSurface === "chat" ? 26 : 44,
        windAngleDeg: -14,
        zone: activeSurface === "chat" ? "edges" : "full",
        seed: 17,
        glassDroplets: activeSurface === "home",
        glowIntensity: 0.35,
      };
    case "architecturalScene":
      return {
        ...base,
        type: "architecturalScene",
        name: "Architectural Scene",
        opacity: 0.82,
        sceneKind: "rainyWindow",
        horizonY: 68,
        ambientLightColor: accent,
        accentLightColor: recipe.seeds.warning,
        structureColor: recipe.seeds.card,
        secondaryStructureColor: recipe.seeds.sidebar,
        reflectionColor: secondary,
        showLightBeam: false,
        detailLevel: "standard",
        elements: [
          {
            id: "el-1",
            kind: "lantern",
            x: 74,
            y: 70,
            scale: 1,
            color: recipe.seeds.warning,
            opacity: 0.85,
            animated: true,
          },
        ],
      };
    case "waterSurface":
      return {
        ...base,
        type: "waterSurface",
        name: "Water Surface",
        opacity: 0.72,
        horizonY: 72,
        deepColor: bg,
        shallowColor: recipe.seeds.card,
        reflectionColor: accent,
        lightColumnX: 54,
        causticIntensity: 0.42,
        waveScale: 1.2,
      };
  }
}

function applyReducedMotionToSvg(svg: string): string {
  if (!reducedMotionPreview) return svg;
  const noSmil = svg
    .replace(/<animateTransform\b[^>]*\/>/gi, "")
    .replace(/<animateMotion\b[^>]*\/>/gi, "")
    .replace(/<animate\b[^>]*\/>/gi, "");
  const pauseCss = " * { animation: none !important; transition: none !important; } ";
  if (noSmil.includes("</style>")) {
    return noSmil.replace("</style>", `${pauseCss}</style>`);
  }
  return noSmil.replace(">", `><style>${pauseCss}</style>`);
}

async function captureClientStaticSnapshot(
  config: ShaderSurfaceConfig,
  width = 1280,
  height = 800,
): Promise<{ base64: string; ext: "webp" | "png"; mime: "image/webp" | "image/png" } | null> {
  try {
    const pngUrl = renderShaderToDataUrl(config, width, height, 0.25);
    const webpUrl = await new Promise<string | null>((resolve) => {
      const img = new Image();
      img.onload = () => {
        try {
          const c = document.createElement("canvas");
          c.width = width;
          c.height = height;
          const ctx2d = c.getContext("2d");
          if (!ctx2d) {
            resolve(null);
            return;
          }
          ctx2d.drawImage(img, 0, 0, width, height);
          const encoded = c.toDataURL("image/webp", 0.92);
          resolve(encoded.startsWith("data:image/webp;base64,") ? encoded : null);
        } catch {
          resolve(null);
        }
      };
      img.onerror = () => resolve(null);
      img.src = pngUrl;
    });
    if (webpUrl) {
      return { base64: webpUrl.split(",")[1] ?? "", ext: "webp", mime: "image/webp" };
    }
    const pngBase64 = pngUrl.includes(",") ? pngUrl.split(",")[1] : "";
    if (!pngBase64) return null;
    return { base64: pngBase64, ext: "png", mime: "image/png" };
  } catch {
    return null;
  }
}

/* -------------------------------------------------------------------------- */
/* Reusable Field Builders                                                    */
/* -------------------------------------------------------------------------- */

function numField(opts: {
  label: string;
  value: number | undefined;
  min?: number;
  max?: number;
  step?: number;
  optional?: boolean;
  onChange: (next: number | undefined) => void;
}): HTMLElement {
  const input = el("input", {
    className: "input input--mono",
    attrs: {
      type: "number",
      value: opts.value !== undefined ? String(opts.value) : "",
      ...(opts.min !== undefined ? { min: String(opts.min) } : {}),
      ...(opts.max !== undefined ? { max: String(opts.max) } : {}),
      ...(opts.step !== undefined ? { step: String(opts.step) } : {}),
    },
  });
  input.addEventListener("input", () => {
    const raw = input.value.trim();
    if (opts.optional && raw === "") {
      opts.onChange(undefined);
      return;
    }
    const parsed = Number(raw);
    if (Number.isFinite(parsed)) {
      opts.onChange(parsed);
    }
  });
  return el(
    "label",
    { className: "field" },
    el("span", { className: "field__label", text: opts.label }),
    input,
  );
}

function rangeField(opts: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  unit?: string;
  decimals?: number;
  onChange: (next: number) => void;
}): HTMLElement {
  const fmt = (v: number): string =>
    `${opts.decimals !== undefined ? v.toFixed(opts.decimals) : v}${opts.unit ?? ""}`;
  const valSpan = el("span", {
    className: "field__value",
    text: fmt(opts.value),
  });
  const input = el("input", {
    className: "studio-range",
    attrs: {
      type: "range",
      min: String(opts.min),
      max: String(opts.max),
      step: String(opts.step),
      value: String(opts.value),
    },
  });
  syncRangeTrack(input);
  input.addEventListener("input", () => {
    const parsed = Number(input.value);
    syncRangeTrack(input);
    if (Number.isFinite(parsed)) {
      valSpan.textContent = fmt(parsed);
      opts.onChange(parsed);
    }
  });
  return el(
    "label",
    { className: "field" },
    el("span", { className: "field__label" }, el("span", { text: opts.label }), valSpan),
    input,
  );
}

function textField(opts: {
  label: string;
  value: string | undefined;
  mono?: boolean;
  placeholder?: string;
  onChange: (next: string) => void;
}): HTMLElement {
  const input = el("input", {
    className: `input${opts.mono ? " input--mono" : ""}`,
    attrs: {
      type: "text",
      value: opts.value ?? "",
      ...(opts.placeholder ? { placeholder: opts.placeholder } : {}),
    },
  });
  input.addEventListener("input", () => {
    opts.onChange(input.value);
  });
  return el(
    "label",
    { className: "field" },
    el("span", { className: "field__label", text: opts.label }),
    input,
  );
}

function selectField<T extends string>(opts: {
  label: string;
  value: T;
  options: readonly T[];
  labels?: Partial<Record<T, string>>;
  onChange: (next: T) => void;
}): HTMLElement {
  const select = el("select", { className: "select select--compact" });
  for (const optVal of opts.options) {
    const o = el("option", {
      text: opts.labels?.[optVal] ?? optVal,
      attrs: { value: optVal },
    });
    if (optVal === opts.value) o.selected = true;
    select.appendChild(o);
  }
  select.addEventListener("change", () => {
    opts.onChange(select.value as T);
  });
  return el(
    "label",
    { className: "field" },
    el("span", { className: "field__label", text: opts.label }),
    select,
  );
}

function boolField(opts: {
  label: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}): HTMLElement {
  return createSwitch({
    label: opts.label,
    checked: opts.checked,
    onChange: opts.onChange,
  });
}

function colorField(opts: {
  label: string;
  value: string | undefined;
  onChange: (next: string) => void;
}): HTMLElement {
  const picker = el("input", {
    className: "swatch-picker",
    attrs: { type: "color", value: normalizePickerHex(opts.value) },
  });
  const text = el("input", {
    className: "input input--mono",
    attrs: { type: "text", value: opts.value ?? "#6c8cff" },
  });
  picker.addEventListener("input", () => {
    text.value = picker.value.toLowerCase();
    opts.onChange(text.value);
  });
  text.addEventListener("change", () => {
    if (/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(text.value.trim())) {
      picker.value = normalizePickerHex(text.value.trim());
      opts.onChange(text.value.trim());
    }
  });
  return el(
    "div",
    { className: "field" },
    el("span", { className: "field__label", text: opts.label }),
    el("div", { className: "seed-row" }, picker, text),
  );
}

function optionalColorField(opts: {
  label: string;
  value: string | undefined;
  fallbackHex?: string;
  clearLabel: string;
  placeholder: string;
  onChange: (next: string | undefined) => void;
}): HTMLElement {
  const picker = el("input", {
    className: "swatch-picker",
    attrs: { type: "color", value: normalizePickerHex(opts.value, opts.fallbackHex) },
  });
  const text = el("input", {
    className: "input input--mono",
    attrs: {
      type: "text",
      value: opts.value ?? "",
      placeholder: opts.placeholder,
    },
  });
  const clearBtn = el(
    "button",
    {
      className: "btn btn--ghost btn--icon-xs",
      attrs: { type: "button", title: opts.clearLabel, "aria-label": opts.clearLabel },
    },
    icon("x", 11),
  );
  clearBtn.disabled = !opts.value;
  picker.addEventListener("input", () => {
    text.value = picker.value.toLowerCase();
    clearBtn.disabled = false;
    opts.onChange(text.value);
  });
  text.addEventListener("change", () => {
    const trimmed = text.value.trim();
    if (!trimmed) {
      clearBtn.disabled = true;
      opts.onChange(undefined);
      return;
    }
    if (/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(trimmed)) {
      picker.value = normalizePickerHex(trimmed, opts.fallbackHex);
      clearBtn.disabled = false;
      opts.onChange(trimmed);
    }
  });
  clearBtn.addEventListener("click", () => {
    text.value = "";
    clearBtn.disabled = true;
    opts.onChange(undefined);
  });
  return el(
    "div",
    { className: "field" },
    el("span", { className: "field__label" }, el("span", { text: opts.label }), clearBtn),
    el("div", { className: "seed-row" }, picker, text),
  );
}

function colorArrayEditor(opts: {
  label: string;
  colors: string[];
  addLabel: string;
  onChange: (next: string[]) => void;
}): HTMLElement {
  const list = el("div", { className: "color-list" });
  opts.colors.forEach((hex, idx) => {
    const picker = el("input", {
      className: "swatch-picker",
      attrs: { type: "color", value: normalizePickerHex(hex) },
    });
    picker.addEventListener("input", () => {
      const next = [...opts.colors];
      next[idx] = picker.value.toLowerCase();
      opts.onChange(next);
    });
    const rmBtn = el(
      "button",
      {
        className: "btn btn--ghost btn--icon-xs",
        attrs: { type: "button", title: "Remove color" },
      },
      icon("x", 11),
    );
    rmBtn.addEventListener("click", () => {
      const next = opts.colors.filter((_, i) => i !== idx);
      opts.onChange(next);
    });
    list.appendChild(el("div", { className: "color-chip-editor" }, picker, rmBtn));
  });

  const addBtn = el(
    "button",
    { className: "btn btn--xs", attrs: { type: "button" } },
    icon("plus", 11),
    el("span", { text: opts.addLabel }),
  );
  addBtn.addEventListener("click", () => {
    opts.onChange([...opts.colors, "#6c8cff"]);
  });
  list.appendChild(addBtn);

  return el(
    "div",
    { className: "field" },
    el("span", { className: "field__label", text: opts.label }),
    list,
  );
}

/* -------------------------------------------------------------------------- */
/* Main Wallpapers Studio Tab Renderer                                        */
/* -------------------------------------------------------------------------- */

export function renderWallpapersTab(
  container: HTMLElement,
  ctx: StudioContext,
): void {
  const recipe = ctx.getSelectedTheme();
  const surface = recipe.surfaces[activeSurface];

  if (
    !selectedLayerId ||
    !surface.layers.some((l) => l.id === selectedLayerId)
  ) {
    selectedLayerId = surface.layers[0]?.id ?? null;
  }

  let disposed = false;
  let liveShaderController: LiveShaderController | null = null;
  ctx.registerCleanup(() => {
    disposed = true;
    if (liveShaderController) {
      liveShaderController.dispose();
      liveShaderController = null;
    }
  });

  // 1. Top Workspace Bar: Theme select + Surface segmented switcher + Apply CTA
  const themeSelect = el("select", { className: "select select--compact", attrs: { style: "max-width: 200px;" } });
  for (const th of ctx.state.themes) {
    const opt = el("option", {
      text: `${th.name} (${ctx.tr(th.mode === "dark" ? "app.mode.dark" : "app.mode.light")})`,
      attrs: { value: th.id },
    });
    if (th.id === recipe.id) opt.selected = true;
    themeSelect.appendChild(opt);
  }
  themeSelect.addEventListener("change", () => {
    selectedLayerId = null;
    lastBakeNotice = null;
    ctx.selectTheme(themeSelect.value);
  });

  const surfaceSwitcher = el("div", { className: "segmented", attrs: { role: "group" } });
  for (const sKey of SURFACE_KEYS) {
    const btn = el("button", {
      className: "segmented__btn",
      text: ctx.tr(`wallpapers.surface.${sKey}` as I18nKey),
      attrs: { type: "button", "aria-pressed": String(activeSurface === sKey) },
    });
    btn.addEventListener("click", () => {
      activeSurface = sKey;
      selectedLayerId = null;
      lastBakeNotice = null;
      ctx.render();
    });
    surfaceSwitcher.appendChild(btn);
  }

  const applyBtn = el("button", {
    className: "btn btn--primary btn--sm",
    text: ctx.tr("app.applyLive"),
    attrs: { type: "button" },
  });
  applyBtn.addEventListener("click", () => {
    void ctx.applyTheme(recipe.id);
  });

  container.appendChild(
    el(
      "div",
      { className: "workspace-bar" },
      el("div", { className: "workspace-bar__group" }, themeSelect, surfaceSwitcher),
      el("div", { className: "workspace-bar__group" }, applyBtn),
    ),
  );

  // Optional Home-in-Chat stage controls right inside Wallpapers
  const st = ctx.state.settings;
  const chatMode = st.chatStageMode ?? "matte";
  const stageNum = (
    key: I18nKey,
    val: number,
    min: number,
    max: number,
    step: number,
    onSave: (n: number) => void,
  ) => {
    const inp = el("input", {
      className: "input input--compact tabular",
      attrs: { type: "number", min: String(min), max: String(max), step: String(step), value: String(val), style: "width:62px" },
    });
    inp.addEventListener("change", () => {
      const n = Math.min(max, Math.max(min, Math.round(Number(inp.value) || val)));
      inp.value = String(n);
      onSave(n);
    });
    return el("label", { className: "rx-num" }, el("span", { text: ctx.tr(key) }), inp);
  };
  const stageBar = el(
    "div",
    { className: "rx-bar", attrs: { style: "margin-bottom:10px" } },
    el("span", { className: "field__label", text: ctx.tr("reactions.chatStage.title") }),
    createSwitch({
      label: ctx.tr("reactions.chatStage.vividScrim"),
      checked: chatMode === "vividScrim",
      onChange: (checked) => {
        void ctx.updateSettings({ chatStageMode: checked ? "vividScrim" : "matte" });
      },
    }),
  );
  if (chatMode === "vividScrim") {
    stageBar.append(
      stageNum("reactions.chatStage.backdrop", Math.round((st.chatBackdropOpacity ?? 0.96) * 100), 35, 100, 5, (n) => {
        void ctx.updateSettings({ chatBackdropOpacity: Number((n / 100).toFixed(2)) });
      }),
      stageNum("reactions.chatStage.scrim", Math.round((st.chatScrimOpacity ?? 0.56) * 100), 0, 90, 5, (n) => {
        void ctx.updateSettings({ chatScrimOpacity: Number((n / 100).toFixed(2)) });
      }),
      stageNum("reactions.chatStage.width", st.chatScrimWidthPct ?? 72, 40, 100, 4, (n) => {
        void ctx.updateSettings({ chatScrimWidthPct: n });
      }),
      stageNum("reactions.chatStage.feather", st.chatScrimFeatherPct ?? 12, 2, 30, 2, (n) => {
        void ctx.updateSettings({ chatScrimFeatherPct: n });
      }),
      stageNum("reactions.chatStage.boost", Math.round((st.chatEffectBoost ?? 1.45) * 100), 100, 220, 10, (n) => {
        void ctx.updateSettings({ chatEffectBoost: Number((n / 100).toFixed(2)) });
      }),
    );
  }
  container.appendChild(stageBar);

  /* ------------------------------------------------------------------------ */
  /* Left Column: Sticky Live Preview Stage                                   */
  /* ------------------------------------------------------------------------ */

  const engineLabelEl = el("span");
  const updateEngineLabel = (): void => {
    const cur = ctx.getSelectedTheme().surfaces[activeSurface];
    if (cur.mode === "shader") {
      engineLabelEl.textContent = ctx.tr(
        reducedMotionPreview
          ? "wallpapers.stage.engineShaderStatic"
          : "wallpapers.stage.engineShader",
      );
    } else if (cur.mode === "bundledAsset") {
      engineLabelEl.textContent = ctx.tr("wallpapers.stage.engineScene");
    } else if (cur.mode === "customSvg") {
      engineLabelEl.textContent = ctx.tr("wallpapers.stage.engineCustomSvg");
    } else if (cur.mode === "customAsset") {
      engineLabelEl.textContent = ctx.tr("wallpapers.stage.engineAsset");
    } else {
      engineLabelEl.textContent = ctx.tr("wallpapers.stage.engineSvg");
    }
  };
  updateEngineLabel();

  // Viewport Width Presets: Wide / Split / Compact
  const stageFrame = el("div", {
    className: `stage-frame stage-frame--${stagePreset}`,
  });
  stageFrame.style.backgroundColor = recipe.seeds.background;

  const viewportSeg = el("div", { className: "segmented", attrs: { role: "group" } });
  const stageMetaLeft = el("span", { className: "tabular" });
  const stageMetaRight = el("span", { className: "tabular" });

  const updateMetaText = (extraBudget?: string): void => {
    const cur = ctx.getSelectedTheme().surfaces[activeSurface];
    const modeTitle = ctx.tr(`wallpapers.mode.${cur.mode}` as I18nKey);
    const w = STAGE_WIDTHS[stagePreset];
    stageMetaLeft.textContent = extraBudget
      ? `${modeTitle} · ${w}px · ${extraBudget}`
      : `${modeTitle} · ${w}px`;
  };

  for (const preset of ["wide", "split", "compact"] as const) {
    const btn = el("button", {
      className: "segmented__btn",
      text: ctx.tr(`wallpapers.stage.${preset}` as I18nKey),
      attrs: { type: "button", "aria-pressed": String(stagePreset === preset) },
    });
    btn.addEventListener("click", () => {
      stagePreset = preset;
      stageFrame.className = `stage-frame stage-frame--${preset}`;
      for (const child of viewportSeg.querySelectorAll<HTMLButtonElement>(".segmented__btn")) {
        child.setAttribute("aria-pressed", String(child === btn));
      }
      updateMetaText();
    });
    viewportSeg.appendChild(btn);
  }

  // Mock Chat Overlay layer inside stage
  const chatOverlayEl = el("div", { className: "stage-chat-mock" });
  const rebuildChatOverlay = (): void => {
    const cur = ctx.getSelectedTheme();
    const b1 = el("div", {
      className: "stage-chat-bubble",
      text: ctx.tr("palette.previewUserMsg"),
    });
    b1.style.backgroundColor = cur.seeds.card;
    b1.style.borderColor = cur.seeds.cardBorder;
    b1.style.color = cur.seeds.foreground;

    const b2 = el("div", {
      className: "stage-chat-bubble",
      text: ctx.tr("palette.previewAssistantMsg"),
    });
    b2.style.backgroundColor = `${cur.seeds.background}cc`;
    b2.style.borderColor = cur.seeds.border;
    b2.style.color = cur.seeds.foreground;

    chatOverlayEl.replaceChildren(b1, b2);
    chatOverlayEl.hidden = !chatOverlayPreview;
  };
  rebuildChatOverlay();

  const chatOverlayBtn = el(
    "button",
    {
      className: `btn btn--ghost btn--icon-xs${chatOverlayPreview ? " btn--toggled" : ""}`,
      attrs: {
        type: "button",
        "aria-pressed": String(chatOverlayPreview),
        title: ctx.tr("wallpapers.stage.chatOverlay"),
        "aria-label": ctx.tr("wallpapers.stage.chatOverlay"),
      },
    },
    icon("chat", 13),
  );
  chatOverlayBtn.addEventListener("click", () => {
    chatOverlayPreview = !chatOverlayPreview;
    chatOverlayBtn.setAttribute("aria-pressed", String(chatOverlayPreview));
    chatOverlayBtn.classList.toggle("btn--toggled", chatOverlayPreview);
    chatOverlayEl.hidden = !chatOverlayPreview;
  });

  const reducedMotionBtn = el(
    "button",
    {
      className: `btn btn--ghost btn--icon-xs${reducedMotionPreview ? " btn--toggled" : ""}`,
      attrs: {
        type: "button",
        "aria-pressed": String(reducedMotionPreview),
        title: ctx.tr("wallpapers.reducedMotion"),
        "aria-label": ctx.tr("wallpapers.reducedMotion"),
      },
    },
    icon("motion", 13),
  );
  reducedMotionBtn.addEventListener("click", () => {
    reducedMotionPreview = !reducedMotionPreview;
    reducedMotionBtn.setAttribute("aria-pressed", String(reducedMotionPreview));
    reducedMotionBtn.classList.toggle("btn--toggled", reducedMotionPreview);
    updateEngineLabel();
    if (liveShaderController) {
      liveShaderController.setReducedMotion(reducedMotionPreview);
    } else {
      refreshStageMedia(false);
    }
  });

  // Media elements mounted inside stageFrame depending on surface.mode
  const stageMediaLayer = el("div", { attrs: { style: "position:absolute;inset:0;" } });
  const stageVeilEl = el("div", { className: "stage-veil" });
  const stageWeatherOverlayImg = el("img", { className: "stage-overlay-img", attrs: { alt: "" } });
  stageWeatherOverlayImg.hidden = true;
  stageFrame.append(stageMediaLayer, stageVeilEl, stageWeatherOverlayImg, chatOverlayEl);

  let stageImgEl: HTMLImageElement | null = null;
  let stageCanvasEl: HTMLCanvasElement | null = null;

  function isVividChatPreview(cur: ThemeRecipe): boolean {
    return (
      activeSurface === "chat" &&
      (ctx.state.settings.chatStageMode ?? "matte") === "vividScrim" &&
      cur.surfaces.home.enabled
    );
  }

  function applyStageVeilAndWeather(cur: ThemeRecipe): void {
    const vividActive = isVividChatPreview(cur);
    const scrimOn = vividActive && (ctx.state.settings.chatScrimOpacity ?? 0.56) > 0.005;
    const s = cur.surfaces[activeSurface];
    const veil = s.layers.find((l): l is ReadingVeilLayer => l.type === "readingVeil" && l.enabled);
    if (s.mode === "bundledAsset" && veil && !scrimOn) {
      const half = Math.min(48, Math.max(18, veil.centerWidthPct / 2));
      const color = veil.veilColor ?? cur.seeds.background;
      stageVeilEl.style.background = `linear-gradient(90deg, transparent 0%, ${color} ${50 - half}%, ${color} ${50 + half}%, transparent 100%)`;
      stageVeilEl.style.opacity = String(veil.opacity);
      stageVeilEl.hidden = false;
    } else {
      stageVeilEl.hidden = true;
    }

    const weather = s.layers.find(
      (l): l is WeatherAtmosphereLayer => l.type === "weatherAtmosphere" && l.enabled,
    );
    if (s.mode === "bundledAsset" && weather) {
      const tempRecipe = structuredClone(cur);
      tempRecipe.surfaces[activeSurface] = {
        ...s,
        mode: "layered",
        layers: [weather],
      };
      const compiled = compileSvgLocal(tempRecipe, activeSurface);
      stageWeatherOverlayImg.src = svgToDataUrl(applyReducedMotionToSvg(compiled.svg));
      stageWeatherOverlayImg.style.opacity = String(weather.opacity);
      stageWeatherOverlayImg.hidden = false;
    } else {
      stageWeatherOverlayImg.hidden = true;
    }
  }

  let previewSeq = 0;

  function refreshStageMedia(syncServer = false): void {
    const cur = ctx.getSelectedTheme();
    const vividActive = isVividChatPreview(cur);
    const s = vividActive ? cur.surfaces.home : cur.surfaces[activeSurface];
    const effectiveOpacity = vividActive
      ? (ctx.state.settings.chatBackdropOpacity ?? 0.96)
      : s.opacity;
    stageFrame.style.backgroundColor = cur.seeds.background;
    applyStageVeilAndWeather(cur);

    if (s.mode === "shader") {
      const shaderCfg = s.shader ?? defaultShaderConfig(cur);
      if (stageCanvasEl) {
        stageCanvasEl.style.opacity = s.enabled ? String(effectiveOpacity) : "0.18";
      }
      if (liveShaderController) {
        liveShaderController.updateConfig(shaderCfg);
      }
      updateMetaText(
        s.customAsset
          ? `Baked WebP · ${formatBytes(s.customAsset.byteLength)}`
          : s.bundledAsset?.file ?? undefined,
      );
      return;
    }

    if (!stageImgEl) return;
    stageImgEl.style.opacity = s.enabled ? String(effectiveOpacity) : "0.18";
    stageImgEl.style.imageRendering = s.rendering === "pixelated" ? "pixelated" : "auto";

    if (s.mode === "bundledAsset") {
      const file = s.bundledAsset?.file;
      updateMetaText(file ?? "No scene");
      if (file) {
        previewSeq += 1;
        const seq = previewSeq;
        void ctx.getAssetPreview({ bundledFile: file, thumb: false }).then(async (url) => {
          const resolved = url ?? (await ctx.getAssetPreview({ bundledFile: file, thumb: true }));
          if (disposed || seq !== previewSeq || !stageImgEl) return;
          if (resolved) {
            stageImgEl.src = resolved;
            stageImgEl.hidden = false;
          } else if (s.layers.length > 0) {
            const compiled = compileSvgLocal(cur, activeSurface);
            stageImgEl.src = svgToDataUrl(applyReducedMotionToSvg(compiled.svg));
            stageImgEl.hidden = false;
          } else {
            stageImgEl.hidden = true;
          }
        });
      } else {
        stageImgEl.hidden = true;
      }
      return;
    }

    if (s.mode === "customAsset") {
      if (s.customAsset) {
        updateMetaText(`${formatBytes(s.customAsset.byteLength)} / 4.0 MiB`);
        previewSeq += 1;
        const seq = previewSeq;
        void ctx
          .getAssetPreview({
            customAsset: { assetId: s.customAsset.assetId, ext: s.customAsset.ext },
          })
          .then((url) => {
            if (disposed || seq !== previewSeq || !stageImgEl) return;
            if (url) {
              stageImgEl.src = url;
              stageImgEl.hidden = false;
            } else {
              stageImgEl.hidden = true;
            }
          });
      } else {
        updateMetaText(ctx.tr("wallpapers.customAssetNone"));
        stageImgEl.hidden = true;
      }
      return;
    }

    // Optical SVG ("layered") or Custom SVG ("customSvg")
    const local = compileSvgLocal(cur, activeSurface);
    stageImgEl.src = svgToDataUrl(applyReducedMotionToSvg(local.svg));
    stageImgEl.hidden = false;
    updateMetaText(`${formatBytes(local.byteLength)} / 512 KiB`);
    stageMetaRight.textContent = local.error ?? "";

    if (syncServer && ctx.state.connected) {
      previewSeq += 1;
      const seq = previewSeq;
      void ctx.previewSurfaceSvg(cur, activeSurface).then((res) => {
        if (disposed || seq !== previewSeq || !stageImgEl) return;
        stageImgEl.src = svgToDataUrl(applyReducedMotionToSvg(res.svg));
        updateMetaText(`${formatBytes(res.byteLength)} / 512 KiB`);
      });
    }
  }

  // Mount either the 1 live WebGL2 canvas (shader mode) or the image stage
  const previewVividHome =
    activeSurface === "chat" &&
    chatMode === "vividScrim" &&
    recipe.surfaces.home.enabled;
  const previewSurface = previewVividHome ? recipe.surfaces.home : surface;
  if (previewSurface.mode === "shader") {
    const shaderCfg = previewSurface.shader ?? defaultShaderConfig(recipe);
    const canvas = el("canvas", {
      className: "stage-canvas",
      attrs: { width: "640", height: "400" },
    });
    canvas.style.opacity = previewSurface.enabled
      ? String(previewVividHome ? (st.chatBackdropOpacity ?? 0.96) : previewSurface.opacity)
      : "0.18";
    stageCanvasEl = canvas;
    stageMediaLayer.appendChild(canvas);

    try {
      liveShaderController = mountLiveShaderCanvas(canvas, shaderCfg);
      liveShaderController.setReducedMotion(reducedMotionPreview);
    } catch {
      canvas.remove();
      stageCanvasEl = null;
      stageMediaLayer.style.background = `radial-gradient(circle at 30% 30%, ${shaderCfg.colors[1] ?? recipe.seeds.primary}55, transparent 60%), ${shaderCfg.colorBack ?? recipe.seeds.background}`;
      stageMediaLayer.appendChild(
        el("div", {
          className: "stage-fallback",
          text: ctx.tr("wallpapers.stage.webglUnavailable"),
        }),
      );
    }
  } else {
    stageImgEl = el("img", {
      className: "stage-img",
      attrs: { alt: `${recipe.name} ${activeSurface} preview` },
    });
    stageMediaLayer.appendChild(stageImgEl);
  }

  if (previewVividHome) {
    const scrimSvg = compileSvgLocal(recipe, "chatColumn", {
      baseStatus: "idle",
      pulse: null,
      chatStage: {
        mode: "vividScrim",
        backdropOpacity: st.chatBackdropOpacity ?? 0.96,
        scrimOpacity: st.chatScrimOpacity ?? 0.56,
        scrimWidthPct: st.chatScrimWidthPct ?? 72,
        scrimFeatherPct: st.chatScrimFeatherPct ?? 12,
        effectBoost: st.chatEffectBoost ?? 1.45,
      },
    }).svg;
    stageMediaLayer.appendChild(
      el("img", {
        className: "stage-img",
        attrs: {
          src: svgToDataUrl(scrimSvg),
          alt: "",
          style: "position:absolute;inset:0;pointer-events:none",
        },
      }),
    );
  }

  // Readability guard slot below stage meta
  const readabilityBannerSlot = el("div");
  function refreshReadabilityBanner(): void {
    readabilityBannerSlot.replaceChildren();
    if (activeSurface !== "chat") return;
    const cur = ctx.getSelectedTheme();
    const curSurface = cur.surfaces.chat;
    const guard = checkReadabilityGuard(cur);
    if (!guard.hasCenterChatLayers) return;
    readabilityBannerSlot.appendChild(
      el(
        "div",
        { className: "banner banner--warning", attrs: { style: "margin-top: 10px;" } },
        el(
          "div",
          { className: "banner__lead" },
          icon("warning", 14),
          el(
            "div",
            { className: "banner__body" },
            el("div", { className: "banner__title", text: ctx.tr("wallpapers.readabilityWarn") }),
            el("div", { className: "banner__desc", text: guard.warnings.join(" ") }),
            el(
              "div",
              { attrs: { style: "margin-top: 6px;" } },
              boolField({
                label: ctx.tr("wallpapers.allowCenterChat"),
                checked: Boolean(curSurface.allowCenterChatLayers),
                onChange: (checked) => {
                  mutateSurface(
                    (s) => {
                      s.allowCenterChatLayers = checked;
                    },
                    true,
                    checked,
                  );
                },
              }),
            ),
          ),
        ),
      ),
    );
  }

  const stageCard = el(
    "section",
    { className: "stage-card" },
    el(
      "div",
      { className: "stage-card__bar" },
      el("span", { className: "stage-engine" }, el("span", { className: "stage-engine__dot" }), engineLabelEl),
      el("div", { className: "stage-card__controls" }, viewportSeg, chatOverlayBtn, reducedMotionBtn),
    ),
    el("div", { className: "stage-well" }, stageFrame),
    el("div", { className: "stage-card__meta" }, stageMetaLeft, stageMetaRight),
  );

  /* ------------------------------------------------------------------------ */
  /* Mutation helpers (synchronous live preview updates without focus loss)   */
  /* ------------------------------------------------------------------------ */

  function mutateSurface(
    fn: (s: ThemeRecipe["surfaces"][SurfaceKey]) => void,
    rerender = false,
    allowCenterOverride?: boolean,
  ): void {
    void ctx.mutateSelectedTheme(
      (draft) => {
        fn(draft.surfaces[activeSurface]);
      },
      {
        rerender,
        allowCenterChatLayers:
          allowCenterOverride ?? ctx.getSelectedTheme().surfaces.chat.allowCenterChatLayers,
      },
    );
    if (!rerender) {
      refreshStageMedia(false);
      refreshReadabilityBanner();
    }
  }

  function mutateShader(fn: (cfg: ShaderSurfaceConfig) => void, rerender = false): void {
    mutateSurface((s) => {
      if (!s.shader) {
        s.shader = defaultShaderConfig(ctx.getSelectedTheme());
      }
      fn(s.shader);
    }, rerender);
  }

  function mutateSelectedLayer<T extends LayerSpec>(
    fn: (layer: T) => void,
    rerender = false,
  ): void {
    if (!selectedLayerId) return;
    const id = selectedLayerId;
    mutateSurface((s) => {
      const target = s.layers.find((l) => l.id === id) as T | undefined;
      if (target) fn(target);
    }, rerender);
  }

  /* ------------------------------------------------------------------------ */
  /* Right Column: Unified Inspector Pane (zero nested bordered cards)        */
  /* ------------------------------------------------------------------------ */

  const inspectorPane = el("div", { className: "inspector-pane" });

  // Section 1: 5-Mode Switcher + Surface Enabled + Opacity + Rendering
  const modeStrip = el("div", { className: "mode-strip", attrs: { role: "group" } });
  const modes: readonly SurfaceMode[] = [
    "shader",
    "bundledAsset",
    "layered",
    "customSvg",
    "customAsset",
  ];
  for (const m of modes) {
    const b = el("button", {
      className: "mode-strip__btn",
      text: ctx.tr(`wallpapers.mode.${m}` as I18nKey),
      attrs: { type: "button", "aria-pressed": String(surface.mode === m) },
    });
    b.addEventListener("click", () => {
      if (surface.mode === m) return;
      lastBakeNotice = null;
      mutateSurface((s) => {
        s.mode = m;
        if (m === "shader" && !s.shader) {
          s.shader = defaultShaderConfig(ctx.getSelectedTheme());
        }
      }, true);
    });
    modeStrip.appendChild(b);
  }

  const opacityValEl = el("span", {
    className: "field__value",
    text: `${Math.round(surface.opacity * 100)}%`,
  });
  const opacityInput = el("input", {
    className: "studio-range",
    attrs: {
      type: "range",
      min: "0.05",
      max: "1",
      step: "0.05",
      value: String(Number(surface.opacity.toFixed(2))),
      "aria-label": ctx.tr("wallpapers.opacity"),
    },
  });
  syncRangeTrack(opacityInput);
  opacityInput.addEventListener("input", () => {
    const val = Number(opacityInput.value);
    syncRangeTrack(opacityInput);
    opacityValEl.textContent = `${Math.round(val * 100)}%`;
    mutateSurface((s) => {
      s.opacity = val;
    }, false);
  });

  const renderingSeg = el("div", { className: "segmented", attrs: { role: "group" } });
  for (const rend of ["auto", "pixelated"] as const) {
    const rb = el("button", {
      className: "segmented__btn",
      text: ctx.tr(`wallpapers.rendering.${rend}` as I18nKey),
      attrs: { type: "button", "aria-pressed": String(surface.rendering === rend) },
    });
    rb.addEventListener("click", () => {
      mutateSurface((s) => {
        s.rendering = rend;
      }, true);
    });
    renderingSeg.appendChild(rb);
  }

  const inlineControls = el(
    "div",
    { className: "surface-inline-row" },
    createSwitch({
      label: ctx.tr("wallpapers.surfaceEnabled"),
      checked: surface.enabled,
      onChange: (checked) => {
        mutateSurface((s) => {
          s.enabled = checked;
        }, false);
      },
    }),
    el(
      "div",
      { className: "surface-inline-slider" },
      el("span", { className: "field__label", text: ctx.tr("wallpapers.opacity") }),
      opacityInput,
      opacityValEl,
    ),
    surface.mode !== "shader" && surface.mode !== "customSvg" ? renderingSeg : null,
  );

  inspectorPane.appendChild(
    el("div", { className: "inspector-block" }, modeStrip, inlineControls),
  );

  /* ------------------------------------------------------------------------ */
  /* Mode A: Shader (GPU) Inspector                                           */
  /* ------------------------------------------------------------------------ */

  if (surface.mode === "shader") {
    const shaderCfg = surface.shader ?? defaultShaderConfig(recipe);

    // 1. 11 Shader Kind Gallery Tiles
    const shaderGrid = el("div", { className: "shader-grid" });
    const tileButtons = new Map<ShaderKind, HTMLButtonElement>();
    for (const kind of SHADER_KINDS) {
      const tileImg = el("img", { className: "shader-tile__img", attrs: { alt: "" } });
      tileImg.hidden = true;
      const tile = el(
        "button",
        {
          className: "shader-tile",
          attrs: { type: "button", "aria-pressed": String(shaderCfg.kind === kind) },
        },
        tileImg,
        el("span", {
          className: "shader-tile__label",
          text: ctx.tr(`shader.kind.${kind}` as I18nKey),
        }),
      );
      tile.style.background = `linear-gradient(135deg, ${shaderCfg.colorBack ?? recipe.seeds.background}, ${shaderCfg.colors[1] ?? recipe.seeds.primary}55)`;

      const previewCfg: ShaderSurfaceConfig = {
        ...shaderCfg,
        kind,
      };
      void requestShaderThumbnail(previewCfg, 160, 100, 0.25).then((url) => {
        if (disposed || !url) return;
        tileImg.src = url;
        tileImg.hidden = false;
      });

      tile.addEventListener("click", () => {
        for (const [k, btn] of tileButtons.entries()) {
          btn.setAttribute("aria-pressed", String(k === kind));
        }
        mutateShader((cfg) => {
          cfg.kind = kind;
        }, false);
      });
      tileButtons.set(kind, tile);
      shaderGrid.appendChild(tile);
    }

    inspectorPane.appendChild(
      el(
        "div",
        { className: "inspector-block" },
        el("div", { className: "inspector-block__head" }, el("h3", { className: "inspector-block__title", text: ctx.tr("shader.section.kind") })),
        shaderGrid,
      ),
    );

    // 2. Color Stops (2–6) & ColorBack
    const stopPreviewBar = el("div", { className: "stop-bar__preview" });
    const updateStopGradient = (colors: readonly string[]): void => {
      const safe = colors.length >= 2 ? colors : [recipe.seeds.background, recipe.seeds.primary];
      stopPreviewBar.style.background = `linear-gradient(90deg, ${safe.join(", ")})`;
    };
    updateStopGradient(shaderCfg.colors);

    const stopRow = el("div", { className: "stop-bar__row" });
    shaderCfg.colors.forEach((hex, idx) => {
      const dotInput = el("input", {
        className: "stop-dot",
        attrs: {
          type: "color",
          value: normalizePickerHex(hex),
          "aria-label": `Color stop ${idx + 1}`,
        },
      });
      dotInput.addEventListener("input", () => {
        const nextHex = dotInput.value.toLowerCase();
        mutateShader((cfg) => {
          cfg.colors[idx] = nextHex;
          updateStopGradient(cfg.colors);
        }, false);
      });

      const wrap = el("span", { className: "stop-dot-wrap" }, dotInput);
      if (shaderCfg.colors.length > 2) {
        const rm = el(
          "button",
          {
            className: "stop-dot-rm",
            attrs: { type: "button", title: ctx.tr("shader.removeStop"), "aria-label": ctx.tr("shader.removeStop") },
          },
          icon("x", 9),
        );
        rm.addEventListener("click", (e) => {
          e.stopPropagation();
          mutateShader((cfg) => {
            if (cfg.colors.length > 2) {
              cfg.colors.splice(idx, 1);
            }
          }, true);
        });
        wrap.appendChild(rm);
      }
      stopRow.appendChild(wrap);
    });

    const addStopBtn = el(
      "button",
      {
        className: "btn btn--ghost btn--icon-xs",
        attrs: { type: "button", title: ctx.tr("shader.addStop"), "aria-label": ctx.tr("shader.addStop") },
      },
      icon("plus", 13),
    );
    addStopBtn.disabled = shaderCfg.colors.length >= 6;
    addStopBtn.addEventListener("click", () => {
      mutateShader((cfg) => {
        if (cfg.colors.length < 6) {
          cfg.colors.push(recipe.seeds.primary);
        }
      }, true);
    });
    stopRow.appendChild(addStopBtn);

    // Backdrop swatch
    const backInput = el("input", {
      className: "stop-dot",
      attrs: {
        type: "color",
        value: normalizePickerHex(shaderCfg.colorBack ?? recipe.seeds.background),
        title: ctx.tr("shader.colorBack"),
        "aria-label": ctx.tr("shader.colorBack"),
      },
    });
    backInput.addEventListener("input", () => {
      const nextHex = backInput.value.toLowerCase();
      mutateShader((cfg) => {
        cfg.colorBack = nextHex;
      }, false);
    });

    stopRow.append(
      el("span", { className: "stop-bar__divider" }),
      el("label", { className: "stop-back-group" }, backInput, el("span", { text: ctx.tr("shader.colorBack") })),
    );

    inspectorPane.appendChild(
      el(
        "div",
        { className: "inspector-block" },
        el(
          "div",
          { className: "inspector-block__head" },
          el("h3", { className: "inspector-block__title", text: ctx.tr("shader.section.colors") }),
          el("span", { className: "field__value", text: `${shaderCfg.colors.length}/6` }),
        ),
        stopPreviewBar,
        stopRow,
      ),
    );

    // 3. Parameters Grid (7 sliders + seed stepper + shuffle)
    const seedInput = el("input", {
      className: "input input--mono",
      attrs: {
        type: "number",
        min: "0",
        max: "99999",
        step: "1",
        value: String(Math.round(shaderCfg.seed)),
      },
    });
    seedInput.addEventListener("input", () => {
      const n = Number(seedInput.value);
      if (Number.isFinite(n)) {
        mutateShader((cfg) => {
          cfg.seed = Math.max(0, Math.round(n));
        }, false);
      }
    });
    const shuffleBtn = el(
      "button",
      {
        className: "btn btn--ghost btn--icon",
        attrs: { type: "button", title: ctx.tr("shader.shuffleSeed"), "aria-label": ctx.tr("shader.shuffleSeed") },
      },
      icon("shuffle", 13),
    );
    shuffleBtn.addEventListener("click", () => {
      const nextSeed = Math.floor(Math.random() * 9999) + 1;
      seedInput.value = String(nextSeed);
      mutateShader((cfg) => {
        cfg.seed = nextSeed;
      }, false);
    });

    const paramsGrid = el(
      "div",
      { className: "slider-grid" },
      rangeField({
        label: ctx.tr("shader.param.speed"),
        value: shaderCfg.speed,
        min: 0.05,
        max: 2,
        step: 0.05,
        decimals: 2,
        unit: "x",
        onChange: (v) => mutateShader((cfg) => { cfg.speed = v; }),
      }),
      rangeField({
        label: ctx.tr("shader.param.scale"),
        value: shaderCfg.scale,
        min: 0.2,
        max: 4,
        step: 0.05,
        decimals: 2,
        unit: "x",
        onChange: (v) => mutateShader((cfg) => { cfg.scale = v; }),
      }),
      rangeField({
        label: ctx.tr("shader.param.distortion"),
        value: shaderCfg.distortion,
        min: 0,
        max: 1.5,
        step: 0.02,
        decimals: 2,
        onChange: (v) => mutateShader((cfg) => { cfg.distortion = v; }),
      }),
      rangeField({
        label: ctx.tr("shader.param.swirl"),
        value: shaderCfg.swirl,
        min: 0,
        max: 1.5,
        step: 0.02,
        decimals: 2,
        onChange: (v) => mutateShader((cfg) => { cfg.swirl = v; }),
      }),
      rangeField({
        label: ctx.tr("shader.param.softness"),
        value: shaderCfg.softness,
        min: 0,
        max: 1,
        step: 0.02,
        decimals: 2,
        onChange: (v) => mutateShader((cfg) => { cfg.softness = v; }),
      }),
      rangeField({
        label: ctx.tr("shader.param.grain"),
        value: shaderCfg.grain,
        min: 0,
        max: 0.35,
        step: 0.01,
        decimals: 2,
        onChange: (v) => mutateShader((cfg) => { cfg.grain = v; }),
      }),
      rangeField({
        label: ctx.tr("shader.param.vignette"),
        value: shaderCfg.vignette,
        min: 0,
        max: 0.85,
        step: 0.02,
        decimals: 2,
        onChange: (v) => mutateShader((cfg) => { cfg.vignette = v; }),
      }),
      ...(activeSurface === "chat"
        ? [
            rangeField({
              label: ctx.tr("shader.param.readingCorridor"),
              value: Math.round(
                (typeof shaderCfg.params?.readingCorridor === "number"
                  ? shaderCfg.params.readingCorridor
                  : 0) * 100,
              ),
              min: 0,
              max: 90,
              step: 2,
              decimals: 0,
              unit: "%",
              onChange: (pct) =>
                mutateShader((cfg) => {
                  cfg.params = {
                    ...(cfg.params ?? {}),
                    readingCorridor: Math.round(pct) / 100,
                  };
                }),
            }),
          ]
        : []),
      el(
        "div",
        { className: "field" },
        el("span", { className: "field__label", text: ctx.tr("shader.param.seed") }),
        el("div", { className: "seed-row" }, seedInput, shuffleBtn),
      ),
    );

    inspectorPane.appendChild(
      el(
        "div",
        { className: "inspector-block" },
        el("div", { className: "inspector-block__head" }, el("h3", { className: "inspector-block__title", text: ctx.tr("shader.section.params") })),
        paramsGrid,
      ),
    );

    // 4. Sticky Action Footer: Animated/Static toggle + Bake & Apply WebP CTA
    const bakeModeSeg = el("div", { className: "segmented", attrs: { role: "group" } });
    const animBtn = el("button", {
      className: "segmented__btn",
      text: ctx.tr("shader.bake.animated"),
      attrs: { type: "button", "aria-pressed": String(bakeAnimated) },
    });
    const staticBtn = el("button", {
      className: "segmented__btn",
      text: ctx.tr("shader.bake.static"),
      attrs: { type: "button", "aria-pressed": String(!bakeAnimated) },
    });
    animBtn.addEventListener("click", () => {
      bakeAnimated = true;
      animBtn.setAttribute("aria-pressed", "true");
      staticBtn.setAttribute("aria-pressed", "false");
    });
    staticBtn.addEventListener("click", () => {
      bakeAnimated = false;
      animBtn.setAttribute("aria-pressed", "false");
      staticBtn.setAttribute("aria-pressed", "true");
    });
    bakeModeSeg.append(animBtn, staticBtn);

    const bakeBtn = el(
      "button",
      { className: "btn btn--primary btn--lg", attrs: { type: "button" } },
      bakingInProgress ? icon("loader", 14, "spin") : null,
      el("span", { text: ctx.tr(bakingInProgress ? "shader.bake.baking" : "shader.bake.cta") }),
    );
    bakeBtn.disabled = bakingInProgress;

    bakeBtn.addEventListener("click", () => {
      if (bakingInProgress) return;
      void (async () => {
        bakingInProgress = true;
        lastBakeNotice = null;
        ctx.render();

        try {
          const current = ctx.getSelectedTheme();
          await ctx.saveTheme(current);

          if (!ctx.state.connected) {
            lastBakeNotice = ctx.tr("shader.bake.standalone");
            return;
          }

          const res = await ctx.bakeShaderWallpaper({
            themeId: current.id,
            surface: activeSurface,
            animated: bakeAnimated,
          });

          if (res.ok) {
            ctx.notify(
              ctx.tr("shader.bake.success", {
                size: formatBytes(res.byteLength ?? res.asset?.byteLength ?? 0),
              }),
              "success",
            );
            await ctx.applyTheme(current.id);
            return;
          }

          // Graceful static snapshot fallback via app_upload_asset when server baker is unavailable
          if (res.capabilityMissing) {
            const curShader = current.surfaces[activeSurface].shader ?? defaultShaderConfig(current);
            const snap = await captureClientStaticSnapshot(curShader, 1280, 800);
            if (snap) {
              const uploaded = await ctx.uploadAsset({
                surface: activeSurface,
                filename: `${current.id}-${activeSurface}.${snap.ext}`,
                mime: snap.mime,
                ext: snap.ext,
                dataBase64: snap.base64,
              });
              if (uploaded) {
                await ctx.mutateSelectedTheme(
                  (draft) => {
                    draft.surfaces[activeSurface].mode = "shader";
                    draft.surfaces[activeSurface].customAsset = uploaded;
                  },
                  { immediate: true, rerender: false },
                );
                await ctx.applyTheme(current.id);
                lastBakeNotice = res.error ?? ctx.tr("shader.bake.fallbackDone", {
                  size: formatBytes(uploaded.byteLength),
                });
                ctx.notify(
                  ctx.tr("shader.bake.fallbackDone", {
                    size: formatBytes(uploaded.byteLength),
                  }),
                  "info",
                );
                return;
              }
            }
          }

          lastBakeNotice = res.error ?? "Bake failed";
          ctx.notify(ctx.tr("shader.bake.failed", { reason: lastBakeNotice }), "error");
        } finally {
          bakingInProgress = false;
          ctx.render();
        }
      })();
    });

    const footer = el(
      "div",
      { className: "inspector-footer" },
      bakingInProgress ? el("div", { className: "inspector-footer__progress" }) : null,
      el(
        "div",
        { className: "inspector-footer__top" },
        bakeModeSeg,
        el("span", { className: "muted", text: ctx.tr("shader.bake.helper") }),
      ),
      bakeBtn,
      lastBakeNotice ? el("div", { className: "inline-callout", text: lastBakeNotice }) : null,
    );
    inspectorPane.appendChild(footer);
  } else if (surface.mode === "bundledAsset") {
    /* ---------------------------------------------------------------------- */
    /* Mode B: Art Scene (WebP / bundledAsset) Inspector                      */
    /* ---------------------------------------------------------------------- */

    // Build deduplicated list of bundled scenes from presets + known scene catalog
    const seenFiles = new Set<string>();
    const sceneEntries: Array<{
      file: string;
      label: string;
      peakColor: string;
      peakOpacity: number;
      rendering?: WallpaperRendering;
    }> = [];

    for (const preset of ctx.state.themes) {
      for (const sKey of ["home", "chat"] as const) {
        const ba = preset.surfaces[sKey].bundledAsset;
        if (ba?.file && !seenFiles.has(ba.file)) {
          seenFiles.add(ba.file);
          sceneEntries.push({
            file: ba.file,
            label: `${preset.name} (${sKey})`,
            peakColor: ba.peakOverlayColor ?? preset.seeds.background,
            peakOpacity: ba.peakOverlayOpacity ?? 0.32,
            rendering: preset.surfaces[sKey].rendering,
          });
        }
      }
    }

    if (sceneEntries.length > 0) {
      const sceneGrid = el("div", { className: "scene-grid" });
      const currentFile = surface.bundledAsset?.file ?? "";

      for (const item of sceneEntries) {
        const thumbImg = el("img", { className: "shader-tile__img", attrs: { alt: "" } });
        thumbImg.hidden = true;
        const tile = el(
          "button",
          {
            className: "shader-tile",
            attrs: { type: "button", "aria-pressed": String(currentFile === item.file) },
          },
          thumbImg,
          el("span", { className: "shader-tile__label", text: item.label }),
        );
        tile.style.background = `linear-gradient(135deg, ${item.peakColor}, ${recipe.seeds.primary}44)`;

        void ctx.getAssetPreview({ bundledFile: item.file, thumb: true }).then((url) => {
          if (disposed || !url) return;
          thumbImg.src = url;
          thumbImg.hidden = false;
        });

        tile.addEventListener("click", () => {
          const nextAsset: BundledAssetRef = {
            file: item.file,
            mime: "image/webp",
            animated: true,
            peakOverlayColor: item.peakColor,
            peakOverlayOpacity: item.peakOpacity,
          };
          mutateSurface((s) => {
            s.bundledAsset = nextAsset;
            if (item.rendering) s.rendering = item.rendering;
          }, true);
        });
        sceneGrid.appendChild(tile);
      }

      inspectorPane.appendChild(
        el(
          "div",
          { className: "inspector-block" },
          el("div", { className: "inspector-block__head" }, el("h3", { className: "inspector-block__title", text: ctx.tr("scene.section.picker") })),
          sceneGrid,
        ),
      );
    }

    // Scene Controls: Reading Veil + Weather Overlay + Peak Overlay info
    const veilLayer = surface.layers.find((l): l is ReadingVeilLayer => l.type === "readingVeil");
    const weatherLayer = surface.layers.find((l): l is WeatherAtmosphereLayer => l.type === "weatherAtmosphere");

    const veilSwitch = createSwitch({
      label: ctx.tr("scene.readingVeil"),
      checked: Boolean(veilLayer?.enabled),
      onChange: (checked) => {
        mutateSurface((s) => {
          const existing = s.layers.find((l): l is ReadingVeilLayer => l.type === "readingVeil");
          if (existing) {
            existing.enabled = checked;
          } else if (checked) {
            s.layers.push(createDefaultLayer("readingVeil", ctx.getSelectedTheme(), s.layers));
          }
        }, true);
      },
    });

    const weatherKinds: ReadonlyArray<WeatherAtmosphereLayer["kind"] | "none"> = [
      "none",
      "rain",
      "snow",
      "petals",
      "embers",
      "dustMotes",
      "fogDrifts",
    ];
    const activeWeatherKind = weatherLayer?.enabled ? weatherLayer.kind : "none";
    const weatherStrip = el("div", { className: "weather-pills", attrs: { role: "group" } });
    for (const wk of weatherKinds) {
      const btn = el("button", {
        className: "pill-btn",
        text: wk === "none" ? ctx.tr("app.none") : ctx.tr(`weather.${wk}` as I18nKey),
        attrs: { type: "button", "aria-pressed": String(activeWeatherKind === wk) },
      });
      btn.addEventListener("click", () => {
        mutateSurface((s) => {
          const existing = s.layers.find(
            (l): l is WeatherAtmosphereLayer => l.type === "weatherAtmosphere",
          );
          if (wk === "none") {
            if (existing) existing.enabled = false;
          } else if (existing) {
            existing.enabled = true;
            existing.kind = wk;
          } else {
            const created = createDefaultLayer(
              "weatherAtmosphere",
              ctx.getSelectedTheme(),
              s.layers,
            ) as WeatherAtmosphereLayer;
            created.kind = wk;
            s.layers.push(created);
          }
        }, true);
      });
      weatherStrip.appendChild(btn);
    }

    const controlsBlock = el(
      "div",
      { className: "inspector-block stack" },
      el("div", { className: "inspector-block__head" }, el("h3", { className: "inspector-block__title", text: ctx.tr("scene.section.controls") })),
      veilSwitch,
      veilLayer?.enabled
        ? el(
            "div",
            { className: "slider-grid" },
            rangeField({
              label: ctx.tr("scene.veilWidth"),
              value: veilLayer.centerWidthPct,
              min: 40,
              max: 85,
              step: 1,
              unit: "%",
              onChange: (v) =>
                mutateSurface((s) => {
                  const target = s.layers.find((l): l is ReadingVeilLayer => l.type === "readingVeil");
                  if (target) target.centerWidthPct = v;
                }),
            }),
            rangeField({
              label: ctx.tr("scene.veilStrength"),
              value: veilLayer.opacity,
              min: 0,
              max: 0.9,
              step: 0.02,
              decimals: 2,
              onChange: (v) =>
                mutateSurface((s) => {
                  const target = s.layers.find((l): l is ReadingVeilLayer => l.type === "readingVeil");
                  if (target) target.opacity = v;
                }),
            }),
          )
        : null,
      el(
        "div",
        { className: "field" },
        el("span", { className: "field__label", text: ctx.tr("scene.weatherOverlay") }),
        weatherStrip,
      ),
      weatherLayer?.enabled
        ? el(
            "div",
            { className: "slider-grid" },
            rangeField({
              label: ctx.tr("scene.weatherDensity"),
              value: weatherLayer.density,
              min: 6,
              max: 140,
              step: 2,
              onChange: (v) =>
                mutateSurface((s) => {
                  const target = s.layers.find(
                    (l): l is WeatherAtmosphereLayer => l.type === "weatherAtmosphere",
                  );
                  if (target) target.density = Math.round(v);
                }),
            }),
            rangeField({
              label: ctx.tr("scene.weatherOpacity"),
              value: weatherLayer.opacity,
              min: 0.05,
              max: 1,
              step: 0.05,
              decimals: 2,
              onChange: (v) =>
                mutateSurface((s) => {
                  const target = s.layers.find(
                    (l): l is WeatherAtmosphereLayer => l.type === "weatherAtmosphere",
                  );
                  if (target) target.opacity = v;
                }),
            }),
          )
        : null,
    );

    if (surface.bundledAsset?.peakOverlayColor) {
      const peakDot = el("span", { className: "glow-peak__dot" });
      peakDot.style.backgroundColor = surface.bundledAsset.peakOverlayColor;
      const pct = Math.round((surface.bundledAsset.peakOverlayOpacity ?? 0.3) * 100);
      controlsBlock.appendChild(
        el(
          "div",
          { className: "glow-peak tabular" },
          peakDot,
          el("span", {
            text: `${ctx.tr("scene.peakOverlay")}: ${surface.bundledAsset.peakOverlayColor} @ ${pct}%`,
          }),
        ),
      );
    }

    inspectorPane.appendChild(controlsBlock);
  } else if (surface.mode === "layered") {
    /* ---------------------------------------------------------------------- */
    /* Mode C: Optical SVG (16-Layer Stack + Full Dynamic Inspector)          */
    /* ---------------------------------------------------------------------- */

    const layerListEl = el("div", { className: "layer-list" });
    if (surface.layers.length === 0) {
      layerListEl.appendChild(
        el("div", { className: "pin-empty", text: ctx.tr("wallpapers.noLayers") }),
      );
    } else {
      surface.layers.forEach((layer, index) => {
        const isSelected = layer.id === selectedLayerId;
        const row = el("div", {
          className: `layer-row${isSelected ? " layer-row--active" : ""}${!layer.enabled ? " layer-row--disabled" : ""}`,
        });

        const visBtn = el(
          "button",
          {
            className: "btn btn--ghost btn--icon-xs",
            attrs: { type: "button", title: ctx.tr("wallpapers.toggleVis"), "aria-label": ctx.tr("wallpapers.toggleVis") },
          },
          icon(layer.enabled ? "eye" : "eyeOff", 13),
        );
        visBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          mutateSurface((s) => {
            s.layers[index].enabled = !s.layers[index].enabled;
          }, true);
        });

        const upBtn = el(
          "button",
          {
            className: "btn btn--ghost btn--icon-xs",
            attrs: { type: "button", title: ctx.tr("wallpapers.moveUp"), "aria-label": ctx.tr("wallpapers.moveUp") },
          },
          icon("arrowUp", 12),
        );
        upBtn.disabled = index === 0;
        upBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          mutateSurface((s) => {
            if (index <= 0) return;
            const [item] = s.layers.splice(index, 1);
            s.layers.splice(index - 1, 0, item);
          }, true);
        });

        const downBtn = el(
          "button",
          {
            className: "btn btn--ghost btn--icon-xs",
            attrs: { type: "button", title: ctx.tr("wallpapers.moveDown"), "aria-label": ctx.tr("wallpapers.moveDown") },
          },
          icon("arrowDown", 12),
        );
        downBtn.disabled = index === surface.layers.length - 1;
        downBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          mutateSurface((s) => {
            if (index >= s.layers.length - 1) return;
            const [item] = s.layers.splice(index, 1);
            s.layers.splice(index + 1, 0, item);
          }, true);
        });

        const dupBtn = el(
          "button",
          {
            className: "btn btn--ghost btn--icon-xs",
            attrs: { type: "button", title: ctx.tr("app.duplicate"), "aria-label": ctx.tr("app.duplicate") },
          },
          icon("copy", 12),
        );
        dupBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          const clone = structuredClone(layer);
          clone.id = uniqueLayerId(layer.type, surface.layers);
          clone.name = `${layer.name} Copy`;
          selectedLayerId = clone.id;
          mutateSurface((s) => {
            s.layers.splice(index + 1, 0, clone);
          }, true);
        });

        const delBtn = el(
          "button",
          {
            className: "btn btn--danger btn--icon-xs",
            attrs: { type: "button", title: ctx.tr("app.remove"), "aria-label": ctx.tr("app.remove") },
          },
          icon("trash", 12),
        );
        delBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          mutateSurface((s) => {
            s.layers.splice(index, 1);
            if (selectedLayerId === layer.id) {
              selectedLayerId = s.layers[0]?.id ?? null;
            }
          }, true);
        });

        row.addEventListener("click", () => {
          selectedLayerId = layer.id;
          ctx.render();
        });

        row.append(
          el(
            "div",
            { className: "layer-row__main" },
            visBtn,
            el("span", { className: "layer-row__title", text: layer.name }),
            el("span", { className: "layer-row__type", text: ctx.tr(`layer.${layer.type}` as I18nKey) }),
          ),
          el("div", { className: "layer-row__actions" }, upBtn, downBtn, dupBtn, delBtn),
        );
        layerListEl.appendChild(row);
      });
    }

    const addSelect = el("select", { className: "select select--compact" });
    for (const lt of LAYER_TYPES) {
      const opt = el("option", {
        text: ctx.tr(`layer.${lt}` as I18nKey),
        attrs: { value: lt },
      });
      if (lt === addLayerChoice) opt.selected = true;
      addSelect.appendChild(opt);
    }
    addSelect.addEventListener("change", () => {
      addLayerChoice = addSelect.value as LayerType;
    });

    const addLayerBtn = el(
      "button",
      { className: "btn btn--sm", attrs: { type: "button" } },
      icon("plus", 12),
      el("span", { text: ctx.tr("app.add") }),
    );
    addLayerBtn.addEventListener("click", () => {
      const created = createDefaultLayer(addLayerChoice, recipe, surface.layers);
      selectedLayerId = created.id;
      mutateSurface((s) => {
        s.layers.push(created);
      }, true);
    });

    inspectorPane.appendChild(
      el(
        "div",
        { className: "inspector-block" },
        el(
          "div",
          { className: "inspector-block__head" },
          el("h3", { className: "inspector-block__title", text: ctx.tr("wallpapers.layerStack") }),
          el("span", { className: "field__value", text: String(surface.layers.length) }),
        ),
        layerListEl,
        el("div", { className: "add-layer-bar" }, addSelect, addLayerBtn),
      ),
    );

    // Selected Layer Properties
    const activeLayer = surface.layers.find((l) => l.id === selectedLayerId) ?? null;
    if (!activeLayer) {
      inspectorPane.appendChild(
        el("div", { className: "inspector-block muted", text: ctx.tr("wallpapers.selectLayerHint") }),
      );
    } else {
      // Transform & Style
      const commonGrid = el(
        "div",
        { className: "grid-compact" },
        textField({
          label: ctx.tr("field.name"),
          value: activeLayer.name,
          onChange: (val) => mutateSelectedLayer((l) => { l.name = val; }),
        }),
        rangeField({
          label: ctx.tr("field.opacity"),
          value: Number(activeLayer.opacity.toFixed(2)),
          min: 0,
          max: 1,
          step: 0.02,
          decimals: 2,
          onChange: (val) => mutateSelectedLayer((l) => { l.opacity = val; }),
        }),
        numField({
          label: ctx.tr("field.x"),
          value: activeLayer.x,
          min: -200,
          max: 300,
          step: 1,
          onChange: (v) => { if (v !== undefined) mutateSelectedLayer((l) => { l.x = v; }); },
        }),
        numField({
          label: ctx.tr("field.y"),
          value: activeLayer.y,
          min: -200,
          max: 300,
          step: 1,
          onChange: (v) => { if (v !== undefined) mutateSelectedLayer((l) => { l.y = v; }); },
        }),
        numField({
          label: ctx.tr("field.scale"),
          value: activeLayer.scale,
          min: 0.1,
          max: 10,
          step: 0.05,
          onChange: (v) => { if (v !== undefined && v > 0) mutateSelectedLayer((l) => { l.scale = v; }); },
        }),
        numField({
          label: ctx.tr("field.rotation"),
          value: activeLayer.rotation,
          min: -360,
          max: 360,
          step: 1,
          onChange: (v) => { if (v !== undefined) mutateSelectedLayer((l) => { l.rotation = v; }); },
        }),
        numField({
          label: ctx.tr("field.speed"),
          value: activeLayer.speed,
          min: 0,
          max: 20,
          step: 0.1,
          onChange: (v) => { if (v !== undefined) mutateSelectedLayer((l) => { l.speed = v; }); },
        }),
        numField({
          label: ctx.tr("field.zIndex"),
          value: activeLayer.zIndex,
          min: -100,
          max: 1000,
          step: 1,
          optional: true,
          onChange: (v) => mutateSelectedLayer((l) => { l.zIndex = v; }),
        }),
        selectField<LayerBlendMode>({
          label: ctx.tr("field.blendMode"),
          value: activeLayer.blendMode ?? "normal",
          options: BLEND_MODES,
          onChange: (v) => mutateSelectedLayer((l) => { l.blendMode = v; }),
        }),
      );

      inspectorPane.appendChild(
        el(
          "div",
          { className: "inspector-block stack" },
          el(
            "div",
            { className: "inspector-block__head" },
            el("h3", { className: "inspector-block__title", text: ctx.tr("wallpapers.section.common") }),
            el("span", { className: "muted", text: ctx.tr(`layer.${activeLayer.type}` as I18nKey) }),
          ),
          commonGrid,
          colorArrayEditor({
            label: ctx.tr("field.colors"),
            colors: activeLayer.colors,
            addLabel: ctx.tr("field.addColor"),
            onChange: (next) => mutateSelectedLayer((l) => { l.colors = next; }, true),
          }),
        ),
      );

      // Type-specific properties & sub-elements for ALL 16 layer types
      inspectorPane.appendChild(
        buildSpecificLayerInspector(activeLayer, ctx, mutateSelectedLayer),
      );

      // Collapsible Responsive Breakpoints (<details class="disclosure">)
      const resp: LayerResponsiveConfig = activeLayer.responsive ?? {};
      const updateResp = (patch: Partial<LayerResponsiveConfig>): void => {
        mutateSelectedLayer((l) => {
          l.responsive = { ...(l.responsive ?? {}), ...patch };
        });
      };

      inspectorPane.appendChild(
        el(
          "details",
          { className: "disclosure" },
          el(
            "summary",
            { className: "disclosure__summary" },
            el(
              "span",
              { className: "disclosure__lead" },
              icon("chevronRight", 13, "disclosure__chev"),
              el("span", { text: ctx.tr("wallpapers.section.responsive") }),
            ),
          ),
          el(
            "div",
            { className: "disclosure__body stack" },
            el(
              "div",
              { className: "grid-compact" },
              numField({ label: ctx.tr("field.hideBelowWidth"), value: resp.hideBelowWidth, min: 0, max: 4000, step: 10, optional: true, onChange: (v) => updateResp({ hideBelowWidth: v }) }),
              numField({ label: ctx.tr("field.hideBelowHeight"), value: resp.hideBelowHeight, min: 0, max: 4000, step: 10, optional: true, onChange: (v) => updateResp({ hideBelowHeight: v }) }),
              numField({ label: ctx.tr("field.reduceOpacityBelowWidth"), value: resp.reduceOpacityBelowWidth, min: 0, max: 4000, step: 10, optional: true, onChange: (v) => updateResp({ reduceOpacityBelowWidth: v }) }),
              numField({ label: ctx.tr("field.compactOpacity"), value: resp.compactOpacity, min: 0, max: 1, step: 0.05, optional: true, onChange: (v) => updateResp({ compactOpacity: v }) }),
              numField({ label: ctx.tr("field.scaleBelowWidth"), value: resp.scaleBelowWidth, min: 0, max: 4000, step: 10, optional: true, onChange: (v) => updateResp({ scaleBelowWidth: v }) }),
              numField({ label: ctx.tr("field.compactScale"), value: resp.compactScale, min: 0.1, max: 4, step: 0.05, optional: true, onChange: (v) => updateResp({ compactScale: v }) }),
            ),
            el(
              "div",
              { className: "workspace-bar__group" },
              boolField({ label: ctx.tr("field.disableOnReducedMotion"), checked: Boolean(resp.disableOnReducedMotion), onChange: (v) => updateResp({ disableOnReducedMotion: v }) }),
              boolField({ label: ctx.tr("field.hideOnHighContrast"), checked: Boolean(resp.hideOnHighContrast), onChange: (v) => updateResp({ hideOnHighContrast: v }) }),
            ),
          ),
        ),
      );
    }
  } else if (surface.mode === "customSvg") {
    /* ---------------------------------------------------------------------- */
    /* Mode D: Custom SVG Editor                                              */
    /* ---------------------------------------------------------------------- */

    const svgArea = el("textarea", {
      className: "textarea textarea--mono",
      attrs: { rows: "12" },
    });
    svgArea.value = surface.customSvg ?? "";
    const statusLine = el("div", { className: "muted tabular" });

    const updateValidation = (code: string): void => {
      if (!code.trim()) {
        statusLine.textContent = "Empty SVG";
        statusLine.style.color = "";
        return;
      }
      const check = validateSvgXml(code);
      statusLine.textContent = check.ok
        ? `Valid · ${formatBytes(check.byteLength)} / 512 KiB`
        : `Invalid: ${check.errors.join("; ")}`;
      statusLine.style.color = check.ok ? "var(--status-success-fg)" : "var(--status-danger-fg)";
    };
    updateValidation(svgArea.value);

    svgArea.addEventListener("input", () => {
      updateValidation(svgArea.value);
      mutateSurface((s) => {
        s.customSvg = svgArea.value;
      }, false);
    });

    const starterBtn = el("button", {
      className: "btn btn--ghost btn--xs",
      text: ctx.tr("wallpapers.customSvgStarter"),
      attrs: { type: "button" },
    });
    starterBtn.addEventListener("click", () => {
      const starter = `<svg xmlns="http://www.w3.org/2000/svg">\n  <defs>\n    <radialGradient id="g" cx="85%" cy="15%" r="55%">\n      <stop offset="0%" stop-color="${recipe.seeds.primary}" stop-opacity="0.22"/>\n      <stop offset="100%" stop-color="${recipe.seeds.primary}" stop-opacity="0"/>\n    </radialGradient>\n  </defs>\n  <rect width="100%" height="100%" fill="url(#g)"/>\n</svg>`;
      svgArea.value = starter;
      updateValidation(starter);
      mutateSurface((s) => {
        s.customSvg = starter;
      }, false);
    });

    inspectorPane.appendChild(
      el(
        "div",
        { className: "inspector-block stack" },
        el(
          "div",
          { className: "inspector-block__head" },
          el("h3", { className: "inspector-block__title", text: ctx.tr("wallpapers.customSvgLabel") }),
          starterBtn,
        ),
        statusLine,
        svgArea,
      ),
    );
  } else {
    /* ---------------------------------------------------------------------- */
    /* Mode E: Upload Image (customAsset)                                     */
    /* ---------------------------------------------------------------------- */

    const fileInput = el("input", {
      attrs: {
        type: "file",
        accept: ".svg,.png,.webp,.jpg,.jpeg,image/svg+xml,image/png,image/webp,image/jpeg",
        hidden: "true",
      },
    });

    const handleFileUpload = (file: File): void => {
      const extRaw = file.name.split(".").pop()?.toLowerCase() ?? "";
      const extMap: Record<string, { ext: CustomAssetRef["ext"]; mime: CustomAssetRef["mime"] }> = {
        svg: { ext: "svg", mime: "image/svg+xml" },
        png: { ext: "png", mime: "image/png" },
        webp: { ext: "webp", mime: "image/webp" },
        jpg: { ext: "jpg", mime: "image/jpeg" },
        jpeg: { ext: "jpg", mime: "image/jpeg" },
      };
      const meta = extMap[extRaw];
      if (!meta) {
        ctx.notify(`Unsupported file extension ".${extRaw}"`, "error");
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        const result = typeof reader.result === "string" ? reader.result : "";
        const base64 = result.includes(",") ? result.split(",")[1] : result;
        void ctx
          .uploadAsset({
            surface: activeSurface,
            filename: file.name,
            mime: meta.mime,
            ext: meta.ext,
            dataBase64: base64,
          })
          .then((assetRef) => {
            if (assetRef) {
              mutateSurface((s) => {
                s.mode = "customAsset";
                s.customAsset = assetRef;
              }, true);
            }
          });
      };
      reader.readAsDataURL(file);
    };

    fileInput.addEventListener("change", () => {
      const file = fileInput.files?.[0];
      if (file) handleFileUpload(file);
    });

    const dropzone = el(
      "div",
      { className: "dropzone", attrs: { role: "button", tabindex: "0" } },
      icon("upload", 18),
      el("div", { className: "dropzone__title", text: ctx.tr("wallpapers.customAssetDrop") }),
      el("div", { className: "dropzone__sub tabular", text: ctx.tr("wallpapers.customAssetLimits") }),
    );
    dropzone.addEventListener("click", () => fileInput.click());
    dropzone.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        fileInput.click();
      }
    });
    dropzone.addEventListener("dragover", (e) => {
      e.preventDefault();
      dropzone.classList.add("dropzone--over");
    });
    dropzone.addEventListener("dragleave", () => {
      dropzone.classList.remove("dropzone--over");
    });
    dropzone.addEventListener("drop", (e) => {
      e.preventDefault();
      dropzone.classList.remove("dropzone--over");
      const file = e.dataTransfer?.files?.[0];
      if (file) handleFileUpload(file);
    });

    const uploadBlock = el(
      "div",
      { className: "inspector-block stack" },
      el("div", { className: "inspector-block__head" }, el("h3", { className: "inspector-block__title", text: ctx.tr("wallpapers.customAssetLabel") })),
      dropzone,
      fileInput,
      el("div", { className: "muted", text: ctx.tr("wallpapers.customAssetHint") }),
    );

    if (surface.customAsset) {
      const thumb = el("img", { className: "asset-file-row__thumb", attrs: { alt: "" } });
      void ctx
        .getAssetPreview({
          customAsset: { assetId: surface.customAsset.assetId, ext: surface.customAsset.ext },
        })
        .then((url) => {
          if (!disposed && url) thumb.src = url;
        });

      const replaceBtn = el("button", {
        className: "btn btn--ghost btn--xs",
        text: ctx.tr("wallpapers.replace"),
        attrs: { type: "button" },
      });
      replaceBtn.addEventListener("click", () => fileInput.click());

      const rmAssetBtn = el(
        "button",
        {
          className: "btn btn--danger btn--icon-xs",
          attrs: { type: "button", title: ctx.tr("app.remove"), "aria-label": ctx.tr("app.remove") },
        },
        icon("trash", 13),
      );
      rmAssetBtn.addEventListener("click", () => {
        mutateSurface((s) => {
          delete s.customAsset;
        }, true);
      });

      uploadBlock.appendChild(
        el(
          "div",
          { className: "asset-file-row" },
          thumb,
          el(
            "div",
            { className: "asset-file-row__info" },
            el("div", {
              className: "asset-file-row__name",
              text: surface.customAsset.originalName ?? surface.customAsset.assetId,
            }),
            el("div", {
              className: "asset-file-row__meta tabular",
              text: `${surface.customAsset.mime} · ${formatBytes(surface.customAsset.byteLength)}`,
            }),
          ),
          replaceBtn,
          rmAssetBtn,
        ),
      );
    }

    inspectorPane.appendChild(uploadBlock);
  }

  // Assemble split layout: Stage Left (sticky on >=960px, top on narrow), Inspector Right
  const leftStageCol = el(
    "div",
    { className: "sticky-col" },
    stageCard,
    readabilityBannerSlot,
  );

  container.appendChild(
    el("div", { className: "workspace-split workspace-split--wallpapers" }, leftStageCol, inspectorPane),
  );

  refreshReadabilityBanner();
  requestAnimationFrame(() => {
    if (!disposed) refreshStageMedia(true);
  });
}

/* -------------------------------------------------------------------------- */
/* Type-Specific & Sub-Element Inspector for ALL 16 Layer Types               */
/* -------------------------------------------------------------------------- */

function buildSpecificLayerInspector(
  layer: LayerSpec,
  ctx: StudioContext,
  mutate: <T extends LayerSpec>(fn: (l: T) => void, rerender?: boolean) => void,
): HTMLElement {
  const section = el(
    "div",
    { className: "inspector-block stack" },
    el("div", { className: "inspector-block__head" }, el("h3", { className: "inspector-block__title", text: ctx.tr("wallpapers.section.specific") })),
  );

  switch (layer.type) {
    case "auroraMesh": {
      const l = layer as AuroraMeshLayer;
      section.append(
        el(
          "div",
          { className: "grid-compact" },
          rangeField({ label: "Softness", value: l.softness ?? 0.8, min: 0, max: 1, step: 0.05, decimals: 2, onChange: (v) => mutate<AuroraMeshLayer>((d) => { d.softness = v; }) }),
          boolField({ label: "Pastel Mode", checked: Boolean(l.pastelMode), onChange: (v) => mutate<AuroraMeshLayer>((d) => { d.pastelMode = v; }) }),
        ),
      );
      const list = el("div", { className: "subitem-list" });
      l.blobs.forEach((blob, idx) => {
        const rm = el("button", { className: "btn btn--danger btn--xs", text: ctx.tr("app.remove"), attrs: { type: "button" } });
        rm.addEventListener("click", () => mutate<AuroraMeshLayer>((d) => { d.blobs.splice(idx, 1); }, true));
        list.appendChild(
          el(
            "div",
            { className: "subitem-row" },
            el("div", { className: "subitem-row__head" }, el("span", { text: `Blob #${idx + 1} (${blob.id})` }), rm),
            el(
              "div",
              { className: "grid-compact" },
              colorField({ label: "Color", value: blob.color, onChange: (v) => mutate<AuroraMeshLayer>((d) => { d.blobs[idx].color = v; }) }),
              rangeField({ label: "Opacity", value: blob.opacity, min: 0, max: 1, step: 0.02, decimals: 2, onChange: (v) => mutate<AuroraMeshLayer>((d) => { d.blobs[idx].opacity = v; }) }),
              numField({ label: "CX (%)", value: blob.cx, min: -100, max: 200, onChange: (v) => { if (v !== undefined) mutate<AuroraMeshLayer>((d) => { d.blobs[idx].cx = v; }); } }),
              numField({ label: "CY (%)", value: blob.cy, min: -100, max: 200, onChange: (v) => { if (v !== undefined) mutate<AuroraMeshLayer>((d) => { d.blobs[idx].cy = v; }); } }),
              numField({ label: "RX (%)", value: blob.rx, min: 2, max: 200, onChange: (v) => { if (v !== undefined) mutate<AuroraMeshLayer>((d) => { d.blobs[idx].rx = v; }); } }),
              numField({ label: "RY (%)", value: blob.ry, min: 2, max: 200, onChange: (v) => { if (v !== undefined) mutate<AuroraMeshLayer>((d) => { d.blobs[idx].ry = v; }); } }),
              numField({ label: "Drift X", value: blob.driftX ?? 0, min: -100, max: 100, onChange: (v) => mutate<AuroraMeshLayer>((d) => { d.blobs[idx].driftX = v; }) }),
              numField({ label: "Drift Y", value: blob.driftY ?? 0, min: -100, max: 100, onChange: (v) => mutate<AuroraMeshLayer>((d) => { d.blobs[idx].driftY = v; }) }),
              numField({ label: "Duration (s)", value: blob.durationSec ?? 28, min: 2, max: 300, onChange: (v) => mutate<AuroraMeshLayer>((d) => { d.blobs[idx].durationSec = v; }) }),
              numField({ label: "Phase (s)", value: blob.phaseSec ?? 0, min: 0, max: 300, onChange: (v) => mutate<AuroraMeshLayer>((d) => { d.blobs[idx].phaseSec = v; }) }),
            ),
          ),
        );
      });
      const addBlobBtn = el("button", { className: "btn btn--xs", text: "+ Add Blob", attrs: { type: "button" } });
      addBlobBtn.addEventListener("click", () => {
        mutate<AuroraMeshLayer>((d) => {
          d.blobs.push({
            id: `blob-${Date.now() % 10000}`,
            cx: 50,
            cy: 50,
            rx: 35,
            ry: 28,
            color: d.colors[0] ?? "#6c8cff",
            opacity: 0.14,
            driftX: 3,
            driftY: 3,
            durationSec: 28,
            phaseSec: 0,
          });
        }, true);
      });
      section.append(
        el("div", { className: "inspector-block__head" }, el("span", { className: "field__label", text: "Blobs" }), addBlobBtn),
        list,
      );
      break;
    }

    case "dotGrid": {
      const l = layer as DotGridLayer;
      section.append(
        el(
          "div",
          { className: "grid-compact" },
          numField({ label: "Spacing (px)", value: l.spacingPx, min: 6, max: 200, step: 1, onChange: (v) => { if (v !== undefined) mutate<DotGridLayer>((d) => { d.spacingPx = v; }); } }),
          numField({ label: "Dot Radius", value: l.dotRadius, min: 0.3, max: 20, step: 0.1, onChange: (v) => { if (v !== undefined) mutate<DotGridLayer>((d) => { d.dotRadius = v; }); } }),
          selectField({ label: "Mask", value: l.mask, options: ["focus", "margins", "full", "radialTop", "corners"] as const, onChange: (v) => mutate<DotGridLayer>((d) => { d.mask = v; }) }),
          boolField({ label: "Light Wave Enabled", checked: l.waveEnabled, onChange: (v) => mutate<DotGridLayer>((d) => { d.waveEnabled = v; }) }),
          colorField({ label: "Wave Color", value: l.waveColor ?? l.colors[1] ?? "#a5b4fc", onChange: (v) => mutate<DotGridLayer>((d) => { d.waveColor = v; }) }),
          numField({ label: "Wave Duration (s)", value: l.waveDurationSec ?? 14, min: 1, max: 120, onChange: (v) => mutate<DotGridLayer>((d) => { d.waveDurationSec = v; }) }),
          selectField({ label: "Wave Direction", value: l.waveDirection ?? "diagonal", options: ["horizontal", "vertical", "diagonal", "radial"] as const, onChange: (v) => mutate<DotGridLayer>((d) => { d.waveDirection = v; }) }),
          numField({ label: "Wave Band (%)", value: l.waveBandWidth ?? 24, min: 4, max: 100, onChange: (v) => mutate<DotGridLayer>((d) => { d.waveBandWidth = v; }) }),
        ),
      );
      break;
    }

    case "orbitalAstrolabe": {
      const l = layer as OrbitalAstrolabeLayer;
      section.append(
        el(
          "div",
          { className: "grid-compact" },
          numField({ label: "Constellation Pts", value: l.constellationPoints ?? 0, min: 0, max: 500, step: 1, onChange: (v) => mutate<OrbitalAstrolabeLayer>((d) => { d.constellationPoints = v; }) }),
          boolField({ label: "Show Ticks", checked: Boolean(l.showTicks), onChange: (v) => mutate<OrbitalAstrolabeLayer>((d) => { d.showTicks = v; }) }),
          boolField({ label: "Center Marker", checked: Boolean(l.centerMarker), onChange: (v) => mutate<OrbitalAstrolabeLayer>((d) => { d.centerMarker = v; }) }),
        ),
      );
      const orbitList = el("div", { className: "subitem-list" });
      l.orbits.forEach((orb, idx) => {
        const rm = el("button", { className: "btn btn--danger btn--xs", text: ctx.tr("app.remove"), attrs: { type: "button" } });
        rm.addEventListener("click", () => mutate<OrbitalAstrolabeLayer>((d) => { d.orbits.splice(idx, 1); }, true));
        orbitList.appendChild(
          el(
            "div",
            { className: "subitem-row" },
            el("div", { className: "subitem-row__head" }, el("span", { text: `Orbit #${idx}` }), rm),
            el(
              "div",
              { className: "grid-compact" },
              numField({ label: "Radius", value: orb.radius, min: 10, max: 2000, onChange: (v) => { if (v !== undefined) mutate<OrbitalAstrolabeLayer>((d) => { d.orbits[idx].radius = v; }); } }),
              numField({ label: "Stroke", value: orb.strokeWidth, min: 0.2, max: 20, step: 0.2, onChange: (v) => { if (v !== undefined) mutate<OrbitalAstrolabeLayer>((d) => { d.orbits[idx].strokeWidth = v; }); } }),
              textField({ label: "Dash Array", value: orb.dashArray, mono: true, onChange: (v) => mutate<OrbitalAstrolabeLayer>((d) => { d.orbits[idx].dashArray = v || undefined; }) }),
              colorField({ label: "Color", value: orb.color ?? l.colors[0], onChange: (v) => mutate<OrbitalAstrolabeLayer>((d) => { d.orbits[idx].color = v; }) }),
              rangeField({ label: "Opacity", value: orb.opacity ?? 0.4, min: 0, max: 1, step: 0.05, decimals: 2, onChange: (v) => mutate<OrbitalAstrolabeLayer>((d) => { d.orbits[idx].opacity = v; }) }),
              numField({ label: "Tilt (deg)", value: orb.tiltDeg ?? 0, min: -90, max: 90, onChange: (v) => mutate<OrbitalAstrolabeLayer>((d) => { d.orbits[idx].tiltDeg = v; }) }),
            ),
          ),
        );
      });
      const addOrbitBtn = el("button", { className: "btn btn--xs", text: "+ Add Orbit", attrs: { type: "button" } });
      addOrbitBtn.addEventListener("click", () => mutate<OrbitalAstrolabeLayer>((d) => {
        d.orbits.push({ id: `orb-${Date.now() % 10000}`, radius: 140, strokeWidth: 1, dashArray: "3 6", color: d.colors[0], opacity: 0.4, tiltDeg: 0 });
      }, true));

      const satList = el("div", { className: "subitem-list" });
      l.satellites.forEach((sat, idx) => {
        const rm = el("button", { className: "btn btn--danger btn--xs", text: ctx.tr("app.remove"), attrs: { type: "button" } });
        rm.addEventListener("click", () => mutate<OrbitalAstrolabeLayer>((d) => { d.satellites.splice(idx, 1); }, true));
        satList.appendChild(
          el(
            "div",
            { className: "subitem-row" },
            el("div", { className: "subitem-row__head" }, el("span", { text: `Satellite #${idx + 1}` }), rm),
            el(
              "div",
              { className: "grid-compact" },
              numField({ label: "Orbit Index", value: sat.orbitIndex, min: 0, max: Math.max(0, l.orbits.length - 1), step: 1, onChange: (v) => { if (v !== undefined) mutate<OrbitalAstrolabeLayer>((d) => { d.satellites[idx].orbitIndex = v; }); } }),
              numField({ label: "Radius", value: sat.radius, min: 1, max: 40, step: 0.5, onChange: (v) => { if (v !== undefined) mutate<OrbitalAstrolabeLayer>((d) => { d.satellites[idx].radius = v; }); } }),
              numField({ label: "Angle (deg)", value: sat.angleDeg, min: -360, max: 360, onChange: (v) => { if (v !== undefined) mutate<OrbitalAstrolabeLayer>((d) => { d.satellites[idx].angleDeg = v; }); } }),
              colorField({ label: "Color", value: sat.color ?? l.colors[1], onChange: (v) => mutate<OrbitalAstrolabeLayer>((d) => { d.satellites[idx].color = v; }) }),
              numField({ label: "Duration (s)", value: sat.durationSec ?? 30, min: 2, max: 300, onChange: (v) => mutate<OrbitalAstrolabeLayer>((d) => { d.satellites[idx].durationSec = v; }) }),
              boolField({ label: "Reverse", checked: Boolean(sat.reverse), onChange: (v) => mutate<OrbitalAstrolabeLayer>((d) => { d.satellites[idx].reverse = v; }) }),
            ),
          ),
        );
      });
      const addSatBtn = el("button", { className: "btn btn--xs", text: "+ Add Satellite", attrs: { type: "button" } });
      addSatBtn.addEventListener("click", () => mutate<OrbitalAstrolabeLayer>((d) => {
        d.satellites.push({ id: `sat-${Date.now() % 10000}`, orbitIndex: 0, radius: 3, angleDeg: 45, color: d.colors[1], durationSec: 26, reverse: false });
      }, true));

      section.append(
        el("div", { className: "inspector-block__head" }, el("span", { className: "field__label", text: "Orbits" }), addOrbitBtn),
        orbitList,
        el("div", { className: "inspector-block__head" }, el("span", { className: "field__label", text: "Satellites" }), addSatBtn),
        satList,
      );
      break;
    }

    case "celestialBody": {
      const l = layer as CelestialBodyLayer;
      section.append(
        el(
          "div",
          { className: "grid-compact" },
          selectField({ label: "Kind", value: l.kind, options: ["planet", "moon", "sun", "eclipse", "horizonGlow"] as const, onChange: (v) => mutate<CelestialBodyLayer>((d) => { d.kind = v; }) }),
          numField({ label: "Radius", value: l.radius, min: 6, max: 1000, onChange: (v) => { if (v !== undefined) mutate<CelestialBodyLayer>((d) => { d.radius = v; }); } }),
          colorField({ label: "Atmosphere", value: l.atmosphereColor ?? l.colors[0], onChange: (v) => mutate<CelestialBodyLayer>((d) => { d.atmosphereColor = v; }) }),
          numField({ label: "Atm Spread", value: l.atmosphereSpread ?? 30, min: 0, max: 200, onChange: (v) => mutate<CelestialBodyLayer>((d) => { d.atmosphereSpread = v; }) }),
          numField({ label: "Shadow Angle", value: l.shadowAngleDeg ?? 35, min: -360, max: 360, onChange: (v) => mutate<CelestialBodyLayer>((d) => { d.shadowAngleDeg = v; }) }),
          boolField({ label: "Has Ring", checked: Boolean(l.hasRing), onChange: (v) => mutate<CelestialBodyLayer>((d) => { d.hasRing = v; }) }),
          colorField({ label: "Ring Color", value: l.ringColor ?? l.colors[1], onChange: (v) => mutate<CelestialBodyLayer>((d) => { d.ringColor = v; }) }),
          numField({ label: "Ring Tilt", value: l.ringTiltDeg ?? -15, min: -90, max: 90, onChange: (v) => mutate<CelestialBodyLayer>((d) => { d.ringTiltDeg = v; }) }),
          numField({ label: "Float Amp", value: l.floatAmplitude ?? 6, min: 0, max: 100, onChange: (v) => mutate<CelestialBodyLayer>((d) => { d.floatAmplitude = v; }) }),
          numField({ label: "Float Dur (s)", value: l.floatDurationSec ?? 24, min: 2, max: 300, onChange: (v) => mutate<CelestialBodyLayer>((d) => { d.floatDurationSec = v; }) }),
        ),
      );
      break;
    }

    case "scenicLandscape": {
      const l = layer as ScenicLandscapeLayer;
      section.append(
        el(
          "div",
          { className: "grid-compact" },
          selectField({ label: "Scene Kind", value: l.sceneKind, options: ["mountains", "cityscape", "forest", "coastal", "custom"] as const, onChange: (v) => mutate<ScenicLandscapeLayer>((d) => { d.sceneKind = v; }) }),
          numField({ label: "Horizon Y (%)", value: l.horizonY, min: 0, max: 100, onChange: (v) => { if (v !== undefined) mutate<ScenicLandscapeLayer>((d) => { d.horizonY = v; }); } }),
        ),
      );

      const silList = el("div", { className: "subitem-list" });
      l.silhouettes.forEach((sil, idx) => {
        const rm = el("button", { className: "btn btn--danger btn--xs", text: ctx.tr("app.remove"), attrs: { type: "button" } });
        rm.addEventListener("click", () => mutate<ScenicLandscapeLayer>((d) => { d.silhouettes.splice(idx, 1); }, true));
        silList.appendChild(
          el(
            "div",
            { className: "subitem-row" },
            el("div", { className: "subitem-row__head" }, el("span", { text: `Silhouette #${idx + 1} (${sil.kind})` }), rm),
            el(
              "div",
              { className: "grid-compact" },
              selectField({ label: "Kind", value: sil.kind, options: ["ridge", "peaks", "trees", "buildings", "hills"] as const, onChange: (v) => mutate<ScenicLandscapeLayer>((d) => { d.silhouettes[idx].kind = v; }) }),
              colorField({ label: "Color", value: sil.color, onChange: (v) => mutate<ScenicLandscapeLayer>((d) => { d.silhouettes[idx].color = v; }) }),
              numField({ label: "Y Offset", value: sil.yOffset, min: -100, max: 100, onChange: (v) => { if (v !== undefined) mutate<ScenicLandscapeLayer>((d) => { d.silhouettes[idx].yOffset = v; }); } }),
              numField({ label: "Height", value: sil.height, min: 1, max: 100, onChange: (v) => { if (v !== undefined) mutate<ScenicLandscapeLayer>((d) => { d.silhouettes[idx].height = v; }); } }),
              rangeField({ label: "Opacity", value: sil.opacity, min: 0, max: 1, step: 0.05, decimals: 2, onChange: (v) => mutate<ScenicLandscapeLayer>((d) => { d.silhouettes[idx].opacity = v; }) }),
              numField({ label: "Seed", value: sil.seed, step: 1, onChange: (v) => { if (v !== undefined) mutate<ScenicLandscapeLayer>((d) => { d.silhouettes[idx].seed = Math.round(v); }); } }),
              numField({ label: "Density", value: sil.density ?? 12, min: 1, max: 100, onChange: (v) => mutate<ScenicLandscapeLayer>((d) => { d.silhouettes[idx].density = v; }) }),
              numField({ label: "Drift Speed", value: sil.driftSpeed ?? 0, min: 0, max: 10, step: 0.2, onChange: (v) => mutate<ScenicLandscapeLayer>((d) => { d.silhouettes[idx].driftSpeed = v; }) }),
            ),
          ),
        );
      });
      const addSilBtn = el("button", { className: "btn btn--xs", text: "+ Add Silhouette", attrs: { type: "button" } });
      addSilBtn.addEventListener("click", () => mutate<ScenicLandscapeLayer>((d) => {
        d.silhouettes.push({ id: `sil-${Date.now() % 10000}`, kind: "ridge", yOffset: 4, height: 20, color: d.colors[0] ?? "#1b2236", opacity: 0.8, seed: 17, density: 12 });
      }, true));

      const water = l.water ?? { enabled: false, y: 78, color: l.colors[0] ?? "#4c6ef5", reflectionOpacity: 0.2, shimmerSpeed: 1, rippleCount: 6 };
      const updateWater = (patch: Partial<NonNullable<ScenicLandscapeLayer["water"]>>): void => {
        mutate<ScenicLandscapeLayer>((d) => {
          d.water = { ...water, ...(d.water ?? {}), ...patch };
        });
      };
      const waterRow = el(
        "div",
        { className: "subitem-row" },
        el("div", { className: "subitem-row__head" }, el("span", { text: "Water Reflection" }), boolField({ label: "Enabled", checked: water.enabled, onChange: (v) => updateWater({ enabled: v }) })),
        el(
          "div",
          { className: "grid-compact" },
          numField({ label: "Y (%)", value: water.y, min: 0, max: 100, onChange: (v) => { if (v !== undefined) updateWater({ y: v }); } }),
          colorField({ label: "Color", value: water.color, onChange: (v) => updateWater({ color: v }) }),
          rangeField({ label: "Reflection", value: water.reflectionOpacity, min: 0, max: 1, step: 0.05, decimals: 2, onChange: (v) => updateWater({ reflectionOpacity: v }) }),
          numField({ label: "Shimmer", value: water.shimmerSpeed, min: 0, max: 10, step: 0.2, onChange: (v) => { if (v !== undefined) updateWater({ shimmerSpeed: v }); } }),
          numField({ label: "Ripples", value: water.rippleCount ?? 6, min: 0, max: 40, step: 1, onChange: (v) => updateWater({ rippleCount: v !== undefined ? Math.round(v) : undefined }) }),
        ),
      );

      const clouds = l.clouds ?? [];
      const cloudList = el("div", { className: "subitem-list" });
      clouds.forEach((cl, idx) => {
        const rm = el("button", { className: "btn btn--danger btn--xs", text: ctx.tr("app.remove"), attrs: { type: "button" } });
        rm.addEventListener("click", () => mutate<ScenicLandscapeLayer>((d) => { d.clouds?.splice(idx, 1); }, true));
        cloudList.appendChild(
          el(
            "div",
            { className: "subitem-row" },
            el("div", { className: "subitem-row__head" }, el("span", { text: `Cloud #${idx + 1}` }), rm),
            el(
              "div",
              { className: "grid-compact" },
              numField({ label: "X (%)", value: cl.x, min: -50, max: 150, onChange: (v) => { if (v !== undefined) mutate<ScenicLandscapeLayer>((d) => { if (d.clouds) d.clouds[idx].x = v; }); } }),
              numField({ label: "Y (%)", value: cl.y, min: 0, max: 100, onChange: (v) => { if (v !== undefined) mutate<ScenicLandscapeLayer>((d) => { if (d.clouds) d.clouds[idx].y = v; }); } }),
              numField({ label: "Width", value: cl.width, min: 2, max: 120, onChange: (v) => { if (v !== undefined) mutate<ScenicLandscapeLayer>((d) => { if (d.clouds) d.clouds[idx].width = v; }); } }),
              numField({ label: "Height", value: cl.height, min: 1, max: 60, onChange: (v) => { if (v !== undefined) mutate<ScenicLandscapeLayer>((d) => { if (d.clouds) d.clouds[idx].height = v; }); } }),
              colorField({ label: "Color", value: cl.color, onChange: (v) => mutate<ScenicLandscapeLayer>((d) => { if (d.clouds) d.clouds[idx].color = v; }) }),
              rangeField({ label: "Opacity", value: cl.opacity, min: 0, max: 1, step: 0.02, decimals: 2, onChange: (v) => mutate<ScenicLandscapeLayer>((d) => { if (d.clouds) d.clouds[idx].opacity = v; }) }),
              numField({ label: "Drift (s)", value: cl.driftDurationSec, min: 5, max: 600, onChange: (v) => { if (v !== undefined) mutate<ScenicLandscapeLayer>((d) => { if (d.clouds) d.clouds[idx].driftDurationSec = v; }); } }),
            ),
          ),
        );
      });
      const addCloudBtn = el("button", { className: "btn btn--xs", text: "+ Add Cloud", attrs: { type: "button" } });
      addCloudBtn.addEventListener("click", () => mutate<ScenicLandscapeLayer>((d) => {
        d.clouds = [...(d.clouds ?? []), { id: `cl-${Date.now() % 10000}`, x: 25, y: 24, width: 22, height: 6, color: d.colors[1] ?? "#a5b4fc", opacity: 0.14, driftDurationSec: 60 }];
      }, true));

      const lights = l.lights ?? [];
      const lightList = el("div", { className: "subitem-list" });
      lights.forEach((lt, idx) => {
        const rm = el("button", { className: "btn btn--danger btn--xs", text: ctx.tr("app.remove"), attrs: { type: "button" } });
        rm.addEventListener("click", () => mutate<ScenicLandscapeLayer>((d) => { d.lights?.splice(idx, 1); }, true));
        lightList.appendChild(
          el(
            "div",
            { className: "subitem-row" },
            el("div", { className: "subitem-row__head" }, el("span", { text: `Light #${idx + 1}` }), rm),
            el(
              "div",
              { className: "grid-compact" },
              numField({ label: "X (%)", value: lt.x, min: 0, max: 100, onChange: (v) => { if (v !== undefined) mutate<ScenicLandscapeLayer>((d) => { if (d.lights) d.lights[idx].x = v; }); } }),
              numField({ label: "Y (%)", value: lt.y, min: 0, max: 100, onChange: (v) => { if (v !== undefined) mutate<ScenicLandscapeLayer>((d) => { if (d.lights) d.lights[idx].y = v; }); } }),
              numField({ label: "Size", value: lt.size, min: 0.5, max: 30, step: 0.5, onChange: (v) => { if (v !== undefined) mutate<ScenicLandscapeLayer>((d) => { if (d.lights) d.lights[idx].size = v; }); } }),
              colorField({ label: "Color", value: lt.color, onChange: (v) => mutate<ScenicLandscapeLayer>((d) => { if (d.lights) d.lights[idx].color = v; }) }),
              boolField({ label: "Flicker", checked: Boolean(lt.flicker), onChange: (v) => mutate<ScenicLandscapeLayer>((d) => { if (d.lights) d.lights[idx].flicker = v; }) }),
            ),
          ),
        );
      });
      const addLightBtn = el("button", { className: "btn btn--xs", text: "+ Add Light", attrs: { type: "button" } });
      addLightBtn.addEventListener("click", () => mutate<ScenicLandscapeLayer>((d) => {
        d.lights = [...(d.lights ?? []), { id: `lt-${Date.now() % 10000}`, x: 50, y: 74, size: 2.5, color: "#fbbf24", flicker: true }];
      }, true));

      section.append(
        el("div", { className: "inspector-block__head" }, el("span", { className: "field__label", text: "Silhouettes" }), addSilBtn),
        silList,
        waterRow,
        el("div", { className: "inspector-block__head" }, el("span", { className: "field__label", text: "Clouds / Fog" }), addCloudBtn),
        cloudList,
        el("div", { className: "inspector-block__head" }, el("span", { className: "field__label", text: "Lights / Windows" }), addLightBtn),
        lightList,
      );
      break;
    }

    case "pixelArtScene": {
      const l = layer as PixelArtSceneLayer;
      section.append(
        el(
          "div",
          { className: "grid-compact" },
          numField({ label: "Grid Width", value: l.gridWidth, min: 8, max: 512, step: 1, onChange: (v) => { if (v !== undefined) mutate<PixelArtSceneLayer>((d) => { d.gridWidth = Math.round(v); }); } }),
          numField({ label: "Grid Height", value: l.gridHeight, min: 8, max: 512, step: 1, onChange: (v) => { if (v !== undefined) mutate<PixelArtSceneLayer>((d) => { d.gridHeight = Math.round(v); }); } }),
          numField({ label: "Pixel Size", value: l.pixelSize ?? 4, min: 1, max: 32, step: 1, onChange: (v) => mutate<PixelArtSceneLayer>((d) => { d.pixelSize = v; }) }),
          boolField({ label: "Twinkle Stars", checked: Boolean(l.twinkleStars), onChange: (v) => mutate<PixelArtSceneLayer>((d) => { d.twinkleStars = v; }) }),
        ),
        colorArrayEditor({ label: "Pixel Palette", colors: l.palette, addLabel: "Color", onChange: (next) => mutate<PixelArtSceneLayer>((d) => { d.palette = next; }, true) }),
        colorArrayEditor({ label: "Sky Gradient", colors: l.skyGradient ?? [], addLabel: "Stop", onChange: (next) => mutate<PixelArtSceneLayer>((d) => { d.skyGradient = next; }, true) }),
      );
      const blockKinds: readonly PixelBlock["kind"][] = ["building", "mountain", "tree", "cloud", "star", "window", "moon", "water", "rect"];
      const blockList = el("div", { className: "subitem-list" });
      l.blocks.forEach((blk, idx) => {
        const rm = el("button", { className: "btn btn--danger btn--xs", text: ctx.tr("app.remove"), attrs: { type: "button" } });
        rm.addEventListener("click", () => mutate<PixelArtSceneLayer>((d) => { d.blocks.splice(idx, 1); }, true));
        blockList.appendChild(
          el(
            "div",
            { className: "subitem-row" },
            el("div", { className: "subitem-row__head" }, el("span", { text: `Block #${idx + 1} (${blk.kind})` }), rm),
            el(
              "div",
              { className: "grid-compact" },
              selectField({ label: "Kind", value: blk.kind, options: blockKinds, onChange: (v) => mutate<PixelArtSceneLayer>((d) => { d.blocks[idx].kind = v; }) }),
              colorField({ label: "Color", value: blk.color, onChange: (v) => mutate<PixelArtSceneLayer>((d) => { d.blocks[idx].color = v; }) }),
              numField({ label: "X", value: blk.x, step: 1, onChange: (v) => { if (v !== undefined) mutate<PixelArtSceneLayer>((d) => { d.blocks[idx].x = v; }); } }),
              numField({ label: "Y", value: blk.y, step: 1, onChange: (v) => { if (v !== undefined) mutate<PixelArtSceneLayer>((d) => { d.blocks[idx].y = v; }); } }),
              numField({ label: "Width", value: blk.width, min: 1, step: 1, onChange: (v) => { if (v !== undefined) mutate<PixelArtSceneLayer>((d) => { d.blocks[idx].width = v; }); } }),
              numField({ label: "Height", value: blk.height, min: 1, step: 1, onChange: (v) => { if (v !== undefined) mutate<PixelArtSceneLayer>((d) => { d.blocks[idx].height = v; }); } }),
              numField({ label: "Drift X", value: blk.driftX ?? 0, step: 1, onChange: (v) => mutate<PixelArtSceneLayer>((d) => { d.blocks[idx].driftX = v; }) }),
              boolField({ label: "Blink", checked: Boolean(blk.blink), onChange: (v) => mutate<PixelArtSceneLayer>((d) => { d.blocks[idx].blink = v; }) }),
            ),
          ),
        );
      });
      const addBlkBtn = el("button", { className: "btn btn--xs", text: "+ Add Pixel Block", attrs: { type: "button" } });
      addBlkBtn.addEventListener("click", () => mutate<PixelArtSceneLayer>((d) => {
        d.blocks.push({ id: `px-${Date.now() % 10000}`, kind: "rect", x: 10, y: 10, width: 4, height: 4, color: d.palette[2] ?? "#6c8cff", blink: false });
      }, true));
      section.append(
        el("div", { className: "inspector-block__head" }, el("span", { className: "field__label", text: "Pixel Elements" }), addBlkBtn),
        blockList,
      );
      break;
    }

    case "silkRibbons": {
      const l = layer as SilkRibbonsLayer;
      section.append(
        el(
          "div",
          { className: "grid-compact" },
          selectField({ label: "Region", value: l.region ?? "full", options: ["full", "top", "bottom", "edges"] as const, onChange: (v) => mutate<SilkRibbonsLayer>((d) => { d.region = v; }) }),
          boolField({ label: "Photons", checked: Boolean(l.photonsEnabled), onChange: (v) => mutate<SilkRibbonsLayer>((d) => { d.photonsEnabled = v; }) }),
          colorField({ label: "Photon Color", value: l.photonColor ?? l.colors[1], onChange: (v) => mutate<SilkRibbonsLayer>((d) => { d.photonColor = v; }) }),
          numField({ label: "Photon Dur (s)", value: l.photonDurationSec ?? 12, min: 1, max: 120, onChange: (v) => mutate<SilkRibbonsLayer>((d) => { d.photonDurationSec = v; }) }),
        ),
      );
      const list = el("div", { className: "subitem-list" });
      l.ribbons.forEach((rb, idx) => {
        const rm = el("button", { className: "btn btn--danger btn--xs", text: ctx.tr("app.remove"), attrs: { type: "button" } });
        rm.addEventListener("click", () => mutate<SilkRibbonsLayer>((d) => { d.ribbons.splice(idx, 1); }, true));
        list.appendChild(
          el(
            "div",
            { className: "subitem-row" },
            el("div", { className: "subitem-row__head" }, el("span", { text: `Ribbon #${idx + 1}` }), rm),
            el(
              "div",
              { className: "grid-compact" },
              colorField({ label: "Color", value: rb.color, onChange: (v) => mutate<SilkRibbonsLayer>((d) => { d.ribbons[idx].color = v; }) }),
              rangeField({ label: "Opacity", value: rb.opacity, min: 0, max: 1, step: 0.05, decimals: 2, onChange: (v) => mutate<SilkRibbonsLayer>((d) => { d.ribbons[idx].opacity = v; }) }),
              numField({ label: "Y Start", value: rb.yStart, min: -50, max: 150, onChange: (v) => { if (v !== undefined) mutate<SilkRibbonsLayer>((d) => { d.ribbons[idx].yStart = v; }); } }),
              numField({ label: "Y End", value: rb.yEnd, min: -50, max: 150, onChange: (v) => { if (v !== undefined) mutate<SilkRibbonsLayer>((d) => { d.ribbons[idx].yEnd = v; }); } }),
              numField({ label: "Amplitude", value: rb.amplitude, min: 0, max: 100, onChange: (v) => { if (v !== undefined) mutate<SilkRibbonsLayer>((d) => { d.ribbons[idx].amplitude = v; }); } }),
              numField({ label: "Frequency", value: rb.frequency, min: 0.2, max: 16, step: 0.2, onChange: (v) => { if (v !== undefined) mutate<SilkRibbonsLayer>((d) => { d.ribbons[idx].frequency = v; }); } }),
              numField({ label: "Stroke", value: rb.strokeWidth, min: 0.5, max: 40, step: 0.5, onChange: (v) => { if (v !== undefined) mutate<SilkRibbonsLayer>((d) => { d.ribbons[idx].strokeWidth = v; }); } }),
              numField({ label: "Duration (s)", value: rb.durationSec ?? 24, min: 2, max: 300, onChange: (v) => mutate<SilkRibbonsLayer>((d) => { d.ribbons[idx].durationSec = v; }) }),
              numField({ label: "Phase", value: rb.phaseOffset ?? 0, step: 0.5, onChange: (v) => mutate<SilkRibbonsLayer>((d) => { d.ribbons[idx].phaseOffset = v; }) }),
            ),
          ),
        );
      });
      const addRbBtn = el("button", { className: "btn btn--xs", text: "+ Add Ribbon", attrs: { type: "button" } });
      addRbBtn.addEventListener("click", () => mutate<SilkRibbonsLayer>((d) => {
        d.ribbons.push({ id: `rb-${Date.now() % 10000}`, yStart: 40, yEnd: 50, amplitude: 12, frequency: 2, strokeWidth: 2, color: d.colors[0] ?? "#6c8cff", opacity: 0.4, durationSec: 22, phaseOffset: 0 });
      }, true));
      section.append(
        el("div", { className: "inspector-block__head" }, el("span", { className: "field__label", text: "Ribbons" }), addRbBtn),
        list,
      );
      break;
    }

    case "topographicContours": {
      const l = layer as TopographicContoursLayer;
      section.append(
        el(
          "div",
          { className: "grid-compact" },
          numField({ label: "Ring Count", value: l.ringCount, min: 1, max: 60, step: 1, onChange: (v) => { if (v !== undefined) mutate<TopographicContoursLayer>((d) => { d.ringCount = Math.round(v); }); } }),
          numField({ label: "Stroke Width", value: l.strokeWidth, min: 0.2, max: 10, step: 0.2, onChange: (v) => { if (v !== undefined) mutate<TopographicContoursLayer>((d) => { d.strokeWidth = v; }); } }),
          numField({ label: "Amplitude", value: l.amplitude, min: 0, max: 100, onChange: (v) => { if (v !== undefined) mutate<TopographicContoursLayer>((d) => { d.amplitude = v; }); } }),
          numField({ label: "Seed", value: l.seed, step: 1, onChange: (v) => { if (v !== undefined) mutate<TopographicContoursLayer>((d) => { d.seed = Math.round(v); }); } }),
          numField({ label: "Breathe (s)", value: l.breatheDurationSec ?? 24, min: 2, max: 300, onChange: (v) => mutate<TopographicContoursLayer>((d) => { d.breatheDurationSec = v; }) }),
          selectField({ label: "Region", value: l.region ?? "full", options: ["full", "corners", "edges", "bottom"] as const, onChange: (v) => mutate<TopographicContoursLayer>((d) => { d.region = v; }) }),
        ),
      );
      break;
    }

    case "starfield": {
      const l = layer as StarfieldLayer;
      section.append(
        el(
          "div",
          { className: "grid-compact" },
          numField({ label: "Density", value: l.density, min: 0, max: 400, step: 1, onChange: (v) => { if (v !== undefined) mutate<StarfieldLayer>((d) => { d.density = Math.round(v); }); } }),
          selectField({ label: "Zone", value: l.zone, options: ["top", "edges", "full", "corners"] as const, onChange: (v) => mutate<StarfieldLayer>((d) => { d.zone = v; }) }),
          numField({ label: "Min Radius", value: l.minRadius, min: 0.2, max: 10, step: 0.1, onChange: (v) => { if (v !== undefined) mutate<StarfieldLayer>((d) => { d.minRadius = v; }); } }),
          numField({ label: "Max Radius", value: l.maxRadius, min: 0.4, max: 20, step: 0.1, onChange: (v) => { if (v !== undefined) mutate<StarfieldLayer>((d) => { d.maxRadius = v; }); } }),
          numField({ label: "Seed", value: l.seed, step: 1, onChange: (v) => { if (v !== undefined) mutate<StarfieldLayer>((d) => { d.seed = Math.round(v); }); } }),
          numField({ label: "Twinkle (s)", value: l.twinkleDurationSec ?? 7, min: 1, max: 120, onChange: (v) => mutate<StarfieldLayer>((d) => { d.twinkleDurationSec = v; }) }),
        ),
      );
      const stars = l.stars ?? [];
      const starList = el("div", { className: "subitem-list" });
      stars.forEach((st, idx) => {
        const rm = el("button", { className: "btn btn--danger btn--xs", text: ctx.tr("app.remove"), attrs: { type: "button" } });
        rm.addEventListener("click", () => mutate<StarfieldLayer>((d) => { d.stars?.splice(idx, 1); }, true));
        starList.appendChild(
          el(
            "div",
            { className: "subitem-row" },
            el("div", { className: "subitem-row__head" }, el("span", { text: `Star #${idx + 1}` }), rm),
            el(
              "div",
              { className: "grid-compact" },
              numField({ label: "X (%)", value: st.x, min: 0, max: 100, onChange: (v) => { if (v !== undefined) mutate<StarfieldLayer>((d) => { if (d.stars) d.stars[idx].x = v; }); } }),
              numField({ label: "Y (%)", value: st.y, min: 0, max: 100, onChange: (v) => { if (v !== undefined) mutate<StarfieldLayer>((d) => { if (d.stars) d.stars[idx].y = v; }); } }),
              numField({ label: "Radius", value: st.radius, min: 0.3, max: 20, step: 0.2, onChange: (v) => { if (v !== undefined) mutate<StarfieldLayer>((d) => { if (d.stars) d.stars[idx].radius = v; }); } }),
              colorField({ label: "Color", value: st.color ?? l.colors[0], onChange: (v) => mutate<StarfieldLayer>((d) => { if (d.stars) d.stars[idx].color = v; }) }),
              numField({ label: "Phase (s)", value: st.phaseSec ?? 0, min: 0, max: 120, onChange: (v) => mutate<StarfieldLayer>((d) => { if (d.stars) d.stars[idx].phaseSec = v; }) }),
            ),
          ),
        );
      });
      const addStarBtn = el("button", { className: "btn btn--xs", text: "+ Add Custom Star", attrs: { type: "button" } });
      addStarBtn.addEventListener("click", () => mutate<StarfieldLayer>((d) => {
        d.stars = [...(d.stars ?? []), { id: `st-${Date.now() % 10000}`, x: 50, y: 20, radius: 1.6, color: d.colors[0] ?? "#ffffff", phaseSec: 1 }];
      }, true));
      section.append(
        el("div", { className: "inspector-block__head" }, el("span", { className: "field__label", text: "Custom Stars" }), addStarBtn),
        starList,
      );
      break;
    }

    case "floatingBokeh": {
      const l = layer as FloatingBokehLayer;
      section.append(
        el(
          "div",
          { className: "grid-compact" },
          selectField({ label: "Zone", value: l.zone ?? "edges", options: ["full", "edges", "bottom", "corners"] as const, onChange: (v) => mutate<FloatingBokehLayer>((d) => { d.zone = v; }) }),
          numField({ label: "Soft Blur", value: l.softBlur ?? 6, min: 0, max: 40, onChange: (v) => mutate<FloatingBokehLayer>((d) => { d.softBlur = v; }) }),
        ),
      );
      const list = el("div", { className: "subitem-list" });
      l.particles.forEach((p, idx) => {
        const rm = el("button", { className: "btn btn--danger btn--xs", text: ctx.tr("app.remove"), attrs: { type: "button" } });
        rm.addEventListener("click", () => mutate<FloatingBokehLayer>((d) => { d.particles.splice(idx, 1); }, true));
        list.appendChild(
          el(
            "div",
            { className: "subitem-row" },
            el("div", { className: "subitem-row__head" }, el("span", { text: `Particle #${idx + 1}` }), rm),
            el(
              "div",
              { className: "grid-compact" },
              colorField({ label: "Color", value: p.color, onChange: (v) => mutate<FloatingBokehLayer>((d) => { d.particles[idx].color = v; }) }),
              rangeField({ label: "Opacity", value: p.opacity, min: 0, max: 1, step: 0.02, decimals: 2, onChange: (v) => mutate<FloatingBokehLayer>((d) => { d.particles[idx].opacity = v; }) }),
              numField({ label: "X (%)", value: p.x, min: -20, max: 120, onChange: (v) => { if (v !== undefined) mutate<FloatingBokehLayer>((d) => { d.particles[idx].x = v; }); } }),
              numField({ label: "Y (%)", value: p.y, min: -20, max: 120, onChange: (v) => { if (v !== undefined) mutate<FloatingBokehLayer>((d) => { d.particles[idx].y = v; }); } }),
              numField({ label: "Radius", value: p.radius, min: 1, max: 120, onChange: (v) => { if (v !== undefined) mutate<FloatingBokehLayer>((d) => { d.particles[idx].radius = v; }); } }),
              numField({ label: "Drift X", value: p.driftX ?? 0, min: -100, max: 100, onChange: (v) => mutate<FloatingBokehLayer>((d) => { d.particles[idx].driftX = v; }) }),
              numField({ label: "Drift Y", value: p.driftY ?? 0, min: -100, max: 100, onChange: (v) => mutate<FloatingBokehLayer>((d) => { d.particles[idx].driftY = v; }) }),
              numField({ label: "Duration (s)", value: p.durationSec ?? 22, min: 2, max: 300, onChange: (v) => mutate<FloatingBokehLayer>((d) => { d.particles[idx].durationSec = v; }) }),
            ),
          ),
        );
      });
      const addPBtn = el("button", { className: "btn btn--xs", text: "+ Add Particle", attrs: { type: "button" } });
      addPBtn.addEventListener("click", () => mutate<FloatingBokehLayer>((d) => {
        d.particles.push({ id: `pk-${Date.now() % 10000}`, x: 20, y: 70, radius: 14, color: d.colors[0] ?? "#4ade80", opacity: 0.24, driftX: 4, driftY: -6, durationSec: 22 });
      }, true));
      section.append(
        el("div", { className: "inspector-block__head" }, el("span", { className: "field__label", text: "Particles" }), addPBtn),
        list,
      );
      break;
    }

    case "glidingStreaks": {
      const l = layer as GlidingStreaksLayer;
      section.append(
        el(
          "div",
          { className: "grid-compact" },
          selectField({ label: "Zone", value: l.zone ?? "top", options: ["top", "edges", "full"] as const, onChange: (v) => mutate<GlidingStreaksLayer>((d) => { d.zone = v; }) }),
        ),
      );
      const list = el("div", { className: "subitem-list" });
      l.streaks.forEach((st, idx) => {
        const rm = el("button", { className: "btn btn--danger btn--xs", text: ctx.tr("app.remove"), attrs: { type: "button" } });
        rm.addEventListener("click", () => mutate<GlidingStreaksLayer>((d) => { d.streaks.splice(idx, 1); }, true));
        list.appendChild(
          el(
            "div",
            { className: "subitem-row" },
            el("div", { className: "subitem-row__head" }, el("span", { text: `Streak #${idx + 1}` }), rm),
            el(
              "div",
              { className: "grid-compact" },
              colorField({ label: "Color", value: st.color, onChange: (v) => mutate<GlidingStreaksLayer>((d) => { d.streaks[idx].color = v; }) }),
              numField({ label: "X Start", value: st.xStart, min: -50, max: 150, onChange: (v) => { if (v !== undefined) mutate<GlidingStreaksLayer>((d) => { d.streaks[idx].xStart = v; }); } }),
              numField({ label: "Y Start", value: st.yStart, min: -50, max: 150, onChange: (v) => { if (v !== undefined) mutate<GlidingStreaksLayer>((d) => { d.streaks[idx].yStart = v; }); } }),
              numField({ label: "Angle", value: st.angleDeg, min: -360, max: 360, onChange: (v) => { if (v !== undefined) mutate<GlidingStreaksLayer>((d) => { d.streaks[idx].angleDeg = v; }); } }),
              numField({ label: "Length", value: st.length, min: 10, max: 1000, onChange: (v) => { if (v !== undefined) mutate<GlidingStreaksLayer>((d) => { d.streaks[idx].length = v; }); } }),
              numField({ label: "Stroke", value: st.strokeWidth, min: 0.4, max: 20, step: 0.2, onChange: (v) => { if (v !== undefined) mutate<GlidingStreaksLayer>((d) => { d.streaks[idx].strokeWidth = v; }); } }),
              numField({ label: "Duration (s)", value: st.durationSec, min: 1, max: 120, onChange: (v) => { if (v !== undefined) mutate<GlidingStreaksLayer>((d) => { d.streaks[idx].durationSec = v; }); } }),
              numField({ label: "Delay (s)", value: st.delaySec, min: 0, max: 120, onChange: (v) => { if (v !== undefined) mutate<GlidingStreaksLayer>((d) => { d.streaks[idx].delaySec = v; }); } }),
            ),
          ),
        );
      });
      const addStBtn = el("button", { className: "btn btn--xs", text: "+ Add Streak", attrs: { type: "button" } });
      addStBtn.addEventListener("click", () => mutate<GlidingStreaksLayer>((d) => {
        d.streaks.push({ id: `gl-${Date.now() % 10000}`, xStart: 15, yStart: 18, angleDeg: 24, length: 140, strokeWidth: 1.4, color: d.colors[0] ?? "#a5b4fc", durationSec: 10, delaySec: 3 });
      }, true));
      section.append(
        el("div", { className: "inspector-block__head" }, el("span", { className: "field__label", text: "Streaks" }), addStBtn),
        list,
      );
      break;
    }

    case "readingVeil": {
      const l = layer as ReadingVeilLayer;
      section.append(
        el(
          "div",
          { className: "grid-compact" },
          rangeField({ label: "Center Width", value: l.centerWidthPct, min: 20, max: 100, step: 1, unit: "%", onChange: (v) => mutate<ReadingVeilLayer>((d) => { d.centerWidthPct = v; }) }),
          rangeField({ label: "Feather", value: l.featherPct, min: 0, max: 50, step: 1, unit: "%", onChange: (v) => mutate<ReadingVeilLayer>((d) => { d.featherPct = v; }) }),
          colorField({ label: "Veil Color", value: l.veilColor ?? l.colors[0], onChange: (v) => mutate<ReadingVeilLayer>((d) => { d.veilColor = v; }) }),
          boolField({ label: "Edge Threads", checked: Boolean(l.edgeThreads), onChange: (v) => mutate<ReadingVeilLayer>((d) => { d.edgeThreads = v; }) }),
          colorField({ label: "Thread Color", value: l.edgeThreadColor ?? l.colors[1], onChange: (v) => mutate<ReadingVeilLayer>((d) => { d.edgeThreadColor = v; }) }),
          rangeField({ label: "Thread Opacity", value: l.edgeThreadOpacity ?? 0.14, min: 0, max: 1, step: 0.02, decimals: 2, onChange: (v) => mutate<ReadingVeilLayer>((d) => { d.edgeThreadOpacity = v; }) }),
        ),
      );
      break;
    }

    case "svgFragment": {
      const l = layer as SvgFragmentLayer;
      const area = el("textarea", {
        className: "textarea textarea--mono",
        attrs: { rows: "6" },
      });
      area.value = l.fragment;
      area.addEventListener("input", () => {
        mutate<SvgFragmentLayer>((d) => {
          d.fragment = area.value;
        });
      });
      section.append(
        el(
          "div",
          { className: "grid-2" },
          textField({ label: "viewBox", value: l.viewBox, mono: true, placeholder: "0 0 400 200", onChange: (v) => mutate<SvgFragmentLayer>((d) => { d.viewBox = v || undefined; }) }),
          textField({ label: "preserveAspectRatio", value: l.preserveAspectRatio, mono: true, placeholder: "xMidYMid meet", onChange: (v) => mutate<SvgFragmentLayer>((d) => { d.preserveAspectRatio = v || undefined; }) }),
        ),
        el("label", { className: "field" }, el("span", { className: "field__label", text: "SVG <g> Fragment" }), area),
      );
      break;
    }

    case "weatherAtmosphere": {
      const l = layer as WeatherAtmosphereLayer;
      const weatherKinds = ["rain", "snow", "petals", "embers", "dustMotes", "fogDrifts"] as const;
      const zoneOptions = ["full", "edges", "top", "bottom", "corners"] as const;
      section.append(
        el(
          "div",
          { className: "grid-compact" },
          selectField({
            label: ctx.tr("field.kind"),
            value: l.kind,
            options: weatherKinds,
            labels: {
              rain: ctx.tr("weather.rain"),
              snow: ctx.tr("weather.snow"),
              petals: ctx.tr("weather.petals"),
              embers: ctx.tr("weather.embers"),
              dustMotes: ctx.tr("weather.dustMotes"),
              fogDrifts: ctx.tr("weather.fogDrifts"),
            },
            onChange: (v) => mutate<WeatherAtmosphereLayer>((d) => { d.kind = v; }),
          }),
          rangeField({ label: ctx.tr("field.density"), value: l.density, min: 0, max: 300, step: 1, onChange: (v) => mutate<WeatherAtmosphereLayer>((d) => { d.density = Math.round(v); }) }),
          numField({
            label: ctx.tr("field.windAngleDeg"),
            value: l.windAngleDeg,
            min: -180,
            max: 180,
            step: 1,
            onChange: (v) => {
              if (v !== undefined) {
                mutate<WeatherAtmosphereLayer>((d) => { d.windAngleDeg = Math.max(-180, Math.min(180, v)); });
              }
            },
          }),
          selectField({
            label: ctx.tr("field.zone"),
            value: l.zone ?? "full",
            options: zoneOptions,
            labels: {
              full: ctx.tr("zone.full"),
              edges: ctx.tr("zone.edges"),
              top: ctx.tr("zone.top"),
              bottom: ctx.tr("zone.bottom"),
              corners: ctx.tr("zone.corners"),
            },
            onChange: (v) => mutate<WeatherAtmosphereLayer>((d) => { d.zone = v; }),
          }),
          numField({ label: ctx.tr("field.seed"), value: l.seed, step: 1, onChange: (v) => { if (v !== undefined) mutate<WeatherAtmosphereLayer>((d) => { d.seed = Math.round(v); }); } }),
          rangeField({ label: ctx.tr("field.glowIntensity"), value: Number((l.glowIntensity ?? 0.35).toFixed(2)), min: 0, max: 1, step: 0.05, decimals: 2, onChange: (v) => mutate<WeatherAtmosphereLayer>((d) => { d.glowIntensity = v; }) }),
          boolField({ label: ctx.tr("field.glassDroplets"), checked: Boolean(l.glassDroplets), onChange: (v) => mutate<WeatherAtmosphereLayer>((d) => { d.glassDroplets = v; }) }),
        ),
      );
      break;
    }

    case "architecturalScene": {
      const l = layer as ArchitecturalSceneLayer;
      const sceneKinds = [
        "rainyWindow",
        "japaneseShrine",
        "lighthouseCoast",
        "greenhouseGlass",
        "cyberAlley",
        "desertObservatory",
      ] as const;
      const detailLevels = ["minimal", "standard", "rich"] as const;
      const elementKinds: readonly SceneElementSpec["kind"][] = [
        "lantern",
        "windowGlow",
        "beam",
        "torii",
        "pagoda",
        "lighthouse",
        "arch",
        "foliage",
        "sign",
        "boat",
      ];
      const elementKindLabels: Record<SceneElementSpec["kind"], string> = {
        lantern: ctx.tr("sceneElem.lantern"),
        windowGlow: ctx.tr("sceneElem.windowGlow"),
        beam: ctx.tr("sceneElem.beam"),
        torii: ctx.tr("sceneElem.torii"),
        pagoda: ctx.tr("sceneElem.pagoda"),
        lighthouse: ctx.tr("sceneElem.lighthouse"),
        arch: ctx.tr("sceneElem.arch"),
        foliage: ctx.tr("sceneElem.foliage"),
        sign: ctx.tr("sceneElem.sign"),
        boat: ctx.tr("sceneElem.boat"),
      };

      section.append(
        el(
          "div",
          { className: "grid-compact" },
          selectField({
            label: ctx.tr("field.sceneKind"),
            value: l.sceneKind,
            options: sceneKinds,
            labels: {
              rainyWindow: ctx.tr("archScene.rainyWindow"),
              japaneseShrine: ctx.tr("archScene.japaneseShrine"),
              lighthouseCoast: ctx.tr("archScene.lighthouseCoast"),
              greenhouseGlass: ctx.tr("archScene.greenhouseGlass"),
              cyberAlley: ctx.tr("archScene.cyberAlley"),
              desertObservatory: ctx.tr("archScene.desertObservatory"),
            },
            onChange: (v) => mutate<ArchitecturalSceneLayer>((d) => { d.sceneKind = v; }),
          }),
          rangeField({ label: ctx.tr("field.horizonY"), value: l.horizonY, min: 0, max: 100, step: 1, unit: "%", onChange: (v) => mutate<ArchitecturalSceneLayer>((d) => { d.horizonY = v; }) }),
          colorField({ label: ctx.tr("field.ambientLightColor"), value: l.ambientLightColor, onChange: (v) => mutate<ArchitecturalSceneLayer>((d) => { d.ambientLightColor = v; }) }),
          colorField({ label: ctx.tr("field.accentLightColor"), value: l.accentLightColor, onChange: (v) => mutate<ArchitecturalSceneLayer>((d) => { d.accentLightColor = v; }) }),
          colorField({ label: ctx.tr("field.structureColor"), value: l.structureColor, onChange: (v) => mutate<ArchitecturalSceneLayer>((d) => { d.structureColor = v; }) }),
          colorField({ label: ctx.tr("field.secondaryStructureColor"), value: l.secondaryStructureColor, onChange: (v) => mutate<ArchitecturalSceneLayer>((d) => { d.secondaryStructureColor = v; }) }),
          optionalColorField({
            label: ctx.tr("field.reflectionColor"),
            value: l.reflectionColor,
            fallbackHex: l.ambientLightColor,
            clearLabel: ctx.tr("palette.clearOptional"),
            placeholder: ctx.tr("app.none"),
            onChange: (v) => mutate<ArchitecturalSceneLayer>((d) => { d.reflectionColor = v; }),
          }),
          selectField({
            label: ctx.tr("field.detailLevel"),
            value: l.detailLevel ?? "standard",
            options: detailLevels,
            labels: {
              minimal: ctx.tr("detail.minimal"),
              standard: ctx.tr("detail.standard"),
              rich: ctx.tr("detail.rich"),
            },
            onChange: (v) => mutate<ArchitecturalSceneLayer>((d) => { d.detailLevel = v; }),
          }),
          boolField({ label: ctx.tr("field.showLightBeam"), checked: Boolean(l.showLightBeam), onChange: (v) => mutate<ArchitecturalSceneLayer>((d) => { d.showLightBeam = v; }) }),
        ),
      );

      const elems = l.elements ?? [];
      const elemList = el("div", { className: "subitem-list" });
      elems.forEach((elem, idx) => {
        const rm = el("button", { className: "btn btn--danger btn--xs", text: ctx.tr("app.remove"), attrs: { type: "button" } });
        rm.addEventListener("click", () => mutate<ArchitecturalSceneLayer>((d) => { d.elements?.splice(idx, 1); }, true));
        elemList.appendChild(
          el(
            "div",
            { className: "subitem-row" },
            el(
              "div",
              { className: "subitem-row__head" },
              el("span", {
                text: `${ctx.tr("field.elementItem", { index: idx + 1 })} (${elementKindLabels[elem.kind]})`,
              }),
              rm,
            ),
            el(
              "div",
              { className: "grid-compact" },
              selectField({ label: ctx.tr("field.kind"), value: elem.kind, options: elementKinds, labels: elementKindLabels, onChange: (v) => mutate<ArchitecturalSceneLayer>((d) => { if (d.elements?.[idx]) d.elements[idx].kind = v; }) }),
              numField({ label: ctx.tr("field.x"), value: elem.x, min: -50, max: 150, step: 1, onChange: (v) => { if (v !== undefined) mutate<ArchitecturalSceneLayer>((d) => { if (d.elements?.[idx]) d.elements[idx].x = Math.max(-50, Math.min(150, v)); }); } }),
              numField({ label: ctx.tr("field.y"), value: elem.y, min: -50, max: 150, step: 1, onChange: (v) => { if (v !== undefined) mutate<ArchitecturalSceneLayer>((d) => { if (d.elements?.[idx]) d.elements[idx].y = Math.max(-50, Math.min(150, v)); }); } }),
              numField({ label: ctx.tr("field.scale"), value: elem.scale, min: 0.1, max: 10, step: 0.1, onChange: (v) => { if (v !== undefined && v > 0) mutate<ArchitecturalSceneLayer>((d) => { if (d.elements?.[idx]) d.elements[idx].scale = Math.min(10, v); }); } }),
              colorField({ label: ctx.tr("field.color"), value: elem.color, onChange: (v) => mutate<ArchitecturalSceneLayer>((d) => { if (d.elements?.[idx]) d.elements[idx].color = v; }) }),
              rangeField({ label: ctx.tr("field.opacity"), value: Number(elem.opacity.toFixed(2)), min: 0, max: 1, step: 0.05, decimals: 2, onChange: (v) => mutate<ArchitecturalSceneLayer>((d) => { if (d.elements?.[idx]) d.elements[idx].opacity = v; }) }),
              boolField({ label: ctx.tr("field.animated"), checked: Boolean(elem.animated), onChange: (v) => mutate<ArchitecturalSceneLayer>((d) => { if (d.elements?.[idx]) d.elements[idx].animated = v; }) }),
            ),
          ),
        );
      });

      const addElemBtn = el("button", { className: "btn btn--xs", text: `+ ${ctx.tr("field.addElement")}`, attrs: { type: "button" } });
      addElemBtn.addEventListener("click", () =>
        mutate<ArchitecturalSceneLayer>((d) => {
          const current = d.elements ?? [];
          const taken = new Set(current.map((item) => item.id));
          let nextId = `el-${current.length + 1}`;
          for (let n = 1; taken.has(nextId); n += 1) {
            nextId = `el-${n}`;
          }
          d.elements = [
            ...current,
            {
              id: nextId,
              kind: "lantern",
              x: 50,
              y: 66,
              scale: 1,
              color: d.accentLightColor || "#fbbf24",
              opacity: 0.85,
              animated: true,
            },
          ];
        }, true),
      );

      section.append(
        el("div", { className: "inspector-block__head" }, el("span", { className: "field__label", text: ctx.tr("field.elements") }), addElemBtn),
        elemList,
      );
      break;
    }

    case "waterSurface": {
      const l = layer as WaterSurfaceLayer;
      section.append(
        el(
          "div",
          { className: "grid-compact" },
          rangeField({ label: ctx.tr("field.horizonY"), value: l.horizonY, min: 0, max: 100, step: 1, unit: "%", onChange: (v) => mutate<WaterSurfaceLayer>((d) => { d.horizonY = v; }) }),
          colorField({ label: ctx.tr("field.deepColor"), value: l.deepColor, onChange: (v) => mutate<WaterSurfaceLayer>((d) => { d.deepColor = v; }) }),
          colorField({ label: ctx.tr("field.shallowColor"), value: l.shallowColor, onChange: (v) => mutate<WaterSurfaceLayer>((d) => { d.shallowColor = v; }) }),
          colorField({ label: ctx.tr("field.reflectionColor"), value: l.reflectionColor, onChange: (v) => mutate<WaterSurfaceLayer>((d) => { d.reflectionColor = v; }) }),
          rangeField({ label: ctx.tr("field.lightColumnX"), value: l.lightColumnX, min: 0, max: 100, step: 1, unit: "%", onChange: (v) => mutate<WaterSurfaceLayer>((d) => { d.lightColumnX = v; }) }),
          rangeField({ label: ctx.tr("field.causticIntensity"), value: Number(l.causticIntensity.toFixed(2)), min: 0, max: 1, step: 0.05, decimals: 2, onChange: (v) => mutate<WaterSurfaceLayer>((d) => { d.causticIntensity = v; }) }),
          rangeField({ label: ctx.tr("field.waveScale"), value: Number(l.waveScale.toFixed(1)), min: 0.1, max: 10, step: 0.1, decimals: 1, onChange: (v) => mutate<WaterSurfaceLayer>((d) => { d.waveScale = v; }) }),
        ),
      );
      break;
    }
  }

  return section;
}
