import { compileEffectOverlaySvg } from "../../engine/compiler.ts";
import { renderWidgetsOverlay, resolveWidgetCoordinates } from "../../engine/widgets.ts";
import {
  DATA_SOURCE_KINDS,
  EXTRACTION_MODES,
  SUBTITLE_FORMATS,
  WIDGET_ANCHOR_X,
  WIDGET_ANCHOR_Y,
  WIDGET_PIN_TARGETS,
  WIDGET_PLACEMENTS,
  WIDGET_STYLES,
  WIDGET_SURFACE_TARGETS,
  type DataExtractionRule,
  type DataSourceKind,
  type EffectPulse,
  type ExtractionMode,
  type ExternalDataSourceConfig,
  type SubtitleFormat,
  type SurfaceRecipe,
  type ThemeRecipe,
  type WidgetAnchorX,
  type WidgetAnchorY,
  type WidgetConfig,
  type WidgetMetricBinding,
  type WidgetMetricDirection,
  type WidgetPinTarget,
  type WidgetPlacement,
  type WidgetPositionConfig,
  type WidgetRuntimeDatum,
  type WidgetStyle,
  type WidgetSurfaceTarget,
} from "../../shared/types.ts";
import {
  compileSvgLocal,
  createSwitch,
  el,
  icon,
  normalizePickerHex,
  requestShaderThumbnail,
  svgToDataUrl,
  syncRangeTrack,
  type StudioContext,
} from "../app.ts";
import type { I18nKey } from "../i18n.ts";

/* -------------------------------------------------------------------------- */
/* Module-scoped UI state (preserved cleanly across re-renders)               */
/* -------------------------------------------------------------------------- */

type SimWidth = 1280 | 520 | 360;
type PreviewSurface = "chatColumn" | "home";

interface HeaderDraftRow {
  key: string;
  value: string;
  wasRedacted: boolean;
  dirty: boolean;
}

interface SourceTestFeedback {
  ok: boolean;
  message: string;
  values?: Record<string, string | number | null>;
}

let previewSurface: PreviewSurface = "chatColumn";
let previewWidth: SimWidth = 1280;
let previewPulseKind: "waterRippleUp" | "sweep" = "waterRippleUp";
let activePreviewPulse: EffectPulse | null = null;

let editingSourceId: string | null = null;
let sourceDraft: ExternalDataSourceConfig | null = null;
let sourceHeaderRows: HeaderDraftRow[] = [];
let sourceIsNew = false;
let sourceTestFeedback: SourceTestFeedback | null = null;
const sessionHeaders = new Map<string, Record<string, string>>();

let editingWidgetId: string | null = null;
let widgetDraft: WidgetConfig | null = null;
let widgetIsNew = false;
let snapEnabled = true;

const REDACTED_MARKER = "[REDACTED]";
const SNAP_PCT = 4;

interface AnchorPointSpec {
  placement: Exclude<WidgetPlacement, "topEdgeBar" | "bottomRail" | "custom">;
  code: string;
  xPct: number;
  yPct: number;
  anchorX: WidgetAnchorX;
  anchorY: WidgetAnchorY;
}

const ANCHOR_GRID: readonly AnchorPointSpec[] = [
  { placement: "topLeft", code: "TL", xPct: 0, yPct: 0, anchorX: "left", anchorY: "top" },
  { placement: "topCenter", code: "TC", xPct: 50, yPct: 0, anchorX: "center", anchorY: "top" },
  { placement: "topRight", code: "TR", xPct: 100, yPct: 0, anchorX: "right", anchorY: "top" },
  { placement: "middleLeft", code: "ML", xPct: 0, yPct: 50, anchorX: "left", anchorY: "center" },
  { placement: "center", code: "C", xPct: 50, yPct: 50, anchorX: "center", anchorY: "center" },
  { placement: "middleRight", code: "MR", xPct: 100, yPct: 50, anchorX: "right", anchorY: "center" },
  { placement: "bottomLeft", code: "BL", xPct: 0, yPct: 100, anchorX: "left", anchorY: "bottom" },
  { placement: "bottomCenter", code: "BC", xPct: 50, yPct: 100, anchorX: "center", anchorY: "bottom" },
  { placement: "bottomRight", code: "BR", xPct: 100, yPct: 100, anchorX: "right", anchorY: "bottom" },
];

function clampNum(v: number | undefined, min: number, max: number, fallback: number): number {
  return typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;
}

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

function sanitizePosition(
  pos: WidgetPositionConfig | undefined,
  placement: WidgetPlacement,
): WidgetPositionConfig | undefined {
  if (placement !== "custom" && !pos) return undefined;
  const r = resolveWidgetCoordinates({ placement, position: pos });
  const pinTo =
    pos?.pinTo && (WIDGET_PIN_TARGETS as readonly string[]).includes(pos.pinTo)
      ? pos.pinTo
      : undefined;
  const out: WidgetPositionConfig = {
    xPct: round1(clampNum(pos?.xPct, 0, 100, r.xPct)),
    yPct: round1(clampNum(pos?.yPct, 0, 100, r.yPct)),
    anchorX:
      pos?.anchorX && (WIDGET_ANCHOR_X as readonly string[]).includes(pos.anchorX)
        ? pos.anchorX
        : r.anchorX,
    anchorY:
      pos?.anchorY && (WIDGET_ANCHOR_Y as readonly string[]).includes(pos.anchorY)
        ? pos.anchorY
        : r.anchorY,
    offsetX: Math.round(clampNum(pos?.offsetX, -400, 400, r.offsetX)),
    offsetY: Math.round(clampNum(pos?.offsetY, -400, 400, r.offsetY)),
  };
  if (pinTo) out.pinTo = pinTo;
  return out;
}

function ensureCustomPos(draft: WidgetConfig): WidgetPositionConfig {
  const r = resolveWidgetCoordinates(draft);
  const pinTo = draft.position?.pinTo;
  const next: WidgetPositionConfig = {
    xPct: round1(r.xPct),
    yPct: round1(r.yPct),
    anchorX: r.anchorX,
    anchorY: r.anchorY,
    offsetX: Math.round(r.offsetX),
    offsetY: Math.round(r.offsetY),
  };
  if (pinTo) next.pinTo = pinTo;
  draft.placement = "custom";
  draft.position = next;
  return next;
}

function applyPinTarget(draft: WidgetConfig, pinTo: WidgetPinTarget): void {
  if (draft.placement === "custom") {
    const pos = ensureCustomPos(draft);
    pos.pinTo = pinTo;
    if (pinTo === "headerBelow") {
      pos.yPct = 0;
      pos.anchorY = "top";
      pos.offsetY = 14;
    } else if (pinTo === "composerTop") {
      pos.yPct = 100;
      pos.anchorY = "bottom";
      pos.offsetY = -88;
    } else if (pinTo === "outerMargin") {
      pos.offsetX = pos.anchorX === "left" ? -24 : pos.anchorX === "right" ? 24 : 0;
    }
    return;
  }
  const base = resolveWidgetCoordinates({ placement: draft.placement, position: { ...resolveWidgetCoordinates(draft), pinTo } });
  draft.position = {
    xPct: base.xPct,
    yPct: base.yPct,
    anchorX: base.anchorX,
    anchorY: base.anchorY,
    offsetX: pinTo === "columnEdge" && (draft.placement === "topEdgeBar" || draft.placement === "bottomRail") ? 0 : base.offsetX,
    offsetY: pinTo === "columnEdge" && (draft.placement === "topEdgeBar" || draft.placement === "bottomRail") ? 0 : base.offsetY,
    pinTo,
  };
}

function snapCoords(rawX: number, rawY: number, useSnap: boolean): {
  xPct: number;
  yPct: number;
  anchorX: WidgetAnchorX;
  anchorY: WidgetAnchorY;
  snapped: AnchorPointSpec | null;
  lineX: boolean;
  lineY: boolean;
} {
  const x = clampNum(rawX, 0, 100, 50);
  const y = clampNum(rawY, 0, 100, 50);
  if (useSnap) {
    let best: AnchorPointSpec | null = null;
    let bestDist = Infinity;
    for (const pt of ANCHOR_GRID) {
      const dx = Math.abs(x - pt.xPct);
      const dy = Math.abs(y - pt.yPct);
      if (dx <= SNAP_PCT && dy <= SNAP_PCT) {
        const d = dx + dy;
        if (d < bestDist) {
          bestDist = d;
          best = pt;
        }
      }
    }
    if (best) {
      return {
        xPct: best.xPct,
        yPct: best.yPct,
        anchorX: best.anchorX,
        anchorY: best.anchorY,
        snapped: best,
        lineX: best.xPct === 50,
        lineY: best.yPct === 50,
      };
    }
    const lineX = Math.abs(x - 50) <= SNAP_PCT;
    const lineY = Math.abs(y - 50) <= SNAP_PCT;
    const sx = lineX ? 50 : round1(x);
    const sy = lineY ? 50 : round1(y);
    return {
      xPct: sx,
      yPct: sy,
      anchorX: sx <= 15 ? "left" : sx >= 85 ? "right" : "center",
      anchorY: sy <= 15 ? "top" : sy >= 85 ? "bottom" : "center",
      snapped: null,
      lineX,
      lineY,
    };
  }
  const rx = round1(x);
  const ry = round1(y);
  return {
    xPct: rx,
    yPct: ry,
    anchorX: rx <= 15 ? "left" : rx >= 85 ? "right" : "center",
    anchorY: ry <= 15 ? "top" : ry >= 85 ? "bottom" : "center",
    snapped: null,
    lineX: false,
    lineY: false,
  };
}

/* -------------------------------------------------------------------------- */
/* Helpers                                                                    */
/* -------------------------------------------------------------------------- */

function makeSafeId(prefix: string, existingIds: Set<string>): string {
  const clean = prefix.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "item";
  if (!existingIds.has(clean)) return clean;
  for (let i = 2; i < 1000; i += 1) {
    const candidate = `${clean}-${i}`;
    if (!existingIds.has(candidate)) return candidate;
  }
  return `${clean}-${Date.now() % 10000}`;
}

function formatRelativeTime(ctx: StudioContext, ts: number | undefined): string {
  if (!ts || ts <= 0) return ctx.tr("widgets.sources.never");
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 5) return ctx.tr("widgets.sources.justNow");
  if (diffSec < 60) return ctx.tr("widgets.sources.agoSec", { n: diffSec });
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return ctx.tr("widgets.sources.agoMin", { n: diffMin });
  return ctx.tr("widgets.sources.agoHr", { n: Math.floor(diffMin / 60) });
}

function parseOptionalNumber(raw: string): number | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const n = Number(trimmed);
  return Number.isFinite(n) ? n : undefined;
}

function parsePrimitiveValue(raw: string): string | number | null {
  const trimmed = raw.trim();
  if (trimmed === "" || trimmed.toLowerCase() === "null") return null;
  if (/^-?(?:\d+\.?\d*|\.\d+)$/.test(trimmed)) {
    const n = Number(trimmed);
    if (Number.isFinite(n)) return n;
  }
  return trimmed;
}

function createStarterSource(
  kind: DataSourceKind,
  ctx: StudioContext,
): ExternalDataSourceConfig {
  const taken = new Set(ctx.state.widgets.dataSources.map((s) => s.id));
  if (kind === "httpJson") {
    return {
      id: makeSafeId("local-endpoint", taken),
      name: ctx.tr("widgets.sources.tpl.http"),
      enabled: true,
      kind: "httpJson",
      url: "http://127.0.0.1:9000/metrics.json",
      allowRemote: false,
      pollIntervalMs: 30000,
      timeoutMs: 3000,
      extract: [
        {
          key: "usage",
          mode: "jsonPath",
          path: "$.usage",
          round: 1,
        },
      ],
    };
  }
  if (kind === "jsonFile") {
    return {
      id: makeSafeId("local-file", taken),
      name: ctx.tr("widgets.sources.tpl.file"),
      enabled: true,
      kind: "jsonFile",
      filePath: "./metrics.json",
      pollIntervalMs: 30000,
      timeoutMs: 3000,
      extract: [
        {
          key: "value",
          mode: "jsonPath",
          path: "$.value",
        },
      ],
    };
  }
  return {
    id: makeSafeId("agent-metric", taken),
    name: ctx.tr("widgets.sources.tpl.push"),
    enabled: true,
    kind: "push",
    pollIntervalMs: 60000,
    timeoutMs: 3000,
    extract: [],
  };
}

function createDefaultMetric(
  ctx: StudioContext,
  existing: readonly WidgetMetricBinding[],
): WidgetMetricBinding {
  const firstSource = ctx.state.widgets.dataSources[0];
  const sourceId = firstSource?.id ?? "agent-metric";
  const snapKeys = Object.keys(ctx.state.widgetSnapshots[sourceId]?.values ?? {});
  const ruleKeys = (firstSource?.extract ?? []).map((r) => r.key);
  const valueKey = snapKeys[0] ?? ruleKeys[0] ?? "value";
  const taken = new Set(existing.map((m) => m.id));
  return {
    id: makeSafeId(`metric-${existing.length + 1}`, taken),
    label: `Metric ${existing.length + 1}`,
    sourceId,
    valueKey,
    unit: "%",
    min: 0,
    max: 100,
    direction: "higherIsBetter",
    showSparkline: false,
  };
}

const SVG_NS = "http://www.w3.org/2000/svg";

const STYLE_GROUPS: ReadonlyArray<{ labelKey: I18nKey; styles: readonly WidgetStyle[] }> = [
  {
    labelKey: "widgets.styleGroup.bars",
    styles: ["minimalLine", "thinStrip", "segmentedBar", "dualBar", "hairlineBar"],
  },
  {
    labelKey: "widgets.styleGroup.compact",
    styles: ["microDot", "floatingText", "verticalRail", "glassPill"],
  },
  {
    labelKey: "widgets.styleGroup.telemetry",
    styles: ["arcGauge", "sparkStrip", "telemetryHud", "metricCard", "ringGauge"],
  },
];

type GlyphSpec = ReadonlyArray<readonly [string, Record<string, string>]>;

const STYLE_GLYPHS: Record<WidgetStyle, GlyphSpec> = {
  minimalLine: [
    ["rect", { x: "3", y: "9", width: "34", height: "2.5", rx: "1", fill: "currentColor", opacity: "0.28" }],
    ["rect", { x: "3", y: "9", width: "22", height: "2.5", rx: "1", fill: "var(--accent)" }],
  ],
  thinStrip: [
    ["rect", { x: "3", y: "6", width: "34", height: "8", rx: "3", fill: "none", stroke: "currentColor", opacity: "0.45" }],
    ["rect", { x: "6", y: "9", width: "8", height: "2", rx: "1", fill: "currentColor", opacity: "0.65" }],
    ["rect", { x: "16", y: "9", width: "12", height: "2", rx: "1", fill: "var(--accent)" }],
    ["rect", { x: "30", y: "9", width: "4", height: "2", rx: "1", fill: "currentColor" }],
  ],
  segmentedBar: [
    ["rect", { x: "4", y: "7", width: "5", height: "6", rx: "1", fill: "var(--accent)" }],
    ["rect", { x: "11", y: "7", width: "5", height: "6", rx: "1", fill: "var(--accent)" }],
    ["rect", { x: "18", y: "7", width: "5", height: "6", rx: "1", fill: "var(--accent)" }],
    ["rect", { x: "25", y: "7", width: "5", height: "6", rx: "1", fill: "currentColor", opacity: "0.25" }],
    ["rect", { x: "32", y: "7", width: "4", height: "6", rx: "1", fill: "currentColor", opacity: "0.25" }],
  ],
  dualBar: [
    ["rect", { x: "4", y: "5", width: "32", height: "3", rx: "1.5", fill: "currentColor", opacity: "0.25" }],
    ["rect", { x: "4", y: "5", width: "24", height: "3", rx: "1.5", fill: "var(--accent)" }],
    ["rect", { x: "4", y: "12", width: "32", height: "3", rx: "1.5", fill: "currentColor", opacity: "0.25" }],
    ["rect", { x: "4", y: "12", width: "15", height: "3", rx: "1.5", fill: "var(--accent)" }],
  ],
  hairlineBar: [
    ["rect", { x: "2", y: "4", width: "36", height: "2", rx: "1", fill: "currentColor", opacity: "0.25" }],
    ["rect", { x: "2", y: "4", width: "24", height: "2", rx: "1", fill: "var(--accent)" }],
    ["rect", { x: "20", y: "9", width: "18", height: "7", rx: "3.5", fill: "none", stroke: "currentColor", opacity: "0.55" }],
    ["circle", { cx: "24", cy: "12.5", r: "1.5", fill: "var(--accent)" }],
  ],
  microDot: [
    ["rect", { x: "7", y: "6", width: "26", height: "8", rx: "4", fill: "none", stroke: "currentColor", opacity: "0.45" }],
    ["circle", { cx: "12", cy: "10", r: "2", fill: "var(--accent)" }],
    ["rect", { x: "16", y: "9", width: "5", height: "2", rx: "1", fill: "currentColor" }],
    ["circle", { cx: "25", cy: "10", r: "2", fill: "currentColor", opacity: "0.6" }],
    ["rect", { x: "28", y: "9", width: "3", height: "2", rx: "1", fill: "currentColor" }],
  ],
  floatingText: [
    ["rect", { x: "6", y: "8", width: "12", height: "3.5", rx: "1", fill: "currentColor", opacity: "0.55" }],
    ["rect", { x: "20", y: "7", width: "14", height: "5", rx: "1", fill: "var(--accent)" }],
  ],
  verticalRail: [
    ["rect", { x: "18", y: "2", width: "4", height: "16", rx: "2", fill: "currentColor", opacity: "0.28" }],
    ["rect", { x: "18", y: "7", width: "4", height: "11", rx: "2", fill: "var(--accent)" }],
    ["rect", { x: "11", y: "4", width: "5", height: "1.5", rx: "0.5", fill: "currentColor", opacity: "0.45" }],
    ["rect", { x: "24", y: "14", width: "5", height: "1.5", rx: "0.5", fill: "currentColor", opacity: "0.45" }],
  ],
  glassPill: [
    ["rect", { x: "4", y: "5", width: "32", height: "10", rx: "5", fill: "none", stroke: "currentColor", opacity: "0.6" }],
    ["circle", { cx: "10", cy: "10", r: "2", fill: "var(--accent)" }],
    ["rect", { x: "15", y: "8", width: "8", height: "2", rx: "1", fill: "currentColor" }],
    ["rect", { x: "15", y: "11.5", width: "14", height: "1.8", rx: "0.9", fill: "currentColor", opacity: "0.35" }],
  ],
  arcGauge: [
    ["path", { d: "M10 15 A10 10 0 0 1 30 15", fill: "none", stroke: "currentColor", "stroke-width": "2.6", "stroke-linecap": "round", opacity: "0.28" }],
    ["path", { d: "M10 15 A10 10 0 0 1 26 7", fill: "none", stroke: "var(--accent)", "stroke-width": "2.6", "stroke-linecap": "round" }],
    ["rect", { x: "16", y: "12.5", width: "8", height: "2.5", rx: "1", fill: "currentColor" }],
  ],
  sparkStrip: [
    ["rect", { x: "3", y: "5", width: "34", height: "10", rx: "4", fill: "none", stroke: "currentColor", opacity: "0.48" }],
    ["rect", { x: "7", y: "9", width: "7", height: "2.5", rx: "1", fill: "currentColor" }],
    ["rect", { x: "19", y: "10", width: "2.5", height: "3", rx: "0.5", fill: "var(--accent)", opacity: "0.55" }],
    ["rect", { x: "23", y: "8", width: "2.5", height: "5", rx: "0.5", fill: "var(--accent)", opacity: "0.75" }],
    ["rect", { x: "27", y: "9.5", width: "2.5", height: "3.5", rx: "0.5", fill: "var(--accent)", opacity: "0.85" }],
    ["rect", { x: "31", y: "7", width: "2.5", height: "6", rx: "0.5", fill: "var(--accent)" }],
  ],
  telemetryHud: [
    ["path", { d: "M4 8V4h4M32 4h4v4M4 12v4h4M32 16h4v-4", fill: "none", stroke: "var(--accent)", "stroke-width": "1.6", "stroke-linecap": "round" }],
    ["rect", { x: "9", y: "8", width: "10", height: "2", rx: "0.5", fill: "currentColor" }],
    ["rect", { x: "9", y: "12", width: "22", height: "1.6", rx: "0.5", fill: "currentColor", opacity: "0.35" }],
    ["circle", { cx: "30", cy: "9", r: "1.6", fill: "var(--accent)" }],
  ],
  metricCard: [
    ["rect", { x: "5", y: "3", width: "30", height: "14", rx: "2.5", fill: "none", stroke: "currentColor", opacity: "0.55" }],
    ["rect", { x: "9", y: "6.5", width: "10", height: "2", rx: "0.5", fill: "currentColor", opacity: "0.5" }],
    ["rect", { x: "9", y: "10", width: "13", height: "3.5", rx: "0.5", fill: "var(--accent)" }],
  ],
  ringGauge: [
    ["circle", { cx: "12", cy: "10", r: "6", fill: "none", stroke: "currentColor", "stroke-width": "2.2", opacity: "0.28" }],
    ["path", { d: "M12 4 A6 6 0 1 1 6.8 13", fill: "none", stroke: "var(--accent)", "stroke-width": "2.2", "stroke-linecap": "round" }],
    ["circle", { cx: "28", cy: "10", r: "6", fill: "none", stroke: "currentColor", "stroke-width": "2.2", opacity: "0.28" }],
    ["path", { d: "M28 4 A6 6 0 0 1 34 10", fill: "none", stroke: "var(--accent)", "stroke-width": "2.2", "stroke-linecap": "round" }],
  ],
};

function createStyleGlyph(style: WidgetStyle): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 40 20");
  svg.setAttribute("class", "w-style-tile__svg");
  svg.setAttribute("aria-hidden", "true");
  for (const [tag, attrs] of STYLE_GLYPHS[style]) {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) {
      node.setAttribute(k, v);
    }
    svg.appendChild(node);
  }
  return svg;
}

const STARTER_PRESETS: ReadonlyArray<{
  key: I18nKey;
  idStem: string;
  style: WidgetStyle;
  placement: WidgetPlacement;
  pinTo?: WidgetPinTarget;
}> = [
  { key: "widgets.starter.minimalLine", idStem: "minimal-line", style: "minimalLine", placement: "bottomRail", pinTo: "composerTop" },
  { key: "widgets.starter.dualBar", idStem: "dual-bar", style: "dualBar", placement: "topRight" },
  { key: "widgets.starter.verticalRail", idStem: "side-rail", style: "verticalRail", placement: "middleRight", pinTo: "columnEdge" },
  { key: "widgets.starter.arcGauge", idStem: "arc-gauge", style: "arcGauge", placement: "topRight" },
];

function createStarterWidget(
  ctx: StudioContext,
  preset?: (typeof STARTER_PRESETS)[number],
): WidgetConfig {
  const taken = new Set(ctx.state.widgets.widgets.map((w) => w.id));
  const placement = preset?.placement ?? "topCenter";
  const base: WidgetConfig = {
    id: makeSafeId(preset?.idStem ?? "live-widget", taken),
    name: preset ? ctx.tr(preset.key) : "Status Strip",
    enabled: true,
    style: preset?.style ?? "glassPill",
    placement,
    surfaces: "chatColumn",
    opacity: 0.92,
    scale: 1,
    compactBelowPx: 560,
    minimalBelowPx: 380,
    reactToAnimations: true,
    hideOnReducedMotion: false,
    metrics: [createDefaultMetric(ctx, [])],
  };
  if (preset?.pinTo) {
    const r = resolveWidgetCoordinates({
      placement,
      position: { ...resolveWidgetCoordinates({ placement }), pinTo: preset.pinTo },
    });
    base.position = { ...r, pinTo: preset.pinTo };
  }
  return base;
}

function initHeaderRowsForSource(src: ExternalDataSourceConfig): HeaderDraftRow[] {
  const cached = sessionHeaders.get(src.id) ?? {};
  const entries = Object.entries(src.headers ?? {});
  return entries.map(([key, rawVal]) => {
    if (rawVal === REDACTED_MARKER && cached[key] !== undefined) {
      return { key, value: cached[key], wasRedacted: false, dirty: true };
    }
    const isRedacted = rawVal === REDACTED_MARKER;
    return {
      key,
      value: isRedacted ? "" : rawVal,
      wasRedacted: isRedacted,
      dirty: !isRedacted,
    };
  });
}

function buildHeadersFromRows(rows: readonly HeaderDraftRow[]): Record<string, string> | undefined {
  const out: Record<string, string> = {};
  for (const row of rows) {
    const k = row.key.trim();
    if (!k) continue;
    if (row.dirty && row.value.length > 0) {
      out[k] = row.value;
    } else if (row.wasRedacted && !row.dirty) {
      out[k] = REDACTED_MARKER;
    } else if (row.value.length > 0) {
      out[k] = row.value;
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function buildSourcePayload(
  draft: ExternalDataSourceConfig,
  headerRows: readonly HeaderDraftRow[],
): ExternalDataSourceConfig {
  const base: ExternalDataSourceConfig = {
    id: draft.id.trim(),
    name: draft.name.trim() || draft.id.trim(),
    enabled: draft.enabled,
    kind: draft.kind,
    pollIntervalMs: Math.min(3600000, Math.max(5000, Math.round(draft.pollIntervalMs || 30000))),
    timeoutMs: Math.min(15000, Math.max(500, Math.round(draft.timeoutMs || 3000))),
    extract:
      draft.kind === "push"
        ? []
        : draft.extract
            .filter((r) => r.key.trim().length > 0)
            .map((r) => {
              const cleaned: DataExtractionRule = {
                key: r.key.trim(),
                mode: r.mode,
              };
              if (r.path?.trim()) cleaned.path = r.path.trim();
              if (r.matchField?.trim()) cleaned.matchField = r.matchField.trim();
              if (r.matchValue !== undefined && r.matchValue !== "") cleaned.matchValue = r.matchValue;
              if (r.valueField?.trim()) cleaned.valueField = r.valueField.trim();
              if (r.regex?.trim()) cleaned.regex = r.regex.trim();
              if (r.scale !== undefined && Number.isFinite(r.scale)) cleaned.scale = r.scale;
              if (r.round !== undefined && Number.isFinite(r.round)) {
                cleaned.round = Math.min(6, Math.max(0, Math.round(r.round)));
              }
              if (r.fallback !== undefined) cleaned.fallback = r.fallback;
              return cleaned;
            }),
  };

  if (draft.kind === "httpJson") {
    if (draft.url?.trim()) base.url = draft.url.trim();
    if (draft.allowRemote !== undefined) base.allowRemote = draft.allowRemote;
    const headers = buildHeadersFromRows(headerRows);
    if (headers) base.headers = headers;
  } else if (draft.kind === "jsonFile") {
    if (draft.filePath?.trim()) base.filePath = draft.filePath.trim();
  }
  return base;
}

function buildWidgetPayload(draft: WidgetConfig): WidgetConfig {
  const compact = Math.round(clampNum(draft.compactBelowPx, 200, 1600, 560));
  const minimal = Math.min(
    compact - 1,
    Math.round(clampNum(draft.minimalBelowPx, 160, 1200, 380)),
  );
  const pos = sanitizePosition(draft.position, draft.placement);
  const out: WidgetConfig = {
    id: draft.id.trim(),
    name: draft.name.trim() || draft.id.trim(),
    enabled: draft.enabled,
    style: draft.style,
    placement: draft.placement,
    surfaces: draft.surfaces,
    opacity: Math.min(1, Math.max(0.2, Number(draft.opacity) || 0.92)),
    scale: Math.min(1.4, Math.max(0.75, Number(draft.scale) || 1)),
    compactBelowPx: compact,
    minimalBelowPx: minimal,
    reactToAnimations: draft.reactToAnimations !== false,
    hideOnReducedMotion: Boolean(draft.hideOnReducedMotion),
    metrics: draft.metrics.slice(0, 4).map((m) => {
      const cleaned: WidgetMetricBinding = {
        id: m.id.trim() || "m1",
        label: m.label.trim() || "Metric",
        sourceId: m.sourceId.trim(),
        valueKey: m.valueKey.trim() || "value",
      };
      if (m.subtitleKey?.trim()) cleaned.subtitleKey = m.subtitleKey.trim();
      if (m.subtitleFormat) cleaned.subtitleFormat = m.subtitleFormat;
      if (m.unit?.trim()) cleaned.unit = m.unit.trim();
      if (m.min !== undefined && Number.isFinite(m.min)) cleaned.min = m.min;
      if (m.max !== undefined && Number.isFinite(m.max)) cleaned.max = m.max;
      if (m.direction) cleaned.direction = m.direction;
      if (m.warnThreshold !== undefined && Number.isFinite(m.warnThreshold)) {
        cleaned.warnThreshold = m.warnThreshold;
      }
      if (m.critThreshold !== undefined && Number.isFinite(m.critThreshold)) {
        cleaned.critThreshold = m.critThreshold;
      }
      if (m.accentColor?.trim()) cleaned.accentColor = m.accentColor.trim();
      if (m.showSparkline) cleaned.showSparkline = true;
      return cleaned;
    }),
  };
  if (pos) out.position = pos;
  return out;
}

function getEffectiveWidgetsForPreview(ctx: StudioContext): WidgetConfig[] {
  const base = ctx.state.widgets.widgets;
  if (!widgetDraft) return base;
  const candidate = buildWidgetPayload(widgetDraft);
  if (widgetIsNew) return [...base, candidate];
  return base.map((w) => (w.id === editingWidgetId ? candidate : w));
}

function resolveBackdropUrl(
  ctx: StudioContext,
  recipe: ThemeRecipe,
  surfaceKey: "home" | "chat",
): Promise<string | null> {
  const surface: SurfaceRecipe = recipe.surfaces[surfaceKey];
  if (!surface.enabled) return Promise.resolve(null);

  if (surface.mode === "bundledAsset" && surface.bundledAsset?.file) {
    return ctx
      .getAssetPreview({ bundledFile: surface.bundledAsset.file, thumb: true })
      .then((u) => u ?? (surface.layers.length > 0 ? svgToDataUrl(compileSvgLocal(recipe, surfaceKey).svg) : null));
  }
  if (surface.mode === "customAsset" && surface.customAsset) {
    return ctx.getAssetPreview({
      customAsset: { assetId: surface.customAsset.assetId, ext: surface.customAsset.ext },
    });
  }
  if (surface.mode === "shader") {
    if (surface.bundledAsset?.file) {
      return ctx
        .getAssetPreview({ bundledFile: surface.bundledAsset.file, thumb: true })
        .then((u) => (u ? u : surface.shader ? requestShaderThumbnail(surface.shader, 360, 200, 0.25) : null));
    }
    if (surface.shader) {
      return requestShaderThumbnail(surface.shader, 360, 200, 0.25);
    }
  }
  return Promise.resolve(svgToDataUrl(compileSvgLocal(recipe, surfaceKey).svg));
}

function statusDotClass(status: WidgetRuntimeDatum["status"]): string {
  switch (status) {
    case "ok":
      return "w-dot--ok";
    case "stale":
      return "w-dot--stale";
    case "error":
      return "w-dot--error";
    default:
      return "w-dot--pending";
  }
}

/* -------------------------------------------------------------------------- */
/* Compact Form Field Builders                                                */
/* -------------------------------------------------------------------------- */

function textField(opts: {
  label: string;
  value: string;
  placeholder?: string;
  mono?: boolean;
  disabled?: boolean;
  listId?: string;
  onInput: (val: string) => void;
}): HTMLElement {
  const attrs: Record<string, string> = { type: "text", value: opts.value };
  if (opts.placeholder) attrs.placeholder = opts.placeholder;
  if (opts.listId) attrs.list = opts.listId;
  const input = el("input", {
    className: opts.mono ? "input input--mono" : "input",
    attrs,
  });
  input.disabled = Boolean(opts.disabled);
  input.addEventListener("input", () => opts.onInput(input.value));
  return el(
    "label",
    { className: "field" },
    el("span", { className: "field__label", text: opts.label }),
    input,
  );
}

function numberField(opts: {
  label: string;
  value: number | undefined;
  min?: number;
  max?: number;
  step?: number;
  placeholder?: string;
  onInput: (val: number | undefined) => void;
}): HTMLElement {
  const attrs: Record<string, string> = {
    type: "number",
    value: opts.value !== undefined && Number.isFinite(opts.value) ? String(opts.value) : "",
  };
  if (opts.min !== undefined) attrs.min = String(opts.min);
  if (opts.max !== undefined) attrs.max = String(opts.max);
  if (opts.step !== undefined) attrs.step = String(opts.step);
  if (opts.placeholder) attrs.placeholder = opts.placeholder;
  const input = el("input", { className: "input input--mono", attrs });
  input.addEventListener("input", () => opts.onInput(parseOptionalNumber(input.value)));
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
  options: ReadonlyArray<{ value: T; label: string }>;
  onChange: (val: T) => void;
}): HTMLElement {
  const select = el("select", { className: "select select--compact" });
  for (const opt of opts.options) {
    const o = el("option", { text: opt.label, attrs: { value: opt.value } });
    if (opt.value === opts.value) o.selected = true;
    select.appendChild(o);
  }
  select.addEventListener("change", () => opts.onChange(select.value as T));
  return el(
    "label",
    { className: "field" },
    el("span", { className: "field__label", text: opts.label }),
    select,
  );
}

function sliderField(opts: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  suffix?: string;
  onInput: (val: number) => void;
}): HTMLElement {
  const readout = el("span", {
    className: "field__value",
    text: `${opts.value.toFixed(2)}${opts.suffix ?? ""}`,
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
    const num = Number(input.value);
    syncRangeTrack(input);
    readout.textContent = `${num.toFixed(2)}${opts.suffix ?? ""}`;
    opts.onInput(num);
  });
  return el(
    "label",
    { className: "field" },
    el("span", { className: "field__label" }, el("span", { text: opts.label }), readout),
    input,
  );
}

/* -------------------------------------------------------------------------- */
/* Main Tab Renderer                                                          */
/* -------------------------------------------------------------------------- */

export function renderWidgetsTab(container: HTMLElement, ctx: StudioContext): void {
  const { state } = ctx;
  const recipe = ctx.getSelectedTheme();
  const root = el("div", { className: "readable-measure stack" });
  container.appendChild(root);

  let disposed = false;
  let pulseTimer: number | null = null;
  let syncPosUI: (() => void) | null = null;

  ctx.registerCleanup(() => {
    disposed = true;
    syncPosUI = null;
    if (pulseTimer !== null) {
      window.clearTimeout(pulseTimer);
      pulseTimer = null;
    }
  });

  /* ------------------------------------------------------------------------ */
  /* 1. Top Workspace Bar (Global Switch + Refresh All)                       */
  /* ------------------------------------------------------------------------ */

  const globalSwitch = createSwitch({
    label: ctx.tr("widgets.globalEnabled"),
    checked: state.widgets.enabled,
    onChange: (checked) => {
      void ctx.manageWidget({ action: "set_global", enabled: checked }).then((ok) => {
        if (ok) {
          ctx.notify(
            ctx.tr(checked ? "widgets.toast.globalOn" : "widgets.toast.globalOff"),
            "success",
          );
        }
      });
    },
  });

  const summaryPill = el("span", {
    className: "muted tabular",
    text: ctx.tr("widgets.summary", {
      sources: state.widgets.dataSources.length,
      widgets: state.widgets.widgets.length,
    }),
  });

  const refreshAllBtn = el(
    "button",
    { className: "btn btn--sm", attrs: { type: "button" } },
    icon("refresh", 13),
    ctx.tr("widgets.refreshAll"),
  );
  refreshAllBtn.addEventListener("click", () => {
    void ctx.manageDataSource({ action: "refresh" }).then((res) => {
      if (res.ok) ctx.notify(ctx.tr("widgets.sources.toast.refreshedAll"), "success");
    });
  });

  root.appendChild(
    el(
      "div",
      { className: "workspace-bar" },
      el("div", { className: "workspace-bar__group" }, globalSwitch, summaryPill),
      el("div", { className: "workspace-bar__group" }, refreshAllBtn),
    ),
  );

  /* ------------------------------------------------------------------------ */
  /* 2. Live Adaptive Preview Stage                                           */
  /* ------------------------------------------------------------------------ */

  const stageCard = el("section", { className: "stage-card" });

  // Surface toggle (Chat Column / Home)
  const surfaceSeg = el("div", { className: "segmented", attrs: { role: "group" } });
  for (const surf of ["chatColumn", "home"] as const) {
    const btn = el("button", {
      className: "segmented__btn",
      text: ctx.tr(`widgets.stage.surface.${surf}` as I18nKey),
      attrs: { type: "button", "aria-pressed": String(previewSurface === surf) },
    });
    btn.addEventListener("click", () => {
      if (previewSurface === surf) return;
      previewSurface = surf;
      updateStageVisuals();
      for (const child of surfaceSeg.children) {
        child.setAttribute(
          "aria-pressed",
          String(child === btn),
        );
      }
    });
    surfaceSeg.appendChild(btn);
  }

  // Simulated viewport width toggle (1280px / 520px / 360px)
  const widthSeg = el("div", { className: "segmented", attrs: { role: "group" } });
  const widthOptions: ReadonlyArray<{ w: SimWidth; key: I18nKey }> = [
    { w: 1280, key: "widgets.stage.width.wide" },
    { w: 520, key: "widgets.stage.width.split" },
    { w: 360, key: "widgets.stage.width.compact" },
  ];
  for (const opt of widthOptions) {
    const btn = el("button", {
      className: "segmented__btn tabular",
      text: ctx.tr(opt.key),
      attrs: { type: "button", "aria-pressed": String(previewWidth === opt.w) },
    });
    btn.addEventListener("click", () => {
      if (previewWidth === opt.w) return;
      previewWidth = opt.w;
      for (const child of widthSeg.children) {
        child.setAttribute("aria-pressed", String(child === btn));
      }
      applySimScale();
      updateStageVisuals();
    });
    widthSeg.appendChild(btn);
  }

  // Test Pulse controls (Water Ripple / Sweep)
  const pulseSeg = el("div", { className: "segmented", attrs: { role: "group" } });
  for (const pk of [
    { id: "waterRippleUp" as const, key: "widgets.stage.pulseRipple" as I18nKey },
    { id: "sweep" as const, key: "widgets.stage.pulseSweep" as I18nKey },
  ]) {
    const btn = el("button", {
      className: "segmented__btn",
      text: ctx.tr(pk.key),
      attrs: { type: "button", "aria-pressed": String(previewPulseKind === pk.id) },
    });
    btn.addEventListener("click", () => {
      previewPulseKind = pk.id;
      for (const child of pulseSeg.children) {
        child.setAttribute("aria-pressed", String(child === btn));
      }
      firePreviewPulse();
    });
    pulseSeg.appendChild(btn);
  }

  const testPulseBtn = el(
    "button",
    { className: "btn btn--subtle btn--xs", attrs: { type: "button" } },
    icon("zap", 12),
    ctx.tr("widgets.stage.testPulse"),
  );
  testPulseBtn.addEventListener("click", () => firePreviewPulse());

  // Snap / Free drag mode toggle
  const snapSeg = el("div", { className: "segmented", attrs: { role: "group" } });
  for (const mode of [
    { val: true, key: "widgets.stage.snap" as I18nKey },
    { val: false, key: "widgets.stage.free" as I18nKey },
  ]) {
    const btn = el("button", {
      className: "segmented__btn",
      text: ctx.tr(mode.key),
      attrs: { type: "button", "aria-pressed": String(snapEnabled === mode.val) },
    });
    btn.addEventListener("click", () => {
      snapEnabled = mode.val;
      for (const child of snapSeg.children) {
        child.setAttribute("aria-pressed", String(child === btn));
      }
    });
    snapSeg.appendChild(btn);
  }

  const stageBar = el(
    "div",
    { className: "stage-card__bar" },
    el(
      "div",
      { className: "stage-engine" },
      el("span", { className: "stage-engine__dot" }),
      el("span", { text: ctx.tr("widgets.stage.title") }),
    ),
    el(
      "div",
      { className: "stage-card__controls" },
      surfaceSeg,
      widthSeg,
      snapSeg,
      pulseSeg,
      testPulseBtn,
    ),
  );

  // Simulated viewport frame: inner layout width = 1280 / 520 / 360 scaled cleanly to fit host width
  const stageWell = el("div", { className: "stage-well widgets-stage__well" });
  const stageViewport = el("div", { className: "widgets-stage__viewport" });
  const simFrame = el("div", { className: "widgets-stage__sim" });
  simFrame.style.backgroundColor = recipe.seeds.background;

  const backdropImg = el("img", {
    className: "stage-img",
    attrs: { alt: "Theme backdrop preview" },
  });
  backdropImg.hidden = true;

  // Mock bottom chat composer bar (for pinTo: "composerTop" preview clarity)
  const composerSend = el("div", { className: "widgets-stage__composer-send" });
  composerSend.style.backgroundColor = recipe.seeds.primary;
  const composerMock = el(
    "div",
    { className: "widgets-stage__composer", attrs: { "aria-hidden": "true" } },
    el("span", {
      className: "widgets-stage__composer-text",
      text: ctx.tr("widgets.stage.composerPlaceholder"),
    }),
    composerSend,
  );
  composerMock.style.backgroundColor = recipe.seeds.card;
  composerMock.style.color = recipe.seeds.foreground;
  composerMock.style.borderColor = recipe.seeds.cardBorder;

  const overlayImg = el("img", {
    className: "stage-overlay-img",
    attrs: { alt: "Live widgets overlay preview" },
  });

  // Alignment guides shown while dragging
  const guideX = el("div", { className: "widgets-guide-x", attrs: { "data-active": "false" } });
  const guideY = el("div", { className: "widgets-guide-y", attrs: { "data-active": "false" } });
  const guideDot = el("div", { className: "widgets-guide-dot" });
  const guideHud = el("div", { className: "widgets-guide-hud tabular" });
  const guidesLayer = el(
    "div",
    { className: "widgets-stage__guides", attrs: { "aria-hidden": "true" } },
    el("div", { className: "widgets-guide-margin" }),
    guideX,
    guideY,
    guideDot,
    guideHud,
  );
  guidesLayer.hidden = true;

  const dragLayer = el("div", {
    className: "widgets-stage__drag",
    attrs: {
      "data-draggable": "false",
      "data-dragging": "false",
      title: ctx.tr("widgets.stage.dragHint"),
      "aria-label": ctx.tr("widgets.stage.dragHint"),
    },
  });

  const stageEmptyHint = el("div", { className: "widgets-stage__empty" });
  stageEmptyHint.hidden = true;

  simFrame.append(backdropImg, composerMock, overlayImg, guidesLayer, dragLayer, stageEmptyHint);
  stageViewport.appendChild(simFrame);
  stageWell.appendChild(stageViewport);

  const homeRasterHint = el(
    "div",
    { className: "w-home-hint" },
    icon("info", 13),
    el("span", { text: ctx.tr("widgets.stage.homeRasterHint") }),
  );
  homeRasterHint.hidden = true;

  const stageMetaLeft = el("span", { className: "tabular" });
  const stageMetaRight = el("span", { className: "muted" });
  const stageFooter = el("div", { className: "stage-card__meta" }, stageMetaLeft, stageMetaRight);

  stageCard.append(stageBar, stageWell, homeRasterHint, stageFooter);
  root.appendChild(stageCard);

  let lastBackdropSurface: "home" | "chat" | null = null;
  let backdropReqSeq = 0;

  function applySimScale(): void {
    const availW = Math.max(260, stageWell.clientWidth - 24);
    const simH = previewWidth === 1280 ? 320 : previewWidth === 520 ? 280 : 250;
    const scale = Math.min(1, availW / previewWidth);
    const displayW = Math.round(previewWidth * scale);
    const displayH = Math.round(simH * scale);

    stageViewport.style.width = `${displayW}px`;
    stageViewport.style.height = `${displayH}px`;
    simFrame.style.width = `${previewWidth}px`;
    simFrame.style.height = `${simH}px`;
    simFrame.style.transform = `scale(${scale.toFixed(4)})`;
  }

  function updateStageVisuals(): void {
    if (disposed) return;
    const backdropKey: "home" | "chat" = previewSurface === "home" ? "home" : "chat";
    if (lastBackdropSurface !== backdropKey) {
      lastBackdropSurface = backdropKey;
      const reqId = ++backdropReqSeq;
      void resolveBackdropUrl(ctx, recipe, backdropKey).then((url) => {
        if (disposed || reqId !== backdropReqSeq) return;
        if (url) {
          backdropImg.src = url;
          backdropImg.hidden = false;
        } else {
          backdropImg.hidden = true;
        }
      });
    }

    const widgetsList = getEffectiveWidgetsForPreview(ctx);
    const previewRuntime = activePreviewPulse
      ? { baseStatus: "working" as const, pulse: activePreviewPulse }
      : { baseStatus: state.liveState.baseStatus, pulse: null };

    const overlayParts = renderWidgetsOverlay({
      recipe,
      surface: previewSurface,
      widgets: widgetsList,
      snapshots: state.widgetSnapshots,
      runtime: previewRuntime,
      globalEnabled: state.widgets.enabled,
    });

    const combinedSvg = compileEffectOverlaySvg(recipe, previewRuntime, overlayParts);
    overlayImg.src = svgToDataUrl(combinedSvg);

    const activeWidgets = widgetsList.filter(
      (w) =>
        w.enabled &&
        w.metrics.length > 0 &&
        (w.surfaces === "both" || w.surfaces === previewSurface),
    );
    const activeMetricCount = activeWidgets.reduce(
      (sum, w) => sum + Math.min(4, w.metrics.length),
      0,
    );

    if (!state.widgets.enabled) {
      stageEmptyHint.textContent = ctx.tr("widgets.stage.disabled");
      stageEmptyHint.hidden = false;
    } else if (activeWidgets.length === 0) {
      stageEmptyHint.textContent = ctx.tr("widgets.stage.empty");
      stageEmptyHint.hidden = false;
    } else {
      stageEmptyHint.hidden = true;
    }

    composerMock.hidden = previewSurface !== "chatColumn";
    const canDrag = state.widgets.enabled && (widgetDraft !== null || activeWidgets.length > 0);
    dragLayer.setAttribute("data-draggable", String(canDrag));

    const homeMode = recipe.surfaces.home.mode;
    const isRasterHome =
      homeMode === "shader" ||
      homeMode === "bundledAsset" ||
      homeMode === "customAsset";
    homeRasterHint.hidden = !(previewSurface === "home" && isRasterHome);

    const tierKey: I18nKey =
      previewWidth <= 380
        ? "widgets.stage.tier.minimal"
        : previewWidth <= 560
          ? "widgets.stage.tier.compact"
          : "widgets.stage.tier.full";
    const surfLabel = ctx.tr(`widgets.stage.surface.${previewSurface}` as I18nKey);
    stageMetaLeft.textContent = `${surfLabel} · ${previewWidth}px (${ctx.tr(tierKey)}) · ${recipe.name}`;
    stageMetaRight.textContent = activePreviewPulse
      ? `${ctx.tr("widgets.stage.harmonyActive")} (${ctx.tr(`anim.${activePreviewPulse.animation}` as I18nKey)})`
      : ctx.tr("widgets.list.metricsCount", { count: activeMetricCount });
  }

  function firePreviewPulse(): void {
    const now = Date.now();
    const durationMs = 2600;
    activePreviewPulse = {
      nonce: `widget-preview-${now}`,
      trigger: previewPulseKind === "waterRippleUp" ? "messageSent" : "turnDone",
      color:
        previewPulseKind === "waterRippleUp"
          ? recipe.seeds.primary
          : recipe.seeds.success,
      animation: previewPulseKind,
      intensity: 0.4,
      durationMs,
      createdAt: now,
      expiresAt: now + durationMs,
    };
    updateStageVisuals();

    if (pulseTimer !== null) window.clearTimeout(pulseTimer);
    pulseTimer = window.setTimeout(() => {
      pulseTimer = null;
      activePreviewPulse = null;
      updateStageVisuals();
    }, durationMs);
  }

  // Interactive pointer drag layer (capture + magnetic snap + guides)
  const dragAbort = new AbortController();
  let activePtrId: number | null = null;
  let deferredOpenRender = false;

  const applyDragPoint = (clientX: number, clientY: number, altKey: boolean): void => {
    if (!widgetDraft) return;
    const rect = simFrame.getBoundingClientRect();
    const rawX = ((clientX - rect.left) / Math.max(1, rect.width)) * 100;
    const rawY = ((clientY - rect.top) / Math.max(1, rect.height)) * 100;
    const s = snapCoords(rawX, rawY, snapEnabled && !altKey);
    const nextPos: WidgetPositionConfig = {
      xPct: s.xPct,
      yPct: s.yPct,
      anchorX: s.anchorX,
      anchorY: s.anchorY,
      offsetX: 0,
      offsetY: 0,
    };
    if (widgetDraft.position?.pinTo) nextPos.pinTo = widgetDraft.position.pinTo;
    widgetDraft.placement = "custom";
    widgetDraft.position = nextPos;

    guideX.setAttribute("data-active", String(s.lineX));
    guideY.setAttribute("data-active", String(s.lineY));
    guideDot.style.left = `${s.xPct}%`;
    guideDot.style.top = `${s.yPct}%`;
    guideHud.textContent = s.snapped
      ? `${s.xPct}% · ${s.yPct}% · ${ctx.tr("widgets.stage.snapped", { target: s.snapped.code })}`
      : `${s.xPct}% · ${s.yPct}%`;
    guidesLayer.hidden = false;

    updateStageVisuals();
    syncPosUI?.();
  };

  const endDrag = (e: PointerEvent): void => {
    if (e.pointerId !== activePtrId) return;
    activePtrId = null;
    try {
      dragLayer.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore if capture already released
    }
    dragLayer.setAttribute("data-dragging", "false");
    guidesLayer.hidden = true;
    if (deferredOpenRender) {
      deferredOpenRender = false;
      ctx.render();
    }
  };

  dragLayer.addEventListener(
    "pointerdown",
    (e: PointerEvent) => {
      if (e.button !== 0 || !state.widgets.enabled) return;
      if (!widgetDraft) {
        const candidate = state.widgets.widgets.find(
          (w) => w.enabled && w.metrics.length > 0 && (w.surfaces === "both" || w.surfaces === previewSurface),
        );
        if (!candidate) return;
        editingWidgetId = candidate.id;
        widgetDraft = structuredClone(candidate);
        widgetIsNew = false;
        deferredOpenRender = true;
      }
      e.preventDefault();
      activePtrId = e.pointerId;
      dragLayer.setAttribute("data-dragging", "true");
      try {
        dragLayer.setPointerCapture(e.pointerId);
      } catch {
        // Ignore capture failure in synthetic tests
      }
      applyDragPoint(e.clientX, e.clientY, e.altKey);
    },
    { signal: dragAbort.signal },
  );
  dragLayer.addEventListener(
    "pointermove",
    (e: PointerEvent) => {
      if (e.pointerId !== activePtrId) return;
      applyDragPoint(e.clientX, e.clientY, e.altKey);
    },
    { signal: dragAbort.signal },
  );
  dragLayer.addEventListener("pointerup", endDrag, { signal: dragAbort.signal });
  dragLayer.addEventListener("pointercancel", endDrag, { signal: dragAbort.signal });
  ctx.registerCleanup(() => dragAbort.abort());

  if (typeof ResizeObserver !== "undefined") {
    const ro = new ResizeObserver(() => applySimScale());
    ro.observe(stageWell);
    ctx.registerCleanup(() => ro.disconnect());
  }
  applySimScale();
  updateStageVisuals();

  /* ------------------------------------------------------------------------ */
  /* 3. Data Sources Section                                                  */
  /* ------------------------------------------------------------------------ */

  const sourcesCard = el("section", { className: "surface-card" });

  const tplGroup = el("div", { className: "workspace-bar__group" });
  for (const tpl of [
    { kind: "httpJson" as const, key: "widgets.sources.tpl.http" as I18nKey },
    { kind: "jsonFile" as const, key: "widgets.sources.tpl.file" as I18nKey },
    { kind: "push" as const, key: "widgets.sources.tpl.push" as I18nKey },
  ]) {
    const btn = el(
      "button",
      { className: "btn btn--xs", attrs: { type: "button" } },
      icon("plus", 11),
      ctx.tr(tpl.key),
    );
    btn.addEventListener("click", () => {
      const created = createStarterSource(tpl.kind, ctx);
      editingSourceId = created.id;
      sourceDraft = created;
      sourceHeaderRows = [];
      sourceIsNew = true;
      sourceTestFeedback = null;
      ctx.render();
    });
    tplGroup.appendChild(btn);
  }

  sourcesCard.appendChild(
    el(
      "div",
      { className: "surface-card__head w-card-head" },
      el(
        "div",
        { className: "w-card-title" },
        icon("database", 14),
        el("h2", { className: "surface-card__title", text: ctx.tr("widgets.sources.title") }),
      ),
      tplGroup,
    ),
  );

  const sourcesList = el("div", { className: "w-list" });
  sourcesCard.appendChild(sourcesList);

  const renderSourceInlineEditor = (
    draft: ExternalDataSourceConfig,
    isNew: boolean,
  ): HTMLElement => {
    const tray = el("div", { className: "w-editor stack" });

    const topGrid = el(
      "div",
      { className: "grid-compact" },
      textField({
        label: ctx.tr("widgets.sources.field.id"),
        value: draft.id,
        mono: true,
        disabled: !isNew,
        onInput: (v) => {
          draft.id = v;
        },
      }),
      textField({
        label: ctx.tr("widgets.sources.field.name"),
        value: draft.name,
        onInput: (v) => {
          draft.name = v;
        },
      }),
      selectField<DataSourceKind>({
        label: ctx.tr("widgets.sources.field.kind"),
        value: draft.kind,
        options: DATA_SOURCE_KINDS.map((k) => ({
          value: k,
          label: ctx.tr(`widgets.sources.kind.${k}` as I18nKey),
        })),
        onChange: (k) => {
          draft.kind = k;
          if (k === "httpJson" && !draft.url) draft.url = "http://127.0.0.1:9000/metrics.json";
          if (k === "jsonFile" && !draft.filePath) draft.filePath = "./metrics.json";
          ctx.render();
        },
      }),
    );

    const enabledSwitch = createSwitch({
      label: ctx.tr("app.enabled"),
      checked: draft.enabled,
      onChange: (checked) => {
        draft.enabled = checked;
      },
    });
    tray.append(topGrid, enabledSwitch);

    if (draft.kind === "httpJson") {
      tray.append(
        el(
          "div",
          { className: "grid-2" },
          textField({
            label: ctx.tr("widgets.sources.field.url"),
            value: draft.url ?? "",
            placeholder: "http://127.0.0.1:9000/metrics.json",
            mono: true,
            onInput: (v) => {
              draft.url = v;
            },
          }),
          el(
            "div",
            { className: "grid-2" },
            numberField({
              label: ctx.tr("widgets.sources.field.pollMs"),
              value: draft.pollIntervalMs,
              min: 5000,
              max: 3600000,
              step: 1000,
              onInput: (v) => {
                if (v !== undefined) draft.pollIntervalMs = v;
              },
            }),
            numberField({
              label: ctx.tr("widgets.sources.field.timeoutMs"),
              value: draft.timeoutMs,
              min: 500,
              max: 15000,
              step: 250,
              onInput: (v) => {
                if (v !== undefined) draft.timeoutMs = v;
              },
            }),
          ),
        ),
        createSwitch({
          label: ctx.tr("widgets.sources.field.allowRemote"),
          checked: Boolean(draft.allowRemote),
          onChange: (checked) => {
            draft.allowRemote = checked;
          },
        }),
      );

      // Headers key/value editor preserving redacted placeholders
      const addHeaderBtn = el(
        "button",
        { className: "btn btn--ghost btn--xs", attrs: { type: "button" } },
        icon("plus", 11),
        ctx.tr("widgets.sources.headers.add"),
      );
      addHeaderBtn.addEventListener("click", () => {
        sourceHeaderRows.push({ key: "", value: "", wasRedacted: false, dirty: true });
        ctx.render();
      });

      const headersBlock = el(
        "div",
        { className: "w-subblock" },
        el(
          "div",
          { className: "inspector-block__head" },
          el("span", { className: "field__label", text: ctx.tr("widgets.sources.headers.title") }),
          addHeaderBtn,
        ),
      );

      sourceHeaderRows.forEach((hRow, idx) => {
        const kInput = el("input", {
          className: "input input--mono",
          attrs: {
            type: "text",
            value: hRow.key,
            placeholder: ctx.tr("widgets.sources.headers.key"),
          },
        });
        kInput.addEventListener("input", () => {
          hRow.key = kInput.value;
        });

        const vInput = el("input", {
          className: "input input--mono",
          attrs: {
            type: hRow.wasRedacted && !hRow.dirty ? "password" : "text",
            value: hRow.value,
            placeholder: hRow.wasRedacted
              ? ctx.tr("widgets.sources.headers.redacted")
              : ctx.tr("widgets.sources.headers.val"),
            autocomplete: "off",
          },
        });
        vInput.addEventListener("input", () => {
          hRow.value = vInput.value;
          hRow.dirty = vInput.value.length > 0;
        });

        const rmBtn = el(
          "button",
          {
            className: "btn btn--danger btn--icon-xs",
            attrs: { type: "button", "aria-label": ctx.tr("app.remove") },
          },
          icon("x", 12),
        );
        rmBtn.addEventListener("click", () => {
          sourceHeaderRows.splice(idx, 1);
          ctx.render();
        });

        headersBlock.appendChild(
          el("div", { className: "w-kv-row" }, kInput, vInput, rmBtn),
        );
      });
      tray.appendChild(headersBlock);
    } else if (draft.kind === "jsonFile") {
      tray.append(
        el(
          "div",
          { className: "grid-2" },
          textField({
            label: ctx.tr("widgets.sources.field.filePath"),
            value: draft.filePath ?? "",
            placeholder: "./metrics.json",
            mono: true,
            onInput: (v) => {
              draft.filePath = v;
            },
          }),
          numberField({
            label: ctx.tr("widgets.sources.field.pollMs"),
            value: draft.pollIntervalMs,
            min: 5000,
            max: 3600000,
            step: 1000,
            onInput: (v) => {
              if (v !== undefined) draft.pollIntervalMs = v;
            },
          }),
        ),
      );
    } else {
      // Push source quick manual tester
      let pushKey = "value";
      let pushRaw = "75";
      const kIn = el("input", {
        className: "input input--mono",
        attrs: { type: "text", value: pushKey, placeholder: ctx.tr("widgets.sources.push.key") },
      });
      kIn.addEventListener("input", () => {
        pushKey = kIn.value;
      });
      const vIn = el("input", {
        className: "input input--mono",
        attrs: { type: "text", value: pushRaw, placeholder: ctx.tr("widgets.sources.push.val") },
      });
      vIn.addEventListener("input", () => {
        pushRaw = vIn.value;
      });
      const sendBtn = el("button", {
        className: "btn btn--subtle btn--sm",
        text: ctx.tr("widgets.sources.push.send"),
        attrs: { type: "button" },
      });
      sendBtn.addEventListener("click", () => {
        const cleanKey = pushKey.trim();
        const sid = draft.id.trim();
        if (!cleanKey || !sid) return;
        const parsed = parsePrimitiveValue(pushRaw);
        void ctx.pushWidgetData(sid, { [cleanKey]: parsed }).then((ok) => {
          if (ok) {
            ctx.notify(
              ctx.tr("widgets.sources.toast.pushed", { key: cleanKey, source: sid }),
              "success",
            );
          }
        });
      });

      tray.appendChild(
        el(
          "div",
          { className: "w-subblock" },
          el("span", { className: "field__label", text: ctx.tr("widgets.sources.push.title") }),
          el("div", { className: "w-push-row" }, kIn, vIn, sendBtn),
        ),
      );
    }

    // Extraction rules editor (httpJson & jsonFile)
    if (draft.kind !== "push") {
      const addRuleBtn = el(
        "button",
        { className: "btn btn--ghost btn--xs", attrs: { type: "button" } },
        icon("plus", 11),
        ctx.tr("widgets.sources.rules.add"),
      );
      addRuleBtn.disabled = draft.extract.length >= 16;
      addRuleBtn.addEventListener("click", () => {
        draft.extract.push({
          key: `metric_${draft.extract.length + 1}`,
          mode: "jsonPath",
          path: "$.value",
        });
        ctx.render();
      });

      const rulesBlock = el(
        "div",
        { className: "w-subblock" },
        el(
          "div",
          { className: "inspector-block__head" },
          el("span", { className: "field__label", text: ctx.tr("widgets.sources.rules.title") }),
          addRuleBtn,
        ),
      );

      if (draft.extract.length === 0) {
        rulesBlock.appendChild(
          el("div", { className: "muted", text: ctx.tr("widgets.sources.rules.empty") }),
        );
      } else {
        const ruleList = el("div", { className: "subitem-list" });
        draft.extract.forEach((rule, idx) => {
          const rmRuleBtn = el(
            "button",
            {
              className: "btn btn--danger btn--xs",
              text: ctx.tr("app.remove"),
              attrs: { type: "button" },
            },
          );
          rmRuleBtn.addEventListener("click", () => {
            draft.extract.splice(idx, 1);
            ctx.render();
          });

          const fields = el(
            "div",
            { className: "grid-compact" },
            textField({
              label: ctx.tr("widgets.sources.rule.key"),
              value: rule.key,
              mono: true,
              onInput: (v) => {
                rule.key = v;
              },
            }),
            selectField<ExtractionMode>({
              label: ctx.tr("widgets.sources.rule.mode"),
              value: rule.mode,
              options: EXTRACTION_MODES.map((m) => ({
                value: m,
                label: ctx.tr(`widgets.sources.mode.${m}` as I18nKey),
              })),
              onChange: (m) => {
                rule.mode = m;
                ctx.render();
              },
            }),
            textField({
              label: ctx.tr("widgets.sources.rule.path"),
              value: rule.path ?? "",
              placeholder: "$.metrics.cpu",
              mono: true,
              onInput: (v) => {
                rule.path = v || undefined;
              },
            }),
          );

          if (rule.mode === "arrayMatch" || rule.mode === "streamLatest") {
            fields.append(
              textField({
                label: ctx.tr("widgets.sources.rule.matchField"),
                value: rule.matchField ?? "",
                mono: true,
                onInput: (v) => {
                  rule.matchField = v || undefined;
                },
              }),
              textField({
                label: ctx.tr("widgets.sources.rule.matchValue"),
                value: rule.matchValue ?? "",
                mono: true,
                onInput: (v) => {
                  rule.matchValue = v || undefined;
                },
              }),
              textField({
                label: ctx.tr("widgets.sources.rule.valueField"),
                value: rule.valueField ?? "",
                mono: true,
                onInput: (v) => {
                  rule.valueField = v || undefined;
                },
              }),
            );
          }

          fields.append(
            textField({
              label: ctx.tr("widgets.sources.rule.regex"),
              value: rule.regex ?? "",
              mono: true,
              onInput: (v) => {
                rule.regex = v || undefined;
              },
            }),
            numberField({
              label: ctx.tr("widgets.sources.rule.scale"),
              value: rule.scale,
              step: 0.1,
              onInput: (v) => {
                rule.scale = v;
              },
            }),
            numberField({
              label: ctx.tr("widgets.sources.rule.round"),
              value: rule.round,
              min: 0,
              max: 6,
              step: 1,
              onInput: (v) => {
                rule.round = v;
              },
            }),
            textField({
              label: ctx.tr("widgets.sources.rule.fallback"),
              value: rule.fallback === undefined || rule.fallback === null ? "" : String(rule.fallback),
              mono: true,
              onInput: (v) => {
                rule.fallback = v.trim() === "" ? undefined : parsePrimitiveValue(v);
              },
            }),
          );

          ruleList.appendChild(
            el(
              "div",
              { className: "subitem-row" },
              el(
                "div",
                { className: "subitem-row__head" },
                el("span", { text: `#${idx + 1} · ${rule.key || "..."}` }),
                rmRuleBtn,
              ),
              fields,
            ),
          );
        });
        rulesBlock.appendChild(ruleList);
      }
      tray.appendChild(rulesBlock);
    }

    if (sourceTestFeedback) {
      const pills = sourceTestFeedback.values
        ? Object.entries(sourceTestFeedback.values).map(([k, v]) =>
            el("span", { className: "w-pill tabular", text: `${k}: ${v ?? "--"}` }),
          )
        : [];
      tray.appendChild(
        el(
          "div",
          {
            className: `w-feedback ${sourceTestFeedback.ok ? "w-feedback--ok" : "w-feedback--err"}`,
          },
          el("span", { text: sourceTestFeedback.message }),
          pills.length > 0 ? el("div", { className: "w-pills" }, ...pills) : null,
        ),
      );
    }

    // Editor footer actions
    const testBtn = el(
      "button",
      { className: "btn btn--sm", attrs: { type: "button" } },
      icon("play", 12),
      ctx.tr("widgets.sources.test"),
    );
    testBtn.addEventListener("click", () => {
      const payload = buildSourcePayload(draft, sourceHeaderRows);
      void ctx.manageDataSource({ action: "test", source: payload }).then((res) => {
        if (res.ok) {
          const count = Object.keys(res.values ?? {}).length;
          sourceTestFeedback = {
            ok: true,
            message: ctx.tr("widgets.sources.toast.testOk", {
              count,
              ms: res.durationMs ?? 0,
            }),
            values: res.values,
          };
        } else {
          sourceTestFeedback = {
            ok: false,
            message: ctx.tr("widgets.sources.toast.testFail", {
              error: res.error ?? "error",
            }),
          };
        }
        ctx.render();
      });
    });

    const cancelBtn = el("button", {
      className: "btn btn--ghost btn--sm",
      text: ctx.tr("app.cancel"),
      attrs: { type: "button" },
    });
    cancelBtn.addEventListener("click", () => {
      editingSourceId = null;
      sourceDraft = null;
      sourceHeaderRows = [];
      sourceIsNew = false;
      sourceTestFeedback = null;
      ctx.render();
    });

    const saveBtn = el("button", {
      className: "btn btn--primary btn--sm",
      text: ctx.tr("widgets.sources.save"),
      attrs: { type: "button" },
    });
    saveBtn.addEventListener("click", () => {
      const payload = buildSourcePayload(draft, sourceHeaderRows);
      if (!payload.id) return;
      // Sync session-local edited headers so subsequent edits keep newly typed secrets and drop removed keys
      const prevCached = sessionHeaders.get(payload.id) ?? {};
      const nextCached: Record<string, string> = {};
      for (const r of sourceHeaderRows) {
        const k = r.key.trim();
        if (!k) continue;
        if (r.dirty && r.value.length > 0) {
          nextCached[k] = r.value;
        } else if (r.wasRedacted && !r.dirty && prevCached[k] !== undefined) {
          nextCached[k] = prevCached[k];
        }
      }
      if (Object.keys(nextCached).length > 0) {
        sessionHeaders.set(payload.id, nextCached);
      } else {
        sessionHeaders.delete(payload.id);
      }
      void ctx.manageDataSource({ action: "upsert", source: payload }).then((res) => {
        if (res.ok) {
          editingSourceId = null;
          sourceDraft = null;
          sourceHeaderRows = [];
          sourceIsNew = false;
          sourceTestFeedback = null;
          ctx.notify(
            ctx.tr("widgets.sources.toast.saved", { name: payload.name }),
            "success",
          );
          ctx.render();
        }
      });
    });

    tray.appendChild(
      el("div", { className: "w-editor__foot" }, testBtn, cancelBtn, saveBtn),
    );
    return tray;
  };

  if (sourceIsNew && sourceDraft) {
    sourcesList.appendChild(
      el("div", { className: "w-row-wrap" }, renderSourceInlineEditor(sourceDraft, true)),
    );
  }

  if (state.widgets.dataSources.length === 0 && !sourceIsNew) {
    sourcesList.appendChild(
      el("div", { className: "pin-empty", text: ctx.tr("widgets.sources.empty") }),
    );
  } else {
    for (const src of state.widgets.dataSources) {
      const snap = state.widgetSnapshots[src.id];
      const status = snap?.status ?? "pending";
      const isOpen = !sourceIsNew && editingSourceId === src.id && sourceDraft !== null;

      const valuePills = Object.entries(snap?.values ?? {})
        .slice(0, 6)
        .map(([k, v]) =>
          el("span", { className: "w-pill tabular", text: `${k}: ${v ?? "--"}` }),
        );

      const refreshBtn = el(
        "button",
        {
          className: "btn btn--ghost btn--icon-xs",
          attrs: { type: "button", title: ctx.tr("app.refresh"), "aria-label": ctx.tr("app.refresh") },
        },
        icon("refresh", 12),
      );
      refreshBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        void ctx.manageDataSource({ action: "refresh", sourceId: src.id }).then((res) => {
          if (res.ok) {
            ctx.notify(ctx.tr("widgets.sources.toast.refreshed", { name: src.name }), "success");
          }
        });
      });

      const quickTestBtn = el("button", {
        className: "btn btn--ghost btn--xs",
        text: ctx.tr("widgets.sources.test"),
        attrs: { type: "button" },
      });
      quickTestBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        void ctx.manageDataSource({ action: "test", sourceId: src.id }).then((res) => {
          if (res.ok) {
            ctx.notify(
              ctx.tr("widgets.sources.toast.testOk", {
                count: Object.keys(res.values ?? {}).length,
                ms: res.durationMs ?? 0,
              }),
              "success",
            );
          } else {
            ctx.notify(
              ctx.tr("widgets.sources.toast.testFail", { error: res.error ?? "error" }),
              "error",
            );
          }
        });
      });

      const delBtn = el(
        "button",
        {
          className: "btn btn--danger btn--icon-xs",
          attrs: { type: "button", title: ctx.tr("app.delete"), "aria-label": ctx.tr("app.delete") },
        },
        icon("trash", 12),
      );
      delBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        if (editingSourceId === src.id) {
          editingSourceId = null;
          sourceDraft = null;
        }
        sessionHeaders.delete(src.id);
        void ctx.manageDataSource({ action: "delete", sourceId: src.id }).then((res) => {
          if (res.ok) {
            ctx.notify(ctx.tr("widgets.sources.toast.deleted", { name: src.name }), "success");
          }
        });
      });

      const row = el(
        "div",
        { className: "w-row" },
        el(
          "div",
          { className: "w-row__main" },
          el("span", {
            className: `w-dot ${statusDotClass(status)}`,
            attrs: { title: ctx.tr(`widgets.sources.status.${status}` as I18nKey) },
          }),
          el("span", { className: "w-row__title", text: src.name }),
          el("span", {
            className: "w-chip",
            text: ctx.tr(`widgets.sources.kind.${src.kind}` as I18nKey),
          }),
          el("span", {
            className: "w-row__meta tabular",
            text: `${ctx.tr(`widgets.sources.status.${status}` as I18nKey)} · ${formatRelativeTime(ctx, snap?.updatedAt)}`,
          }),
        ),
        el(
          "div",
          { className: "w-row__actions" },
          refreshBtn,
          quickTestBtn,
          delBtn,
          icon("chevronRight", 14, "w-row__chev"),
        ),
      );

      row.addEventListener("click", () => {
        if (isOpen) {
          editingSourceId = null;
          sourceDraft = null;
          sourceHeaderRows = [];
          sourceTestFeedback = null;
        } else {
          editingSourceId = src.id;
          sourceDraft = structuredClone(src);
          sourceHeaderRows = initHeaderRowsForSource(src);
          sourceIsNew = false;
          sourceTestFeedback = null;
        }
        ctx.render();
      });

      const wrap = el(
        "div",
        { className: "w-row-wrap", attrs: { "data-open": String(isOpen) } },
        row,
      );

      if (valuePills.length > 0 || snap?.error) {
        wrap.appendChild(
          el(
            "div",
            { className: "w-row__sub" },
            valuePills.length > 0 ? el("div", { className: "w-pills" }, ...valuePills) : null,
            snap?.error ? el("span", { className: "w-err-text", text: snap.error }) : null,
          ),
        );
      }

      if (isOpen && sourceDraft) {
        wrap.appendChild(
          el(
            "div",
            { className: "tray-collapse", attrs: { "data-open": "true" } },
            el("div", { className: "tray-collapse__inner" }, renderSourceInlineEditor(sourceDraft, false)),
          ),
        );
      }

      sourcesList.appendChild(wrap);
    }
  }

  root.appendChild(sourcesCard);

  /* ------------------------------------------------------------------------ */
  /* 4. Widgets Section                                                       */
  /* ------------------------------------------------------------------------ */

  const widgetsCard = el("section", { className: "surface-card" });

  const addWidgetBtn = el(
    "button",
    { className: "btn btn--primary btn--xs", attrs: { type: "button" } },
    icon("plus", 11),
    ctx.tr("widgets.list.add"),
  );
  addWidgetBtn.addEventListener("click", () => {
    const created = createStarterWidget(ctx);
    editingWidgetId = created.id;
    widgetDraft = created;
    widgetIsNew = true;
    ctx.render();
  });

  const widgetsActions = el("div", { className: "workspace-bar__group" });
  for (const sp of STARTER_PRESETS) {
    const chip = el(
      "button",
      { className: "btn btn--xs", attrs: { type: "button" } },
      icon("plus", 10),
      ctx.tr(sp.key),
    );
    chip.addEventListener("click", () => {
      const created = createStarterWidget(ctx, sp);
      editingWidgetId = created.id;
      widgetDraft = created;
      widgetIsNew = true;
      ctx.render();
    });
    widgetsActions.appendChild(chip);
  }
  widgetsActions.appendChild(addWidgetBtn);

  widgetsCard.appendChild(
    el(
      "div",
      { className: "surface-card__head w-card-head" },
      el(
        "div",
        { className: "w-card-title" },
        icon("activity", 14),
        el("h2", { className: "surface-card__title", text: ctx.tr("widgets.list.title") }),
      ),
      widgetsActions,
    ),
  );

  const widgetsList = el("div", { className: "w-list" });
  widgetsCard.appendChild(widgetsList);

  const renderWidgetInlineEditor = (draft: WidgetConfig, isNew: boolean): HTMLElement => {
    const tray = el("div", { className: "w-editor stack" });
    const onLiveDraftChange = (): void => {
      updateStageVisuals();
    };

    const placementSelect = el("select", { className: "select select--compact" });
    for (const p of WIDGET_PLACEMENTS) {
      const o = el("option", {
        text: ctx.tr(`widgets.placement.${p}` as I18nKey),
        attrs: { value: p },
      });
      if (p === draft.placement) o.selected = true;
      placementSelect.appendChild(o);
    }
    placementSelect.addEventListener("change", () => {
      const p = placementSelect.value as WidgetPlacement;
      if (p === "custom") {
        ensureCustomPos(draft);
      } else {
        draft.placement = p;
        draft.position = draft.position?.pinTo ? sanitizePosition(draft.position, p) : undefined;
      }
      syncPositionPanel();
      onLiveDraftChange();
    });
    const placementField = el(
      "label",
      { className: "field" },
      el("span", { className: "field__label", text: ctx.tr("widgets.field.placement") }),
      placementSelect,
    );

    // Visual Position & Anchoring Controls
    const anchorBtns = new Map<WidgetPlacement, HTMLButtonElement>();
    const anchorGrid = el("div", { className: "w-anchor-grid", attrs: { role: "group" } });
    for (const pt of ANCHOR_GRID) {
      const label = ctx.tr(`widgets.placement.${pt.placement}` as I18nKey);
      const cell = el("button", {
        className: "w-anchor-cell",
        text: pt.code,
        attrs: { type: "button", title: label, "aria-label": label, "aria-pressed": "false" },
      });
      cell.addEventListener("click", () => {
        draft.placement = pt.placement;
        draft.position = draft.position?.pinTo
          ? { ...resolveWidgetCoordinates({ placement: pt.placement, position: { ...resolveWidgetCoordinates(draft), pinTo: draft.position.pinTo } }), pinTo: draft.position.pinTo }
          : undefined;
        syncPositionPanel();
        onLiveDraftChange();
      });
      anchorBtns.set(pt.placement, cell);
      anchorGrid.appendChild(cell);
    }

    const quickChips = new Map<WidgetPlacement, HTMLButtonElement>();
    const chipsRow = el("div", { className: "w-pos-chips" });
    for (const qp of ["topEdgeBar", "bottomRail", "custom"] as const) {
      const chip = el("button", {
        className: "btn btn--xs",
        text: ctx.tr(`widgets.placement.${qp}` as I18nKey),
        attrs: { type: "button", "aria-pressed": "false" },
      });
      chip.addEventListener("click", () => {
        if (qp === "custom") {
          ensureCustomPos(draft);
        } else {
          draft.placement = qp;
          draft.position = draft.position?.pinTo
            ? { ...resolveWidgetCoordinates({ placement: qp, position: { ...resolveWidgetCoordinates(draft), pinTo: draft.position.pinTo } }), pinTo: draft.position.pinTo }
            : undefined;
        }
        syncPositionPanel();
        onLiveDraftChange();
      });
      quickChips.set(qp, chip);
      chipsRow.appendChild(chip);
    }

    const pinSelect = el("select", { className: "select select--compact" });
    for (const pt of WIDGET_PIN_TARGETS) {
      pinSelect.appendChild(
        el("option", { text: ctx.tr(`widgets.pin.${pt}` as I18nKey), attrs: { value: pt } }),
      );
    }
    pinSelect.addEventListener("change", () => {
      applyPinTarget(draft, pinSelect.value as WidgetPinTarget);
      syncPositionPanel();
      onLiveDraftChange();
    });

    const numInput = (min: number, max: number, step: number, onVal: (n: number) => void): HTMLInputElement => {
      const inp = el("input", {
        className: "input input--mono",
        attrs: { type: "number", min: String(min), max: String(max), step: String(step) },
      });
      inp.addEventListener("input", () => {
        const parsed = parseOptionalNumber(inp.value);
        if (parsed === undefined) return;
        onVal(Math.min(max, Math.max(min, parsed)));
      });
      inp.addEventListener("blur", () => syncPositionPanel());
      return inp;
    };

    const xPctIn = numInput(0, 100, 0.5, (n) => {
      ensureCustomPos(draft).xPct = round1(n);
      syncPositionPanel(xPctIn);
      onLiveDraftChange();
    });
    const yPctIn = numInput(0, 100, 0.5, (n) => {
      ensureCustomPos(draft).yPct = round1(n);
      syncPositionPanel(yPctIn);
      onLiveDraftChange();
    });
    const offXIn = numInput(-400, 400, 1, (n) => {
      ensureCustomPos(draft).offsetX = Math.round(n);
      syncPositionPanel(offXIn);
      onLiveDraftChange();
    });
    const offYIn = numInput(-400, 400, 1, (n) => {
      ensureCustomPos(draft).offsetY = Math.round(n);
      syncPositionPanel(offYIn);
      onLiveDraftChange();
    });

    const pivotXSel = el("select", { className: "select select--compact" });
    for (const ax of WIDGET_ANCHOR_X) {
      pivotXSel.appendChild(
        el("option", { text: ctx.tr(`widgets.pivot.${ax}` as I18nKey), attrs: { value: ax } }),
      );
    }
    pivotXSel.addEventListener("change", () => {
      ensureCustomPos(draft).anchorX = pivotXSel.value as WidgetAnchorX;
      syncPositionPanel();
      onLiveDraftChange();
    });

    const pivotYSel = el("select", { className: "select select--compact" });
    for (const ay of WIDGET_ANCHOR_Y) {
      pivotYSel.appendChild(
        el("option", { text: ctx.tr(`widgets.pivot.${ay}` as I18nKey), attrs: { value: ay } }),
      );
    }
    pivotYSel.addEventListener("change", () => {
      ensureCustomPos(draft).anchorY = pivotYSel.value as WidgetAnchorY;
      syncPositionPanel();
      onLiveDraftChange();
    });

    const resetPosBtn = el("button", {
      className: "btn btn--ghost btn--xs",
      text: ctx.tr("widgets.pos.reset"),
      attrs: { type: "button" },
    });
    resetPosBtn.addEventListener("click", () => {
      draft.placement = "topCenter";
      draft.position = undefined;
      syncPositionPanel();
      onLiveDraftChange();
    });

    let syncRailHint: () => void = () => {};
    const syncPositionPanel = (skipEl?: HTMLInputElement): void => {
      const r = resolveWidgetCoordinates(draft);
      placementSelect.value = draft.placement;
      pinSelect.value = draft.position?.pinTo ?? "columnEdge";
      if (skipEl !== xPctIn) xPctIn.value = String(round1(r.xPct));
      if (skipEl !== yPctIn) yPctIn.value = String(round1(r.yPct));
      if (skipEl !== offXIn) offXIn.value = String(Math.round(r.offsetX));
      if (skipEl !== offYIn) offYIn.value = String(Math.round(r.offsetY));
      pivotXSel.value = r.anchorX;
      pivotYSel.value = r.anchorY;
      for (const [p, btn] of anchorBtns) {
        const active =
          draft.placement === p ||
          (draft.placement === "custom" &&
            r.xPct === ANCHOR_GRID.find((a) => a.placement === p)?.xPct &&
            r.yPct === ANCHOR_GRID.find((a) => a.placement === p)?.yPct);
        btn.setAttribute("aria-pressed", String(active));
      }
      for (const [qp, chip] of quickChips) {
        const active = draft.placement === qp;
        chip.setAttribute("aria-pressed", String(active));
        chip.className = active ? "btn btn--subtle btn--xs" : "btn btn--xs";
      }
      syncRailHint();
    };
    syncPosUI = () => syncPositionPanel();
    syncPositionPanel();

    const posPanel = el(
      "div",
      { className: "w-pos-panel" },
      el(
        "div",
        { className: "inspector-block__head" },
        el("span", { className: "field__label", text: ctx.tr("widgets.pos.title") }),
        resetPosBtn,
      ),
      el(
        "div",
        { className: "w-pos-layout" },
        anchorGrid,
        el(
          "div",
          { className: "w-pos-side" },
          chipsRow,
          el(
            "label",
            { className: "field" },
            el("span", { className: "field__label", text: ctx.tr("widgets.pos.pinTo") }),
            pinSelect,
          ),
        ),
      ),
      el(
        "div",
        { className: "w-pos-nums" },
        el("label", { className: "field" }, el("span", { className: "field__label", text: ctx.tr("widgets.pos.xPct") }), xPctIn),
        el("label", { className: "field" }, el("span", { className: "field__label", text: ctx.tr("widgets.pos.yPct") }), yPctIn),
        el("label", { className: "field" }, el("span", { className: "field__label", text: ctx.tr("widgets.pos.offsetX") }), offXIn),
        el("label", { className: "field" }, el("span", { className: "field__label", text: ctx.tr("widgets.pos.offsetY") }), offYIn),
        el("label", { className: "field" }, el("span", { className: "field__label", text: ctx.tr("widgets.pos.anchorX") }), pivotXSel),
        el("label", { className: "field" }, el("span", { className: "field__label", text: ctx.tr("widgets.pos.anchorY") }), pivotYSel),
      ),
    );

    // Visual grouped style picker (14 styles, zero innerHTML)
    const styleTiles = new Map<WidgetStyle, HTMLButtonElement>();
    const railHintBtn = el("button", {
      className: "btn btn--subtle btn--xs",
      text: ctx.tr("widgets.verticalRail.moveBtn"),
      attrs: { type: "button" },
    });
    railHintBtn.addEventListener("click", () => {
      draft.placement = "middleRight";
      const r = resolveWidgetCoordinates({
        placement: "middleRight",
        position: { ...resolveWidgetCoordinates({ placement: "middleRight" }), pinTo: "columnEdge" },
      });
      draft.position = { ...r, pinTo: "columnEdge" };
      syncPositionPanel();
      syncRailHint();
      onLiveDraftChange();
    });
    const railHint = el(
      "div",
      { className: "w-rail-hint" },
      el("span", { text: ctx.tr("widgets.verticalRail.hint") }),
      railHintBtn,
    );
    syncRailHint = (): void => {
      railHint.hidden = !(
        draft.style === "verticalRail" &&
        draft.placement !== "middleLeft" &&
        draft.placement !== "middleRight"
      );
    };

    const stylePicker = el("div", { className: "w-style-picker" });
    for (const grp of STYLE_GROUPS) {
      const grid = el("div", { className: "w-style-grid", attrs: { role: "group" } });
      for (const s of grp.styles) {
        if (!WIDGET_STYLES.includes(s)) continue;
        const label = ctx.tr(`widgets.style.${s}` as I18nKey);
        const tile = el(
          "button",
          {
            className: "w-style-tile",
            attrs: { type: "button", title: label, "aria-pressed": String(draft.style === s) },
          },
          createStyleGlyph(s),
          el("span", { className: "w-style-tile__lbl", text: label }),
        );
        tile.addEventListener("click", () => {
          draft.style = s;
          for (const [key, btn] of styleTiles) {
            btn.setAttribute("aria-pressed", String(key === s));
          }
          syncRailHint();
          onLiveDraftChange();
        });
        styleTiles.set(s, tile);
        grid.appendChild(tile);
      }
      stylePicker.appendChild(
        el(
          "div",
          { className: "w-style-group" },
          el("span", { className: "w-style-group__title", text: ctx.tr(grp.labelKey) }),
          grid,
        ),
      );
    }
    stylePicker.appendChild(railHint);
    syncRailHint();

    tray.append(
      el(
        "div",
        { className: "grid-compact" },
        textField({
          label: ctx.tr("widgets.field.id"),
          value: draft.id,
          mono: true,
          disabled: !isNew,
          onInput: (v) => {
            draft.id = v;
          },
        }),
        textField({
          label: ctx.tr("widgets.field.name"),
          value: draft.name,
          onInput: (v) => {
            draft.name = v;
            onLiveDraftChange();
          },
        }),
        placementField,
        selectField<WidgetSurfaceTarget>({
          label: ctx.tr("widgets.field.surfaces"),
          value: draft.surfaces,
          options: WIDGET_SURFACE_TARGETS.map((sf) => ({
            value: sf,
            label: ctx.tr(`widgets.surface.${sf}` as I18nKey),
          })),
          onChange: (sf) => {
            draft.surfaces = sf;
            onLiveDraftChange();
          },
        }),
      ),
      stylePicker,
      posPanel,
      el(
        "div",
        { className: "grid-compact" },
        sliderField({
          label: ctx.tr("widgets.field.opacity"),
          value: draft.opacity,
          min: 0.2,
          max: 1,
          step: 0.02,
          onInput: (v) => {
            draft.opacity = v;
            onLiveDraftChange();
          },
        }),
        sliderField({
          label: ctx.tr("widgets.field.scale"),
          value: draft.scale,
          min: 0.75,
          max: 1.4,
          step: 0.05,
          suffix: "x",
          onInput: (v) => {
            draft.scale = v;
            onLiveDraftChange();
          },
        }),
        numberField({
          label: ctx.tr("widgets.field.compactBelow"),
          value: draft.compactBelowPx ?? 560,
          min: 200,
          max: 1600,
          step: 10,
          onInput: (v) => {
            draft.compactBelowPx = v;
            onLiveDraftChange();
          },
        }),
        numberField({
          label: ctx.tr("widgets.field.minimalBelow"),
          value: draft.minimalBelowPx ?? 380,
          min: 160,
          max: 1200,
          step: 10,
          onInput: (v) => {
            draft.minimalBelowPx = v;
            onLiveDraftChange();
          },
        }),
      ),
      el(
        "div",
        { className: "workspace-bar__group" },
        createSwitch({
          label: ctx.tr("widgets.field.react"),
          checked: draft.reactToAnimations !== false,
          onChange: (checked) => {
            draft.reactToAnimations = checked;
            onLiveDraftChange();
          },
        }),
        createSwitch({
          label: ctx.tr("widgets.field.hideReduced"),
          checked: Boolean(draft.hideOnReducedMotion),
          onChange: (checked) => {
            draft.hideOnReducedMotion = checked;
            onLiveDraftChange();
          },
        }),
      ),
    );

    // Metric bindings (1..4)
    const addMetricBtn = el(
      "button",
      { className: "btn btn--ghost btn--xs", attrs: { type: "button" } },
      icon("plus", 11),
      ctx.tr("widgets.metrics.add"),
    );
    addMetricBtn.disabled = draft.metrics.length >= 4;
    addMetricBtn.addEventListener("click", () => {
      draft.metrics.push(createDefaultMetric(ctx, draft.metrics));
      ctx.render();
    });

    const metricsBlock = el(
      "div",
      { className: "w-subblock" },
      el(
        "div",
        { className: "inspector-block__head" },
        el("span", { className: "field__label", text: ctx.tr("widgets.metrics.title") }),
        addMetricBtn,
      ),
    );

    const metricsList = el("div", { className: "subitem-list" });
    draft.metrics.forEach((metric, idx) => {
      const rmMetricBtn = el("button", {
        className: "btn btn--danger btn--xs",
        text: ctx.tr("app.remove"),
        attrs: { type: "button" },
      });
      rmMetricBtn.disabled = draft.metrics.length <= 1;
      rmMetricBtn.addEventListener("click", () => {
        draft.metrics.splice(idx, 1);
        ctx.render();
      });

      const sourceOpts = state.widgets.dataSources.map((s) => ({
        value: s.id,
        label: `${s.name} (${s.id})`,
      }));
      if (metric.sourceId && !sourceOpts.some((o) => o.value === metric.sourceId)) {
        sourceOpts.unshift({ value: metric.sourceId, label: metric.sourceId });
      }
      if (sourceOpts.length === 0) {
        sourceOpts.push({ value: metric.sourceId || "agent-metric", label: metric.sourceId || "agent-metric" });
      }

      // Build datalist for valueKey/subtitleKey suggestions from snapshot & rules
      const listId = `w-keys-${draft.id}-${idx}`;
      const datalist = el("datalist", { attrs: { id: listId } });
      const keySet = new Set<string>();
      const matchedSrc = state.widgets.dataSources.find((s) => s.id === metric.sourceId);
      for (const r of matchedSrc?.extract ?? []) keySet.add(r.key);
      for (const k of Object.keys(state.widgetSnapshots[metric.sourceId]?.values ?? {})) {
        keySet.add(k);
      }
      for (const k of keySet) {
        datalist.appendChild(el("option", { attrs: { value: k } }));
      }

      // Optional accent color control
      const accentPicker = el("input", {
        className: "swatch-picker",
        attrs: {
          type: "color",
          value: normalizePickerHex(metric.accentColor, recipe.seeds.primary),
          "aria-label": ctx.tr("widgets.metrics.accent"),
        },
      });
      const accentHex = el("input", {
        className: "input input--mono",
        attrs: {
          type: "text",
          value: metric.accentColor ?? "",
          placeholder: ctx.tr("app.inherit"),
        },
      });
      accentPicker.addEventListener("input", () => {
        metric.accentColor = accentPicker.value;
        accentHex.value = accentPicker.value;
        onLiveDraftChange();
      });
      accentHex.addEventListener("input", () => {
        const cleaned = accentHex.value.trim();
        metric.accentColor = cleaned || undefined;
        if (/^#[0-9a-fA-F]{6}$/.test(cleaned)) accentPicker.value = cleaned;
        onLiveDraftChange();
      });
      const clearAccent = el(
        "button",
        {
          className: "btn btn--ghost btn--icon-xs",
          attrs: { type: "button", title: ctx.tr("palette.clearOptional"), "aria-label": ctx.tr("palette.clearOptional") },
        },
        icon("x", 11),
      );
      clearAccent.addEventListener("click", () => {
        metric.accentColor = undefined;
        accentHex.value = "";
        onLiveDraftChange();
      });

      const accentField = el(
        "div",
        { className: "field" },
        el("span", { className: "field__label", text: ctx.tr("widgets.metrics.accent") }),
        el("div", { className: "w-accent-row" }, accentPicker, accentHex, clearAccent),
      );

      const mGrid = el(
        "div",
        { className: "grid-compact" },
        textField({
          label: ctx.tr("widgets.metrics.label"),
          value: metric.label,
          onInput: (v) => {
            metric.label = v;
            onLiveDraftChange();
          },
        }),
        selectField<string>({
          label: ctx.tr("widgets.metrics.source"),
          value: metric.sourceId,
          options: sourceOpts,
          onChange: (sid) => {
            metric.sourceId = sid;
            ctx.render();
          },
        }),
        textField({
          label: ctx.tr("widgets.metrics.valueKey"),
          value: metric.valueKey,
          mono: true,
          listId,
          onInput: (v) => {
            metric.valueKey = v;
            onLiveDraftChange();
          },
        }),
        textField({
          label: ctx.tr("widgets.metrics.subtitleKey"),
          value: metric.subtitleKey ?? "",
          mono: true,
          listId,
          onInput: (v) => {
            metric.subtitleKey = v || undefined;
            onLiveDraftChange();
          },
        }),
        selectField<SubtitleFormat>({
          label: ctx.tr("widgets.metrics.subtitleFmt"),
          value: metric.subtitleFormat ?? "raw",
          options: SUBTITLE_FORMATS.map((f) => ({
            value: f,
            label: ctx.tr(`widgets.subfmt.${f}` as I18nKey),
          })),
          onChange: (f) => {
            metric.subtitleFormat = f;
            onLiveDraftChange();
          },
        }),
        textField({
          label: ctx.tr("widgets.metrics.unit"),
          value: metric.unit ?? "",
          placeholder: "% / ms",
          onInput: (v) => {
            metric.unit = v || undefined;
            onLiveDraftChange();
          },
        }),
        numberField({
          label: ctx.tr("widgets.metrics.min"),
          value: metric.min,
          placeholder: "0",
          onInput: (v) => {
            metric.min = v;
            onLiveDraftChange();
          },
        }),
        numberField({
          label: ctx.tr("widgets.metrics.max"),
          value: metric.max,
          placeholder: "100",
          onInput: (v) => {
            metric.max = v;
            onLiveDraftChange();
          },
        }),
        selectField<WidgetMetricDirection>({
          label: ctx.tr("widgets.metrics.direction"),
          value: metric.direction ?? "higherIsBetter",
          options: [
            { value: "higherIsBetter", label: ctx.tr("widgets.metrics.dir.higher") },
            { value: "lowerIsBetter", label: ctx.tr("widgets.metrics.dir.lower") },
          ],
          onChange: (dir) => {
            metric.direction = dir;
            onLiveDraftChange();
          },
        }),
        numberField({
          label: ctx.tr("widgets.metrics.warn"),
          value: metric.warnThreshold,
          onInput: (v) => {
            metric.warnThreshold = v;
            onLiveDraftChange();
          },
        }),
        numberField({
          label: ctx.tr("widgets.metrics.crit"),
          value: metric.critThreshold,
          onInput: (v) => {
            metric.critThreshold = v;
            onLiveDraftChange();
          },
        }),
        accentField,
      );

      metricsList.appendChild(
        el(
          "div",
          { className: "subitem-row" },
          datalist,
          el(
            "div",
            { className: "subitem-row__head" },
            el("span", { text: ctx.tr("widgets.metrics.item", { index: idx + 1 }) }),
            el(
              "div",
              { className: "workspace-bar__group" },
              createSwitch({
                label: ctx.tr("widgets.metrics.sparkline"),
                checked: Boolean(metric.showSparkline),
                onChange: (checked) => {
                  metric.showSparkline = checked;
                  onLiveDraftChange();
                },
              }),
              rmMetricBtn,
            ),
          ),
          mGrid,
        ),
      );
    });
    metricsBlock.appendChild(metricsList);
    tray.appendChild(metricsBlock);

    const cancelBtn = el("button", {
      className: "btn btn--ghost btn--sm",
      text: ctx.tr("app.cancel"),
      attrs: { type: "button" },
    });
    cancelBtn.addEventListener("click", () => {
      editingWidgetId = null;
      widgetDraft = null;
      widgetIsNew = false;
      ctx.render();
    });

    const saveBtn = el("button", {
      className: "btn btn--primary btn--sm",
      text: ctx.tr("widgets.list.save"),
      attrs: { type: "button" },
    });
    saveBtn.addEventListener("click", () => {
      const payload = buildWidgetPayload(draft);
      if (!payload.id || payload.metrics.length === 0) return;
      void ctx.manageWidget({ action: "upsert", widget: payload }).then((ok) => {
        if (ok) {
          editingWidgetId = null;
          widgetDraft = null;
          widgetIsNew = false;
          ctx.notify(ctx.tr("widgets.toast.saved", { name: payload.name }), "success");
          ctx.render();
        }
      });
    });

    tray.appendChild(el("div", { className: "w-editor__foot" }, cancelBtn, saveBtn));
    return tray;
  };

  if (widgetIsNew && widgetDraft) {
    widgetsList.appendChild(
      el("div", { className: "w-row-wrap" }, renderWidgetInlineEditor(widgetDraft, true)),
    );
  }

  if (state.widgets.widgets.length === 0 && !widgetIsNew) {
    widgetsList.appendChild(
      el("div", { className: "pin-empty", text: ctx.tr("widgets.list.empty") }),
    );
  } else {
    for (const widget of state.widgets.widgets) {
      const isOpen = !widgetIsNew && editingWidgetId === widget.id && widgetDraft !== null;

      const enableSw = createSwitch({
        checked: widget.enabled,
        ariaLabel: widget.name,
        onChange: (checked) => {
          const updated: WidgetConfig = { ...structuredClone(widget), enabled: checked };
          void ctx.manageWidget({ action: "upsert", widget: updated });
        },
      });

      const delBtn = el(
        "button",
        {
          className: "btn btn--danger btn--icon-xs",
          attrs: { type: "button", title: ctx.tr("app.delete"), "aria-label": ctx.tr("app.delete") },
        },
        icon("trash", 12),
      );
      delBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        if (editingWidgetId === widget.id) {
          editingWidgetId = null;
          widgetDraft = null;
        }
        void ctx.manageWidget({ action: "delete", widgetId: widget.id }).then((ok) => {
          if (ok) {
            ctx.notify(ctx.tr("widgets.toast.deleted", { name: widget.name }), "success");
          }
        });
      });

      const row = el(
        "div",
        { className: "w-row" },
        el(
          "div",
          { className: "w-row__main" },
          enableSw,
          el("span", { className: "w-row__title", text: widget.name }),
          el("span", {
            className: "w-chip",
            text: ctx.tr(`widgets.style.${widget.style}` as I18nKey),
          }),
          el("span", {
            className: "w-chip",
            text: ctx.tr(`widgets.placement.${widget.placement}` as I18nKey),
          }),
          el("span", {
            className: "w-row__meta tabular",
            text: `${ctx.tr(`widgets.surface.${widget.surfaces}` as I18nKey)} · ${ctx.tr("widgets.list.metricsCount", { count: widget.metrics.length })}`,
          }),
        ),
        el(
          "div",
          { className: "w-row__actions" },
          delBtn,
          icon("chevronRight", 14, "w-row__chev"),
        ),
      );

      row.addEventListener("click", () => {
        if (isOpen) {
          editingWidgetId = null;
          widgetDraft = null;
        } else {
          editingWidgetId = widget.id;
          widgetDraft = structuredClone(widget);
          widgetIsNew = false;
        }
        ctx.render();
      });

      const wrap = el(
        "div",
        { className: "w-row-wrap", attrs: { "data-open": String(isOpen) } },
        row,
      );

      if (isOpen && widgetDraft) {
        wrap.appendChild(
          el(
            "div",
            { className: "tray-collapse", attrs: { "data-open": "true" } },
            el("div", { className: "tray-collapse__inner" }, renderWidgetInlineEditor(widgetDraft, false)),
          ),
        );
      }

      widgetsList.appendChild(wrap);
    }
  }

  root.appendChild(widgetsCard);
}
