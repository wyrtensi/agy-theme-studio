import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from "@modelcontextprotocol/ext-apps/app-with-deps";
import { compileSurfaceSvg, type CompileRuntimeState } from "../engine/compiler.ts";
import { BUILT_IN_PRESETS, getBuiltInPreset } from "../engine/presets.ts";
import { renderShaderToDataUrl } from "../engine/shader-renderer.ts";
import {
  autoFixThemeContrast,
  evaluateThemeContrast,
} from "../shared/contrast.ts";
import type {
  AnimationKind,
  BaseStatus,
  ContrastReport,
  CustomAssetRef,
  EffectPlacement,
  EffectPulse,
  ExternalDataSourceConfig,
  ModePairPin,
  PinScope,
  PinsStore,
  SettingsStore,
  ShaderSurfaceConfig,
  SurfaceKey,
  ThemeMode,
  ThemeRecipe,
  WidgetConfig,
  WidgetRuntimeDatum,
  WidgetsStore,
} from "../shared/types.ts";
import { t, type I18nKey, type Language } from "./i18n.ts";
import { renderPaletteTab } from "./tabs/palette.ts";
import { renderPinsTab } from "./tabs/pins.ts";
import { renderPresetsTab } from "./tabs/presets.ts";
import { renderReactionsTab } from "./tabs/reactions.ts";
import { renderWallpapersTab } from "./tabs/wallpapers.ts";
import { renderWidgetsTab } from "./tabs/widgets.ts";

/* -------------------------------------------------------------------------- */
/* Browser Buffer.byteLength shim for client-side SVG preview compiler        */
/* -------------------------------------------------------------------------- */

function ensureBrowserBufferShim(): void {
  const g = globalThis as unknown as {
    Buffer?: { byteLength?: (input: string) => number };
  };
  if (typeof g.Buffer === "undefined") {
    const encoder = new TextEncoder();
    g.Buffer = {
      byteLength(input: string): number {
        return encoder.encode(String(input)).length;
      },
    };
  }
}

ensureBrowserBufferShim();

/* -------------------------------------------------------------------------- */
/* Types                                                                      */
/* -------------------------------------------------------------------------- */

export const TAB_IDS = [
  "presets",
  "palette",
  "wallpapers",
  "reactions",
  "pins",
  "widgets",
] as const;

export type TabId = (typeof TAB_IDS)[number];

export interface ActiveContextSnapshot {
  conversationId: string;
  title: string | null;
  sessionRootId: string | null;
  workspacePath: string | null;
  lastUserViewMs: number | null;
  source?: string;
  status?: string | null;
  modelName?: string | null;
  childCount?: number;
  isRunning?: boolean;
}

export interface ConversationSummarySnapshot {
  conversationId: string;
  title: string | null;
  lastUserViewMs: number | null;
  sessionRootId: string | null;
  workspacePath: string | null;
  status?: string | null;
  modelName?: string | null;
  childCount?: number;
  isRunning?: boolean;
}

export interface LiveStateSnapshot {
  darkPresetId: string | null;
  lightPresetId: string | null;
  baseStatus: BaseStatus;
  pulse: EffectPulse | null;
}

export interface DiagnosticsSnapshot {
  readOnlyPluginRoot: boolean;
  watcherDegraded: boolean;
  warnings: string[];
}

export interface StudioState {
  connected: boolean;
  revision: string;
  language: Language;
  activeTab: TabId;
  themes: ThemeRecipe[];
  selectedThemeId: string;
  publishedStaticIds: string[];
  pins: PinsStore;
  settings: SettingsStore;
  widgets: WidgetsStore;
  widgetSnapshots: Record<string, WidgetRuntimeDatum>;
  activeContext: ActiveContextSnapshot | null;
  recentConversations: ConversationSummarySnapshot[];
  conversationStatuses: Record<string, { baseStatus: BaseStatus; lastEventAt: number }>;
  liveState: LiveStateSnapshot;
  diagnostics: DiagnosticsSnapshot;
  applyBanner: {
    kind: "seedsChanged" | "modeMismatch" | "hostPreset";
    themeName: string;
    themeId?: string;
    mode: ThemeMode;
    hostMode?: ThemeMode | null;
    hint?: string;
  } | null;
  saving: boolean;
}

export interface AssetPreviewRequest {
  bundledFile?: string;
  thumb?: boolean;
  customAsset?:
    | string
    | {
        assetId: string;
        ext?: CustomAssetRef["ext"];
      };
}

export interface BakeShaderResult {
  ok: boolean;
  asset?: CustomAssetRef;
  recipe?: ThemeRecipe;
  byteLength?: number;
  capabilityMissing?: boolean;
  error?: string;
}

export interface DataSourceActionResult {
  ok: boolean;
  status?: WidgetRuntimeDatum["status"];
  values?: Record<string, string | number | null>;
  durationMs?: number;
  snapshot?: WidgetRuntimeDatum | null;
  error?: string;
}

export interface StudioContext {
  readonly state: StudioState;
  tr(key: I18nKey, vars?: Record<string, string | number>): string;
  getSelectedTheme(): ThemeRecipe;
  selectTheme(id: string, switchTab?: TabId): void;
  setActiveTab(tab: TabId): void;
  registerCleanup(fn: () => void): void;
  mutateSelectedTheme(
    mutator: (draft: ThemeRecipe) => void,
    opts?: {
      immediate?: boolean;
      rerender?: boolean;
      allowCenterChatLayers?: boolean;
      autoFixContrast?: boolean;
    },
  ): Promise<void>;
  saveTheme(
    recipe: ThemeRecipe,
    opts?: { autoFixContrast?: boolean; allowCenterChatLayers?: boolean },
  ): Promise<ThemeRecipe | null>;
  deleteOrResetTheme(themeId: string): Promise<void>;
  applyTheme(themeId: string, publishStatic?: boolean): Promise<void>;
  pinTheme(args: {
    scope: PinScope;
    targetId?: string;
    presetId?: string;
    pair?: ModePairPin;
  }): Promise<void>;
  unpinTheme(args: {
    scope: PinScope;
    targetId?: string;
    mode?: ThemeMode;
  }): Promise<void>;
  triggerEffect(args: {
    effect: string;
    color?: string;
    animation?: AnimationKind;
    placement?: EffectPlacement;
    durationMs?: number;
    autoReturnMs?: number;
    intensity?: number;
    customSvgFragment?: string;
  }): Promise<void>;
  exportTheme(
    themeId: string,
  ): Promise<{ bundleJson: string; note?: string } | null>;
  importTheme(bundleJson: string): Promise<ThemeRecipe | null>;
  importLocalPlugins(): Promise<number>;
  updateSettings(patch: Partial<SettingsStore>): Promise<void>;
  previewSurfaceSvg(
    recipe: ThemeRecipe,
    surface: SurfaceKey,
    runtime?: { baseStatus: BaseStatus; pulse: EffectPulse | null },
  ): Promise<{ svg: string; byteLength: number; error?: string }>;
  checkContrast(recipe: ThemeRecipe): Promise<ContrastReport>;
  uploadAsset(file: {
    surface: SurfaceKey;
    filename: string;
    mime: CustomAssetRef["mime"];
    ext: CustomAssetRef["ext"];
    dataBase64: string;
  }): Promise<CustomAssetRef | null>;
  getAssetPreview(req: AssetPreviewRequest): Promise<string | null>;
  bakeShaderWallpaper(args: {
    themeId: string;
    surface: SurfaceKey;
    animated?: boolean;
    width?: number;
    height?: number;
  }): Promise<BakeShaderResult>;
  listWidgets(): Promise<void>;
  manageDataSource(args: {
    action: "upsert" | "delete" | "test" | "refresh";
    source?: ExternalDataSourceConfig;
    sourceId?: string;
  }): Promise<DataSourceActionResult>;
  manageWidget(args: {
    action: "upsert" | "delete" | "set_global";
    widget?: WidgetConfig;
    widgetId?: string;
    enabled?: boolean;
  }): Promise<boolean>;
  pushWidgetData(
    sourceId: string,
    values: Record<string, string | number | null>,
  ): Promise<boolean>;
  refreshState(): Promise<void>;
  render(): void;
  notify(message: string, kind?: "info" | "success" | "error"): void;
}

/* -------------------------------------------------------------------------- */
/* Shared UI & Icon Helpers (100% XSS-safe, zero innerHTML, zero emoji)       */
/* -------------------------------------------------------------------------- */

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  opts?: {
    className?: string;
    text?: string;
    attrs?: Record<string, string>;
  },
  ...children: Array<Node | string | null | undefined>
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (opts?.className) node.className = opts.className;
  if (opts?.text !== undefined) node.textContent = opts.text;
  if (opts?.attrs) {
    for (const [k, v] of Object.entries(opts.attrs)) {
      node.setAttribute(k, v);
    }
  }
  for (const child of children) {
    if (child === null || child === undefined) continue;
    if (typeof child === "string") {
      node.appendChild(document.createTextNode(child));
    } else {
      node.appendChild(child);
    }
  }
  return node;
}

export type IconName =
  | "refresh"
  | "search"
  | "x"
  | "more"
  | "sun"
  | "moon"
  | "check"
  | "warning"
  | "info"
  | "play"
  | "chevronRight"
  | "chevronDown"
  | "plus"
  | "trash"
  | "copy"
  | "download"
  | "upload"
  | "shuffle"
  | "eye"
  | "eyeOff"
  | "arrowUp"
  | "arrowDown"
  | "chat"
  | "folder"
  | "layers"
  | "globe"
  | "motion"
  | "loader"
  | "sliders"
  | "palette"
  | "image"
  | "database"
  | "zap"
  | "activity";

const SVG_NS = "http://www.w3.org/2000/svg";

const ICON_PATHS: Record<IconName, readonly string[]> = {
  refresh: [
    "M20 11a8.1 8.1 0 0 0 -15.5 -2m-.5 -4v4h4",
    "M4 13a8.1 8.1 0 0 0 15.5 2m.5 4v-4h-4",
  ],
  search: ["M10.5 18a7.5 7.5 0 1 0 0-15 7.5 7.5 0 0 0 0 15z", "M21 21l-4.35-4.35"],
  x: ["M18 6L6 18", "M6 6l12 12"],
  more: ["M5 12h.01", "M12 12h.01", "M19 12h.01"],
  sun: [
    "M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8z",
    "M12 2v2",
    "M12 20v2",
    "M4.93 4.93l1.41 1.41",
    "M17.66 17.66l1.41 1.41",
    "M2 12h2",
    "M20 12h2",
    "M6.34 17.66l-1.41 1.41",
    "M19.07 4.93l-1.41 1.41",
  ],
  moon: ["M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"],
  check: ["M20 6L9 17l-5-5"],
  warning: [
    "M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z",
    "M12 9v4",
    "M12 17h.01",
  ],
  info: [
    "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z",
    "M12 16v-4",
    "M12 8h.01",
  ],
  play: ["M6 4l14 8-14 8V4z"],
  chevronRight: ["M9 18l6-6-6-6"],
  chevronDown: ["M6 9l6 6 6-6"],
  plus: ["M12 5v14", "M5 12h14"],
  trash: [
    "M3 6h18",
    "M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2",
    "M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6",
  ],
  copy: [
    "M9 9h10a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2z",
    "M5 15H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v1",
  ],
  download: ["M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4", "M7 10l5 5 5-5", "M12 15V3"],
  upload: ["M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4", "M17 8l-5-5-5 5", "M12 3v12"],
  shuffle: [
    "M16 3h5v5",
    "M4 20L21 3",
    "M21 16v5h-5",
    "M15 15l6 6",
    "M4 4l5 5",
  ],
  eye: [
    "M1 12s4-7 11-7 11 7 11 7-4 7-11 7-11-7-11-7z",
    "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
  ],
  eyeOff: [
    "M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94",
    "M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19",
    "M1 1l22 22",
  ],
  arrowUp: ["M12 19V5", "M5 12l7-7 7 7"],
  arrowDown: ["M12 5v14", "M19 12l-7 7-7-7"],
  chat: ["M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"],
  folder: ["M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"],
  layers: ["M12 2L2 7l10 5 10-5-10-5z", "M2 17l10 5 10-5", "M2 12l10 5 10-5"],
  globe: [
    "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z",
    "M2 12h20",
    "M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z",
  ],
  motion: ["M12 3a9 9 0 1 0 9 9", "M12 7v5l3 3"],
  loader: ["M12 2v4", "M12 18v4", "M4.93 4.93l2.83 2.83", "M16.24 16.24l2.83 2.83", "M2 12h4", "M18 12h4"],
  sliders: ["M4 21v-7", "M4 10V3", "M12 21v-9", "M12 8V3", "M20 21v-5", "M20 12V3", "M1 14h6", "M9 8h6", "M17 16h6"],
  palette: [
    "M12 2a10 10 0 0 0 0 20h1.5a2.5 2.5 0 0 0 0-5H13a1.5 1.5 0 0 1 0-3h4a5 5 0 0 0 5-5c0-3.87-4.48-7-10-7z",
  ],
  image: [
    "M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z",
    "M8.5 10a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z",
    "M21 15l-5-5L5 21",
  ],
  database: [
    "M12 3C7.58 3 4 4.34 4 6s3.58 3 8 3 8-1.34 8-3-3.58-3-8-3z",
    "M4 6v6c0 1.66 3.58 3 8 3s8-1.34 8-3V6",
    "M4 12v6c0 1.66 3.58 3 8 3s8-1.34 8-3v-6",
  ],
  zap: ["M13 2L4 14h7l-1 8 9-12h-7l1-8z"],
  activity: ["M22 12h-4l-3 9-6-18-3 9H2"],
};

export function icon(name: IconName, size = 14, className = ""): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", name === "more" ? "2.4" : "1.5");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", className ? `icon ${className}` : "icon");
  for (const d of ICON_PATHS[name]) {
    const p = document.createElementNS(SVG_NS, "path");
    p.setAttribute("d", d);
    svg.appendChild(p);
  }
  return svg;
}

export function createSwitch(opts: {
  label?: string;
  checked: boolean;
  ariaLabel?: string;
  onChange: (checked: boolean) => void;
}): HTMLButtonElement {
  let current = opts.checked;
  const track = el("span", { className: "switch__track" }, el("span", { className: "switch__thumb" }));
  const btn = el(
    "button",
    {
      className: "switch",
      attrs: {
        type: "button",
        role: "switch",
        "aria-checked": String(current),
        ...(opts.ariaLabel ? { "aria-label": opts.ariaLabel } : {}),
      },
    },
    track,
    opts.label ? el("span", { className: "switch__label", text: opts.label }) : null,
  );
  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    current = !current;
    btn.setAttribute("aria-checked", String(current));
    opts.onChange(current);
  });
  return btn;
}

export function syncRangeTrack(input: HTMLInputElement): void {
  const min = Number(input.min || "0");
  const max = Number(input.max || "100");
  const val = Number(input.value || "0");
  const pct = max > min ? Math.min(100, Math.max(0, ((val - min) / (max - min)) * 100)) : 0;
  input.style.setProperty("--pct", `${pct.toFixed(1)}%`);
}

export function svgToDataUrl(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export function compileSvgLocal(
  recipe: ThemeRecipe,
  surface: SurfaceKey,
  runtime?: CompileRuntimeState,
): { svg: string; byteLength: number; error?: string } {
  try {
    const res = compileSurfaceSvg(recipe, surface, runtime);
    return { svg: res.svg, byteLength: res.byteLength };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      svg: `<svg xmlns="http://www.w3.org/2000/svg"></svg>`,
      byteLength: 45,
      error: msg,
    };
  }
}

export function normalizePickerHex(hex: string | undefined, fallback = "#6c8cff"): string {
  if (!hex) return fallback;
  const cleaned = hex.trim().replace(/^#/, "");
  if (/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    return `#${cleaned.toLowerCase()}`;
  }
  if (/^[0-9a-fA-F]{8}$/.test(cleaned)) {
    return `#${cleaned.slice(0, 6).toLowerCase()}`;
  }
  if (/^[0-9a-fA-F]{3,4}$/.test(cleaned)) {
    const r = cleaned[0] + cleaned[0];
    const g = cleaned[1] + cleaned[1];
    const b = cleaned[2] + cleaned[2];
    return `#${(r + g + b).toLowerCase()}`;
  }
  return fallback;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
}

/* -------------------------------------------------------------------------- */
/* Shared Offscreen Shader Thumbnail Queue (Strictly 1 Offscreen WebGL2 Ctx)  */
/* -------------------------------------------------------------------------- */

const shaderThumbCache = new Map<string, string>();
let shaderThumbQueue: Promise<void> = Promise.resolve();

function shaderConfigKey(
  config: ShaderSurfaceConfig,
  width: number,
  height: number,
  phase01: number,
): string {
  return JSON.stringify([
    config.kind,
    config.colors,
    config.colorBack ?? "",
    config.speed,
    config.scale,
    config.distortion,
    config.swirl,
    config.softness,
    config.grain,
    config.vignette,
    config.seed,
    config.params ?? null,
    width,
    height,
    phase01,
  ]);
}

export function requestShaderThumbnail(
  config: ShaderSurfaceConfig,
  width = 320,
  height = 200,
  phase01 = 0.25,
): Promise<string | null> {
  const key = shaderConfigKey(config, width, height, phase01);
  const cached = shaderThumbCache.get(key);
  if (cached) return Promise.resolve(cached);

  return new Promise<string | null>((resolve) => {
    shaderThumbQueue = shaderThumbQueue.then(
      () =>
        new Promise<void>((done) => {
          const run = (): void => {
            try {
              const again = shaderThumbCache.get(key);
              if (again) {
                resolve(again);
                done();
                return;
              }
              const dataUrl = renderShaderToDataUrl(config, width, height, phase01);
              if (shaderThumbCache.size > 96) {
                const oldest = shaderThumbCache.keys().next().value;
                if (oldest) shaderThumbCache.delete(oldest);
              }
              shaderThumbCache.set(key, dataUrl);
              resolve(dataUrl);
            } catch {
              resolve(null);
            } finally {
              done();
            }
          };
          if (typeof requestAnimationFrame === "function") {
            requestAnimationFrame(run);
          } else {
            window.setTimeout(run, 0);
          }
        }),
    );
  });
}

/* -------------------------------------------------------------------------- */
/* Asset Preview Cache (backed by app-only `get_asset_preview`)               */
/* -------------------------------------------------------------------------- */

const assetPreviewCache = new Map<string, Promise<string | null>>();

function assetPreviewCacheKey(req: AssetPreviewRequest): string {
  if (req.bundledFile) {
    return `bundled:${req.thumb ? "thumb" : "full"}:${req.bundledFile}`;
  }
  if (typeof req.customAsset === "string") {
    return `custom:${req.customAsset}`;
  }
  if (req.customAsset) {
    return `custom:${req.customAsset.assetId}:${req.customAsset.ext ?? ""}`;
  }
  return "empty";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isValidTab(value: unknown): value is TabId {
  return typeof value === "string" && (TAB_IDS as readonly string[]).includes(value);
}

function defaultSettings(): SettingsStore {
  return {
    schemaVersion: 1,
    watcherEnabled: true,
    paused: false,
    language: "en",
    activeHostMode: "dark",
    cooldownMs: 1500,
    minSwapGapMs: 250,
    doneAutoReturnMs: 8000,
    workingTimeoutMs: 600000,
    passiveTranscriptTriggers: true,
    includeChildSessions: true,
    longRunMilestonesMs: [60000, 180000],
    contextHighThreshold: 0.85,
    reactionScope: "active",
    lockedSessionId: null,
    crossSessionSignals: {
      enabled: false,
      onDone: true,
      onError: true,
      onSubagentFinished: true,
      onLongRun: false,
      allowThemeSwitch: false,
    },
    chatStageMode: "matte",
    chatBackdropOpacity: 0.96,
    chatScrimOpacity: 0.56,
    chatScrimWidthPct: 72,
    chatScrimFeatherPct: 12,
    chatEffectBoost: 1.45,
  };
}

function defaultPins(): PinsStore {
  return {
    schemaVersion: 1,
    global: { dark: "deep-indigo", light: "alabaster-daylight" },
    projects: {},
    sessions: {},
    chats: {},
  };
}

function defaultWidgets(): WidgetsStore {
  return {
    schemaVersion: 1,
    enabled: true,
    dataSources: [
      {
        id: "demo-metrics",
        name: "Agent Push Metric",
        enabled: true,
        kind: "push",
        pollIntervalMs: 60000,
        timeoutMs: 3000,
        extract: [],
      },
    ],
    widgets: [
      {
        id: "demo-pill",
        name: "System Health",
        enabled: true,
        style: "glassPill",
        placement: "topCenter",
        surfaces: "both",
        opacity: 0.92,
        scale: 1,
        compactBelowPx: 560,
        minimalBelowPx: 380,
        reactToAnimations: true,
        hideOnReducedMotion: false,
        metrics: [
          {
            id: "m-cpu",
            label: "Capacity",
            sourceId: "demo-metrics",
            valueKey: "capacity",
            subtitleKey: "etaMin",
            subtitleFormat: "durationMin",
            unit: "%",
            min: 0,
            max: 100,
            direction: "higherIsBetter",
            warnThreshold: 30,
            critThreshold: 15,
            showSparkline: true,
          },
          {
            id: "m-lat",
            label: "Latency",
            sourceId: "demo-metrics",
            valueKey: "latency",
            unit: "ms",
            min: 0,
            max: 500,
            direction: "lowerIsBetter",
            warnThreshold: 250,
            critThreshold: 400,
            showSparkline: true,
          },
        ],
      },
    ],
    pushedData: {
      "demo-metrics": {
        updatedAt: Date.now(),
        values: { capacity: 82, etaMin: 95, latency: 118 },
        history: {
          capacity: [94, 92, 90, 88, 86, 85, 84, 82],
          latency: [142, 136, 128, 124, 130, 122, 120, 118],
        },
      },
    },
  };
}

function defaultWidgetSnapshots(store: WidgetsStore): Record<string, WidgetRuntimeDatum> {
  const out: Record<string, WidgetRuntimeDatum> = {};
  for (const [sourceId, rec] of Object.entries(store.pushedData)) {
    out[sourceId] = {
      sourceId,
      updatedAt: rec.updatedAt,
      status: rec.updatedAt > 0 ? "ok" : "pending",
      values: { ...rec.values },
      history: structuredClone(rec.history ?? {}),
    };
  }
  return out;
}

function demoActiveContext(): ActiveContextSnapshot {
  return {
    conversationId: "preview-session-01",
    title: "AGY Theme Studio Preview",
    sessionRootId: "preview-session-01",
    workspacePath: "/workspace/agy-theme-studio",
    lastUserViewMs: Date.now(),
    source: "standalone",
  };
}

/* -------------------------------------------------------------------------- */
/* Application Controller                                                     */
/* -------------------------------------------------------------------------- */

function parseUrlOverrides(): {
  tab?: TabId;
  lang?: Language;
  theme?: ThemeMode;
  preset?: string;
} {
  try {
    const params = new URLSearchParams(window.location.search);
    const rawTab = params.get("tab");
    const rawLang = params.get("lang");
    const rawTheme = params.get("theme");
    const rawPreset = params.get("preset");
    return {
      tab: isValidTab(rawTab) ? rawTab : undefined,
      lang: rawLang === "ru" || rawLang === "en" ? rawLang : undefined,
      theme: rawTheme === "light" || rawTheme === "dark" ? rawTheme : undefined,
      preset: rawPreset ?? undefined,
    };
  } catch {
    return {};
  }
}

const urlOverrides = parseUrlOverrides();
const initialThemes = BUILT_IN_PRESETS.map((p) => structuredClone(p));
const initialWidgets = defaultWidgets();

const state: StudioState = {
  connected: false,
  revision: "",
  language: urlOverrides.lang ?? "en",
  activeTab: urlOverrides.tab ?? "presets",
  themes: initialThemes,
  selectedThemeId:
    urlOverrides.preset && initialThemes.some((p) => p.id === urlOverrides.preset)
      ? urlOverrides.preset
      : initialThemes[0]?.id ?? "deep-indigo",
  publishedStaticIds: [],
  pins: defaultPins(),
  settings: {
    ...defaultSettings(),
    language: urlOverrides.lang ?? "en",
  },
  widgets: initialWidgets,
  widgetSnapshots: defaultWidgetSnapshots(initialWidgets),
  activeContext: demoActiveContext(),
  recentConversations: [
    {
      conversationId: "preview-session-01",
      title: "AGY Theme Studio Preview",
      lastUserViewMs: Date.now(),
      sessionRootId: "preview-session-01",
      workspacePath: "/workspace/agy-theme-studio",
    },
  ],
  conversationStatuses: {},
  liveState: {
    darkPresetId: "deep-indigo",
    lightPresetId: "alabaster-daylight",
    baseStatus: "idle",
    pulse: null,
  },
  diagnostics: {
    readOnlyPluginRoot: false,
    watcherDegraded: false,
    warnings: [],
  },
  applyBanner: null,
  saving: false,
};

if (urlOverrides.theme) {
  document.documentElement.dataset.theme = urlOverrides.theme;
}

const app = new App({ name: "AGY Theme Studio", version: "1.0.0" }, {});

let saveTimer: number | null = null;
let pollTimer: number | null = null;
let lastHostModeSent: ThemeMode | null = null;
let pendingSaveOpts: {
  allowCenterChatLayers?: boolean;
  autoFixContrast?: boolean;
} = {};

const activeCleanups: Array<() => void> = [];

function runActiveCleanups(): void {
  while (activeCleanups.length > 0) {
    const fn = activeCleanups.pop();
    try {
      fn?.();
    } catch {
      // Never block teardown on cleanup errors
    }
  }
}

window.addEventListener("pagehide", () => {
  runActiveCleanups();
});

/* -------------------------------------------------------------------------- */
/* DOM References                                                             */
/* -------------------------------------------------------------------------- */

const brandTitleEl = document.getElementById("brand-title")!;
const activeThemePillEl = document.getElementById("active-theme-pill") as HTMLButtonElement;
const connectionPillEl = document.getElementById("connection-pill")!;
const refreshBtnEl = document.getElementById("refresh-btn") as HTMLButtonElement;
const langToggleEl = document.getElementById("lang-toggle") as HTMLButtonElement;
const tabsNavEl = document.getElementById("studio-tabs")!;
const bannersEl = document.getElementById("global-banners")!;
const workspaceHostEl = document.getElementById("workspace-host")!;
const toastRegionEl = document.getElementById("toast-region")!;

/* -------------------------------------------------------------------------- */
/* Tool Response Parsing & State Ingestion                                    */
/* -------------------------------------------------------------------------- */

function extractToolPayload(result: unknown): Record<string, unknown> | null {
  if (!isRecord(result)) return null;
  if (isRecord(result.structuredContent)) {
    return result.structuredContent;
  }
  const content = result.content;
  if (Array.isArray(content)) {
    for (const block of content) {
      if (isRecord(block) && block.type === "text" && typeof block.text === "string") {
        try {
          const parsed: unknown = JSON.parse(block.text);
          if (isRecord(parsed)) return parsed;
        } catch {
          // Plain text content
        }
      }
    }
  }
  return null;
}

function extractToolError(result: unknown): string | null {
  if (!isRecord(result)) return null;
  if (result.isError !== true) return null;
  const content = result.content;
  if (Array.isArray(content)) {
    for (const block of content) {
      if (isRecord(block) && typeof block.text === "string" && block.text.trim()) {
        return block.text.trim();
      }
    }
  }
  return "Tool call failed";
}

function ingestSnapshot(data: Record<string, unknown>): void {
  if (typeof data.revision === "string" || typeof data.revision === "number") {
    state.revision = String(data.revision);
  }
  const incomingTab = data.tab ?? data.requestedTab;
  if (isValidTab(incomingTab)) {
    state.activeTab = incomingTab;
  }
  if (Array.isArray(data.themes) && data.themes.length > 0) {
    const validThemes = data.themes.filter(
      (item): item is ThemeRecipe =>
        isRecord(item) &&
        typeof item.id === "string" &&
        isRecord(item.seeds) &&
        isRecord(item.surfaces),
    );
    if (validThemes.length > 0) {
      state.themes = validThemes;
      if (!state.themes.some((th) => th.id === state.selectedThemeId)) {
        state.selectedThemeId = state.themes[0].id;
      }
    }
  }
  if (Array.isArray(data.publishedStaticIds)) {
    state.publishedStaticIds = data.publishedStaticIds.filter(
      (id): id is string => typeof id === "string",
    );
  }
  if (isRecord(data.pins) && isRecord(data.pins.global)) {
    state.pins = {
      schemaVersion: 1,
      global: (data.pins.global as ModePairPin) ?? {},
      projects: (data.pins.projects as Record<string, ModePairPin>) ?? {},
      sessions: (data.pins.sessions as Record<string, ModePairPin>) ?? {},
      chats: (data.pins.chats as Record<string, ModePairPin>) ?? {},
    };
  }
  if (isRecord(data.settings)) {
    const incoming = data.settings as Partial<SettingsStore>;
    state.settings = {
      ...state.settings,
      ...incoming,
      crossSessionSignals: isRecord(incoming.crossSessionSignals)
        ? { ...state.settings.crossSessionSignals, ...incoming.crossSessionSignals }
        : state.settings.crossSessionSignals,
    };
    if (
      !urlOverrides.lang &&
      (data.settings.language === "en" || data.settings.language === "ru")
    ) {
      state.language = data.settings.language;
      document.documentElement.lang = state.language;
    }
  }
  if ("activeContext" in data) {
    state.activeContext = isRecord(data.activeContext)
      ? {
          conversationId: String(data.activeContext.conversationId ?? ""),
          title: typeof data.activeContext.title === "string" ? data.activeContext.title : null,
          sessionRootId: typeof data.activeContext.sessionRootId === "string" ? data.activeContext.sessionRootId : null,
          workspacePath: typeof data.activeContext.workspacePath === "string" ? data.activeContext.workspacePath : null,
          lastUserViewMs: typeof data.activeContext.lastUserViewMs === "number" ? data.activeContext.lastUserViewMs : null,
          source: typeof data.activeContext.source === "string" ? data.activeContext.source : undefined,
          status: typeof data.activeContext.status === "string" ? data.activeContext.status : null,
          modelName: typeof data.activeContext.modelName === "string" ? data.activeContext.modelName : null,
          childCount: typeof data.activeContext.childCount === "number" ? data.activeContext.childCount : 0,
          isRunning: data.activeContext.isRunning === true,
        }
      : null;
  }
  if (Array.isArray(data.recentConversations)) {
    state.recentConversations = data.recentConversations
      .filter((c): c is Record<string, unknown> => isRecord(c) && typeof c.conversationId === "string")
      .map((c) => ({
        conversationId: String(c.conversationId),
        title: typeof c.title === "string" ? c.title : null,
        lastUserViewMs: typeof c.lastUserViewMs === "number" ? c.lastUserViewMs : null,
        sessionRootId: typeof c.sessionRootId === "string" ? c.sessionRootId : null,
        workspacePath: typeof c.workspacePath === "string" ? c.workspacePath : null,
        status: typeof c.status === "string" ? c.status : null,
        modelName: typeof c.modelName === "string" ? c.modelName : null,
        childCount: typeof c.childCount === "number" ? c.childCount : 0,
        isRunning: c.isRunning === true,
      }));
  }
  if (isRecord(data.conversationStatuses)) {
    const nextStatuses: Record<string, { baseStatus: BaseStatus; lastEventAt: number }> = {};
    for (const [id, entry] of Object.entries(data.conversationStatuses)) {
      if (isRecord(entry) && typeof entry.baseStatus === "string") {
        nextStatuses[id] = {
          baseStatus: entry.baseStatus as BaseStatus,
          lastEventAt: typeof entry.lastEventAt === "number" ? entry.lastEventAt : 0,
        };
      }
    }
    state.conversationStatuses = nextStatuses;
  }
  let annotationsAvailable: boolean | undefined;
  if (isRecord(data.liveState)) {
    const ls = data.liveState;
    if (typeof ls.annotationsAvailable === "boolean") {
      annotationsAvailable = ls.annotationsAvailable;
    }
    const slots = isRecord(ls.slots) ? ls.slots : null;
    const darkSlot = slots && isRecord(slots.dark) ? slots.dark : null;
    const lightSlot = slots && isRecord(slots.light) ? slots.light : null;

    const darkPresetId =
      darkSlot && typeof darkSlot.presetId === "string"
        ? darkSlot.presetId
        : typeof ls.darkPresetId === "string"
          ? ls.darkPresetId
          : isRecord(ls.dark) && typeof ls.dark.presetId === "string"
            ? ls.dark.presetId
            : state.liveState.darkPresetId;
    const lightPresetId =
      lightSlot && typeof lightSlot.presetId === "string"
        ? lightSlot.presetId
        : typeof ls.lightPresetId === "string"
          ? ls.lightPresetId
          : isRecord(ls.light) && typeof ls.light.presetId === "string"
            ? ls.light.presetId
            : state.liveState.lightPresetId;
    const baseStatus =
      typeof ls.activeStatus === "string"
        ? (ls.activeStatus as BaseStatus)
        : typeof ls.baseStatus === "string"
          ? (ls.baseStatus as BaseStatus)
          : state.liveState.baseStatus;
    const rawPulse = ls.activePulse ?? ls.pulse;
    state.liveState = {
      darkPresetId,
      lightPresetId,
      baseStatus,
      pulse: isRecord(rawPulse) ? (rawPulse as unknown as EffectPulse) : null,
    };
  }
  if (isRecord(data.widgets) && Array.isArray(data.widgets.widgets)) {
    const w = data.widgets;
    state.widgets = {
      schemaVersion: 1,
      enabled: typeof w.enabled === "boolean" ? w.enabled : true,
      dataSources: Array.isArray(w.dataSources)
        ? (w.dataSources as ExternalDataSourceConfig[])
        : [],
      widgets: w.widgets as WidgetConfig[],
      pushedData: isRecord(w.pushedData)
        ? (w.pushedData as WidgetsStore["pushedData"])
        : {},
    };
  } else if (Array.isArray(data.widgets)) {
    state.widgets = {
      ...state.widgets,
      enabled: typeof data.enabled === "boolean" ? data.enabled : state.widgets.enabled,
      dataSources: Array.isArray(data.dataSources)
        ? (data.dataSources as ExternalDataSourceConfig[])
        : state.widgets.dataSources,
      widgets: data.widgets as WidgetConfig[],
    };
  }
  const rawWidgetSnaps = isRecord(data.widgetSnapshots)
    ? data.widgetSnapshots
    : isRecord(data.snapshots)
      ? data.snapshots
      : null;
  if (rawWidgetSnaps) {
    const nextSnaps: Record<string, WidgetRuntimeDatum> = {};
    for (const [sid, val] of Object.entries(rawWidgetSnaps)) {
      if (isRecord(val) && isRecord(val.values)) {
        nextSnaps[sid] = {
          sourceId: typeof val.sourceId === "string" ? val.sourceId : sid,
          updatedAt: typeof val.updatedAt === "number" ? val.updatedAt : 0,
          status:
            val.status === "ok" ||
            val.status === "stale" ||
            val.status === "error" ||
            val.status === "pending"
              ? val.status
              : "pending",
          ...(typeof val.error === "string" ? { error: val.error } : {}),
          values: val.values as Record<string, string | number | null>,
          history: isRecord(val.history)
            ? (val.history as Record<string, number[]>)
            : {},
        };
      }
    }
    state.widgetSnapshots = nextSnaps;
  }
  if (isRecord(data.diagnostics)) {
    const rawWarnings = Array.isArray(data.diagnostics.recoveryWarnings)
      ? data.diagnostics.recoveryWarnings
      : Array.isArray(data.diagnostics.warnings)
        ? data.diagnostics.warnings
        : [];
    state.diagnostics = {
      readOnlyPluginRoot: Boolean(
        data.diagnostics.readOnly ?? data.diagnostics.readOnlyPluginRoot,
      ),
      watcherDegraded: Boolean(
        data.diagnostics.watcherDegraded ?? (annotationsAvailable === false),
      ),
      warnings: rawWarnings.filter((w): w is string => typeof w === "string"),
    };
  }
}

async function callServerTool(
  name: string,
  args: Record<string, unknown> = {},
  silent = false,
): Promise<Record<string, unknown> | null> {
  if (!state.connected) return null;
  try {
    const res = await app.callServerTool({ name, arguments: args });
    const errText = extractToolError(res);
    if (errText) {
      if (!silent) notify(errText, "error");
      return null;
    }
    return extractToolPayload(res);
  } catch (err) {
    if (!silent) {
      const msg = err instanceof Error ? err.message : String(err);
      notify(msg, "error");
    }
    return null;
  }
}

/* -------------------------------------------------------------------------- */
/* Notifications & Rendering                                                  */
/* -------------------------------------------------------------------------- */

function notify(message: string, kind: "info" | "success" | "error" = "info"): void {
  const toast = el("div", {
    className: `toast${kind === "error" ? " toast--error" : kind === "success" ? " toast--success" : ""}`,
    text: message,
  });
  toastRegionEl.appendChild(toast);
  window.setTimeout(() => {
    toast.classList.add("toast--leaving");
    window.setTimeout(() => toast.remove(), 170);
  }, 3400);
}

function renderBanners(): void {
  bannersEl.replaceChildren();
  const banners: HTMLElement[] = [];

  if (state.applyBanner) {
    const ab = state.applyBanner;
    const isMismatch = ab.kind === "modeMismatch";
    const isHostPreset = ab.kind === "hostPreset";
    const modeLabel = t(
      state.language,
      ab.mode === "dark" ? "app.mode.dark" : "app.mode.light",
    );
    const hostModeLabel = t(
      state.language,
      (ab.hostMode ?? (ab.mode === "dark" ? "light" : "dark")) === "dark"
        ? "app.mode.dark"
        : "app.mode.light",
    );
    const titleText = isMismatch
      ? t(state.language, "banner.modeMismatchTitle", {
          mode: modeLabel,
          hostMode: hostModeLabel,
        })
      : isHostPreset
        ? t(state.language, "banner.hostPresetTitle")
        : t(state.language, "banner.seedsChangedTitle");
    const descText = isMismatch
      ? t(state.language, "banner.modeMismatchBody", {
          name: ab.themeName,
          mode: modeLabel,
          hostMode: hostModeLabel,
        })
      : ab.hint && ab.hint.trim().length > 0
        ? ab.hint
        : t(state.language, isHostPreset ? "banner.hostPresetBody" : "banner.seedsChangedBody");

    const actions = el("div", { className: "workspace-bar__group" });
    if (ab.themeId && !isMismatch) {
      const pubBtn = el("button", {
        className: "btn btn--xs",
        text: t(state.language, "app.publishStatic"),
        attrs: { type: "button" },
      });
      pubBtn.addEventListener("click", () => {
        void studioCtx.applyTheme(ab.themeId!, true);
      });
      actions.appendChild(pubBtn);
    }
    const dismissBtn = el(
      "button",
      {
        className: "btn btn--ghost btn--icon-xs",
        attrs: { type: "button", "aria-label": t(state.language, "app.dismiss"), title: t(state.language, "app.dismiss") },
      },
      icon("x", 13),
    );
    dismissBtn.addEventListener("click", () => {
      state.applyBanner = null;
      renderBanners();
    });
    actions.appendChild(dismissBtn);

    banners.push(
      el(
        "div",
        { className: `banner ${isMismatch ? "banner--warning" : "banner--info"}` },
        el(
          "div",
          { className: "banner__lead" },
          icon(isMismatch ? "warning" : "info", 14),
          el(
            "div",
            { className: "banner__body" },
            el("div", { className: "banner__title", text: titleText }),
            el("div", { className: "banner__desc", text: descText }),
          ),
        ),
        actions,
      ),
    );
  }

  if (state.diagnostics.readOnlyPluginRoot) {
    banners.push(
      el(
        "div",
        { className: "banner banner--warning" },
        el(
          "div",
          { className: "banner__lead" },
          icon("warning", 14),
          el(
            "div",
            { className: "banner__body" },
            el("div", {
              className: "banner__desc",
              text: t(state.language, "banner.readOnlyPluginRoot"),
            }),
          ),
        ),
      ),
    );
  }

  for (const b of banners) {
    bannersEl.appendChild(b);
  }
  bannersEl.hidden = banners.length === 0;
}

function renderChrome(): void {
  document.documentElement.lang = state.language;
  brandTitleEl.textContent = t(state.language, "app.title");

  const selected = getSelectedTheme();
  const modeText = t(
    state.language,
    selected.mode === "dark" ? "app.mode.dark" : "app.mode.light",
  );
  const dot = el("span", { className: "active-chip__dot" });
  dot.style.backgroundColor = selected.seeds.primary;
  activeThemePillEl.replaceChildren(
    dot,
    el("span", {
      className: "active-chip__name",
      text: state.saving ? t(state.language, "app.saving") : selected.name,
    }),
    el("span", { className: "active-chip__mode", text: modeText }),
  );
  activeThemePillEl.title = `${selected.name} (${modeText})`;

  const connLabel = state.connected
    ? t(state.language, "app.connected")
    : t(state.language, "app.standalone");
  connectionPillEl.className = `conn-indicator${state.connected ? " conn-indicator--live" : ""}`;
  connectionPillEl.title = connLabel;
  connectionPillEl.replaceChildren(
    el("span", { className: "conn-indicator__dot" }),
    el("span", { className: "conn-indicator__label", text: connLabel }),
  );

  refreshBtnEl.replaceChildren(icon("refresh", 14));
  refreshBtnEl.title = t(state.language, "app.refresh");
  refreshBtnEl.setAttribute("aria-label", t(state.language, "app.refresh"));

  langToggleEl.textContent = state.language === "en" ? "RU" : "EN";

  const tabButtons = tabsNavEl.querySelectorAll<HTMLButtonElement>(".studio-tab");
  for (const btn of tabButtons) {
    const tabId = btn.dataset.tab as TabId | undefined;
    if (!tabId) continue;
    const isActive = tabId === state.activeTab;
    btn.textContent = t(state.language, `tab.${tabId}`);
    btn.setAttribute("aria-selected", String(isActive));
    btn.tabIndex = isActive ? 0 : -1;
  }

  renderBanners();
}

function renderWorkspace(): void {
  runActiveCleanups();
  workspaceHostEl.replaceChildren();
  switch (state.activeTab) {
    case "presets":
      renderPresetsTab(workspaceHostEl, studioCtx);
      break;
    case "palette":
      renderPaletteTab(workspaceHostEl, studioCtx);
      break;
    case "wallpapers":
      renderWallpapersTab(workspaceHostEl, studioCtx);
      break;
    case "reactions":
      renderReactionsTab(workspaceHostEl, studioCtx);
      break;
    case "pins":
      renderPinsTab(workspaceHostEl, studioCtx);
      break;
    case "widgets":
      renderWidgetsTab(workspaceHostEl, studioCtx);
      break;
  }
}

function render(): void {
  renderChrome();
  renderWorkspace();
}

/* -------------------------------------------------------------------------- */
/* Studio Context Actions                                                     */
/* -------------------------------------------------------------------------- */

function getSelectedTheme(): ThemeRecipe {
  const found = state.themes.find((th) => th.id === state.selectedThemeId);
  if (found) return found;
  if (state.themes.length > 0) {
    state.selectedThemeId = state.themes[0].id;
    return state.themes[0];
  }
  const fallback = structuredClone(BUILT_IN_PRESETS[0]);
  state.themes = [fallback];
  state.selectedThemeId = fallback.id;
  return fallback;
}

function upsertLocalTheme(recipe: ThemeRecipe): void {
  const idx = state.themes.findIndex((th) => th.id === recipe.id);
  if (idx >= 0) {
    state.themes[idx] = recipe;
  } else {
    state.themes.push(recipe);
  }
}

async function flushSave(recipe: ThemeRecipe): Promise<void> {
  const opts = { ...pendingSaveOpts };
  pendingSaveOpts = {};
  await studioCtx.saveTheme(recipe, opts);
}

const studioCtx: StudioContext = {
  state,

  tr(key, vars) {
    return t(state.language, key, vars);
  },

  getSelectedTheme,

  registerCleanup(fn) {
    activeCleanups.push(fn);
  },

  selectTheme(id, switchTab) {
    if (state.themes.some((th) => th.id === id)) {
      state.selectedThemeId = id;
    }
    if (switchTab) {
      state.activeTab = switchTab;
    }
    render();
    if (state.connected) {
      void callServerTool("get_theme", { themeId: state.selectedThemeId }, true).then((res) => {
        if (res && isRecord(res.recipe) && typeof res.recipe.id === "string") {
          upsertLocalTheme(res.recipe as unknown as ThemeRecipe);
          renderChrome();
        }
      });
    }
  },

  setActiveTab(tab) {
    if (state.activeTab === tab) return;
    state.activeTab = tab;
    render();
  },

  async mutateSelectedTheme(mutator, opts) {
    const current = getSelectedTheme();
    const draft = structuredClone(current);
    mutator(draft);
    draft.updatedAt = new Date().toISOString();
    draft.revision = (draft.revision || 1) + 1;
    upsertLocalTheme(draft);

    if (opts?.allowCenterChatLayers !== undefined) {
      pendingSaveOpts.allowCenterChatLayers = opts.allowCenterChatLayers;
    }
    if (opts?.autoFixContrast !== undefined) {
      pendingSaveOpts.autoFixContrast = opts.autoFixContrast;
    }

    if (opts?.rerender !== false) {
      render();
    } else {
      renderChrome();
    }

    if (saveTimer !== null) {
      window.clearTimeout(saveTimer);
      saveTimer = null;
    }

    if (opts?.immediate) {
      await flushSave(draft);
    } else {
      saveTimer = window.setTimeout(() => {
        saveTimer = null;
        void flushSave(getSelectedTheme());
      }, 360);
    }
  },

  async saveTheme(recipe, opts) {
    state.saving = true;
    renderChrome();
    try {
      if (!state.connected) {
        let next = structuredClone(recipe);
        if (opts?.autoFixContrast) {
          next = autoFixThemeContrast(next).recipe;
        }
        next.updatedAt = new Date().toISOString();
        upsertLocalTheme(next);
        return next;
      }

      const payload = await callServerTool("save_theme", {
        recipe,
        autoFixContrast: opts?.autoFixContrast,
        allowCenterChatLayers: opts?.allowCenterChatLayers,
      });
      if (!payload) return null;

      const saved = (
        isRecord(payload.recipe)
          ? payload.recipe
          : isRecord(payload.theme)
            ? payload.theme
            : recipe
      ) as unknown as ThemeRecipe;
      upsertLocalTheme(saved);
      return saved;
    } finally {
      state.saving = false;
      renderChrome();
    }
  },

  async deleteOrResetTheme(themeId) {
    const existing = state.themes.find((th) => th.id === themeId);
    if (!existing) return;

    if (!state.connected) {
      if (existing.builtIn) {
        const fresh = getBuiltInPreset(themeId);
        if (fresh) upsertLocalTheme(fresh);
        notify(t(state.language, "presets.toast.reset", { name: existing.name }), "success");
      } else {
        state.themes = state.themes.filter((th) => th.id !== themeId);
        if (state.selectedThemeId === themeId) {
          state.selectedThemeId = state.themes[0]?.id ?? "deep-indigo";
        }
        notify(t(state.language, "presets.toast.deleted", { name: existing.name }), "success");
      }
      render();
      return;
    }

    const res = await callServerTool("delete_theme", { themeId });
    if (res) {
      notify(
        t(
          state.language,
          existing.builtIn ? "presets.toast.reset" : "presets.toast.deleted",
          { name: existing.name },
        ),
        "success",
      );
      await studioCtx.refreshState();
    }
  },

  async applyTheme(themeId, publishStatic) {
    const target = state.themes.find((th) => th.id === themeId);
    if (!target) return;

    const hostMode = state.settings.activeHostMode;
    const localMismatch = hostMode !== null && hostMode !== target.mode;

    if (!state.connected) {
      const prevId =
        target.mode === "dark"
          ? state.liveState.darkPresetId
          : state.liveState.lightPresetId;
      const seedsChanged = prevId !== target.id;
      if (target.mode === "dark") {
        state.liveState.darkPresetId = target.id;
      } else {
        state.liveState.lightPresetId = target.id;
      }
      if (publishStatic === true && !state.publishedStaticIds.includes(target.id)) {
        state.publishedStaticIds.push(target.id);
      }
      if (publishStatic === false) {
        state.publishedStaticIds = state.publishedStaticIds.filter((id) => id !== target.id);
      }
      if (localMismatch) {
        state.applyBanner = {
          kind: "modeMismatch",
          themeName: target.name,
          themeId: target.id,
          mode: target.mode,
          hostMode,
        };
      } else if (seedsChanged) {
        state.applyBanner = {
          kind: "seedsChanged",
          themeName: target.name,
          themeId: target.id,
          mode: target.mode,
        };
      } else {
        state.applyBanner = {
          kind: "hostPreset",
          themeName: target.name,
          themeId: target.id,
          mode: target.mode,
        };
      }
      notify(
        publishStatic === true
          ? t(state.language, "presets.toast.published", { name: target.name })
          : t(state.language, "presets.toast.applied", {
              name: target.name,
              mode: t(state.language, target.mode === "dark" ? "app.mode.dark" : "app.mode.light"),
            }),
        "success",
      );
      render();
      return;
    }

    const args: Record<string, unknown> = { themeId };
    if (publishStatic !== undefined) {
      args.publishStatic = publishStatic;
    }
    const res = await callServerTool("apply_theme", args);
    if (!res) return;

    const serverHostMode =
      res.activeHostMode === "dark" || res.activeHostMode === "light"
        ? res.activeHostMode
        : hostMode;
    const isModeMismatch = res.modeMismatch === true || localMismatch;

    if (isModeMismatch) {
      state.applyBanner = {
        kind: "modeMismatch",
        themeName: target.name,
        themeId: target.id,
        mode: target.mode,
        hostMode: serverHostMode,
        hint: typeof res.applyHint === "string" ? res.applyHint : undefined,
      };
    } else if (res.seedsChanged === true) {
      state.applyBanner = {
        kind: "seedsChanged",
        themeName: target.name,
        themeId: target.id,
        mode: target.mode,
        hint: typeof res.applyHint === "string" ? res.applyHint : undefined,
      };
    } else if (typeof res.hostPresetHint === "string" && res.hostPresetHint.trim()) {
      state.applyBanner = {
        kind: "hostPreset",
        themeName: target.name,
        themeId: target.id,
        mode: target.mode,
        hint: res.hostPresetHint,
      };
    } else {
      state.applyBanner = null;
    }

    if (publishStatic === true && res.capped === true) {
      notify(
        state.language === "ru"
          ? "Достигнут лимит 30 статических пресетов — тема применена только в живой слот."
          : "Static preset limit (30) reached — applied to live slot only.",
        "error",
      );
    } else {
      notify(
        publishStatic === true
          ? t(state.language, "presets.toast.published", { name: target.name })
          : t(state.language, "presets.toast.applied", {
              name: target.name,
              mode: t(state.language, target.mode === "dark" ? "app.mode.dark" : "app.mode.light"),
            }),
        isModeMismatch ? "info" : "success",
      );
    }
    await studioCtx.refreshState();
  },

  async pinTheme(args) {
    if (!state.connected) {
      const nextPair: ModePairPin = { ...(args.pair ?? {}) };
      if (args.presetId) {
        const th = state.themes.find((item) => item.id === args.presetId);
        if (th) nextPair[th.mode] = th.id;
      }
      if (args.scope === "global") {
        state.pins.global = { ...state.pins.global, ...nextPair };
      } else {
        const key =
          args.targetId ||
          (args.scope === "project"
            ? state.activeContext?.workspacePath ?? ""
            : args.scope === "session"
              ? state.activeContext?.sessionRootId ?? ""
              : state.activeContext?.conversationId ?? "");
        if (key) {
          const map =
            args.scope === "project"
              ? state.pins.projects
              : args.scope === "session"
                ? state.pins.sessions
                : state.pins.chats;
          map[key] = { ...(map[key] ?? {}), ...nextPair };
        }
      }
      notify(t(state.language, "pins.toast.pinned", { scope: args.scope }), "success");
      render();
      return;
    }

    const res = await callServerTool("pin_theme", args as Record<string, unknown>);
    if (res) {
      notify(t(state.language, "pins.toast.pinned", { scope: args.scope }), "success");
      await studioCtx.refreshState();
    }
  },

  async unpinTheme(args) {
    if (!state.connected) {
      if (args.scope === "global") {
        if (args.mode) delete state.pins.global[args.mode];
        else state.pins.global = {};
      } else if (args.targetId) {
        const map =
          args.scope === "project"
            ? state.pins.projects
            : args.scope === "session"
              ? state.pins.sessions
              : state.pins.chats;
        if (args.mode && map[args.targetId]) {
          delete map[args.targetId][args.mode];
          if (!map[args.targetId].dark && !map[args.targetId].light) {
            delete map[args.targetId];
          }
        } else {
          delete map[args.targetId];
        }
      }
      notify(t(state.language, "pins.toast.unpinned", { scope: args.scope }), "success");
      render();
      return;
    }

    const res = await callServerTool("unpin_theme", args as Record<string, unknown>);
    if (res) {
      notify(t(state.language, "pins.toast.unpinned", { scope: args.scope }), "success");
      await studioCtx.refreshState();
    }
  },

  async triggerEffect(args) {
    if (!state.connected) {
      const now = Date.now();
      state.liveState.pulse = {
        nonce: `preview-${now}`,
        trigger: "agentCustom",
        color: args.color,
        animation: args.animation ?? "waterRippleUp",
        ...(args.placement ? { placement: args.placement } : {}),
        intensity: args.intensity ?? 0.36,
        durationMs: args.durationMs ?? 2600,
        createdAt: now,
        expiresAt: now + (args.durationMs ?? 2600),
        ...(args.customSvgFragment !== undefined
          ? { customSvgFragment: args.customSvgFragment }
          : {}),
      };
      notify(
        t(state.language, "reactions.testSent", {
          effect: args.effect,
          animation: args.animation ?? "default",
        }),
        "success",
      );
      return;
    }

    const res = await callServerTool("trigger_effect", args as Record<string, unknown>);
    if (res) {
      notify(
        t(state.language, "reactions.testSent", {
          effect: args.effect,
          animation: args.animation ?? "default",
        }),
        "success",
      );
    }
  },

  async exportTheme(themeId) {
    const theme = state.themes.find((th) => th.id === themeId);
    if (!theme) return null;

    if (!state.connected) {
      return {
        bundleJson: JSON.stringify(
          { schemaVersion: 1, exportedAt: new Date().toISOString(), theme },
          null,
          2,
        ),
      };
    }

    const res = await callServerTool("export_theme", { themeId });
    if (!res) return null;

    const bundleJson =
      res.inline === false
        ? ""
        : typeof res.json === "string"
          ? res.json
          : typeof res.bundleJson === "string"
            ? res.bundleJson
            : isRecord(res.bundle)
              ? JSON.stringify(res.bundle, null, 2)
              : "";

    const warningsList = Array.isArray(res.warnings)
      ? res.warnings.filter((w): w is string => typeof w === "string")
      : [];
    const noteParts: string[] = [];
    if (res.inline === false && typeof res.filePath === "string") {
      noteParts.push(`Saved bundle to disk: ${res.filePath}`);
    }
    if (typeof res.note === "string" && res.note.trim().length > 0) {
      noteParts.push(res.note.trim());
    }
    if (warningsList.length > 0) {
      noteParts.push(...warningsList);
    }
    const note = noteParts.length > 0 ? noteParts.join(" ") : undefined;
    return { bundleJson, note };
  },

  async importTheme(bundleJson) {
    if (!state.connected) {
      try {
        const parsed = JSON.parse(bundleJson) as Record<string, unknown>;
        const candidate = (
          isRecord(parsed.recipe)
            ? parsed.recipe
            : isRecord(parsed.theme)
              ? parsed.theme
              : parsed
        ) as unknown as ThemeRecipe;
        if (!candidate || typeof candidate.id !== "string" || !isRecord(candidate.seeds)) {
          notify("Invalid theme JSON bundle", "error");
          return null;
        }
        candidate.builtIn = false;
        upsertLocalTheme(candidate);
        state.selectedThemeId = candidate.id;
        notify(t(state.language, "presets.toast.imported", { name: candidate.name }), "success");
        render();
        return candidate;
      } catch (err) {
        notify(err instanceof Error ? err.message : "Invalid JSON", "error");
        return null;
      }
    }

    try {
      JSON.parse(bundleJson);
    } catch {
      notify("Invalid JSON syntax", "error");
      return null;
    }

    const res = await callServerTool("import_theme", {
      json: bundleJson,
    });
    if (!res) return null;

    const imported = (
      isRecord(res.recipe) ? res.recipe : isRecord(res.theme) ? res.theme : null
    ) as unknown as ThemeRecipe | null;
    if (imported) {
      notify(t(state.language, "presets.toast.imported", { name: imported.name }), "success");
      state.selectedThemeId = imported.id;
    }
    await studioCtx.refreshState();
    return imported;
  },

  async importLocalPlugins() {
    if (!state.connected) {
      notify(t(state.language, "presets.toast.noLocalPlugins"), "info");
      return 0;
    }
    const res = await callServerTool("import_local_plugins", {});
    if (!res) return 0;
    const count =
      typeof res.importedCount === "number"
        ? res.importedCount
        : Array.isArray(res.imported)
          ? res.imported.length
          : 0;
    notify(
      count > 0
        ? t(state.language, "presets.toast.importedPlugins", { count })
        : t(state.language, "presets.toast.noLocalPlugins"),
      count > 0 ? "success" : "info",
    );
    await studioCtx.refreshState();
    return count;
  },

  async updateSettings(patch) {
    state.settings = {
      ...state.settings,
      ...patch,
      ...(patch.crossSessionSignals
        ? {
            crossSessionSignals: {
              ...state.settings.crossSessionSignals,
              ...patch.crossSessionSignals,
            },
          }
        : {}),
    };
    if (patch.language === "en" || patch.language === "ru") {
      state.language = patch.language;
    }
    render();

    if (state.connected) {
      const res = await callServerTool("app_update_settings", patch as Record<string, unknown>);
      if (res && isRecord(res.settings)) {
        const rs = res.settings as Partial<SettingsStore>;
        state.settings = {
          ...state.settings,
          ...rs,
          ...(isRecord(rs.crossSessionSignals)
            ? {
                crossSessionSignals: {
                  ...state.settings.crossSessionSignals,
                  ...rs.crossSessionSignals,
                },
              }
            : {}),
        };
        renderChrome();
      }
    }
  },

  async previewSurfaceSvg(recipe, surface, runtime) {
    if (state.connected) {
      const res = await callServerTool(
        "app_preview_svg",
        {
          recipe,
          surface,
          ...(runtime
            ? { baseStatus: runtime.baseStatus, pulse: runtime.pulse }
            : {}),
        },
        true,
      );
      if (res && typeof res.svg === "string") {
        const byteLength =
          typeof res.byteLength === "number"
            ? res.byteLength
            : new TextEncoder().encode(res.svg).length;
        return { svg: res.svg, byteLength };
      }
    }
    return compileSvgLocal(recipe, surface, runtime);
  },

  async checkContrast(recipe) {
    if (state.connected) {
      const res = await callServerTool("app_check_contrast", { recipe }, true);
      if (res && isRecord(res.contrast) && Array.isArray(res.contrast.checks)) {
        return res.contrast as unknown as ContrastReport;
      }
      if (res && isRecord(res.report) && Array.isArray(res.report.checks)) {
        return res.report as unknown as ContrastReport;
      }
      if (res && Array.isArray(res.checks)) {
        return res as unknown as ContrastReport;
      }
    }
    return evaluateThemeContrast(recipe);
  },

  async uploadAsset(file) {
    if (!state.connected) {
      const byteLength = Math.floor((file.dataBase64.length * 3) / 4);
      const ref: CustomAssetRef = {
        assetId: `local-${Date.now()}`,
        mime: file.mime,
        ext: file.ext,
        byteLength,
        originalName: file.filename,
      };
      assetPreviewCache.set(
        assetPreviewCacheKey({ customAsset: { assetId: ref.assetId, ext: ref.ext } }),
        Promise.resolve(`data:${file.mime};base64,${file.dataBase64}`),
      );
      notify(
        t(state.language, "wallpapers.customAssetUploaded", {
          name: file.filename,
          size: formatBytes(byteLength),
        }),
        "success",
      );
      return ref;
    }

    const res = await callServerTool("app_upload_asset", {
      themeId: getSelectedTheme().id,
      surface: file.surface,
      filename: file.filename,
      dataBase64: file.dataBase64,
    });
    if (!res) return null;

    const asset = (
      isRecord(res.asset) ? res.asset : isRecord(res.customAsset) ? res.customAsset : res
    ) as unknown as CustomAssetRef;
    if (asset && typeof asset.assetId === "string") {
      assetPreviewCache.delete(
        assetPreviewCacheKey({ customAsset: { assetId: asset.assetId, ext: asset.ext } }),
      );
      notify(
        t(state.language, "wallpapers.customAssetUploaded", {
          name: asset.originalName ?? file.filename,
          size: formatBytes(asset.byteLength ?? 0),
        }),
        "success",
      );
      return asset;
    }
    return null;
  },

  async getAssetPreview(req) {
    if (!req.bundledFile && !req.customAsset) return null;
    const key = assetPreviewCacheKey(req);
    const cached = assetPreviewCache.get(key);
    if (cached) return cached;

    if (!state.connected) {
      return null;
    }

    const promise = (async (): Promise<string | null> => {
      try {
        const res = await app.callServerTool({
          name: "get_asset_preview",
          arguments: req as unknown as Record<string, unknown>,
        });
        if (extractToolError(res)) return null;
        const payload = extractToolPayload(res);
        if (payload && typeof payload.dataUrl === "string" && payload.dataUrl.startsWith("data:")) {
          return payload.dataUrl;
        }
        return null;
      } catch {
        return null;
      }
    })();

    if (assetPreviewCache.size > 120) {
      const oldest = assetPreviewCache.keys().next().value;
      if (oldest) assetPreviewCache.delete(oldest);
    }
    assetPreviewCache.set(key, promise);
    const result = await promise;
    if (!result) {
      // Do not permanently pin transient misses
      assetPreviewCache.delete(key);
    }
    return result;
  },

  async bakeShaderWallpaper(args) {
    if (!state.connected) {
      return {
        ok: false,
        capabilityMissing: true,
        error: t(state.language, "shader.bake.standalone"),
      };
    }

    try {
      const res = await app.callServerTool({
        name: "bake_shader_wallpaper",
        arguments: args as unknown as Record<string, unknown>,
      });
      const payload = extractToolPayload(res);
      const errText = extractToolError(res);

      if (errText || (payload && payload.ok === false)) {
        return {
          ok: false,
          capabilityMissing: Boolean(payload?.capabilityMissing),
          error: errText ?? (typeof payload?.error === "string" ? payload.error : "Bake failed"),
        };
      }

      const asset = isRecord(payload?.asset)
        ? (payload!.asset as unknown as CustomAssetRef)
        : undefined;
      const savedRecipe = isRecord(payload?.recipe)
        ? (payload!.recipe as unknown as ThemeRecipe)
        : undefined;
      if (savedRecipe) {
        upsertLocalTheme(savedRecipe);
      }
      if (asset) {
        assetPreviewCache.delete(
          assetPreviewCacheKey({ customAsset: { assetId: asset.assetId, ext: asset.ext } }),
        );
      }
      return {
        ok: true,
        asset,
        recipe: savedRecipe,
        byteLength: typeof payload?.byteLength === "number" ? payload.byteLength : asset?.byteLength,
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  },

  async listWidgets() {
    if (!state.connected) {
      render();
      return;
    }
    const res = await callServerTool("list_widgets", { includeSnapshots: true });
    if (res) {
      ingestSnapshot(res);
      render();
    }
  },

  async manageDataSource(args) {
    if (!state.connected) {
      if (args.action === "upsert" && args.source) {
        const copy = structuredClone(args.source);
        const idx = state.widgets.dataSources.findIndex((s) => s.id === copy.id);
        if (idx >= 0) state.widgets.dataSources[idx] = copy;
        else state.widgets.dataSources.push(copy);
        if (!state.widgetSnapshots[copy.id]) {
          state.widgetSnapshots[copy.id] = {
            sourceId: copy.id,
            updatedAt: 0,
            status: "pending",
            values: {},
            history: {},
          };
        }
        render();
        return { ok: true, snapshot: state.widgetSnapshots[copy.id] };
      }
      if (args.action === "delete") {
        const targetId = args.sourceId ?? args.source?.id;
        if (targetId) {
          state.widgets.dataSources = state.widgets.dataSources.filter(
            (s) => s.id !== targetId,
          );
          delete state.widgets.pushedData[targetId];
          delete state.widgetSnapshots[targetId];
        }
        render();
        return { ok: true };
      }
      if (args.action === "test") {
        const sid = args.source?.id ?? args.sourceId ?? "";
        const snap = state.widgetSnapshots[sid];
        return {
          ok: true,
          status: snap?.status ?? "ok",
          values: snap ? { ...snap.values } : {},
          durationMs: 1,
        };
      }
      // refresh
      const now = Date.now();
      if (args.sourceId && state.widgetSnapshots[args.sourceId]) {
        state.widgetSnapshots[args.sourceId].updatedAt = now;
        render();
        return { ok: true, snapshot: state.widgetSnapshots[args.sourceId] };
      }
      render();
      return { ok: true };
    }

    const payloadArgs: Record<string, unknown> = { action: args.action };
    if (args.source) payloadArgs.source = args.source;
    if (args.sourceId) payloadArgs.sourceId = args.sourceId;

    try {
      const res = await app.callServerTool({
        name: "manage_data_source",
        arguments: payloadArgs,
      });
      const payload = extractToolPayload(res);
      const errText = extractToolError(res);

      if (errText || (payload && payload.ok === false)) {
        const errMsg =
          errText ??
          (typeof payload?.error === "string" ? payload.error : "Operation failed");
        if (args.action !== "test") {
          notify(errMsg, "error");
        }
        return {
          ok: false,
          status: "error",
          error: errMsg,
          durationMs:
            typeof payload?.durationMs === "number" ? payload.durationMs : undefined,
        };
      }

      if (payload) {
        if (Array.isArray(payload.dataSources)) {
          state.widgets.dataSources =
            payload.dataSources as ExternalDataSourceConfig[];
        }
        if (isRecord(payload.snapshot) && typeof payload.snapshot.sourceId === "string") {
          state.widgetSnapshots[payload.snapshot.sourceId] =
            payload.snapshot as unknown as WidgetRuntimeDatum;
        }
        if (isRecord(payload.snapshots)) {
          ingestSnapshot({ snapshots: payload.snapshots });
        }
      }
      if (args.action !== "test") {
        await studioCtx.listWidgets();
      }
      return {
        ok: true,
        status:
          typeof payload?.status === "string"
            ? (payload.status as WidgetRuntimeDatum["status"])
            : "ok",
        values: isRecord(payload?.values)
          ? (payload.values as Record<string, string | number | null>)
          : undefined,
        durationMs:
          typeof payload?.durationMs === "number" ? payload.durationMs : undefined,
        snapshot: isRecord(payload?.snapshot)
          ? (payload.snapshot as unknown as WidgetRuntimeDatum)
          : null,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (args.action !== "test") notify(msg, "error");
      return { ok: false, status: "error", error: msg };
    }
  },

  async manageWidget(args) {
    if (!state.connected) {
      if (args.action === "set_global" && typeof args.enabled === "boolean") {
        state.widgets.enabled = args.enabled;
      } else if (args.action === "upsert" && args.widget) {
        const copy = structuredClone(args.widget);
        const idx = state.widgets.widgets.findIndex((w) => w.id === copy.id);
        if (idx >= 0) state.widgets.widgets[idx] = copy;
        else state.widgets.widgets.push(copy);
      } else if (args.action === "delete") {
        const targetId = args.widgetId ?? args.widget?.id;
        if (targetId) {
          state.widgets.widgets = state.widgets.widgets.filter(
            (w) => w.id !== targetId,
          );
        }
      }
      render();
      return true;
    }

    const payloadArgs: Record<string, unknown> = { action: args.action };
    if (args.widget) payloadArgs.widget = args.widget;
    if (args.widgetId) payloadArgs.widgetId = args.widgetId;
    if (typeof args.enabled === "boolean") payloadArgs.enabled = args.enabled;

    const res = await callServerTool("manage_widget", payloadArgs);
    if (!res) return false;
    ingestSnapshot(res);
    render();
    return true;
  },

  async pushWidgetData(sourceId, values) {
    if (!state.connected) {
      const now = Date.now();
      const prevSnap = state.widgetSnapshots[sourceId] ?? {
        sourceId,
        updatedAt: now,
        status: "ok" as const,
        values: {},
        history: {},
      };
      const nextValues = { ...prevSnap.values, ...values };
      const nextHistory: Record<string, number[]> = structuredClone(
        prevSnap.history,
      );
      for (const [k, v] of Object.entries(values)) {
        if (typeof v === "number" && Number.isFinite(v)) {
          const arr = nextHistory[k] ? [...nextHistory[k]] : [];
          arr.push(v);
          nextHistory[k] = arr.slice(-12);
        }
      }
      state.widgetSnapshots[sourceId] = {
        sourceId,
        updatedAt: now,
        status: "ok",
        values: nextValues,
        history: nextHistory,
      };
      state.widgets.pushedData[sourceId] = {
        updatedAt: now,
        values: nextValues,
        history: nextHistory,
      };
      render();
      return true;
    }

    const res = await callServerTool("push_widget_data", { sourceId, values });
    if (!res) return false;
    await studioCtx.listWidgets();
    return true;
  },

  async refreshState() {
    if (!state.connected) {
      render();
      return;
    }
    const snapshot = await callServerTool("app_get_state", {});
    if (snapshot) {
      ingestSnapshot(snapshot);
      render();
      return;
    }
    const listRes = await callServerTool("list_themes", {});
    if (listRes) {
      ingestSnapshot(listRes);
      render();
    }
  },

  render,
  notify,
};

/* -------------------------------------------------------------------------- */
/* Shell Event Wiring                                                         */
/* -------------------------------------------------------------------------- */

activeThemePillEl.addEventListener("click", () => {
  studioCtx.setActiveTab("wallpapers");
});

tabsNavEl.addEventListener("click", (event) => {
  const target = (event.target as HTMLElement | null)?.closest<HTMLButtonElement>(".studio-tab");
  if (!target) return;
  const tabId = target.dataset.tab;
  if (isValidTab(tabId)) {
    studioCtx.setActiveTab(tabId);
  }
});

tabsNavEl.addEventListener("keydown", (event) => {
  const buttons = Array.from(tabsNavEl.querySelectorAll<HTMLButtonElement>(".studio-tab"));
  const currentIdx = buttons.findIndex((b) => b === document.activeElement);
  if (currentIdx < 0) return;

  let nextIdx: number | null = null;
  if (event.key === "ArrowRight") nextIdx = (currentIdx + 1) % buttons.length;
  else if (event.key === "ArrowLeft") nextIdx = (currentIdx - 1 + buttons.length) % buttons.length;
  else if (event.key === "Home") nextIdx = 0;
  else if (event.key === "End") nextIdx = buttons.length - 1;

  if (nextIdx !== null) {
    event.preventDefault();
    const nextBtn = buttons[nextIdx];
    nextBtn.focus();
    const tabId = nextBtn.dataset.tab;
    if (isValidTab(tabId)) {
      studioCtx.setActiveTab(tabId);
    }
  }
});

refreshBtnEl.addEventListener("click", () => {
  void studioCtx.refreshState();
});

langToggleEl.addEventListener("click", () => {
  const nextLang: Language = state.language === "en" ? "ru" : "en";
  void studioCtx.updateSettings({ language: nextLang });
});

/* -------------------------------------------------------------------------- */
/* MCP App Handshake (handlers MUST register BEFORE app.connect())            */
/* -------------------------------------------------------------------------- */

function applyHostContext(ctx: unknown): void {
  if (!isRecord(ctx)) return;

  if (ctx.theme === "dark" || ctx.theme === "light") {
    applyDocumentTheme(ctx.theme);
    document.documentElement.dataset.theme = ctx.theme;
    if (state.connected && lastHostModeSent !== ctx.theme) {
      lastHostModeSent = ctx.theme;
      void callServerTool("app_update_settings", { activeHostMode: ctx.theme }, true);
    }
  }

  if (isRecord(ctx.styles) && isRecord(ctx.styles.variables)) {
    applyHostStyleVariables(
      ctx.styles.variables as Parameters<typeof applyHostStyleVariables>[0],
    );
  }
}

app.ontoolinput = (params) => {
  const args = isRecord(params?.arguments) ? params.arguments : null;
  if (args && isValidTab(args.tab)) {
    state.activeTab = args.tab;
    render();
  }
};

app.ontoolresult = (result) => {
  const payload = extractToolPayload(result);
  if (payload) {
    ingestSnapshot(payload);
    render();
  }
};

app.onhostcontextchanged = (ctx) => {
  applyHostContext(ctx);
};

function scheduleStatePoll(): void {
  if (pollTimer !== null) {
    window.clearInterval(pollTimer);
  }
  pollTimer = window.setInterval(() => {
    if (!state.connected || document.visibilityState !== "visible" || state.saving) {
      return;
    }
    if (
      state.activeTab === "pins" ||
      state.activeTab === "presets" ||
      state.activeTab === "widgets"
    ) {
      const focused = document.activeElement;
      const isEditing =
        state.activeTab === "widgets" &&
        focused instanceof HTMLElement &&
        workspaceHostEl.contains(focused) &&
        (focused.tagName === "INPUT" ||
          focused.tagName === "TEXTAREA" ||
          focused.tagName === "SELECT");
      if (isEditing) return;

      void callServerTool("app_get_state", {}, true).then((snapshot) => {
        if (!snapshot) return;
        const prevRev = state.revision;
        const prevChat = state.activeContext?.conversationId ?? "";
        const prevStatus = state.liveState.baseStatus;
        ingestSnapshot(snapshot);
        if (
          state.revision !== prevRev ||
          (state.activeContext?.conversationId ?? "") !== prevChat ||
          state.liveState.baseStatus !== prevStatus
        ) {
          render();
        }
      });
    }
  }, 5000);
}

async function bootstrap(): Promise<void> {
  render();

  const isFramed = window.self !== window.top;
  if (!isFramed) {
    return;
  }

  try {
    await Promise.race([
      app.connect(),
      new Promise<never>((_, reject) =>
        window.setTimeout(() => reject(new Error("MCP host connect timeout")), 2500),
      ),
    ]);
    state.connected = true;
    applyHostContext(app.getHostContext());
    await studioCtx.refreshState();
    scheduleStatePoll();
  } catch {
    state.connected = false;
    render();
  }
}

void bootstrap();
