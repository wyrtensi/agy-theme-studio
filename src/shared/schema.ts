import { z } from "zod";
import { RESERVED_THEME_LABELS, isSafeId } from "./paths.ts";
import {
  ANIMATION_KINDS,
  BASE_STATUSES,
  CHAT_STAGE_MODES,
  DATA_SOURCE_KINDS,
  EFFECT_PLACEMENTS,
  EXTRACTION_MODES,
  REACTION_SCOPES,
  SHADER_KINDS,
  SUBTITLE_FORMATS,
  TRIGGER_KEYS,
  VARIATION_MODES,
  WIDGET_ANCHOR_X,
  WIDGET_ANCHOR_Y,
  WIDGET_PIN_TARGETS,
  WIDGET_PLACEMENTS,
  WIDGET_STYLES,
  WIDGET_SURFACE_TARGETS,
  ZONE_MODES,
} from "./types.ts";

const OPAQUE_HEX_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
const ALPHA_HEX_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

const RESERVED_LABELS_LOWER: ReadonlySet<string> = new Set(
  Array.from(RESERVED_THEME_LABELS, (label) => label.trim().toLowerCase()),
);

export function isReservedLabel(label: string): boolean {
  if (typeof label !== "string") {
    return false;
  }
  return RESERVED_LABELS_LOWER.has(label.trim().toLowerCase());
}

export function validateThemeId(
  id: string,
): { ok: true } | { ok: false; error: string } {
  if (!isSafeId(id)) {
    return {
      ok: false,
      error:
        "Invalid theme id: must be 1-128 safe characters (letters, digits, '.', '_', '-'), no path separators, '..' or reserved device names.",
    };
  }
  return { ok: true };
}

export const opaqueHexSchema = z
  .string()
  .regex(OPAQUE_HEX_RE, "Must be an opaque hex color (#rgb or #rrggbb)");

export const alphaHexSchema = z
  .string()
  .regex(
    ALPHA_HEX_RE,
    "Must be a valid hex color (#rgb, #rgba, #rrggbb, or #rrggbbaa)",
  );

export const safeIdSchema = z
  .string()
  .refine(isSafeId, "Must be a safe identifier without path traversal");

export const themeLabelSchema = z
  .string()
  .trim()
  .min(1, "Theme label cannot be empty")
  .max(80, "Theme label must be at most 80 characters")
  .refine(
    (label) => !isReservedLabel(label),
    "Theme label conflicts with a reserved built-in Antigravity theme name",
  );

export const themeModeSchema = z.enum(["dark", "light"]);
export const surfaceKeySchema = z.enum(["home", "chat", "chatColumn"]);
export const wallpaperRenderingSchema = z.enum(["auto", "pixelated"]);
export const surfaceModeSchema = z.enum([
  "layered",
  "customSvg",
  "customAsset",
  "shader",
  "bundledAsset",
]);
export const shaderKindSchema = z.enum(SHADER_KINDS);
export const triggerKeySchema = z.enum(TRIGGER_KEYS);
export const animationKindSchema = z.enum(ANIMATION_KINDS);
export const effectPlacementSchema = z.enum(EFFECT_PLACEMENTS);
export const zoneModeSchema = z.enum(ZONE_MODES);
export const variationModeSchema = z.enum(VARIATION_MODES);
export const baseStatusSchema = z.enum(BASE_STATUSES);

const SAFE_BUNDLED_ASSET_FILE_RE = /^[a-zA-Z0-9._-]+\.(webp|png|jpg)$/;

export function isSafeBundledAssetFile(file: string): boolean {
  if (typeof file !== "string" || file.length === 0 || file.length > 128) {
    return false;
  }
  if (!SAFE_BUNDLED_ASSET_FILE_RE.test(file)) {
    return false;
  }
  if (file.includes("..") || file.startsWith(".")) {
    return false;
  }
  return isSafeId(file);
}

export const shaderSurfaceConfigSchema = z.object({
  kind: shaderKindSchema,
  colors: z.array(alphaHexSchema).min(2).max(6),
  colorBack: alphaHexSchema.optional(),
  speed: z.number().min(0.05).max(2),
  scale: z.number().min(0.2).max(4),
  distortion: z.number().min(0).max(1.5),
  swirl: z.number().min(0).max(1.5),
  softness: z.number().min(0).max(1),
  grain: z.number().min(0).max(0.35),
  vignette: z.number().min(0).max(0.85),
  seed: z.number().finite(),
  params: z
    .record(z.string().min(1).max(64), z.union([z.number().finite(), z.string().max(64), z.boolean()]))
    .optional(),
});

export const bundledAssetRefSchema = z.object({
  file: z
    .string()
    .refine(
      isSafeBundledAssetFile,
      "Bundled asset file must be a safe basename matching /^[a-zA-Z0-9._-]+\\.(webp|png|jpg)$/ without path traversal",
    ),
  mime: z.enum(["image/webp", "image/png", "image/jpeg"]),
  animated: z.boolean().optional(),
  width: z.number().int().min(16).max(8192).optional(),
  height: z.number().int().min(16).max(8192).optional(),
  peakOverlayColor: alphaHexSchema.optional(),
  peakOverlayOpacity: z.number().min(0).max(1).optional(),
});

export const themeCoreSeedsShape = {
  background: opaqueHexSchema,
  foreground: opaqueHexSchema,
  primary: opaqueHexSchema,
  primaryForeground: opaqueHexSchema,
  codeForeground: opaqueHexSchema,
};

export const themeSeedsSchema = z.object({
  ...themeCoreSeedsShape,
  sidebar: alphaHexSchema,
  card: alphaHexSchema,
  homeGlow: alphaHexSchema,
  border: alphaHexSchema,
  cardBorder: alphaHexSchema,
  link: alphaHexSchema,
  success: alphaHexSchema,
  warning: alphaHexSchema,
  error: alphaHexSchema,
  sidebarStrong: alphaHexSchema.optional(),
  cardStrong: alphaHexSchema.optional(),
  borderStrong: alphaHexSchema.optional(),
  cardBorderStrong: alphaHexSchema.optional(),
});

export const themeSyntaxSchema = z.object({
  comment: alphaHexSchema,
  punctuation: alphaHexSchema,
  property: alphaHexSchema,
  deleted: alphaHexSchema,
  inserted: alphaHexSchema,
  tag: alphaHexSchema,
  constant: alphaHexSchema,
  number: alphaHexSchema,
  string: alphaHexSchema,
  attrName: alphaHexSchema,
  builtin: alphaHexSchema,
  operator: alphaHexSchema,
  variable: alphaHexSchema,
  attrValue: alphaHexSchema,
  keyword: alphaHexSchema,
  function: alphaHexSchema,
  className: alphaHexSchema,
  regex: alphaHexSchema,
});

export const layerResponsiveSchema = z.object({
  hideBelowWidth: z.number().min(0).max(4000).optional(),
  hideBelowHeight: z.number().min(0).max(4000).optional(),
  reduceOpacityBelowWidth: z.number().min(0).max(4000).optional(),
  compactOpacity: z.number().min(0).max(1).optional(),
  disableOnReducedMotion: z.boolean().optional(),
  hideOnHighContrast: z.boolean().optional(),
  scaleBelowWidth: z.number().min(0).max(4000).optional(),
  compactScale: z.number().positive().max(4).optional(),
});

const baseLayerShape = {
  id: safeIdSchema,
  name: z.string().min(1).max(80),
  enabled: z.boolean(),
  opacity: z.number().min(0).max(1),
  x: z.number().min(-200).max(300),
  y: z.number().min(-200).max(300),
  scale: z.number().positive().max(10),
  rotation: z.number().min(-360).max(360),
  colors: z.array(alphaHexSchema),
  speed: z.number().min(0).max(20),
  zIndex: z.number().int().min(-100).max(1000).optional(),
  blendMode: z
    .enum(["normal", "screen", "lighten", "multiply", "soft-light", "overlay"])
    .optional(),
  responsive: layerResponsiveSchema.optional(),
};

const auroraMeshLayerSchema = z.object({
  ...baseLayerShape,
  type: z.literal("auroraMesh"),
  blobs: z.array(
    z.object({
      id: safeIdSchema,
      cx: z.number().min(-100).max(200),
      cy: z.number().min(-100).max(200),
      rx: z.number().positive().max(200),
      ry: z.number().positive().max(200),
      color: alphaHexSchema,
      opacity: z.number().min(0).max(1),
      driftX: z.number().min(-100).max(100).optional(),
      driftY: z.number().min(-100).max(100).optional(),
      durationSec: z.number().positive().max(300).optional(),
      phaseSec: z.number().min(0).max(300).optional(),
    }),
  ),
  softness: z.number().min(0).max(1).optional(),
  pastelMode: z.boolean().optional(),
});

const dotGridLayerSchema = z.object({
  ...baseLayerShape,
  type: z.literal("dotGrid"),
  spacingPx: z.number().min(6).max(200),
  dotRadius: z.number().positive().max(20),
  mask: z.enum(["focus", "margins", "full", "radialTop", "corners"]),
  waveEnabled: z.boolean(),
  waveColor: alphaHexSchema.optional(),
  waveDurationSec: z.number().positive().max(120).optional(),
  waveDirection: z
    .enum(["horizontal", "vertical", "diagonal", "radial"])
    .optional(),
  waveBandWidth: z.number().positive().max(100).optional(),
});

const orbitalAstrolabeLayerSchema = z.object({
  ...baseLayerShape,
  type: z.literal("orbitalAstrolabe"),
  orbits: z.array(
    z.object({
      id: safeIdSchema,
      radius: z.number().positive().max(2000),
      strokeWidth: z.number().positive().max(20),
      dashArray: z.string().max(64).optional(),
      color: alphaHexSchema.optional(),
      opacity: z.number().min(0).max(1).optional(),
      tiltDeg: z.number().min(-90).max(90).optional(),
    }),
  ),
  satellites: z.array(
    z.object({
      id: safeIdSchema,
      orbitIndex: z.number().int().min(0),
      radius: z.number().positive().max(40),
      angleDeg: z.number().min(-360).max(360),
      color: alphaHexSchema.optional(),
      durationSec: z.number().positive().max(300).optional(),
      reverse: z.boolean().optional(),
    }),
  ),
  constellationPoints: z.number().int().min(0).max(500).optional(),
  showTicks: z.boolean().optional(),
  centerMarker: z.boolean().optional(),
});

const celestialBodyLayerSchema = z.object({
  ...baseLayerShape,
  type: z.literal("celestialBody"),
  kind: z.enum(["planet", "moon", "sun", "eclipse", "horizonGlow"]),
  radius: z.number().positive().max(1000),
  atmosphereColor: alphaHexSchema.optional(),
  atmosphereSpread: z.number().min(0).max(200).optional(),
  shadowAngleDeg: z.number().min(-360).max(360).optional(),
  hasRing: z.boolean().optional(),
  ringColor: alphaHexSchema.optional(),
  ringTiltDeg: z.number().min(-90).max(90).optional(),
  floatAmplitude: z.number().min(0).max(100).optional(),
  floatDurationSec: z.number().positive().max(300).optional(),
});

const scenicLandscapeLayerSchema = z.object({
  ...baseLayerShape,
  type: z.literal("scenicLandscape"),
  sceneKind: z.enum(["mountains", "cityscape", "forest", "coastal", "custom"]),
  horizonY: z.number().min(0).max(100),
  silhouettes: z.array(
    z.object({
      id: safeIdSchema,
      kind: z.enum(["ridge", "peaks", "trees", "buildings", "hills"]),
      yOffset: z.number().min(-100).max(100),
      height: z.number().positive().max(100),
      color: alphaHexSchema,
      opacity: z.number().min(0).max(1),
      seed: z.number().int(),
      density: z.number().positive().max(100).optional(),
      driftSpeed: z.number().min(0).max(10).optional(),
    }),
  ),
  water: z
    .object({
      enabled: z.boolean(),
      y: z.number().min(0).max(100),
      color: alphaHexSchema,
      reflectionOpacity: z.number().min(0).max(1),
      shimmerSpeed: z.number().min(0).max(10),
      rippleCount: z.number().int().min(0).max(40).optional(),
    })
    .optional(),
  clouds: z
    .array(
      z.object({
        id: safeIdSchema,
        x: z.number().min(-50).max(150),
        y: z.number().min(0).max(100),
        width: z.number().positive().max(120),
        height: z.number().positive().max(60),
        color: alphaHexSchema,
        opacity: z.number().min(0).max(1),
        driftDurationSec: z.number().positive().max(600),
      }),
    )
    .optional(),
  lights: z
    .array(
      z.object({
        id: safeIdSchema,
        x: z.number().min(0).max(100),
        y: z.number().min(0).max(100),
        size: z.number().positive().max(30),
        color: alphaHexSchema,
        flicker: z.boolean().optional(),
      }),
    )
    .optional(),
});

const pixelArtSceneLayerSchema = z.object({
  ...baseLayerShape,
  type: z.literal("pixelArtScene"),
  gridWidth: z.number().int().min(8).max(512),
  gridHeight: z.number().int().min(8).max(512),
  pixelSize: z.number().positive().max(32).optional(),
  palette: z.array(alphaHexSchema),
  skyGradient: z.array(alphaHexSchema).optional(),
  blocks: z.array(
    z.object({
      id: safeIdSchema,
      kind: z.enum([
        "building",
        "mountain",
        "tree",
        "cloud",
        "star",
        "window",
        "moon",
        "water",
        "rect",
      ]),
      x: z.number(),
      y: z.number(),
      width: z.number().positive(),
      height: z.number().positive(),
      color: alphaHexSchema,
      blink: z.boolean().optional(),
      driftX: z.number().optional(),
    }),
  ),
  twinkleStars: z.boolean().optional(),
});

const silkRibbonsLayerSchema = z.object({
  ...baseLayerShape,
  type: z.literal("silkRibbons"),
  ribbons: z.array(
    z.object({
      id: safeIdSchema,
      yStart: z.number().min(-50).max(150),
      yEnd: z.number().min(-50).max(150),
      amplitude: z.number().min(0).max(100),
      frequency: z.number().positive().max(16),
      strokeWidth: z.number().positive().max(40),
      color: alphaHexSchema,
      opacity: z.number().min(0).max(1),
      durationSec: z.number().positive().max(300).optional(),
      phaseOffset: z.number().optional(),
    }),
  ),
  photonsEnabled: z.boolean().optional(),
  photonColor: alphaHexSchema.optional(),
  photonDurationSec: z.number().positive().max(120).optional(),
  region: z.enum(["full", "top", "bottom", "edges"]).optional(),
});

const topographicContoursLayerSchema = z.object({
  ...baseLayerShape,
  type: z.literal("topographicContours"),
  ringCount: z.number().int().min(1).max(60),
  strokeWidth: z.number().positive().max(10),
  amplitude: z.number().min(0).max(100),
  seed: z.number().int(),
  breatheDurationSec: z.number().positive().max(300).optional(),
  region: z.enum(["full", "corners", "edges", "bottom"]).optional(),
});

const starfieldLayerSchema = z.object({
  ...baseLayerShape,
  type: z.literal("starfield"),
  density: z.number().int().min(0).max(400),
  zone: z.enum(["top", "edges", "full", "corners"]),
  minRadius: z.number().positive().max(10),
  maxRadius: z.number().positive().max(20),
  seed: z.number().int(),
  twinkleDurationSec: z.number().positive().max(120).optional(),
  stars: z
    .array(
      z.object({
        id: safeIdSchema,
        x: z.number().min(0).max(100),
        y: z.number().min(0).max(100),
        radius: z.number().positive().max(20),
        color: alphaHexSchema.optional(),
        phaseSec: z.number().min(0).max(120).optional(),
      }),
    )
    .optional(),
});

const floatingBokehLayerSchema = z.object({
  ...baseLayerShape,
  type: z.literal("floatingBokeh"),
  particles: z.array(
    z.object({
      id: safeIdSchema,
      x: z.number().min(-20).max(120),
      y: z.number().min(-20).max(120),
      radius: z.number().positive().max(120),
      color: alphaHexSchema,
      opacity: z.number().min(0).max(1),
      driftX: z.number().min(-100).max(100).optional(),
      driftY: z.number().min(-100).max(100).optional(),
      durationSec: z.number().positive().max(300).optional(),
    }),
  ),
  zone: z.enum(["full", "edges", "bottom", "corners"]).optional(),
  softBlur: z.number().min(0).max(40).optional(),
});

const glidingStreaksLayerSchema = z.object({
  ...baseLayerShape,
  type: z.literal("glidingStreaks"),
  streaks: z.array(
    z.object({
      id: safeIdSchema,
      xStart: z.number().min(-50).max(150),
      yStart: z.number().min(-50).max(150),
      angleDeg: z.number().min(-360).max(360),
      length: z.number().positive().max(1000),
      strokeWidth: z.number().positive().max(20),
      color: alphaHexSchema,
      durationSec: z.number().positive().max(120),
      delaySec: z.number().min(0).max(120),
    }),
  ),
  zone: z.enum(["top", "edges", "full"]).optional(),
});

const readingVeilLayerSchema = z.object({
  ...baseLayerShape,
  type: z.literal("readingVeil"),
  centerWidthPct: z.number().min(20).max(100),
  veilColor: alphaHexSchema.optional(),
  featherPct: z.number().min(0).max(50),
  edgeThreads: z.boolean().optional(),
  edgeThreadColor: alphaHexSchema.optional(),
  edgeThreadOpacity: z.number().min(0).max(1).optional(),
});

const svgFragmentLayerSchema = z.object({
  ...baseLayerShape,
  type: z.literal("svgFragment"),
  fragment: z.string().min(1).max(512 * 1024),
  viewBox: z.string().max(128).optional(),
  preserveAspectRatio: z.string().max(64).optional(),
});

export const weatherAtmosphereLayerSchema = z.object({
  ...baseLayerShape,
  type: z.literal("weatherAtmosphere"),
  kind: z.enum(["rain", "snow", "petals", "embers", "dustMotes", "fogDrifts"]),
  density: z.number().int().min(0).max(300),
  windAngleDeg: z.number().min(-180).max(180),
  zone: z.enum(["full", "edges", "top", "bottom", "corners"]).optional(),
  seed: z.number().int(),
  glassDroplets: z.boolean().optional(),
  glowIntensity: z.number().min(0).max(1).optional(),
});

export const sceneElementSpecSchema = z.object({
  id: safeIdSchema,
  kind: z.enum([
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
  ]),
  x: z.number().min(-50).max(150),
  y: z.number().min(-50).max(150),
  scale: z.number().positive().max(10),
  color: alphaHexSchema,
  opacity: z.number().min(0).max(1),
  animated: z.boolean().optional(),
});

export const architecturalSceneLayerSchema = z.object({
  ...baseLayerShape,
  type: z.literal("architecturalScene"),
  sceneKind: z.enum([
    "rainyWindow",
    "japaneseShrine",
    "lighthouseCoast",
    "greenhouseGlass",
    "cyberAlley",
    "desertObservatory",
  ]),
  horizonY: z.number().min(0).max(100),
  ambientLightColor: alphaHexSchema,
  accentLightColor: alphaHexSchema,
  structureColor: alphaHexSchema,
  secondaryStructureColor: alphaHexSchema,
  reflectionColor: alphaHexSchema.optional(),
  showLightBeam: z.boolean().optional(),
  detailLevel: z.enum(["minimal", "standard", "rich"]).optional(),
  elements: z.array(sceneElementSpecSchema).optional(),
});

export const waterSurfaceLayerSchema = z.object({
  ...baseLayerShape,
  type: z.literal("waterSurface"),
  horizonY: z.number().min(0).max(100),
  deepColor: alphaHexSchema,
  shallowColor: alphaHexSchema,
  reflectionColor: alphaHexSchema,
  lightColumnX: z.number().min(0).max(100),
  causticIntensity: z.number().min(0).max(1),
  waveScale: z.number().positive().max(10),
});

export const layerSpecSchema = z.discriminatedUnion("type", [
  auroraMeshLayerSchema,
  dotGridLayerSchema,
  orbitalAstrolabeLayerSchema,
  celestialBodyLayerSchema,
  scenicLandscapeLayerSchema,
  pixelArtSceneLayerSchema,
  silkRibbonsLayerSchema,
  topographicContoursLayerSchema,
  starfieldLayerSchema,
  floatingBokehLayerSchema,
  glidingStreaksLayerSchema,
  readingVeilLayerSchema,
  svgFragmentLayerSchema,
  weatherAtmosphereLayerSchema,
  architecturalSceneLayerSchema,
  waterSurfaceLayerSchema,
]);

export const customAssetRefSchema = z.object({
  assetId: safeIdSchema,
  mime: z.enum(["image/svg+xml", "image/png", "image/webp", "image/jpeg"]),
  ext: z.enum(["svg", "png", "webp", "jpg"]),
  byteLength: z.number().int().positive().max(4 * 1024 * 1024),
  originalName: z.string().max(255).optional(),
});

export const surfaceRecipeSchema = z.object({
  enabled: z.boolean(),
  opacity: z.number().gt(0).lte(1),
  rendering: wallpaperRenderingSchema,
  mode: surfaceModeSchema,
  layers: z.array(layerSpecSchema),
  customSvg: z.string().max(512 * 1024).optional(),
  customAsset: customAssetRefSchema.optional(),
  shader: shaderSurfaceConfigSchema.optional(),
  bundledAsset: bundledAssetRefSchema.optional(),
  allowCenterChatLayers: z.boolean().optional(),
});

export const triggerConfigSchema = z.object({
  enabled: z.boolean(),
  accentColor: alphaHexSchema.optional(),
  animation: animationKindSchema,
  intensity: z.number().min(0.1).max(1),
  durationMs: z.number().int().min(100).max(60000),
  autoReturnMs: z.number().int().min(0).max(600000).optional(),
  cooldownMs: z.number().int().min(0).max(60000).optional(),
  customSvgFragment: z.string().max(128 * 1024).optional(),
  placement: effectPlacementSchema.optional(),
  zoneMode: zoneModeSchema.optional(),
  variants: z.array(animationKindSchema).max(16).optional(),
  variationMode: variationModeSchema.optional(),
  hueJitterDeg: z.number().min(0).max(45).optional(),
});

export const themeRecipeSchema = z.object({
  schemaVersion: z.literal(1),
  id: safeIdSchema,
  name: themeLabelSchema,
  mode: themeModeSchema,
  description: z.string().max(500),
  tags: z.array(z.string().min(1).max(40)).max(24),
  builtIn: z.boolean(),
  publishedStatic: z.boolean().optional(),
  revision: z.number().int().min(1),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
  seeds: themeSeedsSchema,
  syntax: themeSyntaxSchema,
  surfaces: z.object({
    home: surfaceRecipeSchema,
    chat: surfaceRecipeSchema,
    chatColumn: surfaceRecipeSchema,
  }),
  triggers: z.partialRecord(triggerKeySchema, triggerConfigSchema),
});

export const themePatchSchema = z.object({
  id: safeIdSchema.optional(),
  name: themeLabelSchema.optional(),
  mode: themeModeSchema.optional(),
  description: z.string().max(500).optional(),
  tags: z.array(z.string().min(1).max(40)).max(24).optional(),
  publishedStatic: z.boolean().optional(),
  seeds: themeSeedsSchema.partial().optional(),
  syntax: themeSyntaxSchema.partial().optional(),
  surfaces: z
    .object({
      home: surfaceRecipeSchema.partial().optional(),
      chat: surfaceRecipeSchema.partial().optional(),
      chatColumn: surfaceRecipeSchema.partial().optional(),
    })
    .optional(),
  triggers: z
    .partialRecord(triggerKeySchema, triggerConfigSchema.partial())
    .optional(),
});

export const modePairPinSchema = z.object({
  dark: safeIdSchema.optional(),
  light: safeIdSchema.optional(),
});

export const pinsStoreSchema = z.object({
  schemaVersion: z.literal(1),
  global: modePairPinSchema,
  projects: z.record(z.string().min(1), modePairPinSchema),
  sessions: z.record(safeIdSchema, modePairPinSchema),
  chats: z.record(safeIdSchema, modePairPinSchema),
});

export const reactionScopeSchema = z.enum(REACTION_SCOPES);

export const crossSessionSignalsConfigSchema = z.object({
  enabled: z.boolean().default(false),
  onDone: z.boolean().default(true),
  onError: z.boolean().default(true),
  onSubagentFinished: z.boolean().default(true),
  onLongRun: z.boolean().default(false),
  allowThemeSwitch: z.boolean().default(false),
});

export const DEFAULT_CROSS_SESSION_SIGNALS = {
  enabled: false,
  onDone: true,
  onError: true,
  onSubagentFinished: true,
  onLongRun: false,
  allowThemeSwitch: false,
} as const;

export const chatStageModeSchema = z.enum(CHAT_STAGE_MODES);

export const settingsStoreSchema = z.object({
  schemaVersion: z.literal(1),
  watcherEnabled: z.boolean(),
  paused: z.boolean(),
  language: z.enum(["en", "ru"]),
  activeHostMode: themeModeSchema.nullable(),
  cooldownMs: z.number().int().min(0).max(60000),
  minSwapGapMs: z.number().int().min(0).max(30000),
  doneAutoReturnMs: z.number().int().min(0).max(600000),
  workingTimeoutMs: z.number().int().min(10000).max(3600000),
  passiveTranscriptTriggers: z.boolean(),
  includeChildSessions: z.boolean().default(true),
  longRunMilestonesMs: z.array(z.number().int().positive()),
  contextHighThreshold: z.number().min(0.1).max(0.99),
  reactionScope: reactionScopeSchema.default("active"),
  lockedSessionId: safeIdSchema.nullable().default(null),
  crossSessionSignals: crossSessionSignalsConfigSchema.default({
    ...DEFAULT_CROSS_SESSION_SIGNALS,
  }),
  chatStageMode: chatStageModeSchema.default("matte"),
  chatBackdropOpacity: z.number().min(0.35).max(1).default(0.96),
  chatScrimOpacity: z.number().min(0).max(0.9).default(0.56),
  chatScrimWidthPct: z.number().int().min(40).max(100).default(72),
  chatScrimFeatherPct: z.number().int().min(2).max(30).default(12),
  chatEffectBoost: z.number().min(1).max(2.2).default(1.45),
});

export const effectPulseSchema = z.object({
  nonce: z.string().min(1).max(128),
  trigger: triggerKeySchema,
  color: alphaHexSchema.optional(),
  animation: animationKindSchema,
  intensity: z.number().min(0.1).max(1).optional(),
  durationMs: z.number().int().min(100).max(60000),
  createdAt: z.number().int().nonnegative(),
  expiresAt: z.number().int().nonnegative(),
  customSvgFragment: z.string().max(128 * 1024).optional(),
  placement: effectPlacementSchema.optional(),
  zoneMode: zoneModeSchema.optional(),
  variants: z.array(animationKindSchema).max(16).optional(),
  variationMode: variationModeSchema.optional(),
  hueJitterDeg: z.number().min(0).max(45).optional(),
});

export const runtimeConversationStateSchema = z.object({
  conversationId: safeIdSchema,
  parentConversationId: safeIdSchema.optional(),
  isSubagent: z.boolean().optional(),
  workspacePaths: z.array(z.string()),
  cwd: z.string().optional(),
  modelName: z.string().optional(),
  baseStatus: baseStatusSchema,
  statusChangedAt: z.number().int().nonnegative(),
  lastEventAt: z.number().int().nonnegative(),
  lastMessagePulseAt: z.number().int().nonnegative().optional(),
  lastSessionStartAt: z.number().int().nonnegative().optional(),
  pulse: effectPulseSchema.nullable(),
});

export const runtimeStoreSchema = z.object({
  schemaVersion: z.literal(1),
  updatedAt: z.number().int().nonnegative(),
  lastActiveConversationId: safeIdSchema.optional(),
  conversations: z.record(safeIdSchema, runtimeConversationStateSchema),
});

const safeRelativeAssetSrcSchema = z
  .string()
  .min(1)
  .max(260)
  .refine(
    (src) =>
      !src.includes("\0") &&
      !src.startsWith("/") &&
      !src.startsWith("\\") &&
      !/^[a-zA-Z]:/.test(src) &&
      !/^(?:https?|file|data|javascript):/i.test(src) &&
      !src.split(/[\\/]+/).includes(".."),
    "Wallpaper src must be a safe relative path within the plugin directory",
  );

const antigravityWallpaperEntrySchema = z.object({
  src: safeRelativeAssetSrcSchema,
  rendering: wallpaperRenderingSchema.optional(),
  opacity: z.number().gt(0).lte(1).optional(),
});

export const antigravityThemeSchema = z.object({
  id: safeIdSchema,
  label: themeLabelSchema,
  mode: themeModeSchema,
  seeds: z.object({
    ...themeCoreSeedsShape,
    sidebar: alphaHexSchema.optional(),
    card: alphaHexSchema.optional(),
    homeGlow: alphaHexSchema.optional(),
    border: alphaHexSchema.optional(),
    cardBorder: alphaHexSchema.optional(),
    link: alphaHexSchema.optional(),
    success: alphaHexSchema.optional(),
    warning: alphaHexSchema.optional(),
    error: alphaHexSchema.optional(),
    sidebarStrong: alphaHexSchema.optional(),
    cardStrong: alphaHexSchema.optional(),
    borderStrong: alphaHexSchema.optional(),
    cardBorderStrong: alphaHexSchema.optional(),
  }),
  syntax: themeSyntaxSchema,
  wallpapers: z
    .object({
      home: antigravityWallpaperEntrySchema.optional(),
      chat: antigravityWallpaperEntrySchema.optional(),
      chatColumn: antigravityWallpaperEntrySchema.optional(),
    })
    .optional(),
});

export const REDACTED_HEADER_VALUE = "[REDACTED]" as const;

const FORBIDDEN_METRIC_KEYS: ReadonlySet<string> = new Set([
  "__proto__",
  "constructor",
  "prototype",
  "toString",
  "valueOf",
  "hasOwnProperty",
  "isPrototypeOf",
  "propertyIsEnumerable",
  "toLocaleString",
  "__defineGetter__",
  "__defineSetter__",
  "__lookupGetter__",
  "__lookupSetter__",
]);
const SAFE_METRIC_KEY_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;

export function isSafeMetricKey(key: string): boolean {
  if (typeof key !== "string" || !SAFE_METRIC_KEY_RE.test(key)) {
    return false;
  }
  return !FORBIDDEN_METRIC_KEYS.has(key);
}

/**
 * Rejects regex constructs known to cause catastrophic backtracking (ReDoS):
 * Rejects regex constructs known to cause catastrophic backtracking (ReDoS):
 * backreferences (`\1`..`\9`), nested quantifiers (`(a+)+`, `(a*)*`, `((a{1,5}))+`, `(a?){25}`),
 * and quantified alternation groups (`(a|aa)+`, `(foo|bar)*`, etc.).
 */
function hasReDoSRisk(pattern: string): boolean {
  let inCharClass = false;
  const groupStack: Array<{
    hasQuantifier: boolean;
    hasOptionalQuantifier: boolean;
    hasAlternation: boolean;
  }> = [];

  const readQuantifier = (
    idx: number,
  ): { end: number; isOptional: boolean; maxRepeats: number | null } | null => {
    if (idx >= pattern.length) return null;
    const ch = pattern[idx];
    if (ch === "+" || ch === "*") {
      const next = pattern[idx + 1];
      const end = next === "?" || next === "+" ? idx + 2 : idx + 1;
      return { end, isOptional: ch === "*", maxRepeats: null };
    }
    if (ch === "?") {
      const next = pattern[idx + 1];
      const end = next === "?" || next === "+" ? idx + 2 : idx + 1;
      return { end, isOptional: true, maxRepeats: 1 };
    }
    if (ch === "{") {
      const m = /^\{(\d+)(?:,(\d*))?\}[?+]?/.exec(pattern.slice(idx));
      if (m) {
        const minVal = Number.parseInt(m[1]!, 10);
        const maxVal =
          m[2] === undefined
            ? minVal
            : m[2] === ""
              ? null
              : Number.parseInt(m[2], 10);
        return {
          end: idx + m[0].length,
          isOptional: minVal === 0,
          maxRepeats: maxVal,
        };
      }
    }
    return null;
  };

  let i = 0;
  while (i < pattern.length) {
    const ch = pattern[i];
    if (ch === "\\") {
      const next = pattern[i + 1];
      if (!inCharClass && next !== undefined && next >= "1" && next <= "9") {
        // Numeric backreference (\1..\9)
        return true;
      }
      i += 2;
      continue;
    }
    if (inCharClass) {
      if (ch === "]") {
        inCharClass = false;
      }
      i += 1;
      continue;
    }
    if (ch === "[") {
      inCharClass = true;
      i += 1;
      continue;
    }
    if (ch === "|") {
      if (groupStack.length > 0) {
        groupStack[groupStack.length - 1].hasAlternation = true;
      }
      i += 1;
      continue;
    }
    if (ch === "(") {
      groupStack.push({
        hasQuantifier: false,
        hasOptionalQuantifier: false,
        hasAlternation: false,
      });
      i += 1;
      continue;
    }
    if (ch === ")") {
      const closed = groupStack.pop();
      const q = readQuantifier(i + 1);
      if (q) {
        const isHighOrUnbounded = q.maxRepeats === null || q.maxRepeats > 5;
        if (closed?.hasQuantifier) {
          return true;
        }
        if (closed?.hasAlternation) {
          return true;
        }
        if (closed?.hasOptionalQuantifier && isHighOrUnbounded) {
          return true;
        }
        for (const frame of groupStack) {
          frame.hasQuantifier = true;
          if (q.isOptional || closed?.hasOptionalQuantifier) {
            frame.hasOptionalQuantifier = true;
          }
        }
        i = q.end;
        continue;
      }
      if (closed && groupStack.length > 0) {
        const parent = groupStack[groupStack.length - 1];
        if (closed.hasQuantifier) parent.hasQuantifier = true;
        if (closed.hasOptionalQuantifier) parent.hasOptionalQuantifier = true;
        if (closed.hasAlternation) parent.hasAlternation = true;
      }
      i += 1;
      continue;
    }

    const q = readQuantifier(i);
    if (q) {
      for (const frame of groupStack) {
        frame.hasQuantifier = true;
        if (q.isOptional) {
          frame.hasOptionalQuantifier = true;
        }
      }
      i = q.end;
      continue;
    }

    i += 1;
  }

  return false;
}

export function isValidBoundedRegex(pattern: string): boolean {
  if (typeof pattern !== "string" || pattern.length === 0 || pattern.length > 256) {
    return false;
  }
  if (hasReDoSRisk(pattern)) {
    return false;
  }
  try {
    // Compile once to ensure syntax is valid.
    new RegExp(pattern);
    return true;
  } catch {
    return false;
  }
}

export const safeMetricKeySchema = z
  .string()
  .refine(
    isSafeMetricKey,
    "Must be a safe metric key (1-64 chars, letters/digits/._-, no prototype keys)",
  );

export const dataSourceKindSchema = z.enum(DATA_SOURCE_KINDS);
export const extractionModeSchema = z.enum(EXTRACTION_MODES);
export const widgetStyleSchema = z.enum(WIDGET_STYLES);
export const widgetPlacementSchema = z.enum(WIDGET_PLACEMENTS);
export const widgetAnchorXSchema = z.enum(WIDGET_ANCHOR_X);
export const widgetAnchorYSchema = z.enum(WIDGET_ANCHOR_Y);
export const widgetPinTargetSchema = z.enum(WIDGET_PIN_TARGETS);
export const widgetSurfaceTargetSchema = z.enum(WIDGET_SURFACE_TARGETS);
export const subtitleFormatSchema = z.enum(SUBTITLE_FORMATS);

export const widgetPositionConfigSchema = z.object({
  xPct: z.number().finite().min(0).max(100),
  yPct: z.number().finite().min(0).max(100),
  anchorX: widgetAnchorXSchema,
  anchorY: widgetAnchorYSchema,
  offsetX: z.number().finite().min(-400).max(400),
  offsetY: z.number().finite().min(-400).max(400),
  pinTo: widgetPinTargetSchema.optional(),
});

export const metricPrimitiveValueSchema = z.union([
  z.string().max(256),
  z.number().finite(),
  z.null(),
]);

export const dataExtractionRuleSchema = z.object({
  key: safeMetricKeySchema,
  mode: extractionModeSchema,
  path: z.string().max(256).optional(),
  matchField: z.string().min(1).max(128).optional(),
  matchValue: z.string().max(256).optional(),
  valueField: z.string().min(1).max(128).optional(),
  regex: z
    .string()
    .min(1)
    .max(256)
    .refine(isValidBoundedRegex, "Must be a valid regular expression (<= 256 chars)")
    .optional(),
  scale: z.number().finite().optional(),
  round: z.number().int().min(0).max(6).optional(),
  fallback: metricPrimitiveValueSchema.optional(),
});

export const externalDataSourceConfigSchema = z.object({
  id: safeIdSchema,
  name: z.string().trim().min(1).max(80),
  enabled: z.boolean().default(true),
  kind: dataSourceKindSchema,
  url: z.string().trim().min(1).max(2048).optional(),
  allowRemote: z.boolean().optional(),
  headers: z
    .record(z.string().min(1).max(128), z.string().max(1024))
    .optional(),
  filePath: z.string().trim().min(1).max(1024).optional(),
  pollIntervalMs: z.number().int().min(5000).max(3_600_000).default(60_000),
  timeoutMs: z.number().int().min(500).max(15_000).default(3000),
  extract: z.array(dataExtractionRuleSchema).min(0).max(16).default([]),
});

export const widgetMetricBindingSchema = z.object({
  id: safeIdSchema,
  label: z.string().trim().min(1).max(40),
  sourceId: safeIdSchema,
  valueKey: safeMetricKeySchema,
  subtitleKey: safeMetricKeySchema.optional(),
  subtitleFormat: subtitleFormatSchema.optional(),
  unit: z.string().max(16).optional(),
  min: z.number().finite().optional(),
  max: z.number().finite().optional(),
  direction: z.enum(["higherIsBetter", "lowerIsBetter"]).optional(),
  warnThreshold: z.number().finite().optional(),
  critThreshold: z.number().finite().optional(),
  accentColor: alphaHexSchema.optional(),
  showSparkline: z.boolean().optional(),
});

export const widgetConfigSchema = z.object({
  id: safeIdSchema,
  name: z.string().trim().min(1).max(80),
  enabled: z.boolean().default(true),
  style: widgetStyleSchema,
  placement: widgetPlacementSchema,
  position: widgetPositionConfigSchema.optional(),
  surfaces: widgetSurfaceTargetSchema.default("chatColumn"),
  opacity: z.number().min(0.2).max(1).default(0.92),
  scale: z.number().min(0.75).max(1.4).default(1),
  compactBelowPx: z.number().int().min(200).max(1600).default(560),
  minimalBelowPx: z.number().int().min(160).max(1200).default(380),
  reactToAnimations: z.boolean().default(true),
  hideOnReducedMotion: z.boolean().default(false),
  metrics: z.array(widgetMetricBindingSchema).min(1).max(4),
});

export const widgetRuntimeDatumSchema = z.object({
  sourceId: safeIdSchema,
  updatedAt: z.number().int().nonnegative(),
  status: z.enum(["ok", "stale", "error", "pending"]),
  error: z.string().max(512).optional(),
  values: z.record(safeMetricKeySchema, metricPrimitiveValueSchema),
  history: z.record(safeMetricKeySchema, z.array(z.number().finite()).max(12)),
});

export const pushedWidgetRecordSchema = z.object({
  updatedAt: z.number().int().nonnegative(),
  values: z.record(safeMetricKeySchema, metricPrimitiveValueSchema),
  history: z
    .record(safeMetricKeySchema, z.array(z.number().finite()).max(12))
    .optional(),
});

export const widgetsStoreSchema = z.object({
  schemaVersion: z.literal(1),
  enabled: z.boolean().default(true),
  dataSources: z.array(externalDataSourceConfigSchema).default([]),
  widgets: z.array(widgetConfigSchema).default([]),
  pushedData: z.record(safeIdSchema, pushedWidgetRecordSchema).default({}),
});
