export type ThemeMode = "dark" | "light";

export const CORE_SEED_KEYS = [
  "background",
  "foreground",
  "primary",
  "primaryForeground",
  "codeForeground",
] as const;

export type CoreSeedKey = (typeof CORE_SEED_KEYS)[number];

export const STANDARD_EXTRA_SEED_KEYS = [
  "sidebar",
  "card",
  "homeGlow",
  "border",
  "cardBorder",
  "link",
  "success",
  "warning",
  "error",
] as const;

export const STRONG_EXTRA_SEED_KEYS = [
  "sidebarStrong",
  "cardStrong",
  "borderStrong",
  "cardBorderStrong",
] as const;

export const EXTRA_SEED_KEYS = [
  ...STANDARD_EXTRA_SEED_KEYS,
  ...STRONG_EXTRA_SEED_KEYS,
] as const;

export type ExtraSeedKey = (typeof EXTRA_SEED_KEYS)[number];

export interface ThemeCoreSeeds {
  background: string;
  foreground: string;
  primary: string;
  primaryForeground: string;
  codeForeground: string;
}

export interface ThemeExtraSeeds {
  sidebar: string;
  card: string;
  homeGlow: string;
  border: string;
  cardBorder: string;
  link: string;
  success: string;
  warning: string;
  error: string;
  sidebarStrong?: string;
  cardStrong?: string;
  borderStrong?: string;
  cardBorderStrong?: string;
}

export type ThemeSeeds = ThemeCoreSeeds & ThemeExtraSeeds;

export const SYNTAX_KEYS = [
  "comment",
  "punctuation",
  "property",
  "deleted",
  "inserted",
  "tag",
  "constant",
  "number",
  "string",
  "attrName",
  "builtin",
  "operator",
  "variable",
  "attrValue",
  "keyword",
  "function",
  "className",
  "regex",
] as const;

export type SyntaxKey = (typeof SYNTAX_KEYS)[number];

export type ThemeSyntax = Record<SyntaxKey, string>;

export const SURFACE_KEYS = ["home", "chat", "chatColumn"] as const;
export type SurfaceKey = (typeof SURFACE_KEYS)[number];

export type WallpaperRendering = "auto" | "pixelated";
export type SurfaceMode =
  | "layered"
  | "customSvg"
  | "customAsset"
  | "shader"
  | "bundledAsset";

export const SHADER_KINDS = [
  "meshGradient",
  "grainGradient",
  "liquidMetal",
  "godRays",
  "water",
  "flutedGlass",
  "smokeRing",
  "neuroNoise",
  "warp",
  "oklchAurora",
  "fluidCaustics",
  "rainWindow",
  "starlightHorizon",
  "sunlitCanopy",
  "oceanHorizon",
] as const;

export type ShaderKind = (typeof SHADER_KINDS)[number];

export interface ShaderSurfaceConfig {
  kind: ShaderKind;
  colors: string[];
  colorBack?: string;
  speed: number;
  scale: number;
  distortion: number;
  swirl: number;
  softness: number;
  grain: number;
  vignette: number;
  seed: number;
  params?: Record<string, number | string | boolean>;
}

export interface BundledAssetRef {
  file: string;
  mime: "image/webp" | "image/png" | "image/jpeg";
  animated?: boolean;
  width?: number;
  height?: number;
  peakOverlayColor?: string;
  peakOverlayOpacity?: number;
}

export const LAYER_TYPES = [
  "auroraMesh",
  "dotGrid",
  "orbitalAstrolabe",
  "celestialBody",
  "scenicLandscape",
  "pixelArtScene",
  "silkRibbons",
  "topographicContours",
  "starfield",
  "floatingBokeh",
  "glidingStreaks",
  "readingVeil",
  "svgFragment",
  "weatherAtmosphere",
  "architecturalScene",
  "waterSurface",
] as const;

export type LayerType = (typeof LAYER_TYPES)[number];

export type LayerBlendMode =
  | "normal"
  | "screen"
  | "lighten"
  | "multiply"
  | "soft-light"
  | "overlay";

export interface LayerResponsiveConfig {
  hideBelowWidth?: number;
  hideBelowHeight?: number;
  reduceOpacityBelowWidth?: number;
  compactOpacity?: number;
  disableOnReducedMotion?: boolean;
  hideOnHighContrast?: boolean;
  scaleBelowWidth?: number;
  compactScale?: number;
}

export interface BaseLayerSpec {
  id: string;
  type: LayerType;
  name: string;
  enabled: boolean;
  opacity: number;
  x: number;
  y: number;
  scale: number;
  rotation: number;
  colors: string[];
  speed: number;
  zIndex?: number;
  blendMode?: LayerBlendMode;
  responsive?: LayerResponsiveConfig;
}

export interface AuroraBlob {
  id: string;
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  color: string;
  opacity: number;
  driftX?: number;
  driftY?: number;
  durationSec?: number;
  phaseSec?: number;
}

export interface AuroraMeshLayer extends BaseLayerSpec {
  type: "auroraMesh";
  blobs: AuroraBlob[];
  softness?: number;
  pastelMode?: boolean;
}

export interface DotGridLayer extends BaseLayerSpec {
  type: "dotGrid";
  spacingPx: number;
  dotRadius: number;
  mask: "focus" | "margins" | "full" | "radialTop" | "corners";
  waveEnabled: boolean;
  waveColor?: string;
  waveDurationSec?: number;
  waveDirection?: "horizontal" | "vertical" | "diagonal" | "radial";
  waveBandWidth?: number;
}

export interface OrbitRing {
  id: string;
  radius: number;
  strokeWidth: number;
  dashArray?: string;
  color?: string;
  opacity?: number;
  tiltDeg?: number;
}

export interface OrbitSatellite {
  id: string;
  orbitIndex: number;
  radius: number;
  angleDeg: number;
  color?: string;
  durationSec?: number;
  reverse?: boolean;
}

export interface OrbitalAstrolabeLayer extends BaseLayerSpec {
  type: "orbitalAstrolabe";
  orbits: OrbitRing[];
  satellites: OrbitSatellite[];
  constellationPoints?: number;
  showTicks?: boolean;
  centerMarker?: boolean;
}

export interface CelestialBodyLayer extends BaseLayerSpec {
  type: "celestialBody";
  kind: "planet" | "moon" | "sun" | "eclipse" | "horizonGlow";
  radius: number;
  atmosphereColor?: string;
  atmosphereSpread?: number;
  shadowAngleDeg?: number;
  hasRing?: boolean;
  ringColor?: string;
  ringTiltDeg?: number;
  floatAmplitude?: number;
  floatDurationSec?: number;
}

export interface LandscapeSilhouette {
  id: string;
  kind: "ridge" | "peaks" | "trees" | "buildings" | "hills";
  yOffset: number;
  height: number;
  color: string;
  opacity: number;
  seed: number;
  density?: number;
  driftSpeed?: number;
}

export interface LandscapeWater {
  enabled: boolean;
  y: number;
  color: string;
  reflectionOpacity: number;
  shimmerSpeed: number;
  rippleCount?: number;
}

export interface LandscapeCloud {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  color: string;
  opacity: number;
  driftDurationSec: number;
}

export interface LandscapeLight {
  id: string;
  x: number;
  y: number;
  size: number;
  color: string;
  flicker?: boolean;
}

export interface ScenicLandscapeLayer extends BaseLayerSpec {
  type: "scenicLandscape";
  sceneKind: "mountains" | "cityscape" | "forest" | "coastal" | "custom";
  horizonY: number;
  silhouettes: LandscapeSilhouette[];
  water?: LandscapeWater;
  clouds?: LandscapeCloud[];
  lights?: LandscapeLight[];
}

export interface PixelBlock {
  id: string;
  kind:
    | "building"
    | "mountain"
    | "tree"
    | "cloud"
    | "star"
    | "window"
    | "moon"
    | "water"
    | "rect";
  x: number;
  y: number;
  width: number;
  height: number;
  color: string;
  blink?: boolean;
  driftX?: number;
}

export interface PixelArtSceneLayer extends BaseLayerSpec {
  type: "pixelArtScene";
  gridWidth: number;
  gridHeight: number;
  pixelSize?: number;
  palette: string[];
  skyGradient?: string[];
  blocks: PixelBlock[];
  twinkleStars?: boolean;
}

export interface SilkRibbonSpec {
  id: string;
  yStart: number;
  yEnd: number;
  amplitude: number;
  frequency: number;
  strokeWidth: number;
  color: string;
  opacity: number;
  durationSec?: number;
  phaseOffset?: number;
}

export interface SilkRibbonsLayer extends BaseLayerSpec {
  type: "silkRibbons";
  ribbons: SilkRibbonSpec[];
  photonsEnabled?: boolean;
  photonColor?: string;
  photonDurationSec?: number;
  region?: "full" | "top" | "bottom" | "edges";
}

export interface TopographicContoursLayer extends BaseLayerSpec {
  type: "topographicContours";
  ringCount: number;
  strokeWidth: number;
  amplitude: number;
  seed: number;
  breatheDurationSec?: number;
  region?: "full" | "corners" | "edges" | "bottom";
}

export interface StarItem {
  id: string;
  x: number;
  y: number;
  radius: number;
  color?: string;
  phaseSec?: number;
}

export interface StarfieldLayer extends BaseLayerSpec {
  type: "starfield";
  density: number;
  zone: "top" | "edges" | "full" | "corners";
  minRadius: number;
  maxRadius: number;
  seed: number;
  twinkleDurationSec?: number;
  stars?: StarItem[];
}

export interface BokehParticle {
  id: string;
  x: number;
  y: number;
  radius: number;
  color: string;
  opacity: number;
  driftX?: number;
  driftY?: number;
  durationSec?: number;
}

export interface FloatingBokehLayer extends BaseLayerSpec {
  type: "floatingBokeh";
  particles: BokehParticle[];
  zone?: "full" | "edges" | "bottom" | "corners";
  softBlur?: number;
}

export interface GlidingStreakSpec {
  id: string;
  xStart: number;
  yStart: number;
  angleDeg: number;
  length: number;
  strokeWidth: number;
  color: string;
  durationSec: number;
  delaySec: number;
}

export interface GlidingStreaksLayer extends BaseLayerSpec {
  type: "glidingStreaks";
  streaks: GlidingStreakSpec[];
  zone?: "top" | "edges" | "full";
}

export interface ReadingVeilLayer extends BaseLayerSpec {
  type: "readingVeil";
  centerWidthPct: number;
  veilColor?: string;
  featherPct: number;
  edgeThreads?: boolean;
  edgeThreadColor?: string;
  edgeThreadOpacity?: number;
}

export interface SvgFragmentLayer extends BaseLayerSpec {
  type: "svgFragment";
  fragment: string;
  viewBox?: string;
  preserveAspectRatio?: string;
}

export interface WeatherAtmosphereLayer extends BaseLayerSpec {
  type: "weatherAtmosphere";
  kind: "rain" | "snow" | "petals" | "embers" | "dustMotes" | "fogDrifts";
  density: number;
  windAngleDeg: number;
  zone?: "full" | "edges" | "top" | "bottom" | "corners";
  seed: number;
  glassDroplets?: boolean;
  glowIntensity?: number;
}

export interface SceneElementSpec {
  id: string;
  kind:
    | "lantern"
    | "windowGlow"
    | "beam"
    | "torii"
    | "pagoda"
    | "lighthouse"
    | "arch"
    | "foliage"
    | "sign"
    | "boat";
  x: number;
  y: number;
  scale: number;
  color: string;
  opacity: number;
  animated?: boolean;
}

export interface ArchitecturalSceneLayer extends BaseLayerSpec {
  type: "architecturalScene";
  sceneKind:
    | "rainyWindow"
    | "japaneseShrine"
    | "lighthouseCoast"
    | "greenhouseGlass"
    | "cyberAlley"
    | "desertObservatory";
  horizonY: number;
  ambientLightColor: string;
  accentLightColor: string;
  structureColor: string;
  secondaryStructureColor: string;
  reflectionColor?: string;
  showLightBeam?: boolean;
  detailLevel?: "minimal" | "standard" | "rich";
  elements?: SceneElementSpec[];
}

export interface WaterSurfaceLayer extends BaseLayerSpec {
  type: "waterSurface";
  horizonY: number;
  deepColor: string;
  shallowColor: string;
  reflectionColor: string;
  lightColumnX: number;
  causticIntensity: number;
  waveScale: number;
}

export type LayerSpec =
  | AuroraMeshLayer
  | DotGridLayer
  | OrbitalAstrolabeLayer
  | CelestialBodyLayer
  | ScenicLandscapeLayer
  | PixelArtSceneLayer
  | SilkRibbonsLayer
  | TopographicContoursLayer
  | StarfieldLayer
  | FloatingBokehLayer
  | GlidingStreaksLayer
  | ReadingVeilLayer
  | SvgFragmentLayer
  | WeatherAtmosphereLayer
  | ArchitecturalSceneLayer
  | WaterSurfaceLayer;

export interface CustomAssetRef {
  assetId: string;
  mime: "image/svg+xml" | "image/png" | "image/webp" | "image/jpeg";
  ext: "svg" | "png" | "webp" | "jpg";
  byteLength: number;
  originalName?: string;
}

export interface SurfaceRecipe {
  enabled: boolean;
  opacity: number;
  rendering: WallpaperRendering;
  mode: SurfaceMode;
  layers: LayerSpec[];
  customSvg?: string;
  customAsset?: CustomAssetRef;
  shader?: ShaderSurfaceConfig;
  bundledAsset?: BundledAssetRef;
  allowCenterChatLayers?: boolean;
}

export const TRIGGER_KEYS = [
  "messageSent",
  "sessionStart",
  "chatSwitched",
  "thinkingTurn",
  "turnDone",
  "turnError",
  "turnCanceled",
  "toolCall:command",
  "toolCall:edit",
  "toolCall:browser",
  "toolCall:subagent",
  "toolCall:search",
  "toolCall:mcp",
  "toolCall:git",
  "toolCall:test",
  "testPassed",
  "testFailed",
  "planReady",
  "swarmActivity",
  "checkpointCompacted",
  "toolError",
  "longRunMilestone",
  "contextHigh",
  "agentCustom",
  "firstPromptOfDay",
  "subagentFinished",
  "burstActivity",
  "otherSessionDone",
  "otherSessionError",
  "otherSessionSignal",
] as const;

export type TriggerKey = (typeof TRIGGER_KEYS)[number];

export const EFFECT_PLACEMENTS = [
  "auto",
  "composerBottom",
  "topEdge",
  "leftRail",
  "rightRail",
  "bothRails",
  "corners",
  "topCorners",
  "bottomCorners",
  "perimeter",
  "ambientWash",
] as const;

export type EffectPlacement = (typeof EFFECT_PLACEMENTS)[number];

export const ZONE_MODES = ["fixed", "alternate", "random"] as const;
export type ZoneMode = (typeof ZONE_MODES)[number];

export const VARIATION_MODES = [
  "fixed",
  "cycle",
  "random",
  "escalate",
] as const;
export type VariationMode = (typeof VARIATION_MODES)[number];

export const ANIMATION_KINDS = [
  "none",
  "waterRippleUp",
  "sweep",
  "halo",
  "breathe",
  "crossfade",
  "dualPulse",
  "customSvgEffect",
  "prismRefraction",
  "emberRise",
  "auroraCurtain",
  "sonarPing",
  "petalDrift",
  "edgeBeacon",
  "cornerFlare",
  "horizonShimmer",
  "starlightDrift",
  "chromaticWave",
  "liquidCausticEdge",
  "cometTrace",
  "rippleRings",
  "silkVeil",
  "latticePulse",
  "prismSpark",
] as const;

export type AnimationKind = (typeof ANIMATION_KINDS)[number];

export interface TriggerConfig {
  enabled: boolean;
  accentColor?: string;
  animation: AnimationKind;
  intensity: number;
  durationMs: number;
  autoReturnMs?: number;
  cooldownMs?: number;
  customSvgFragment?: string;
  placement?: EffectPlacement;
  zoneMode?: ZoneMode;
  variants?: AnimationKind[];
  variationMode?: VariationMode;
  hueJitterDeg?: number;
}

export interface ThemeRecipe {
  schemaVersion: 1;
  id: string;
  name: string;
  mode: ThemeMode;
  description: string;
  tags: string[];
  builtIn: boolean;
  publishedStatic?: boolean;
  revision: number;
  createdAt: string;
  updatedAt: string;
  seeds: ThemeSeeds;
  syntax: ThemeSyntax;
  surfaces: Record<SurfaceKey, SurfaceRecipe>;
  triggers: Partial<Record<TriggerKey, TriggerConfig>>;
}

export interface ThemePatch {
  id?: string;
  name?: string;
  mode?: ThemeMode;
  description?: string;
  tags?: string[];
  publishedStatic?: boolean;
  seeds?: Partial<ThemeSeeds>;
  syntax?: Partial<ThemeSyntax>;
  surfaces?: Partial<Record<SurfaceKey, Partial<SurfaceRecipe>>>;
  triggers?: Partial<Record<TriggerKey, Partial<TriggerConfig>>>;
}

export const BASE_STATUSES = [
  "idle",
  "working",
  "done",
  "error",
  "canceled",
] as const;

export type BaseStatus = (typeof BASE_STATUSES)[number];

export interface EffectPulse {
  nonce: string;
  trigger: TriggerKey;
  color?: string;
  animation: AnimationKind;
  intensity?: number;
  durationMs: number;
  createdAt: number;
  expiresAt: number;
  customSvgFragment?: string;
  placement?: EffectPlacement;
  zoneMode?: ZoneMode;
  variants?: AnimationKind[];
  variationMode?: VariationMode;
  hueJitterDeg?: number;
}

export const PIN_SCOPES = ["global", "project", "session", "chat"] as const;
export type PinScope = (typeof PIN_SCOPES)[number];

export interface ModePairPin {
  dark?: string;
  light?: string;
}

export interface PinsStore {
  schemaVersion: 1;
  global: ModePairPin;
  projects: Record<string, ModePairPin>;
  sessions: Record<string, ModePairPin>;
  chats: Record<string, ModePairPin>;
}

export const REACTION_SCOPES = ["active", "lockedSession", "all"] as const;
export type ReactionScope = (typeof REACTION_SCOPES)[number];

export const CHAT_STAGE_MODES = ["matte", "vividScrim"] as const;
export type ChatStageMode = (typeof CHAT_STAGE_MODES)[number];

export interface ChatStageOptions {
  mode: ChatStageMode;
  backdropOpacity: number;
  scrimOpacity: number;
  scrimWidthPct: number;
  scrimFeatherPct: number;
  effectBoost: number;
}

export interface CrossSessionSignalsConfig {
  enabled: boolean;
  onDone: boolean;
  onError: boolean;
  onSubagentFinished: boolean;
  onLongRun: boolean;
  allowThemeSwitch?: boolean;
}

export interface SettingsStore {
  schemaVersion: 1;
  watcherEnabled: boolean;
  paused: boolean;
  language: "en" | "ru";
  activeHostMode: ThemeMode | null;
  cooldownMs: number;
  minSwapGapMs: number;
  doneAutoReturnMs: number;
  workingTimeoutMs: number;
  passiveTranscriptTriggers: boolean;
  includeChildSessions?: boolean;
  longRunMilestonesMs: number[];
  contextHighThreshold: number;
  reactionScope: ReactionScope;
  lockedSessionId: string | null;
  crossSessionSignals: CrossSessionSignalsConfig;
  chatStageMode?: ChatStageMode;
  chatBackdropOpacity?: number;
  chatScrimOpacity?: number;
  chatScrimWidthPct?: number;
  chatScrimFeatherPct?: number;
  chatEffectBoost?: number;
}

export interface RuntimeConversationState {
  conversationId: string;
  parentConversationId?: string;
  isSubagent?: boolean;
  workspacePaths: string[];
  cwd?: string;
  modelName?: string;
  baseStatus: BaseStatus;
  statusChangedAt: number;
  lastEventAt: number;
  lastMessagePulseAt?: number;
  lastSessionStartAt?: number;
  pulse: EffectPulse | null;
}

export interface RuntimeStore {
  schemaVersion: 1;
  updatedAt: number;
  lastActiveConversationId?: string;
  conversations: Record<string, RuntimeConversationState>;
}

export interface ThemeWallpaperEntry {
  src: string;
  rendering?: WallpaperRendering;
  opacity?: number;
}

export interface ThemePluginJson {
  id: string;
  label: string;
  mode: ThemeMode;
  seeds: ThemeCoreSeeds & Partial<ThemeExtraSeeds>;
  syntax: ThemeSyntax;
  wallpapers?: Partial<Record<SurfaceKey, ThemeWallpaperEntry>>;
}

export interface ContrastCheck {
  id: string;
  label: string;
  fgKey: string;
  bgKey: string;
  fgColor: string;
  bgColor: string;
  ratio: number;
  minRatio: number;
  pass: boolean;
}

export interface ContrastReport {
  pass: boolean;
  glowPeakBg: string;
  checks: ContrastCheck[];
  warnings: string[];
}

export interface SanitizeResult {
  ok: boolean;
  errors: string[];
  byteLength: number;
}

export interface RasterValidationResult {
  ok: boolean;
  mime?: "image/png" | "image/webp" | "image/jpeg";
  errors: string[];
}

export interface ReadabilityGuardResult {
  warnings: string[];
  hasCenterChatLayers: boolean;
}

export const DATA_SOURCE_KINDS = ["httpJson", "jsonFile", "push"] as const;
export type DataSourceKind = (typeof DATA_SOURCE_KINDS)[number];

export const EXTRACTION_MODES = [
  "jsonPath",
  "arrayMatch",
  "streamLatest",
] as const;
export type ExtractionMode = (typeof EXTRACTION_MODES)[number];

export interface DataExtractionRule {
  key: string;
  mode: ExtractionMode;
  path?: string;
  matchField?: string;
  matchValue?: string;
  valueField?: string;
  regex?: string;
  scale?: number;
  round?: number;
  fallback?: string | number | null;
}

export interface ExternalDataSourceConfig {
  id: string;
  name: string;
  enabled: boolean;
  kind: DataSourceKind;
  url?: string;
  allowRemote?: boolean;
  headers?: Record<string, string>;
  filePath?: string;
  pollIntervalMs: number;
  timeoutMs: number;
  extract: DataExtractionRule[];
}

export const WIDGET_STYLES = [
  "minimalLine",
  "thinStrip",
  "segmentedBar",
  "dualBar",
  "hairlineBar",
  "microDot",
  "floatingText",
  "verticalRail",
  "glassPill",
  "arcGauge",
  "sparkStrip",
  "telemetryHud",
  "metricCard",
  "ringGauge",
] as const;
export type WidgetStyle = (typeof WIDGET_STYLES)[number];

export const WIDGET_PLACEMENTS = [
  "topLeft",
  "topCenter",
  "topRight",
  "middleLeft",
  "center",
  "middleRight",
  "bottomLeft",
  "bottomCenter",
  "bottomRight",
  "topEdgeBar",
  "bottomRail",
  "custom",
] as const;
export type WidgetPlacement = (typeof WIDGET_PLACEMENTS)[number];

export const WIDGET_ANCHOR_X = ["left", "center", "right"] as const;
export type WidgetAnchorX = (typeof WIDGET_ANCHOR_X)[number];

export const WIDGET_ANCHOR_Y = ["top", "center", "bottom"] as const;
export type WidgetAnchorY = (typeof WIDGET_ANCHOR_Y)[number];

export const WIDGET_PIN_TARGETS = [
  "columnEdge",
  "headerBelow",
  "composerTop",
  "outerMargin",
] as const;
export type WidgetPinTarget = (typeof WIDGET_PIN_TARGETS)[number];

export interface WidgetPositionConfig {
  xPct: number;
  yPct: number;
  anchorX: WidgetAnchorX;
  anchorY: WidgetAnchorY;
  offsetX: number;
  offsetY: number;
  pinTo?: WidgetPinTarget;
}

export const WIDGET_SURFACE_TARGETS = ["chatColumn", "home", "both"] as const;
export type WidgetSurfaceTarget = (typeof WIDGET_SURFACE_TARGETS)[number];

export const SUBTITLE_FORMATS = [
  "raw",
  "durationMin",
  "percent",
  "compactNum",
] as const;
export type SubtitleFormat = (typeof SUBTITLE_FORMATS)[number];

export type WidgetMetricDirection = "higherIsBetter" | "lowerIsBetter";

export interface WidgetMetricBinding {
  id: string;
  label: string;
  sourceId: string;
  valueKey: string;
  subtitleKey?: string;
  subtitleFormat?: SubtitleFormat;
  unit?: string;
  min?: number;
  max?: number;
  direction?: WidgetMetricDirection;
  warnThreshold?: number;
  critThreshold?: number;
  accentColor?: string;
  showSparkline?: boolean;
}

export interface WidgetConfig {
  id: string;
  name: string;
  enabled: boolean;
  style: WidgetStyle;
  placement: WidgetPlacement;
  position?: WidgetPositionConfig;
  surfaces: WidgetSurfaceTarget;
  opacity: number;
  scale: number;
  compactBelowPx?: number;
  minimalBelowPx?: number;
  reactToAnimations?: boolean;
  hideOnReducedMotion?: boolean;
  metrics: WidgetMetricBinding[];
}

export type WidgetDatumStatus = "ok" | "stale" | "error" | "pending";

export interface WidgetRuntimeDatum {
  sourceId: string;
  updatedAt: number;
  status: WidgetDatumStatus;
  error?: string;
  values: Record<string, string | number | null>;
  history: Record<string, number[]>;
}

export interface PushedWidgetRecord {
  updatedAt: number;
  values: Record<string, string | number | null>;
  history?: Record<string, number[]>;
}

export interface WidgetsStore {
  schemaVersion: 1;
  enabled: boolean;
  dataSources: ExternalDataSourceConfig[];
  widgets: WidgetConfig[];
  pushedData: Record<string, PushedWidgetRecord>;
}
