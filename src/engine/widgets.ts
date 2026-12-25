import type { RenderedSvgParts } from "./layers.ts";
import type {
  BaseStatus,
  EffectPulse,
  SubtitleFormat,
  SurfaceKey,
  ThemeRecipe,
  WidgetAnchorX,
  WidgetAnchorY,
  WidgetConfig,
  WidgetMetricBinding,
  WidgetPinTarget,
  WidgetPlacement,
  WidgetRuntimeDatum,
} from "../shared/types.ts";

export interface ResolvedWidgetCoordinates {
  xPct: number;
  yPct: number;
  anchorX: WidgetAnchorX;
  anchorY: WidgetAnchorY;
  offsetX: number;
  offsetY: number;
}

export interface RenderWidgetsOverlayOptions {
  recipe: ThemeRecipe;
  surface: SurfaceKey;
  widgets: readonly WidgetConfig[];
  snapshots: Readonly<Record<string, WidgetRuntimeDatum>>;
  runtime?: {
    baseStatus: BaseStatus;
    pulse: EffectPulse | null;
  };
  globalEnabled?: boolean;
}

export interface ResolvedMetricAccent {
  color: string;
  level: "normal" | "warn" | "crit";
  ratio: number | null;
}

const SAFE_HEX_RE =
  /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

const FONT_STACK =
  "ui-sans-serif, -apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif";

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return Math.min(max, Math.max(min, v));
}

function clampFinite(
  v: number | undefined,
  min: number,
  max: number,
  fallback: number,
): number {
  if (typeof v !== "number" || !Number.isFinite(v)) return fallback;
  return Math.min(max, Math.max(min, v));
}

function isAnchorX(v: unknown): v is WidgetAnchorX {
  return v === "left" || v === "center" || v === "right";
}

function isAnchorY(v: unknown): v is WidgetAnchorY {
  return v === "top" || v === "center" || v === "bottom";
}

const PRESET_COORDS: Readonly<
  Record<Exclude<WidgetPlacement, "custom">, ResolvedWidgetCoordinates>
> = {
  topLeft: {
    xPct: 0,
    yPct: 0,
    anchorX: "left",
    anchorY: "top",
    offsetX: 14,
    offsetY: 12,
  },
  topCenter: {
    xPct: 50,
    yPct: 0,
    anchorX: "center",
    anchorY: "top",
    offsetX: 0,
    offsetY: 12,
  },
  topRight: {
    xPct: 100,
    yPct: 0,
    anchorX: "right",
    anchorY: "top",
    offsetX: -14,
    offsetY: 12,
  },
  middleLeft: {
    xPct: 0,
    yPct: 50,
    anchorX: "left",
    anchorY: "center",
    offsetX: 14,
    offsetY: 0,
  },
  center: {
    xPct: 50,
    yPct: 50,
    anchorX: "center",
    anchorY: "center",
    offsetX: 0,
    offsetY: 0,
  },
  middleRight: {
    xPct: 100,
    yPct: 50,
    anchorX: "right",
    anchorY: "center",
    offsetX: -14,
    offsetY: 0,
  },
  bottomLeft: {
    xPct: 0,
    yPct: 100,
    anchorX: "left",
    anchorY: "bottom",
    offsetX: 14,
    offsetY: -14,
  },
  bottomCenter: {
    xPct: 50,
    yPct: 100,
    anchorX: "center",
    anchorY: "bottom",
    offsetX: 0,
    offsetY: -14,
  },
  bottomRight: {
    xPct: 100,
    yPct: 100,
    anchorX: "right",
    anchorY: "bottom",
    offsetX: -14,
    offsetY: -14,
  },
  topEdgeBar: {
    xPct: 50,
    yPct: 0,
    anchorX: "center",
    anchorY: "top",
    offsetX: 0,
    offsetY: 6,
  },
  bottomRail: {
    xPct: 50,
    yPct: 100,
    anchorX: "center",
    anchorY: "bottom",
    offsetX: 0,
    offsetY: -12,
  },
};

export function resolveWidgetCoordinates(
  widget: Pick<WidgetConfig, "placement" | "position">,
): ResolvedWidgetCoordinates {
  const pos = widget.position;

  if (widget.placement === "custom") {
    return {
      xPct: clampFinite(pos?.xPct, 0, 100, 50),
      yPct: clampFinite(pos?.yPct, 0, 100, 0),
      anchorX: isAnchorX(pos?.anchorX) ? pos.anchorX : "center",
      anchorY: isAnchorY(pos?.anchorY) ? pos.anchorY : "top",
      offsetX: clampFinite(pos?.offsetX, -400, 400, 0),
      offsetY: clampFinite(pos?.offsetY, -400, 400, 0),
    };
  }

  const base = PRESET_COORDS[widget.placement] ?? PRESET_COORDS.topRight;
  const resolved: ResolvedWidgetCoordinates = { ...base };
  const pinTo: WidgetPinTarget | undefined = pos?.pinTo;

  if (pinTo === "headerBelow") {
    resolved.yPct = 0;
    resolved.anchorY = "top";
    resolved.offsetY = 14;
  } else if (pinTo === "composerTop") {
    resolved.yPct = 100;
    resolved.anchorY = "bottom";
    resolved.offsetY = -88;
  } else if (pinTo === "outerMargin") {
    if (resolved.anchorX === "left") {
      resolved.offsetX = -24;
    } else if (resolved.anchorX === "right") {
      resolved.offsetX = 24;
    }
  } else if (
    (widget.placement === "topEdgeBar" || widget.placement === "bottomRail") &&
    pos !== undefined
  ) {
    if (
      pinTo !== "columnEdge" ||
      (typeof pos.offsetY === "number" &&
        Number.isFinite(pos.offsetY) &&
        pos.offsetY !== 0)
    ) {
      resolved.offsetY = clampFinite(pos.offsetY, -400, 400, resolved.offsetY);
    }
  }

  return {
    xPct: clampFinite(resolved.xPct, 0, 100, 50),
    yPct: clampFinite(resolved.yPct, 0, 100, 0),
    anchorX: resolved.anchorX,
    anchorY: resolved.anchorY,
    offsetX: clampFinite(resolved.offsetX, -400, 400, 0),
    offsetY: clampFinite(resolved.offsetY, -400, 400, 0),
  };
}

function num(v: number, digits = 2): string {
  if (!Number.isFinite(v)) return "0";
  const rounded = Number(v.toFixed(digits));
  return Object.is(rounded, -0) ? "0" : String(rounded);
}

function safeHex(color: string | undefined, fallback: string): string {
  if (color && SAFE_HEX_RE.test(color.trim())) {
    return color.trim();
  }
  return fallback;
}

function toOpaqueHex(hex: string, fallback: string): string {
  const clean = safeHex(hex, fallback).slice(1);
  if (clean.length === 3 || clean.length === 4) {
    return `#${clean[0]}${clean[0]}${clean[1]}${clean[1]}${clean[2]}${clean[2]}`;
  }
  if (clean.length === 6 || clean.length === 8) {
    return `#${clean.slice(0, 6)}`;
  }
  return fallback;
}

function trimDecimalZero(formatted: string): string {
  return formatted.replace(/\.0+$/, "").replace(/(\.\d*?[1-9])0+$/, "$1");
}

function parseFiniteNumber(
  raw: string | number | null | undefined,
): number | null {
  if (typeof raw === "number") {
    return Number.isFinite(raw) ? raw : null;
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (
      trimmed.length > 0 &&
      /^-?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(trimmed)
    ) {
      const parsed = Number(trimmed);
      return Number.isFinite(parsed) ? parsed : null;
    }
  }
  return null;
}

export function escapeXml(raw: string): string {
  return String(raw)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function formatMetricValue(
  raw: string | number | null | undefined,
  unit?: string,
): string {
  if (raw === null || raw === undefined) {
    return "--";
  }

  const trimmedUnit = typeof unit === "string" ? unit.trim() : "";

  if (typeof raw === "number") {
    if (!Number.isFinite(raw)) {
      return "--";
    }
    const base = Number.isInteger(raw)
      ? String(raw)
      : trimDecimalZero(raw.toFixed(2));
    if (!trimmedUnit) return base;
    return trimmedUnit === "%" || trimmedUnit === "°"
      ? `${base}${trimmedUnit}`
      : `${base} ${trimmedUnit}`;
  }

  const text = String(raw).trim();
  if (text.length === 0) {
    return "--";
  }

  const numeric = parseFiniteNumber(text);
  if (numeric !== null) {
    return formatMetricValue(numeric, trimmedUnit);
  }

  if (!trimmedUnit || text.endsWith(trimmedUnit)) {
    return text;
  }
  return trimmedUnit === "%" || trimmedUnit === "°"
    ? `${text}${trimmedUnit}`
    : `${text} ${trimmedUnit}`;
}

export function formatSubtitle(
  raw: string | number | null | undefined,
  format: SubtitleFormat = "raw",
): string {
  if (raw === null || raw === undefined) {
    return "";
  }

  if (format === "durationMin") {
    const minutes = parseFiniteNumber(raw);
    if (minutes === null || minutes < 0) {
      return "";
    }
    const totalMin = Math.round(minutes);
    if (totalMin < 60) {
      return `${totalMin}m`;
    }
    if (totalMin < 1440) {
      const h = Math.floor(totalMin / 60);
      const m = totalMin % 60;
      return m > 0 ? `${h}h ${m}m` : `${h}h`;
    }
    const d = Math.floor(totalMin / 1440);
    const h = Math.floor((totalMin % 1440) / 60);
    return h > 0 ? `${d}d ${h}h` : `${d}d`;
  }

  if (format === "percent") {
    const val = parseFiniteNumber(raw);
    if (val === null) {
      return String(raw).trim();
    }
    const rounded = Number.isInteger(val)
      ? String(val)
      : trimDecimalZero(val.toFixed(1));
    return `${rounded}%`;
  }

  if (format === "compactNum") {
    const val = parseFiniteNumber(raw);
    if (val === null) {
      return String(raw).trim();
    }
    const abs = Math.abs(val);
    if (abs >= 1e9) {
      return `${trimDecimalZero((val / 1e9).toFixed(1))}B`;
    }
    if (abs >= 1e6) {
      return `${trimDecimalZero((val / 1e6).toFixed(1))}M`;
    }
    if (abs >= 1e3) {
      return `${trimDecimalZero((val / 1e3).toFixed(1))}k`;
    }
    return Number.isInteger(val)
      ? String(val)
      : trimDecimalZero(val.toFixed(1));
  }

  return String(raw).trim();
}

export function resolveMetricAccent(
  metric: WidgetMetricBinding,
  rawValue: string | number | null | undefined,
  recipe: ThemeRecipe,
): ResolvedMetricAccent {
  const primary = toOpaqueHex(recipe.seeds.primary, "#6c8cff");
  const success = toOpaqueHex(recipe.seeds.success, "#4ade80");
  const warning = toOpaqueHex(recipe.seeds.warning, "#fbbf24");
  const error = toOpaqueHex(recipe.seeds.error, "#f87171");

  const hasThresholds =
    metric.warnThreshold !== undefined || metric.critThreshold !== undefined;
  const normalColor = metric.accentColor
    ? toOpaqueHex(metric.accentColor, primary)
    : hasThresholds
      ? success
      : primary;

  const numeric = parseFiniteNumber(rawValue);
  if (numeric === null) {
    return { color: normalColor, level: "normal", ratio: null };
  }

  const minVal = typeof metric.min === "number" ? metric.min : 0;
  const maxVal =
    typeof metric.max === "number" && metric.max > minVal
      ? metric.max
      : minVal + 100;
  const ratio = clamp((numeric - minVal) / (maxVal - minVal), 0, 1);

  const inferredDirection =
    metric.direction ??
    (metric.warnThreshold !== undefined &&
    metric.critThreshold !== undefined &&
    metric.critThreshold > metric.warnThreshold
      ? "lowerIsBetter"
      : "higherIsBetter");

  if (inferredDirection === "lowerIsBetter") {
    if (metric.critThreshold !== undefined && numeric >= metric.critThreshold) {
      return { color: error, level: "crit", ratio };
    }
    if (metric.warnThreshold !== undefined && numeric >= metric.warnThreshold) {
      return { color: warning, level: "warn", ratio };
    }
    return { color: normalColor, level: "normal", ratio };
  }

  if (metric.critThreshold !== undefined && numeric <= metric.critThreshold) {
    return { color: error, level: "crit", ratio };
  }
  if (metric.warnThreshold !== undefined && numeric <= metric.warnThreshold) {
    return { color: warning, level: "warn", ratio };
  }
  return { color: normalColor, level: "normal", ratio };
}

interface ResolvedMetricRow {
  binding: WidgetMetricBinding;
  rawValue: string | number | null;
  displayValue: string;
  subtitle: string;
  accent: ResolvedMetricAccent;
  history: number[];
  sourceStatus: WidgetRuntimeDatum["status"];
}

function statusHarmonyColor(
  runtime: { baseStatus: BaseStatus; pulse: EffectPulse | null } | undefined,
  recipe: ThemeRecipe,
): string | null {
  if (!runtime) return null;
  if (runtime.pulse) {
    return toOpaqueHex(
      runtime.pulse.color ?? recipe.seeds.primary,
      toOpaqueHex(recipe.seeds.primary, "#6c8cff"),
    );
  }
  switch (runtime.baseStatus) {
    case "working":
      return toOpaqueHex(recipe.seeds.primary, "#6c8cff");
    case "done":
      return toOpaqueHex(recipe.seeds.success, "#4ade80");
    case "error":
      return toOpaqueHex(recipe.seeds.error, "#f87171");
    case "canceled":
      return toOpaqueHex(recipe.seeds.warning, "#fbbf24");
    case "idle":
      return null;
  }
}

function truncateText(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  const trimmed = text.slice(0, Math.max(1, maxChars - 1)).trimEnd();
  return (trimmed.length > 0 ? trimmed : text.slice(0, 1)) + "…";
}

function buildSparklineBars(
  history: readonly number[],
  x: number,
  y: number,
  width: number,
  height: number,
  color: string,
): string {
  if (history.length === 0) return "";
  const points = history.slice(-12);
  let min = points[0];
  let max = points[0];
  for (const p of points) {
    if (p < min) min = p;
    if (p > max) max = p;
  }
  const span = max - min;
  const count = points.length;
  const gap = 1.5;
  const barW = Math.max(1.8, (width - gap * (count - 1)) / count);
  const bars: string[] = [];

  for (let i = 0; i < count; i += 1) {
    const norm = span > 1e-6 ? (points[i] - min) / span : 0.6;
    const barH = Math.max(2, clamp(norm, 0.12, 1) * height);
    const bx = x + i * (barW + gap);
    const by = y + (height - barH);
    const op = num(0.42 + (i / Math.max(1, count - 1)) * 0.52, 2);
    bars.push(
      `<rect x="${num(bx)}" y="${num(by)}" width="${num(barW)}" height="${num(barH)}" rx="1" fill="${color}" fill-opacity="${op}"/>`,
    );
  }
  return bars.join("");
}

function anchorOpenTag(
  coords: ResolvedWidgetCoordinates,
  boxWidth: number,
  boxHeight: number,
  scale: number,
  stackOffsetY: number,
): { open: string; close: string; nextStackStep: number } {
  const scaledW = boxWidth * scale;
  const scaledH = boxHeight * scale;

  let dx = coords.offsetX;
  if (coords.anchorX === "center") {
    dx = -scaledW / 2 + coords.offsetX;
  } else if (coords.anchorX === "right") {
    dx = -scaledW + coords.offsetX;
  }

  let dy = coords.offsetY + stackOffsetY;
  if (coords.anchorY === "center") {
    dy = -scaledH / 2 + coords.offsetY + stackOffsetY;
  } else if (coords.anchorY === "bottom") {
    dy = -scaledH + coords.offsetY - stackOffsetY;
  }

  return {
    open: `<svg x="${num(coords.xPct)}%" y="${num(coords.yPct)}%" overflow="visible"><g transform="translate(${num(dx)} ${num(dy)}) scale(${num(scale, 3)})">`,
    close: `</g></svg>`,
    nextStackStep: scaledH + 10,
  };
}

interface PaletteTokens {
  plateFill: string;
  plateOpacity: string;
  borderStroke: string;
  fg: string;
  mutedOpacity: string;
  trackFill: string;
  isLight: boolean;
}

function resolvePalette(recipe: ThemeRecipe): PaletteTokens {
  const isLight = recipe.mode === "light";
  const plateFill = toOpaqueHex(
    recipe.seeds.card,
    toOpaqueHex(recipe.seeds.background, isLight ? "#ffffff" : "#141826"),
  );
  const borderStroke = toOpaqueHex(
    recipe.seeds.cardBorder,
    toOpaqueHex(recipe.seeds.border, isLight ? "#cbd5e1" : "#323b56"),
  );
  const fg = toOpaqueHex(
    recipe.seeds.foreground,
    isLight ? "#171c28" : "#eaedf7",
  );

  return {
    plateFill,
    plateOpacity: isLight ? "0.92" : "0.86",
    borderStroke,
    fg,
    mutedOpacity: isLight ? "0.72" : "0.74",
    trackFill: fg,
    isLight,
  };
}

function renderHairlineBarWidget(
  widget: WidgetConfig,
  coords: ResolvedWidgetCoordinates,
  rows: readonly ResolvedMetricRow[],
  palette: PaletteTokens,
  cls: string,
  idPrefix: string,
  harmonyColor: string | null,
  stackOffsetY: number,
): { defs: string; body: string; nextStackStep: number } {
  const scale = clamp(widget.scale, 0.75, 1.4);
  const isFullEdge =
    widget.placement === "topEdgeBar" || widget.placement === "bottomRail";
  const defs: string[] = [];

  const primaryRow = rows[0];
  const leadColor = harmonyColor ?? primaryRow.accent.color;
  const gradId = `${idPrefix}-hb`;
  defs.push(
    `<linearGradient id="${gradId}" x1="0%" y1="0%" x2="100%" y2="0%">` +
      `<stop offset="0%" stop-color="${primaryRow.accent.color}" stop-opacity="0.88"/>` +
      `<stop offset="100%" stop-color="${leadColor}" stop-opacity="1"/>` +
    `</linearGradient>`,
  );

  if (isFullEdge) {
    const isBottom = coords.anchorY === "bottom";
    const railOffsetY =
      widget.position !== undefined
        ? widget.position.pinTo === "columnEdge" &&
          (!Number.isFinite(widget.position.offsetY) || widget.position.offsetY === 0)
          ? 0
          : coords.offsetY
        : 0;
    const barY = `${num(coords.yPct)}%`;
    const barDy = isBottom
      ? railOffsetY - 3 - stackOffsetY
      : railOffsetY + stackOffsetY;
    const barTransform =
      barDy !== 0 ? ` transform="translate(0 ${num(barDy)})"` : "";
    const segCount = rows.length;
    const segWidthPct = 100 / segCount;

    const fullTracks = rows
      .map((row, mIdx) => {
        const fillPct = clamp(row.accent.ratio ?? 1, 0.04, 1) * segWidthPct;
        const xPct = mIdx * segWidthPct;
        const fillColor = mIdx === 0 ? `url(#${gradId})` : row.accent.color;
        return (
          `<rect x="${num(xPct)}%" y="0" width="${num(segWidthPct)}%" height="3" fill="${palette.trackFill}" fill-opacity="0.14"/>` +
          `<rect class="${cls}-rim" x="${num(xPct)}%" y="0" width="${num(fillPct)}%" height="3" fill="${fillColor}"/>`
        );
      })
      .join("");

    // Non-stretched corner badge anchored via nested <svg>
    const fullItems = rows.map((row) => {
      const sub = row.subtitle ? ` · ${row.subtitle}` : "";
      return `${truncateText(row.binding.label, 12)} ${row.displayValue}${sub}`;
    });
    const fullLabelMarkup = fullItems
      .map((item) => escapeXml(item))
      .join(`<tspan fill-opacity="0.42">\u00A0\u00A0|\u00A0\u00A0</tspan>`);
    const compactItems = rows.map(
      (row) => `${truncateText(row.binding.label, 6)} ${row.displayValue}`,
    );
    const compactLabel = escapeXml(compactItems.join(" · "));
    const fullMeasuredText = fullItems.join("  |  ");
    const fullBadgeW = clamp(fullMeasuredText.length * 5.9 + 28, 92, 460);
    const compactBadgeW = clamp(
      compactItems.join(" · ").length * 5.9 + 24,
      74,
      280,
    );
    const badgeY = `${num(coords.yPct)}%`;
    const badgeFullDy = isBottom
      ? railOffsetY - 26 - stackOffsetY
      : railOffsetY + 6 + stackOffsetY;
    const badgeCompactDy = isBottom
      ? railOffsetY - 24 - stackOffsetY
      : railOffsetY + 6 + stackOffsetY;

    const body =
      `<g class="${cls}-full">` +
        `<svg x="0%" y="${barY}" width="100%" height="4" overflow="visible"><g${barTransform}>${fullTracks}</g></svg>` +
        `<svg x="100%" y="${badgeY}" overflow="visible">` +
          `<g transform="translate(${num(-fullBadgeW * scale - 12)} ${num(badgeFullDy)}) scale(${num(scale, 3)})">` +
            `<rect class="${cls}-rim" x="0" y="0" width="${num(fullBadgeW)}" height="20" rx="10" fill="${palette.plateFill}" fill-opacity="${palette.plateOpacity}" stroke="${harmonyColor ?? palette.borderStroke}" stroke-opacity="0.72" stroke-width="1"/>` +
            `<circle class="${cls}-dot" cx="10" cy="10" r="3" fill="${leadColor}"/>` +
            `<text x="19" y="13.5" font-size="10.5" font-weight="600" fill="${palette.fg}">${fullLabelMarkup}</text>` +
          `</g>` +
        `</svg>` +
      `</g>` +
      `<g class="${cls}-compact">` +
        `<svg x="0%" y="${barY}" width="100%" height="4" overflow="visible"><g${barTransform}>${fullTracks}</g></svg>` +
        `<svg x="100%" y="${badgeY}" overflow="visible">` +
          `<g transform="translate(${num(-compactBadgeW * scale - 10)} ${num(badgeCompactDy)}) scale(${num(scale, 3)})">` +
            `<rect x="0" y="0" width="${num(compactBadgeW)}" height="18" rx="9" fill="${palette.plateFill}" fill-opacity="${palette.plateOpacity}" stroke="${palette.borderStroke}" stroke-opacity="0.65" stroke-width="1"/>` +
            `<circle class="${cls}-dot" cx="9" cy="9" r="2.5" fill="${leadColor}"/>` +
            `<text x="17" y="12.5" font-size="10" font-weight="600" fill="${palette.fg}">${compactLabel}</text>` +
          `</g>` +
        `</svg>` +
      `</g>` +
      `<g class="${cls}-minimal">` +
        `<svg x="0%" y="${barY}" width="100%" height="4" overflow="visible"><g${barTransform}>${fullTracks}</g></svg>` +
      `</g>`;

    return { defs: defs.join("\n"), body, nextStackStep: 28 * scale };
  }

  // Anchored compact hairline bar (any 9-point placement or custom)
  const segW = 104;
  const padX = 12;
  const fullW = padX * 2 + rows.length * segW + (rows.length - 1) * 10;
  const fullH = 26;
  const compactW = padX * 2 + rows.length * 72 + (rows.length - 1) * 8;
  const compactH = 22;
  const minW = Math.max(76, rows.length * 46);
  const minH = 10;

  const fullSegments = rows
    .map((row, mIdx) => {
      const x = padX + mIdx * (segW + 10);
      const fillW = clamp(row.accent.ratio ?? 1, 0.05, 1) * segW;
      const lbl = escapeXml(truncateText(row.binding.label, 8));
      const val = escapeXml(row.displayValue);
      return (
        `<text x="${num(x)}" y="12" font-size="9.5" font-weight="500" fill="${palette.fg}" fill-opacity="${palette.mutedOpacity}">${lbl}</text>` +
        `<text x="${num(x + segW)}" y="12" text-anchor="end" font-size="10.5" font-weight="600" fill="${palette.fg}">${val}</text>` +
        `<rect x="${num(x)}" y="18" width="${num(segW)}" height="3" rx="1.5" fill="${palette.trackFill}" fill-opacity="0.16"/>` +
        `<rect x="${num(x)}" y="18" width="${num(fillW)}" height="3" rx="1.5" fill="${row.accent.color}"/>`
      );
    })
    .join("");

  const compactSegments = rows
    .map((row, mIdx) => {
      const x = padX + mIdx * 80;
      const fillW = clamp(row.accent.ratio ?? 1, 0.05, 1) * 72;
      const val = escapeXml(row.displayValue);
      return (
        `<text x="${num(x)}" y="11" font-size="10" font-weight="600" fill="${palette.fg}">${val}</text>` +
        `<rect x="${num(x)}" y="15" width="72" height="2.5" rx="1.25" fill="${palette.trackFill}" fill-opacity="0.16"/>` +
        `<rect x="${num(x)}" y="15" width="${num(fillW)}" height="2.5" rx="1.25" fill="${row.accent.color}"/>`
      );
    })
    .join("");

  const minimalSegments = rows
    .map((row, mIdx) => {
      const seg = (minW - 8) / rows.length;
      const x = 4 + mIdx * seg;
      const fillW = clamp(row.accent.ratio ?? 1, 0.08, 1) * (seg - 3);
      return (
        `<rect x="${num(x)}" y="3.5" width="${num(seg - 3)}" height="3" rx="1.5" fill="${palette.trackFill}" fill-opacity="0.18"/>` +
        `<rect x="${num(x)}" y="3.5" width="${num(fillW)}" height="3" rx="1.5" fill="${row.accent.color}"/>`
      );
    })
    .join("");

  const fullAnchor = anchorOpenTag(coords, fullW, fullH, scale, stackOffsetY);
  const compactAnchor = anchorOpenTag(coords, compactW, compactH, scale, stackOffsetY);
  const minAnchor = anchorOpenTag(coords, minW, minH, scale, stackOffsetY);

  const body =
    `<g class="${cls}-full">${fullAnchor.open}` +
      `<rect class="${cls}-rim" x="0" y="0" width="${num(fullW)}" height="${fullH}" rx="8" fill="${palette.plateFill}" fill-opacity="${palette.plateOpacity}" stroke="${harmonyColor ?? palette.borderStroke}" stroke-opacity="0.72" stroke-width="1"/>` +
      fullSegments +
    `${fullAnchor.close}</g>` +
    `<g class="${cls}-compact">${compactAnchor.open}` +
      `<rect x="0" y="0" width="${num(compactW)}" height="${compactH}" rx="7" fill="${palette.plateFill}" fill-opacity="${palette.plateOpacity}" stroke="${palette.borderStroke}" stroke-opacity="0.65" stroke-width="1"/>` +
      compactSegments +
    `${compactAnchor.close}</g>` +
    `<g class="${cls}-minimal">${minAnchor.open}` +
      `<rect x="0" y="0" width="${num(minW)}" height="${minH}" rx="5" fill="${palette.plateFill}" fill-opacity="${palette.plateOpacity}" stroke="${palette.borderStroke}" stroke-opacity="0.55" stroke-width="0.75"/>` +
      minimalSegments +
    `${minAnchor.close}</g>`;

  return { defs: defs.join("\n"), body, nextStackStep: fullAnchor.nextStackStep };
}

function renderGlassPillWidget(
  widget: WidgetConfig,
  coords: ResolvedWidgetCoordinates,
  rows: readonly ResolvedMetricRow[],
  palette: PaletteTokens,
  cls: string,
  idPrefix: string,
  harmonyColor: string | null,
  stackOffsetY: number,
): { defs: string; body: string; nextStackStep: number } {
  const scale = clamp(widget.scale, 0.75, 1.4);
  const segW = rows.some((r) => r.subtitle.length > 0) ? 116 : 96;
  const padLeft = 24;
  const padRight = 14;
  const dividerGap = 14;
  const fullW =
    padLeft + padRight + rows.length * segW + (rows.length - 1) * dividerGap;
  const fullH = 34;

  const compactSegW = 74;
  const compactW =
    22 + 12 + rows.length * compactSegW + (rows.length - 1) * 10;
  const compactH = 26;

  const minW = Math.max(76, 18 + rows.length * 46);
  const minH = 18;

  const leadColor = harmonyColor ?? rows[0].accent.color;
  const rimStroke = harmonyColor ?? palette.borderStroke;
  const sheenId = `${idPrefix}-gp`;
  const defs =
    `<linearGradient id="${sheenId}" x1="0%" y1="0%" x2="0%" y2="100%">` +
      `<stop offset="0%" stop-color="${palette.fg}" stop-opacity="${palette.isLight ? "0.08" : "0.09"}"/>` +
      `<stop offset="100%" stop-color="${palette.fg}" stop-opacity="0"/>` +
    `</linearGradient>`;

  const fullParts = rows
    .map((row, mIdx) => {
      const x = padLeft + mIdx * (segW + dividerGap);
      const divider =
        mIdx > 0
          ? `<line x1="${num(x - dividerGap / 2)}" y1="7" x2="${num(x - dividerGap / 2)}" y2="${fullH - 7}" stroke="${palette.borderStroke}" stroke-opacity="0.55" stroke-width="1"/>`
          : "";
      const lbl = escapeXml(truncateText(row.binding.label, 10));
      const val = escapeXml(row.displayValue);
      const sub = row.subtitle ? escapeXml(truncateText(row.subtitle, 10)) : "";
      const fillW = clamp(row.accent.ratio ?? 1, 0.05, 1) * segW;

      return (
        divider +
        `<text x="${num(x)}" y="14" font-size="9.5" font-weight="500" fill="${palette.fg}" fill-opacity="${palette.mutedOpacity}">${lbl}</text>` +
        `<text x="${num(x + segW)}" y="14" text-anchor="end" font-size="11" font-weight="650" fill="${palette.fg}">${val}</text>` +
        (sub
          ? `<text x="${num(x + segW)}" y="24" text-anchor="end" font-size="8.5" font-weight="500" fill="${palette.fg}" fill-opacity="${palette.mutedOpacity}">${sub}</text>`
          : "") +
        `<rect x="${num(x)}" y="27" width="${num(segW)}" height="2.5" rx="1.25" fill="${palette.trackFill}" fill-opacity="0.16"/>` +
        `<rect x="${num(x)}" y="27" width="${num(fillW)}" height="2.5" rx="1.25" fill="${row.accent.color}"/>`
      );
    })
    .join("");

  const compactParts = rows
    .map((row, mIdx) => {
      const x = 22 + mIdx * (compactSegW + 10);
      const val = escapeXml(row.displayValue);
      const lbl = escapeXml(truncateText(row.binding.label, 5));
      const fillW = clamp(row.accent.ratio ?? 1, 0.05, 1) * compactSegW;
      return (
        `<text x="${num(x)}" y="13.5" font-size="9" font-weight="500" fill="${palette.fg}" fill-opacity="${palette.mutedOpacity}">${lbl}</text>` +
        `<text x="${num(x + compactSegW)}" y="13.5" text-anchor="end" font-size="10.5" font-weight="650" fill="${palette.fg}">${val}</text>` +
        `<rect x="${num(x)}" y="19" width="${num(compactSegW)}" height="2" rx="1" fill="${palette.trackFill}" fill-opacity="0.16"/>` +
        `<rect x="${num(x)}" y="19" width="${num(fillW)}" height="2" rx="1" fill="${row.accent.color}"/>`
      );
    })
    .join("");

  const minParts = rows
    .map((row, mIdx) => {
      const x = 18 + mIdx * 46;
      const val = escapeXml(truncateText(row.displayValue, 6));
      return (
        `<text x="${num(x)}" y="12.5" font-size="9.5" font-weight="600" fill="${palette.fg}">${val}</text>`
      );
    })
    .join("");

  const fullAnchor = anchorOpenTag(coords, fullW, fullH, scale, stackOffsetY);
  const compactAnchor = anchorOpenTag(coords, compactW, compactH, scale, stackOffsetY);
  const minAnchor = anchorOpenTag(coords, minW, minH, scale, stackOffsetY);

  const body =
    `<g class="${cls}-full">${fullAnchor.open}` +
      `<rect class="${cls}-rim" x="0" y="0" width="${num(fullW)}" height="${fullH}" rx="17" fill="${palette.plateFill}" fill-opacity="${palette.plateOpacity}" stroke="${rimStroke}" stroke-opacity="0.78" stroke-width="1"/>` +
      `<rect x="1" y="1" width="${num(fullW - 2)}" height="${fullH / 2}" rx="16" fill="url(#${sheenId})"/>` +
      `<circle class="${cls}-dot" cx="12" cy="${fullH / 2}" r="3.2" fill="${leadColor}"/>` +
      fullParts +
    `${fullAnchor.close}</g>` +
    `<g class="${cls}-compact">${compactAnchor.open}` +
      `<rect class="${cls}-rim" x="0" y="0" width="${num(compactW)}" height="${compactH}" rx="13" fill="${palette.plateFill}" fill-opacity="${palette.plateOpacity}" stroke="${rimStroke}" stroke-opacity="0.72" stroke-width="1"/>` +
      `<circle class="${cls}-dot" cx="11" cy="${compactH / 2}" r="2.8" fill="${leadColor}"/>` +
      compactParts +
    `${compactAnchor.close}</g>` +
    `<g class="${cls}-minimal">${minAnchor.open}` +
      `<rect x="0" y="0" width="${num(minW)}" height="${minH}" rx="9" fill="${palette.plateFill}" fill-opacity="${palette.plateOpacity}" stroke="${palette.borderStroke}" stroke-opacity="0.6" stroke-width="0.75"/>` +
      `<circle class="${cls}-dot" cx="9" cy="${minH / 2}" r="2.2" fill="${leadColor}"/>` +
      minParts +
    `${minAnchor.close}</g>`;

  return { defs, body, nextStackStep: fullAnchor.nextStackStep };
}

function renderMetricCardWidget(
  widget: WidgetConfig,
  coords: ResolvedWidgetCoordinates,
  rows: readonly ResolvedMetricRow[],
  palette: PaletteTokens,
  cls: string,
  _idPrefix: string,
  harmonyColor: string | null,
  stackOffsetY: number,
): { defs: string; body: string; nextStackStep: number } {
  const scale = clamp(widget.scale, 0.75, 1.4);
  const cardW = 216;
  const headerH = 24;
  const padX = 12;
  const innerW = cardW - padX * 2;

  let rowY = headerH + 4;
  const fullRowMarkup: string[] = [];
  for (const row of rows) {
    const hasSpark = Boolean(row.binding.showSparkline && row.history.length > 0);
    const hasSub = row.subtitle.length > 0;
    const lbl = escapeXml(truncateText(row.binding.label, 14));
    const val = escapeXml(row.displayValue);
    const sub = hasSub ? escapeXml(truncateText(row.subtitle, 14)) : "";
    const fillW = clamp(row.accent.ratio ?? 1, 0.04, 1) * innerW;

    fullRowMarkup.push(
      `<text x="${padX}" y="${num(rowY + 11)}" font-size="10" font-weight="500" fill="${palette.fg}" fill-opacity="${palette.mutedOpacity}">${lbl}</text>` +
      `<text x="${cardW - padX}" y="${num(rowY + 11)}" text-anchor="end" font-size="11.5" font-weight="650" fill="${palette.fg}">${val}</text>` +
      `<rect x="${padX}" y="${num(rowY + 16)}" width="${innerW}" height="4" rx="2" fill="${palette.trackFill}" fill-opacity="0.16"/>` +
      `<rect x="${padX}" y="${num(rowY + 16)}" width="${num(fillW)}" height="4" rx="2" fill="${row.accent.color}"/>`,
    );

    if (hasSub) {
      fullRowMarkup.push(
        `<text x="${padX}" y="${num(rowY + 30)}" font-size="8.5" font-weight="500" fill="${palette.fg}" fill-opacity="${palette.mutedOpacity}">${sub}</text>`,
      );
    }

    if (hasSpark) {
      const sparkW = hasSub ? 76 : innerW;
      const sparkX = hasSub ? cardW - padX - sparkW : padX;
      const sparkY = hasSub ? rowY + 22 : rowY + 23;
      fullRowMarkup.push(
        `<g class="ts-widget-sparkline">${buildSparklineBars(row.history, sparkX, sparkY, sparkW, 12, row.accent.color)}</g>`,
      );
    }

    rowY += hasSpark ? 39 : hasSub ? 35 : 27;
  }

  const fullH = rowY + 6;
  const compactW = 152;
  const compactH = 14 + rows.length * 18;
  const minW = Math.max(78, 16 + rows.length * 42);
  const minH = 16;

  const leadColor = harmonyColor ?? rows[0].accent.color;
  const rimStroke = harmonyColor ?? palette.borderStroke;
  const title = escapeXml(truncateText(widget.name, 22));

  const compactRows = rows
    .map((row, mIdx) => {
      const y = 10 + mIdx * 18;
      const lbl = escapeXml(truncateText(row.binding.label, 8));
      const val = escapeXml(row.displayValue);
      const fillW = clamp(row.accent.ratio ?? 1, 0.04, 1) * (compactW - 20);
      return (
        `<text x="10" y="${num(y + 8)}" font-size="9.5" font-weight="500" fill="${palette.fg}" fill-opacity="${palette.mutedOpacity}">${lbl}</text>` +
        `<text x="${compactW - 10}" y="${num(y + 8)}" text-anchor="end" font-size="10" font-weight="650" fill="${palette.fg}">${val}</text>` +
        `<rect x="10" y="${num(y + 12)}" width="${compactW - 20}" height="2.5" rx="1.25" fill="${palette.trackFill}" fill-opacity="0.16"/>` +
        `<rect x="10" y="${num(y + 12)}" width="${num(fillW)}" height="2.5" rx="1.25" fill="${row.accent.color}"/>`
      );
    })
    .join("");

  const minBars = rows
    .map((row, mIdx) => {
      const x = 14 + mIdx * 42;
      const val = escapeXml(truncateText(row.displayValue, 6));
      return `<text x="${num(x)}" y="11.5" font-size="9" font-weight="600" fill="${palette.fg}">${val}</text>`;
    })
    .join("");

  const fullAnchor = anchorOpenTag(coords, cardW, fullH, scale, stackOffsetY);
  const compactAnchor = anchorOpenTag(coords, compactW, compactH, scale, stackOffsetY);
  const minAnchor = anchorOpenTag(coords, minW, minH, scale, stackOffsetY);

  const body =
    `<g class="${cls}-full">${fullAnchor.open}` +
      `<rect class="${cls}-rim" x="0" y="0" width="${cardW}" height="${num(fullH)}" rx="10" fill="${palette.plateFill}" fill-opacity="${palette.plateOpacity}" stroke="${rimStroke}" stroke-opacity="0.78" stroke-width="1"/>` +
      `<circle class="${cls}-dot" cx="14" cy="13" r="3" fill="${leadColor}"/>` +
      `<text x="23" y="16" font-size="10" font-weight="650" fill="${palette.fg}">${title}</text>` +
      `<line x1="${padX}" y1="${headerH}" x2="${cardW - padX}" y2="${headerH}" stroke="${palette.borderStroke}" stroke-opacity="0.5" stroke-width="1"/>` +
      fullRowMarkup.join("") +
    `${fullAnchor.close}</g>` +
    `<g class="${cls}-compact">${compactAnchor.open}` +
      `<rect class="${cls}-rim" x="0" y="0" width="${compactW}" height="${num(compactH)}" rx="8" fill="${palette.plateFill}" fill-opacity="${palette.plateOpacity}" stroke="${rimStroke}" stroke-opacity="0.72" stroke-width="1"/>` +
      compactRows +
    `${compactAnchor.close}</g>` +
    `<g class="${cls}-minimal">${minAnchor.open}` +
      `<rect x="0" y="0" width="${num(minW)}" height="${minH}" rx="8" fill="${palette.plateFill}" fill-opacity="${palette.plateOpacity}" stroke="${palette.borderStroke}" stroke-opacity="0.6" stroke-width="0.75"/>` +
      `<circle class="${cls}-dot" cx="8" cy="${minH / 2}" r="2.2" fill="${leadColor}"/>` +
      minBars +
    `${minAnchor.close}</g>`;

  return { defs: "", body, nextStackStep: fullAnchor.nextStackStep };
}

function renderRingGaugeWidget(
  widget: WidgetConfig,
  coords: ResolvedWidgetCoordinates,
  rows: readonly ResolvedMetricRow[],
  palette: PaletteTokens,
  cls: string,
  idPrefix: string,
  harmonyColor: string | null,
  stackOffsetY: number,
): { defs: string; body: string; nextStackStep: number } {
  const scale = clamp(widget.scale, 0.75, 1.4);
  const cellW = 70;
  const padX = 12;
  const fullW = padX * 2 + rows.length * cellW;
  const fullH = rows.some((r) => r.subtitle.length > 0) ? 84 : 72;

  const compactCellW = 50;
  const compactW = 16 + rows.length * compactCellW;
  const compactH = 48;

  const minW = 16 + rows.length * 36;
  const minH = 18;

  const haloId = `${idPrefix}-rg-halo`;
  const defs =
    `<filter id="${haloId}" x="-35%" y="-35%" width="170%" height="170%">` +
      `<feGaussianBlur stdDeviation="1.8" result="blur"/>` +
      `<feMerge><feMergeNode in="blur"/><feMergeNode in="SourceGraphic"/></feMerge>` +
    `</filter>`;

  const rFull = 19;
  const circFull = 2 * Math.PI * rFull;
  const rCompact = 13;
  const circCompact = 2 * Math.PI * rCompact;

  const rimStroke = harmonyColor ?? palette.borderStroke;
  const leadColor = harmonyColor ?? rows[0].accent.color;

  const fullGauges = rows
    .map((row, mIdx) => {
      const cx = padX + mIdx * cellW + cellW / 2;
      const cy = 29;
      const ratio = clamp(row.accent.ratio ?? 1, 0, 1);
      const dashOffset = circFull * (1 - ratio);
      const val = escapeXml(truncateText(row.displayValue, 7));
      const lbl = escapeXml(truncateText(row.binding.label, 9));
      const sub = row.subtitle ? escapeXml(truncateText(row.subtitle, 9)) : "";

      return (
        `<circle cx="${num(cx)}" cy="${cy}" r="${rFull}" fill="none" stroke="${palette.trackFill}" stroke-opacity="0.15" stroke-width="3.2"/>` +
        `<circle cx="${num(cx)}" cy="${cy}" r="${rFull}" fill="none" stroke="${row.accent.color}" stroke-width="3.2" stroke-linecap="round" stroke-dasharray="${num(circFull)}" stroke-dashoffset="${num(dashOffset)}" transform="rotate(-90 ${num(cx)} ${cy})" filter="url(#${haloId})"/>` +
        `<text x="${num(cx)}" y="${cy + 3.5}" text-anchor="middle" font-size="9.5" font-weight="650" fill="${palette.fg}">${val}</text>` +
        `<text x="${num(cx)}" y="61" text-anchor="middle" font-size="9" font-weight="500" fill="${palette.fg}" fill-opacity="${palette.mutedOpacity}">${lbl}</text>` +
        (sub
          ? `<text x="${num(cx)}" y="73" text-anchor="middle" font-size="8" font-weight="500" fill="${palette.fg}" fill-opacity="${palette.mutedOpacity}">${sub}</text>`
          : "")
      );
    })
    .join("");

  const compactGauges = rows
    .map((row, mIdx) => {
      const cx = 8 + mIdx * compactCellW + compactCellW / 2;
      const cy = 21;
      const ratio = clamp(row.accent.ratio ?? 1, 0, 1);
      const dashOffset = circCompact * (1 - ratio);
      const val = escapeXml(truncateText(row.displayValue, 5));
      return (
        `<circle cx="${num(cx)}" cy="${cy}" r="${rCompact}" fill="none" stroke="${palette.trackFill}" stroke-opacity="0.16" stroke-width="2.5"/>` +
        `<circle cx="${num(cx)}" cy="${cy}" r="${rCompact}" fill="none" stroke="${row.accent.color}" stroke-width="2.5" stroke-linecap="round" stroke-dasharray="${num(circCompact)}" stroke-dashoffset="${num(dashOffset)}" transform="rotate(-90 ${num(cx)} ${cy})"/>` +
        `<text x="${num(cx)}" y="${cy + 3}" text-anchor="middle" font-size="8.5" font-weight="650" fill="${palette.fg}">${val}</text>`
      );
    })
    .join("");

  const minPips = rows
    .map((row, mIdx) => {
      const x = 14 + mIdx * 36;
      const val = escapeXml(truncateText(row.displayValue, 5));
      return (
        `<circle cx="${num(x - 4)}" cy="9" r="2.2" fill="${row.accent.color}"/>` +
        `<text x="${num(x + 1)}" y="12" font-size="8.5" font-weight="600" fill="${palette.fg}">${val}</text>`
      );
    })
    .join("");

  const fullAnchor = anchorOpenTag(coords, fullW, fullH, scale, stackOffsetY);
  const compactAnchor = anchorOpenTag(coords, compactW, compactH, scale, stackOffsetY);
  const minAnchor = anchorOpenTag(coords, minW, minH, scale, stackOffsetY);

  const body =
    `<g class="${cls}-full">${fullAnchor.open}` +
      `<rect class="${cls}-rim" x="0" y="0" width="${num(fullW)}" height="${fullH}" rx="12" fill="${palette.plateFill}" fill-opacity="${palette.plateOpacity}" stroke="${rimStroke}" stroke-opacity="0.78" stroke-width="1"/>` +
      `<circle class="${cls}-dot" cx="10" cy="10" r="2.4" fill="${leadColor}"/>` +
      fullGauges +
    `${fullAnchor.close}</g>` +
    `<g class="${cls}-compact">${compactAnchor.open}` +
      `<rect class="${cls}-rim" x="0" y="0" width="${num(compactW)}" height="${compactH}" rx="10" fill="${palette.plateFill}" fill-opacity="${palette.plateOpacity}" stroke="${rimStroke}" stroke-opacity="0.72" stroke-width="1"/>` +
      compactGauges +
    `${compactAnchor.close}</g>` +
    `<g class="${cls}-minimal">${minAnchor.open}` +
      `<rect x="0" y="0" width="${num(minW)}" height="${minH}" rx="9" fill="${palette.plateFill}" fill-opacity="${palette.plateOpacity}" stroke="${palette.borderStroke}" stroke-opacity="0.6" stroke-width="0.75"/>` +
      minPips +
    `${minAnchor.close}</g>`;

  return { defs, body, nextStackStep: fullAnchor.nextStackStep };
}

function renderEdgeAwareBar(
  widget: WidgetConfig,
  coords: ResolvedWidgetCoordinates,
  rows: readonly ResolvedMetricRow[],
  palette: PaletteTokens,
  cls: string,
  harmonyColor: string | null,
  stackOffsetY: number,
  barH: number,
  floatingSegW: number,
  kind: "minimalLine" | "thinStrip" | "segmentedBar",
): { defs: string; body: string; nextStackStep: number } {
  const scale = clamp(widget.scale, 0.75, 1.4);
  const isFullEdge =
    widget.placement === "topEdgeBar" || widget.placement === "bottomRail";
  const rimStroke = harmonyColor ?? palette.borderStroke;
  const leadColor = harmonyColor ?? rows[0].accent.color;
  const fillRatio = (row: ResolvedMetricRow) => clamp(row.accent.ratio ?? 1, 0.04, 1);

  if (isFullEdge) {
    const isBottom = coords.anchorY === "bottom";
    const railOffsetY =
      widget.position !== undefined
        ? widget.position.pinTo === "columnEdge" &&
          (!Number.isFinite(widget.position.offsetY) || widget.position.offsetY === 0)
          ? 0
          : coords.offsetY
        : 0;
    const totalH = kind === "thinStrip" ? 18 : kind === "segmentedBar" ? 10 : barH;
    const barY = `${num(coords.yPct)}%`;
    const barDy = isBottom
      ? railOffsetY - totalH - stackOffsetY
      : railOffsetY + stackOffsetY;
    const segWidthPct = 100 / rows.length;

    const fullSegments = rows
      .map((row, mIdx) => {
        const xPct = mIdx * segWidthPct;
        const r = fillRatio(row);
        if (kind === "minimalLine") {
          return (
            `<rect x="${num(xPct)}%" y="0" width="${num(segWidthPct)}%" height="${barH}" fill="${palette.trackFill}" fill-opacity="0.14"/>` +
            `<rect class="${cls}-rim" x="${num(xPct)}%" y="0" width="${num(r * segWidthPct)}%" height="${barH}" fill="${row.accent.color}"/>`
          );
        }
        if (kind === "segmentedBar") {
          const blocks = 10;
          const lit = Math.max(1, Math.round(r * blocks));
          const stepPct = (segWidthPct - 0.8) / blocks;
          const out: string[] = [];
          for (let b = 0; b < blocks; b += 1) {
            out.push(
              `<rect x="${num(xPct + 0.4 + b * stepPct)}%" y="2" width="${num(Math.max(0.4, stepPct - 0.25))}%" height="6" rx="1.5" fill="${b < lit ? row.accent.color : palette.trackFill}" fill-opacity="${b < lit ? "0.95" : "0.16"}"/>`,
            );
          }
          return out.join("");
        }
        // thinStrip
        return (
          `<rect x="${num(xPct)}%" y="0" width="${num(segWidthPct)}%" height="18" fill="${palette.plateFill}" fill-opacity="${palette.isLight ? "0.82" : "0.72"}"/>` +
          `<rect class="${cls}-rim" x="${num(xPct)}%" y="15" width="${num(r * segWidthPct)}%" height="3" fill="${row.accent.color}"/>`
        );
      })
      .join("");

    const labelItems = rows.map((row) =>
      `${truncateText(row.binding.label, 10)} ${row.displayValue}`,
    );
    const labelText = escapeXml(labelItems.join("  |  "));
    const compactText = escapeXml(rows.map((r) => r.displayValue).join(" · "));
    const fullBadgeW = clamp(labelItems.join("  |  ").length * 5.8 + 20, 68, 420);
    const compactBadgeW = clamp(rows.map((r) => r.displayValue).join(" · ").length * 5.8 + 16, 48, 220);
    const fullBadgeDy =
      kind === "thinStrip"
        ? barDy
        : isBottom
          ? barDy - 18
          : barDy + totalH + 3;

    const badgeMarkup = (text: string, w: number, h: number, dy: number) =>
      `<svg x="100%" y="${barY}" overflow="visible">` +
      `<g transform="translate(${num(-w * scale - 10)} ${num(dy)}) scale(${num(scale, 3)})">` +
      `<text x="${num(w - 6)}" y="${num(h - 5)}" text-anchor="end" font-size="10" font-weight="600" fill="${palette.fg}" stroke="${palette.plateFill}" stroke-opacity="0.72" stroke-width="2.4" paint-order="stroke">${text}</text>` +
      `</g></svg>`;

    const body =
      `<g class="${cls}-full">` +
      `<svg x="0%" y="${barY}" width="100%" height="${totalH}" overflow="visible"><g transform="translate(0 ${num(barDy)})">${fullSegments}</g></svg>` +
      badgeMarkup(labelText, fullBadgeW, kind === "thinStrip" ? 18 : 16, fullBadgeDy) +
      `</g>` +
      `<g class="${cls}-compact">` +
      `<svg x="0%" y="${barY}" width="100%" height="${totalH}" overflow="visible"><g transform="translate(0 ${num(barDy)})">${fullSegments}</g></svg>` +
      badgeMarkup(compactText, compactBadgeW, kind === "thinStrip" ? 18 : 16, fullBadgeDy) +
      `</g>` +
      `<g class="${cls}-minimal">` +
      `<svg x="0%" y="${barY}" width="100%" height="${totalH}" overflow="visible"><g transform="translate(0 ${num(barDy)})">${fullSegments}</g></svg>` +
      `</g>`;

    return { defs: "", body, nextStackStep: (totalH + (kind === "thinStrip" ? 6 : 16)) * scale };
  }

  // Floating anchored mode (works at any of the 9 anchors or custom coords)
  const gap = 10;
  const fullW = rows.length * floatingSegW + (rows.length - 1) * gap + (kind === "thinStrip" ? 16 : 0);
  const fullH = kind === "thinStrip" ? 18 : kind === "segmentedBar" ? 16 : 14;
  const compactSegW = kind === "minimalLine" ? 84 : 78;
  const compactW = rows.length * compactSegW + (rows.length - 1) * 8 + (kind === "thinStrip" ? 12 : 0);
  const compactH = kind === "thinStrip" ? 16 : 10;
  const minW = rows.length * 44 + (rows.length - 1) * 6;
  const minH = kind === "segmentedBar" ? 8 : 5;

  const drawSeg = (row: ResolvedMetricRow, x: number, w: number, tier: "full" | "compact" | "minimal"): string => {
    const r = fillRatio(row);
    const val = escapeXml(row.displayValue);
    const lbl = escapeXml(truncateText(row.binding.label, 8));
    if (kind === "minimalLine") {
      if (tier === "full") {
        const trackW = Math.max(40, w - 38);
        return (
          `<rect x="${num(x)}" y="5.2" width="${num(trackW)}" height="3.5" rx="1.75" fill="${palette.trackFill}" fill-opacity="0.16"/>` +
          `<rect class="${cls}-rim" x="${num(x)}" y="5.2" width="${num(r * trackW)}" height="3.5" rx="1.75" fill="${row.accent.color}"/>` +
          `<text x="${num(x + w)}" y="10.2" text-anchor="end" font-size="9.5" font-weight="600" fill="${palette.fg}" stroke="${palette.plateFill}" stroke-opacity="0.65" stroke-width="2" paint-order="stroke">${val}</text>`
        );
      }
      const barYPos = tier === "compact" ? 3.2 : 0.75;
      return (
        `<rect x="${num(x)}" y="${barYPos}" width="${num(w)}" height="3.5" rx="1.75" fill="${palette.trackFill}" fill-opacity="0.16"/>` +
        `<rect class="${cls}-rim" x="${num(x)}" y="${barYPos}" width="${num(r * w)}" height="3.5" rx="1.75" fill="${row.accent.color}"/>`
      );
    }
    if (kind === "segmentedBar") {
      const blocks = 10;
      const lit = Math.max(1, Math.round(r * blocks));
      const areaW = tier === "full" ? Math.max(44, w - 38) : w;
      const blockGap = 2;
      const blockW = Math.max(2, (areaW - blockGap * (blocks - 1)) / blocks);
      const by = tier === "full" ? 4 : 1;
      const bh = tier === "minimal" ? 6 : 8;
      let segs = "";
      for (let b = 0; b < blocks; b += 1) {
        segs += `<rect x="${num(x + b * (blockW + blockGap))}" y="${by}" width="${num(blockW)}" height="${bh}" rx="1.5" fill="${b < lit ? row.accent.color : palette.trackFill}" fill-opacity="${b < lit ? "0.95" : "0.18"}"/>`;
      }
      if (tier === "full") {
        segs += `<text x="${num(x + w)}" y="11.5" text-anchor="end" font-size="10" font-weight="650" fill="${palette.fg}" stroke="${palette.plateFill}" stroke-opacity="0.65" stroke-width="2" paint-order="stroke">${val}</text>`;
      }
      return segs;
    }
    // thinStrip
    if (tier === "full") {
      const barX = x + 50;
      const barW = Math.max(26, w - 88);
      return (
        `<text x="${num(x)}" y="12.2" font-size="9.5" font-weight="550" fill="${palette.fg}" fill-opacity="${palette.mutedOpacity}">${lbl}</text>` +
        `<rect x="${num(barX)}" y="7.5" width="${num(barW)}" height="3.5" rx="1.75" fill="${palette.trackFill}" fill-opacity="0.18"/>` +
        `<rect x="${num(barX)}" y="7.5" width="${num(r * barW)}" height="3.5" rx="1.75" fill="${row.accent.color}"/>` +
        `<text x="${num(x + w)}" y="12.2" text-anchor="end" font-size="9.5" font-weight="650" fill="${palette.fg}">${val}</text>`
      );
    }
    if (tier === "compact") {
      const barW = Math.max(22, w - 34);
      return (
        `<rect x="${num(x)}" y="6.5" width="${num(barW)}" height="3" rx="1.5" fill="${palette.trackFill}" fill-opacity="0.18"/>` +
        `<rect x="${num(x)}" y="6.5" width="${num(r * barW)}" height="3" rx="1.5" fill="${row.accent.color}"/>` +
        `<text x="${num(x + w)}" y="11.2" text-anchor="end" font-size="9" font-weight="650" fill="${palette.fg}">${val}</text>`
      );
    }
    return (
      `<rect x="${num(x)}" y="1" width="${num(w)}" height="3" rx="1.5" fill="${palette.trackFill}" fill-opacity="0.18"/>` +
      `<rect x="${num(x)}" y="1" width="${num(r * w)}" height="3" rx="1.5" fill="${row.accent.color}"/>`
    );
  };

  const fullA = anchorOpenTag(coords, fullW, fullH, scale, stackOffsetY);
  const compA = anchorOpenTag(coords, compactW, compactH, scale, stackOffsetY);
  const minA = anchorOpenTag(coords, minW, minH, scale, stackOffsetY);
  const padL = kind === "thinStrip" ? 8 : 0;
  const cPadL = kind === "thinStrip" ? 6 : 0;

  const stripPlate = (w: number, h: number) =>
    kind === "thinStrip"
      ? `<rect class="${cls}-rim" x="0" y="0" width="${num(w)}" height="${h}" rx="${num(h / 2)}" fill="${palette.plateFill}" fill-opacity="${palette.isLight ? "0.84" : "0.76"}" stroke="${rimStroke}" stroke-opacity="0.55" stroke-width="0.8"/>` +
        `<circle class="${cls}-dot" cx="0" cy="0" r="0" fill="${leadColor}" opacity="0"/>`
      : "";

  const body =
    `<g class="${cls}-full">${fullA.open}${stripPlate(fullW, fullH)}${rows.map((r, i) => drawSeg(r, padL + i * (floatingSegW + gap), floatingSegW, "full")).join("")}${fullA.close}</g>` +
    `<g class="${cls}-compact">${compA.open}${stripPlate(compactW, compactH)}${rows.map((r, i) => drawSeg(r, cPadL + i * (compactSegW + 8), compactSegW, "compact")).join("")}${compA.close}</g>` +
    `<g class="${cls}-minimal">${minA.open}${rows.map((r, i) => drawSeg(r, i * 50, 44, "minimal")).join("")}${minA.close}</g>`;

  return { defs: "", body, nextStackStep: fullA.nextStackStep };
}

function renderDualBarWidget(
  widget: WidgetConfig,
  coords: ResolvedWidgetCoordinates,
  rows: readonly ResolvedMetricRow[],
  palette: PaletteTokens,
  cls: string,
  harmonyColor: string | null,
  stackOffsetY: number,
): { defs: string; body: string; nextStackStep: number } {
  const scale = clamp(widget.scale, 0.75, 1.4);
  const fullW = 148;
  const pitch = 16;
  const fullH = rows.length * pitch + 2;
  const compactW = 104;
  const compactH = rows.length * 14 + 2;
  const minW = 68;
  const minH = rows.length * 6;
  const fullA = anchorOpenTag(coords, fullW, fullH, scale, stackOffsetY);
  const compA = anchorOpenTag(coords, compactW, compactH, scale, stackOffsetY);
  const minA = anchorOpenTag(coords, minW, minH, scale, stackOffsetY);
  const lead = harmonyColor ?? rows[0].accent.color;

  const body =
    `<g class="${cls}-full">${fullA.open}` +
    rows
      .map((r, i) => {
        const y = i * pitch;
        const fillW = clamp(r.accent.ratio ?? 1, 0.04, 1) * fullW;
        return (
          `<text x="0" y="${y + 8.5}" font-size="9.5" font-weight="550" fill="${palette.fg}" fill-opacity="${palette.mutedOpacity}" stroke="${palette.plateFill}" stroke-opacity="0.65" stroke-width="2" paint-order="stroke">${escapeXml(truncateText(r.binding.label, 12))}</text>` +
          `<text x="${fullW}" y="${y + 8.5}" text-anchor="end" font-size="9.5" font-weight="650" fill="${palette.fg}" stroke="${palette.plateFill}" stroke-opacity="0.65" stroke-width="2" paint-order="stroke">${escapeXml(r.displayValue)}</text>` +
          `<rect x="0" y="${y + 11.5}" width="${fullW}" height="4" rx="2" fill="${palette.trackFill}" fill-opacity="0.16"/>` +
          `<rect class="${cls}-rim" x="0" y="${y + 11.5}" width="${num(fillW)}" height="4" rx="2" fill="${i === 0 ? lead : r.accent.color}"/>`
        );
      })
      .join("") +
    `${fullA.close}</g>` +
    `<g class="${cls}-compact">${compA.open}` +
    rows
      .map((r, i) => {
        const y = i * 14;
        const fillW = clamp(r.accent.ratio ?? 1, 0.04, 1) * compactW;
        return (
          `<text x="${compactW}" y="${y + 7.5}" text-anchor="end" font-size="9" font-weight="650" fill="${palette.fg}" stroke="${palette.plateFill}" stroke-opacity="0.65" stroke-width="2" paint-order="stroke">${escapeXml(r.displayValue)}</text>` +
          `<rect x="0" y="${y + 10}" width="${compactW}" height="3" rx="1.5" fill="${palette.trackFill}" fill-opacity="0.16"/>` +
          `<rect x="0" y="${y + 10}" width="${num(fillW)}" height="3" rx="1.5" fill="${r.accent.color}"/>`
        );
      })
      .join("") +
    `${compA.close}</g>` +
    `<g class="${cls}-minimal">${minA.open}` +
    rows
      .map((r, i) => {
        const y = i * 6;
        const fillW = clamp(r.accent.ratio ?? 1, 0.06, 1) * minW;
        return (
          `<rect x="0" y="${y + 1}" width="${minW}" height="3" rx="1.5" fill="${palette.trackFill}" fill-opacity="0.18"/>` +
          `<rect x="0" y="${y + 1}" width="${num(fillW)}" height="3" rx="1.5" fill="${r.accent.color}"/>`
        );
      })
      .join("") +
    `${minA.close}</g>`;

  return { defs: "", body, nextStackStep: fullA.nextStackStep };
}

function renderMicroDotWidget(
  widget: WidgetConfig,
  coords: ResolvedWidgetCoordinates,
  rows: readonly ResolvedMetricRow[],
  palette: PaletteTokens,
  cls: string,
  harmonyColor: string | null,
  stackOffsetY: number,
): { defs: string; body: string; nextStackStep: number } {
  const scale = clamp(widget.scale, 0.75, 1.4);
  const items = rows.map((r) => ({ r, w: Math.max(38, r.displayValue.length * 6.2 + 16) }));
  const fullW = items.reduce((s, it) => s + it.w, 0) + (items.length - 1) * 8 + 16;
  const fullH = 20;
  const compactW = rows.length * 42 + 14;
  const compactH = 18;
  const minW = rows.length * 14 + 12;
  const minH = 14;
  const rim = harmonyColor ?? palette.borderStroke;
  const fullA = anchorOpenTag(coords, fullW, fullH, scale, stackOffsetY);
  const compA = anchorOpenTag(coords, compactW, compactH, scale, stackOffsetY);
  const minA = anchorOpenTag(coords, minW, minH, scale, stackOffsetY);

  let cx = 10;
  const fullNodes = items
    .map(({ r, w }, i) => {
      const sep = i > 0 ? `<text x="${num(cx - 5)}" y="13.2" text-anchor="middle" font-size="9" fill="${palette.fg}" fill-opacity="0.4">·</text>` : "";
      const out =
        sep +
        `<circle class="${cls}-dot" cx="${num(cx + 3)}" cy="10" r="2.8" fill="${i === 0 && harmonyColor ? harmonyColor : r.accent.color}"/>` +
        `<text x="${num(cx + 10)}" y="13.5" font-size="10" font-weight="650" fill="${palette.fg}">${escapeXml(r.displayValue)}</text>`;
      cx += w + 8;
      return out;
    })
    .join("");

  const body =
    `<g class="${cls}-full">${fullA.open}` +
    `<rect class="${cls}-rim" x="0" y="0" width="${num(fullW)}" height="${fullH}" rx="10" fill="${palette.plateFill}" fill-opacity="${palette.plateOpacity}" stroke="${rim}" stroke-opacity="0.65" stroke-width="0.9"/>` +
    fullNodes +
    `${fullA.close}</g>` +
    `<g class="${cls}-compact">${compA.open}` +
    `<rect class="${cls}-rim" x="0" y="0" width="${compactW}" height="${compactH}" rx="9" fill="${palette.plateFill}" fill-opacity="${palette.plateOpacity}" stroke="${rim}" stroke-opacity="0.6" stroke-width="0.8"/>` +
    rows
      .map(
        (r, i) =>
          `<circle class="${cls}-dot" cx="${11 + i * 42}" cy="9" r="2.5" fill="${r.accent.color}"/>` +
          `<text x="${17 + i * 42}" y="12.2" font-size="9.5" font-weight="650" fill="${palette.fg}">${escapeXml(truncateText(r.displayValue, 5))}</text>`,
      )
      .join("") +
    `${compA.close}</g>` +
    `<g class="${cls}-minimal">${minA.open}` +
    `<rect x="0" y="0" width="${minW}" height="${minH}" rx="7" fill="${palette.plateFill}" fill-opacity="${palette.plateOpacity}" stroke="${palette.borderStroke}" stroke-opacity="0.55" stroke-width="0.75"/>` +
    rows.map((r, i) => `<circle class="${cls}-dot" cx="${13 + i * 14}" cy="7" r="3" fill="${r.accent.color}"/>`).join("") +
    `${minA.close}</g>`;

  return { defs: "", body, nextStackStep: fullA.nextStackStep };
}

function renderFloatingTextWidget(
  widget: WidgetConfig,
  coords: ResolvedWidgetCoordinates,
  rows: readonly ResolvedMetricRow[],
  palette: PaletteTokens,
  cls: string,
  harmonyColor: string | null,
  stackOffsetY: number,
): { defs: string; body: string; nextStackStep: number } {
  const scale = clamp(widget.scale, 0.75, 1.4);
  const fullStr = rows
    .map((r) => `${truncateText(r.binding.label, 12)} ${r.displayValue}${r.subtitle ? ` · ${r.subtitle}` : ""}`)
    .join("  |  ");
  const compStr = rows.map((r) => `${truncateText(r.binding.label, 6)} ${r.displayValue}`).join(" · ");
  const minStr = rows.map((r) => r.displayValue).join(" · ");
  const fullW = clamp(fullStr.length * 6.0 + 10, 60, 560);
  const compW = clamp(compStr.length * 5.8 + 8, 48, 340);
  const minW = clamp(minStr.length * 5.8 + 6, 36, 200);
  const fullA = anchorOpenTag(coords, fullW, 18, scale, stackOffsetY);
  const compA = anchorOpenTag(coords, compW, 16, scale, stackOffsetY);
  const minA = anchorOpenTag(coords, minW, 14, scale, stackOffsetY);
  const lead = harmonyColor ?? palette.fg;

  const halo = (txt: string, size: number, y: number, w: number) =>
    `<text class="${cls}-rim" x="${num(w / 2)}" y="${y}" text-anchor="middle" font-size="${size}" font-weight="650" fill="${palette.fg}" stroke="${palette.plateFill}" stroke-opacity="0.82" stroke-width="3" stroke-linejoin="round" paint-order="stroke">${escapeXml(txt)}</text>`;

  const body =
    `<g class="${cls}-full">${fullA.open}<circle class="${cls}-dot" cx="0" cy="9" r="2.2" fill="${lead}" opacity="0.85"/>${halo(fullStr, 11, 13, fullW)}${fullA.close}</g>` +
    `<g class="${cls}-compact">${compA.open}${halo(compStr, 10, 12, compW)}${compA.close}</g>` +
    `<g class="${cls}-minimal">${minA.open}${halo(minStr, 9.5, 11, minW)}${minA.close}</g>`;

  return { defs: "", body, nextStackStep: fullA.nextStackStep };
}

function renderVerticalRailWidget(
  widget: WidgetConfig,
  coords: ResolvedWidgetCoordinates,
  rows: readonly ResolvedMetricRow[],
  palette: PaletteTokens,
  cls: string,
  harmonyColor: string | null,
  stackOffsetY: number,
): { defs: string; body: string; nextStackStep: number } {
  const scale = clamp(widget.scale, 0.75, 1.4);
  const railH = 96;
  const colW = 20;
  const gap = 8;
  const fullW = rows.length * colW + (rows.length - 1) * gap + 8;
  const fullH = railH + 34;
  const compW = rows.length * 14 + (rows.length - 1) * 5 + 6;
  const compH = 74;
  const minW = rows.length * 8 + (rows.length - 1) * 4 + 4;
  const minH = 52;
  const rim = harmonyColor ?? palette.borderStroke;
  const fullA = anchorOpenTag(coords, fullW, fullH, scale, stackOffsetY);
  const compA = anchorOpenTag(coords, compW, compH, scale, stackOffsetY);
  const minA = anchorOpenTag(coords, minW, minH, scale, stackOffsetY);

  const drawCol = (r: ResolvedMetricRow, x: number, cw: number, th: number, topY: number, showText: boolean): string => {
    const ratio = clamp(r.accent.ratio ?? 1, 0.04, 1);
    const fillH = ratio * th;
    const barW = showText ? 8 : Math.max(4, cw - 6);
    const bx = x + (cw - barW) / 2;
    return (
      (showText ? `<text x="${num(x + cw / 2)}" y="11" text-anchor="middle" font-size="8.5" font-weight="650" fill="${palette.fg}" stroke="${palette.plateFill}" stroke-opacity="0.7" stroke-width="2" paint-order="stroke">${escapeXml(truncateText(r.displayValue, 4))}</text>` : "") +
      `<rect x="${num(bx)}" y="${topY}" width="${num(barW)}" height="${th}" rx="${num(barW / 2)}" fill="${palette.trackFill}" fill-opacity="0.16"/>` +
      `<rect class="${cls}-rim" x="${num(bx)}" y="${num(topY + th - fillH)}" width="${num(barW)}" height="${num(fillH)}" rx="${num(barW / 2)}" fill="${r.accent.color}"/>` +
      (showText ? `<text x="${num(x + cw / 2)}" y="${topY + th + 13}" text-anchor="middle" font-size="7.5" font-weight="550" fill="${palette.fg}" fill-opacity="${palette.mutedOpacity}">${escapeXml(truncateText(r.binding.label, 4))}</text>` : "")
    );
  };

  const body =
    `<g class="${cls}-full">${fullA.open}` +
    `<rect class="${cls}-rim" x="0" y="0" width="${fullW}" height="${fullH}" rx="10" fill="${palette.plateFill}" fill-opacity="${palette.plateOpacity}" stroke="${rim}" stroke-opacity="0.62" stroke-width="0.9"/>` +
    rows.map((r, i) => drawCol(r, 4 + i * (colW + gap), colW, railH, 16, true)).join("") +
    `${fullA.close}</g>` +
    `<g class="${cls}-compact">${compA.open}` +
    `<rect x="0" y="0" width="${compW}" height="${compH}" rx="7" fill="${palette.plateFill}" fill-opacity="${palette.plateOpacity}" stroke="${rim}" stroke-opacity="0.55" stroke-width="0.8"/>` +
    rows.map((r, i) => drawCol(r, 3 + i * 19, 14, 62, 6, false)).join("") +
    `${compA.close}</g>` +
    `<g class="${cls}-minimal">${minA.open}` +
    rows.map((r, i) => drawCol(r, 2 + i * 12, 8, 48, 2, false)).join("") +
    `${minA.close}</g>`;

  return { defs: "", body, nextStackStep: fullA.nextStackStep };
}

function renderArcGaugeWidget(
  widget: WidgetConfig,
  coords: ResolvedWidgetCoordinates,
  rows: readonly ResolvedMetricRow[],
  palette: PaletteTokens,
  cls: string,
  harmonyColor: string | null,
  stackOffsetY: number,
): { defs: string; body: string; nextStackStep: number } {
  const scale = clamp(widget.scale, 0.75, 1.4);
  const cellW = 78;
  const fullW = 16 + rows.length * cellW;
  const fullH = rows.some((r) => r.subtitle.length > 0) ? 72 : 60;
  const compCellW = 54;
  const compW = 12 + rows.length * compCellW;
  const compH = 42;
  const minW = 12 + rows.length * 36;
  const minH = 18;
  const rim = harmonyColor ?? palette.borderStroke;
  const lead = harmonyColor ?? rows[0].accent.color;
  const rFull = 24;
  const rComp = 16;
  const arcLenFull = Math.PI * rFull;
  const arcLenComp = Math.PI * rComp;
  const fullA = anchorOpenTag(coords, fullW, fullH, scale, stackOffsetY);
  const compA = anchorOpenTag(coords, compW, compH, scale, stackOffsetY);
  const minA = anchorOpenTag(coords, minW, minH, scale, stackOffsetY);

  const body =
    `<g class="${cls}-full">${fullA.open}` +
    `<rect class="${cls}-rim" x="0" y="0" width="${fullW}" height="${fullH}" rx="12" fill="${palette.plateFill}" fill-opacity="${palette.plateOpacity}" stroke="${rim}" stroke-opacity="0.7" stroke-width="1"/>` +
    `<circle class="${cls}-dot" cx="10" cy="10" r="2.2" fill="${lead}"/>` +
    rows
      .map((r, i) => {
        const cx = 8 + i * cellW + cellW / 2;
        const cy = 36;
        const ratio = clamp(r.accent.ratio ?? 1, 0, 1);
        const d = `M ${num(cx - rFull)} ${cy} A ${rFull} ${rFull} 0 0 1 ${num(cx + rFull)} ${cy}`;
        return (
          `<path d="${d}" fill="none" stroke="${palette.trackFill}" stroke-opacity="0.16" stroke-width="4" stroke-linecap="round"/>` +
          `<path d="${d}" fill="none" stroke="${r.accent.color}" stroke-width="4" stroke-linecap="round" stroke-dasharray="${num(arcLenFull)}" stroke-dashoffset="${num(arcLenFull * (1 - ratio))}"/>` +
          `<text x="${num(cx)}" y="${cy - 3}" text-anchor="middle" font-size="10.5" font-weight="650" fill="${palette.fg}">${escapeXml(truncateText(r.displayValue, 7))}</text>` +
          `<text x="${num(cx)}" y="51" text-anchor="middle" font-size="9" font-weight="550" fill="${palette.fg}" fill-opacity="${palette.mutedOpacity}">${escapeXml(truncateText(r.binding.label, 9))}</text>` +
          (r.subtitle ? `<text x="${num(cx)}" y="62" text-anchor="middle" font-size="8" font-weight="500" fill="${palette.fg}" fill-opacity="${palette.mutedOpacity}">${escapeXml(truncateText(r.subtitle, 10))}</text>` : "")
        );
      })
      .join("") +
    `${fullA.close}</g>` +
    `<g class="${cls}-compact">${compA.open}` +
    `<rect class="${cls}-rim" x="0" y="0" width="${compW}" height="${compH}" rx="9" fill="${palette.plateFill}" fill-opacity="${palette.plateOpacity}" stroke="${rim}" stroke-opacity="0.65" stroke-width="0.9"/>` +
    rows
      .map((r, i) => {
        const cx = 6 + i * compCellW + compCellW / 2;
        const cy = 28;
        const ratio = clamp(r.accent.ratio ?? 1, 0, 1);
        const d = `M ${num(cx - rComp)} ${cy} A ${rComp} ${rComp} 0 0 1 ${num(cx + rComp)} ${cy}`;
        return (
          `<path d="${d}" fill="none" stroke="${palette.trackFill}" stroke-opacity="0.16" stroke-width="3" stroke-linecap="round"/>` +
          `<path d="${d}" fill="none" stroke="${r.accent.color}" stroke-width="3" stroke-linecap="round" stroke-dasharray="${num(arcLenComp)}" stroke-dashoffset="${num(arcLenComp * (1 - ratio))}"/>` +
          `<text x="${num(cx)}" y="${cy - 1}" text-anchor="middle" font-size="8.5" font-weight="650" fill="${palette.fg}">${escapeXml(truncateText(r.displayValue, 5))}</text>`
        );
      })
      .join("") +
    `${compA.close}</g>` +
    `<g class="${cls}-minimal">${minA.open}` +
    `<rect x="0" y="0" width="${minW}" height="${minH}" rx="9" fill="${palette.plateFill}" fill-opacity="${palette.plateOpacity}" stroke="${palette.borderStroke}" stroke-opacity="0.58" stroke-width="0.75"/>` +
    rows
      .map((r, i) => `<circle cx="${12 + i * 36}" cy="9" r="2.2" fill="${r.accent.color}"/><text x="${17 + i * 36}" y="12" font-size="8.5" font-weight="600" fill="${palette.fg}">${escapeXml(truncateText(r.displayValue, 5))}</text>`)
      .join("") +
    `${minA.close}</g>`;

  return { defs: "", body, nextStackStep: fullA.nextStackStep };
}

function renderSparkStripWidget(
  widget: WidgetConfig,
  coords: ResolvedWidgetCoordinates,
  rows: readonly ResolvedMetricRow[],
  palette: PaletteTokens,
  cls: string,
  harmonyColor: string | null,
  stackOffsetY: number,
): { defs: string; body: string; nextStackStep: number } {
  const scale = clamp(widget.scale, 0.75, 1.4);
  const segW = 148;
  const fullW = 18 + rows.length * segW + (rows.length - 1) * 12;
  const fullH = 28;
  const compW = 14 + rows.length * 92 + (rows.length - 1) * 8;
  const compH = 22;
  const minW = 14 + rows.length * 46;
  const minH = 16;
  const rim = harmonyColor ?? palette.borderStroke;
  const lead = harmonyColor ?? rows[0].accent.color;
  const fullA = anchorOpenTag(coords, fullW, fullH, scale, stackOffsetY);
  const compA = anchorOpenTag(coords, compW, compH, scale, stackOffsetY);
  const minA = anchorOpenTag(coords, minW, minH, scale, stackOffsetY);

  const miniViz = (r: ResolvedMetricRow, x: number, y: number, w: number, h: number) =>
    r.history.length > 0
      ? `<g class="ts-widget-sparkline">${buildSparklineBars(r.history, x, y, w, h, r.accent.color)}</g>`
      : `<rect x="${num(x)}" y="${num(y + h / 2 - 1.75)}" width="${w}" height="3.5" rx="1.75" fill="${palette.trackFill}" fill-opacity="0.16"/><rect x="${num(x)}" y="${num(y + h / 2 - 1.75)}" width="${num(clamp(r.accent.ratio ?? 1, 0.05, 1) * w)}" height="3.5" rx="1.75" fill="${r.accent.color}"/>`;

  const body =
    `<g class="${cls}-full">${fullA.open}` +
    `<rect class="${cls}-rim" x="0" y="0" width="${fullW}" height="${fullH}" rx="14" fill="${palette.plateFill}" fill-opacity="${palette.plateOpacity}" stroke="${rim}" stroke-opacity="0.72" stroke-width="1"/>` +
    rows
      .map((r, i) => {
        const x = 10 + i * (segW + 12);
        const div = i > 0 ? `<line x1="${x - 6}" y1="6" x2="${x - 6}" y2="22" stroke="${palette.borderStroke}" stroke-opacity="0.5" stroke-width="1"/>` : "";
        return (
          div +
          `<circle class="${cls}-dot" cx="${x + 4}" cy="14" r="2.6" fill="${i === 0 ? lead : r.accent.color}"/>` +
          `<text x="${x + 11}" y="17.5" font-size="9.5" font-weight="550" fill="${palette.fg}" fill-opacity="${palette.mutedOpacity}">${escapeXml(truncateText(r.binding.label, 8))}</text>` +
          miniViz(r, x + 64, 7, 46, 14) +
          `<text x="${x + segW}" y="17.5" text-anchor="end" font-size="10.5" font-weight="650" fill="${palette.fg}">${escapeXml(r.displayValue)}</text>`
        );
      })
      .join("") +
    `${fullA.close}</g>` +
    `<g class="${cls}-compact">${compA.open}` +
    `<rect class="${cls}-rim" x="0" y="0" width="${compW}" height="${compH}" rx="11" fill="${palette.plateFill}" fill-opacity="${palette.plateOpacity}" stroke="${rim}" stroke-opacity="0.68" stroke-width="0.9"/>` +
    rows
      .map((r, i) => {
        const x = 8 + i * 100;
        return miniViz(r, x, 6, 42, 10) + `<text x="${x + 92}" y="14.5" text-anchor="end" font-size="9.5" font-weight="650" fill="${palette.fg}">${escapeXml(truncateText(r.displayValue, 6))}</text>`;
      })
      .join("") +
    `${compA.close}</g>` +
    `<g class="${cls}-minimal">${minA.open}` +
    `<rect x="0" y="0" width="${minW}" height="${minH}" rx="8" fill="${palette.plateFill}" fill-opacity="${palette.plateOpacity}" stroke="${palette.borderStroke}" stroke-opacity="0.58" stroke-width="0.75"/>` +
    rows.map((r, i) => `<text x="${10 + i * 46}" y="11.2" font-size="9" font-weight="600" fill="${palette.fg}">${escapeXml(truncateText(r.displayValue, 5))}</text>`).join("") +
    `${minA.close}</g>`;

  return { defs: "", body, nextStackStep: fullA.nextStackStep };
}

function renderTelemetryHudWidget(
  widget: WidgetConfig,
  coords: ResolvedWidgetCoordinates,
  rows: readonly ResolvedMetricRow[],
  palette: PaletteTokens,
  cls: string,
  harmonyColor: string | null,
  stackOffsetY: number,
): { defs: string; body: string; nextStackStep: number } {
  const scale = clamp(widget.scale, 0.75, 1.4);
  const segW = 92;
  const fullW = 20 + rows.length * segW + (rows.length - 1) * 10;
  const fullH = 44;
  const compW = 16 + rows.length * 64 + (rows.length - 1) * 8;
  const compH = 26;
  const minW = 14 + rows.length * 42;
  const minH = 18;
  const rim = harmonyColor ?? rows[0].accent.color;
  const lead = harmonyColor ?? rows[0].accent.color;
  const fullA = anchorOpenTag(coords, fullW, fullH, scale, stackOffsetY);
  const compA = anchorOpenTag(coords, compW, compH, scale, stackOffsetY);
  const minA = anchorOpenTag(coords, minW, minH, scale, stackOffsetY);

  const brackets = (w: number, h: number, arm: number) =>
    `<path class="${cls}-rim" d="M 0 ${arm} V 0 H ${arm} M ${w - arm} 0 H ${w} V ${arm} M ${w} ${h - arm} V ${h} H ${w - arm} M ${arm} ${h} H 0 V ${h - arm}" fill="none" stroke="${rim}" stroke-opacity="0.9" stroke-width="1.4"/>`;

  const ticks = (x: number, y: number, w: number) => {
    let s = "";
    for (let t = 0; t <= 4; t += 1) {
      s += `<line x1="${num(x + (w * t) / 4)}" y1="${y}" x2="${num(x + (w * t) / 4)}" y2="${y + (t % 2 === 0 ? 3 : 2)}" stroke="${palette.fg}" stroke-opacity="0.32" stroke-width="0.8"/>`;
    }
    return s;
  };

  const body =
    `<g class="${cls}-full">${fullA.open}` +
    `<rect x="0" y="0" width="${fullW}" height="${fullH}" rx="2" fill="${palette.plateFill}" fill-opacity="${palette.isLight ? "0.84" : "0.78"}"/>` +
    brackets(fullW, fullH, 8) +
    `<circle class="${cls}-dot" cx="9" cy="10" r="2.2" fill="${lead}"/>` +
    `<text x="16" y="12.5" font-size="8" font-weight="650" letter-spacing="0.06em" fill="${palette.fg}" fill-opacity="${palette.mutedOpacity}">${escapeXml(truncateText(widget.name.toUpperCase(), 24))}</text>` +
    rows
      .map((r, i) => {
        const x = 10 + i * (segW + 10);
        const fillW = clamp(r.accent.ratio ?? 1, 0.04, 1) * segW;
        return (
          `<text x="${x}" y="25" font-size="8.5" font-weight="550" fill="${palette.fg}" fill-opacity="${palette.mutedOpacity}">${escapeXml(truncateText(r.binding.label.toUpperCase(), 8))}</text>` +
          `<text x="${x + segW}" y="26" text-anchor="end" font-size="11.5" font-weight="700" fill="${palette.fg}">${escapeXml(r.displayValue)}</text>` +
          `<rect x="${x}" y="31" width="${segW}" height="2.5" fill="${palette.trackFill}" fill-opacity="0.16"/>` +
          `<rect x="${x}" y="31" width="${num(fillW)}" height="2.5" fill="${r.accent.color}"/>` +
          ticks(x, 35, segW)
        );
      })
      .join("") +
    `${fullA.close}</g>` +
    `<g class="${cls}-compact">${compA.open}` +
    `<rect x="0" y="0" width="${compW}" height="${compH}" rx="2" fill="${palette.plateFill}" fill-opacity="${palette.isLight ? "0.84" : "0.78"}"/>` +
    brackets(compW, compH, 6) +
    rows
      .map((r, i) => {
        const x = 8 + i * 72;
        return `<text x="${x}" y="12" font-size="8" font-weight="550" fill="${palette.fg}" fill-opacity="${palette.mutedOpacity}">${escapeXml(truncateText(r.binding.label, 6))}</text><text x="${x + 64}" y="19" text-anchor="end" font-size="10" font-weight="700" fill="${palette.fg}">${escapeXml(truncateText(r.displayValue, 6))}</text>`;
      })
      .join("") +
    `${compA.close}</g>` +
    `<g class="${cls}-minimal">${minA.open}` +
    `<rect x="0" y="0" width="${minW}" height="${minH}" rx="1.5" fill="${palette.plateFill}" fill-opacity="${palette.plateOpacity}"/>` +
    brackets(minW, minH, 4) +
    rows.map((r, i) => `<text x="${7 + i * 42}" y="12" font-size="8.5" font-weight="700" fill="${palette.fg}">${escapeXml(truncateText(r.displayValue, 5))}</text>`).join("") +
    `${minA.close}</g>`;

  return { defs: "", body, nextStackStep: fullA.nextStackStep };
}

export function renderWidgetsOverlay(
  opts: RenderWidgetsOverlayOptions,
): RenderedSvgParts {
  const { recipe, surface, widgets, snapshots, runtime, globalEnabled = true } =
    opts;

  // Never render widgets on the `chat` surface so animated WebP / chat reading layers remain spotless.
  if (!globalEnabled || surface === "chat") {
    return { defs: "", css: "", body: "" };
  }

  const activeWidgets = widgets.filter(
    (w) =>
      w.enabled &&
      w.metrics.length > 0 &&
      (w.surfaces === "both" || w.surfaces === surface),
  );

  if (activeWidgets.length === 0) {
    return { defs: "", css: "", body: "" };
  }

  const palette = resolvePalette(recipe);
  const defs: string[] = [];
  const css: string[] = [
    `.ts-widgets-layer text { font-family: ${FONT_STACK}; font-variant-numeric: tabular-nums; user-select: none; }`,
    `@media (prefers-reduced-motion: reduce) { .ts-widgets-layer, .ts-widgets-layer * { animation: none !important; transition: none !important; } }`,
  ];
  const groups: string[] = [];

  const stackOffsets = new Map<string, number>();

  for (let idx = 0; idx < activeWidgets.length; idx += 1) {
    const widget = activeWidgets[idx];
    const idPrefix = `w${idx}`;
    const cls = `ts-${idPrefix}`;
    const coords = resolveWidgetCoordinates(widget);
    const opacity = clamp(widget.opacity, 0.2, 1);
    const compactPx = Math.round(clamp(widget.compactBelowPx ?? 560, 200, 1600));
    const minimalPx = Math.min(
      Math.round(clamp(widget.minimalBelowPx ?? 380, 160, 1200)),
      compactPx - 1,
    );

    const rows: ResolvedMetricRow[] = widget.metrics.slice(0, 4).map((binding) => {
      const datum = Object.prototype.hasOwnProperty.call(
        snapshots,
        binding.sourceId,
      )
        ? snapshots[binding.sourceId]
        : undefined;
      const rawValue =
        datum &&
        datum.values &&
        Object.prototype.hasOwnProperty.call(datum.values, binding.valueKey)
          ? datum.values[binding.valueKey]
          : null;
      const rawSub =
        binding.subtitleKey &&
        datum &&
        datum.values &&
        Object.prototype.hasOwnProperty.call(datum.values, binding.subtitleKey)
          ? datum.values[binding.subtitleKey]
          : undefined;
      const history =
        datum &&
        datum.history &&
        Object.prototype.hasOwnProperty.call(datum.history, binding.valueKey) &&
        Array.isArray(datum.history[binding.valueKey])
          ? datum.history[binding.valueKey]
          : [];

      return {
        binding,
        rawValue,
        displayValue: formatMetricValue(rawValue, binding.unit),
        subtitle: binding.subtitleKey
          ? formatSubtitle(rawSub, binding.subtitleFormat ?? "raw")
          : "",
        accent: resolveMetricAccent(binding, rawValue, recipe),
        history,
        sourceStatus: datum?.status ?? "pending",
      };
    });

    const reactEnabled = widget.reactToAnimations !== false;
    const harmonyColor = reactEnabled
      ? statusHarmonyColor(runtime, recipe)
      : null;

    css.push(
      `.${cls} { opacity: ${num(opacity, 3)}; }`,
      `.${cls}-compact { display: none; }`,
      `.${cls}-minimal { display: none; }`,
      `@media (max-width: ${compactPx}px) { .${cls}-full { display: none; } .${cls}-compact { display: inline; } }`,
      `@media (max-width: ${minimalPx}px) { .${cls}-compact { display: none; } .${cls}-minimal { display: inline; } }`,
    );

    if (harmonyColor) {
      const shimmerKf = `${idPrefix}-shimmer`;
      css.push(
        `@keyframes ${shimmerKf} { 0% { stroke-opacity: 0.55; } 50% { stroke-opacity: 0.96; } 100% { stroke-opacity: 0.78; } }`,
        `.${cls}-rim { animation: ${shimmerKf} 240ms cubic-bezier(0.22, 1, 0.36, 1) 1 both; }`,
        `.${cls}-dot { animation: ${shimmerKf} 240ms cubic-bezier(0.22, 1, 0.36, 1) 1 both; }`,
      );
    }

    if (widget.hideOnReducedMotion) {
      css.push(
        `@media (prefers-reduced-motion: reduce) { .${cls} { display: none; } }`,
      );
    }

    const stackKey =
      widget.placement === "custom"
        ? null
        : `${widget.placement}:${widget.position?.pinTo ?? "default"}`;
    const offsetY = stackKey !== null ? (stackOffsets.get(stackKey) ?? 0) : 0;

    let rendered: { defs: string; body: string; nextStackStep: number };
    switch (widget.style) {
      case "minimalLine":
        rendered = renderEdgeAwareBar(widget, coords, rows, palette, cls, harmonyColor, offsetY, 3.5, 140, "minimalLine");
        break;
      case "thinStrip":
        rendered = renderEdgeAwareBar(widget, coords, rows, palette, cls, harmonyColor, offsetY, 3.5, 146, "thinStrip");
        break;
      case "segmentedBar":
        rendered = renderEdgeAwareBar(widget, coords, rows, palette, cls, harmonyColor, offsetY, 6, 136, "segmentedBar");
        break;
      case "dualBar":
        rendered = renderDualBarWidget(widget, coords, rows, palette, cls, harmonyColor, offsetY);
        break;
      case "microDot":
        rendered = renderMicroDotWidget(widget, coords, rows, palette, cls, harmonyColor, offsetY);
        break;
      case "floatingText":
        rendered = renderFloatingTextWidget(widget, coords, rows, palette, cls, harmonyColor, offsetY);
        break;
      case "verticalRail":
        rendered = renderVerticalRailWidget(widget, coords, rows, palette, cls, harmonyColor, offsetY);
        break;
      case "arcGauge":
        rendered = renderArcGaugeWidget(widget, coords, rows, palette, cls, harmonyColor, offsetY);
        break;
      case "sparkStrip":
        rendered = renderSparkStripWidget(widget, coords, rows, palette, cls, harmonyColor, offsetY);
        break;
      case "telemetryHud":
        rendered = renderTelemetryHudWidget(widget, coords, rows, palette, cls, harmonyColor, offsetY);
        break;
      case "hairlineBar":
        rendered = renderHairlineBarWidget(
          widget,
          coords,
          rows,
          palette,
          cls,
          idPrefix,
          harmonyColor,
          offsetY,
        );
        break;
      case "glassPill":
        rendered = renderGlassPillWidget(
          widget,
          coords,
          rows,
          palette,
          cls,
          idPrefix,
          harmonyColor,
          offsetY,
        );
        break;
      case "metricCard":
        rendered = renderMetricCardWidget(
          widget,
          coords,
          rows,
          palette,
          cls,
          idPrefix,
          harmonyColor,
          offsetY,
        );
        break;
      case "ringGauge":
        rendered = renderRingGaugeWidget(
          widget,
          coords,
          rows,
          palette,
          cls,
          idPrefix,
          harmonyColor,
          offsetY,
        );
        break;
    }

    if (stackKey !== null) {
      stackOffsets.set(stackKey, offsetY + rendered.nextStackStep);
    }
    if (rendered.defs) {
      defs.push(rendered.defs);
    }

    const pinAttr = widget.position?.pinTo
      ? ` data-widget-pin="${escapeXml(widget.position.pinTo)}"`
      : "";
    const harmonyAttrs = harmonyColor
      ? ` data-widget-harmony="true" data-widget-harmony-color="${harmonyColor}"` +
        (runtime?.pulse
          ? ` data-widget-pulse="${escapeXml(runtime.pulse.animation)}"`
          : "")
      : "";

    groups.push(
      `<g class="${cls}" data-widget-prefix="${idPrefix}" data-widget-id="${escapeXml(widget.id)}" data-widget-style="${widget.style}" data-widget-placement="${widget.placement}"${pinAttr}${harmonyAttrs}>` +
        rendered.body +
      `</g>`,
    );
  }

  const body =
    `<g class="ts-widgets-layer" data-widgets-surface="${surface}" data-widgets-count="${activeWidgets.length}">\n` +
      groups.join("\n") +
    `\n</g>`;

  return {
    defs: defs.join("\n"),
    css: css.join("\n"),
    body,
  };
}
