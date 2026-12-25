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
            `<text x="19" y="13.5" font-family="${FONT_STACK}" font-size="10.5" font-weight="600" fill="${palette.fg}">${fullLabelMarkup}</text>` +
          `</g>` +
        `</svg>` +
      `</g>` +
      `<g class="${cls}-compact">` +
        `<svg x="0%" y="${barY}" width="100%" height="4" overflow="visible"><g${barTransform}>${fullTracks}</g></svg>` +
        `<svg x="100%" y="${badgeY}" overflow="visible">` +
          `<g transform="translate(${num(-compactBadgeW * scale - 10)} ${num(badgeCompactDy)}) scale(${num(scale, 3)})">` +
            `<rect x="0" y="0" width="${num(compactBadgeW)}" height="18" rx="9" fill="${palette.plateFill}" fill-opacity="${palette.plateOpacity}" stroke="${palette.borderStroke}" stroke-opacity="0.65" stroke-width="1"/>` +
            `<circle class="${cls}-dot" cx="9" cy="9" r="2.5" fill="${leadColor}"/>` +
            `<text x="17" y="12.5" font-family="${FONT_STACK}" font-size="10" font-weight="600" fill="${palette.fg}">${compactLabel}</text>` +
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
        `<text x="${num(x)}" y="12" font-family="${FONT_STACK}" font-size="9.5" font-weight="500" fill="${palette.fg}" fill-opacity="${palette.mutedOpacity}">${lbl}</text>` +
        `<text x="${num(x + segW)}" y="12" text-anchor="end" font-family="${FONT_STACK}" font-size="10.5" font-weight="600" fill="${palette.fg}">${val}</text>` +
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
        `<text x="${num(x)}" y="11" font-family="${FONT_STACK}" font-size="10" font-weight="600" fill="${palette.fg}">${val}</text>` +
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
        `<text x="${num(x)}" y="14" font-family="${FONT_STACK}" font-size="9.5" font-weight="500" fill="${palette.fg}" fill-opacity="${palette.mutedOpacity}">${lbl}</text>` +
        `<text x="${num(x + segW)}" y="14" text-anchor="end" font-family="${FONT_STACK}" font-size="11" font-weight="650" fill="${palette.fg}">${val}</text>` +
        (sub
          ? `<text x="${num(x + segW)}" y="24" text-anchor="end" font-family="${FONT_STACK}" font-size="8.5" font-weight="500" fill="${palette.fg}" fill-opacity="${palette.mutedOpacity}">${sub}</text>`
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
        `<text x="${num(x)}" y="13.5" font-family="${FONT_STACK}" font-size="9" font-weight="500" fill="${palette.fg}" fill-opacity="${palette.mutedOpacity}">${lbl}</text>` +
        `<text x="${num(x + compactSegW)}" y="13.5" text-anchor="end" font-family="${FONT_STACK}" font-size="10.5" font-weight="650" fill="${palette.fg}">${val}</text>` +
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
        `<text x="${num(x)}" y="12.5" font-family="${FONT_STACK}" font-size="9.5" font-weight="600" fill="${palette.fg}">${val}</text>`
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
      `<text x="${padX}" y="${num(rowY + 11)}" font-family="${FONT_STACK}" font-size="10" font-weight="500" fill="${palette.fg}" fill-opacity="${palette.mutedOpacity}">${lbl}</text>` +
      `<text x="${cardW - padX}" y="${num(rowY + 11)}" text-anchor="end" font-family="${FONT_STACK}" font-size="11.5" font-weight="650" fill="${palette.fg}">${val}</text>` +
      `<rect x="${padX}" y="${num(rowY + 16)}" width="${innerW}" height="4" rx="2" fill="${palette.trackFill}" fill-opacity="0.16"/>` +
      `<rect x="${padX}" y="${num(rowY + 16)}" width="${num(fillW)}" height="4" rx="2" fill="${row.accent.color}"/>`,
    );

    if (hasSub) {
      fullRowMarkup.push(
        `<text x="${padX}" y="${num(rowY + 30)}" font-family="${FONT_STACK}" font-size="8.5" font-weight="500" fill="${palette.fg}" fill-opacity="${palette.mutedOpacity}">${sub}</text>`,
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
        `<text x="10" y="${num(y + 8)}" font-family="${FONT_STACK}" font-size="9.5" font-weight="500" fill="${palette.fg}" fill-opacity="${palette.mutedOpacity}">${lbl}</text>` +
        `<text x="${compactW - 10}" y="${num(y + 8)}" text-anchor="end" font-family="${FONT_STACK}" font-size="10" font-weight="650" fill="${palette.fg}">${val}</text>` +
        `<rect x="10" y="${num(y + 12)}" width="${compactW - 20}" height="2.5" rx="1.25" fill="${palette.trackFill}" fill-opacity="0.16"/>` +
        `<rect x="10" y="${num(y + 12)}" width="${num(fillW)}" height="2.5" rx="1.25" fill="${row.accent.color}"/>`
      );
    })
    .join("");

  const minBars = rows
    .map((row, mIdx) => {
      const x = 14 + mIdx * 42;
      const val = escapeXml(truncateText(row.displayValue, 6));
      return `<text x="${num(x)}" y="11.5" font-family="${FONT_STACK}" font-size="9" font-weight="600" fill="${palette.fg}">${val}</text>`;
    })
    .join("");

  const fullAnchor = anchorOpenTag(coords, cardW, fullH, scale, stackOffsetY);
  const compactAnchor = anchorOpenTag(coords, compactW, compactH, scale, stackOffsetY);
  const minAnchor = anchorOpenTag(coords, minW, minH, scale, stackOffsetY);

  const body =
    `<g class="${cls}-full">${fullAnchor.open}` +
      `<rect class="${cls}-rim" x="0" y="0" width="${cardW}" height="${num(fullH)}" rx="10" fill="${palette.plateFill}" fill-opacity="${palette.plateOpacity}" stroke="${rimStroke}" stroke-opacity="0.78" stroke-width="1"/>` +
      `<circle class="${cls}-dot" cx="14" cy="13" r="3" fill="${leadColor}"/>` +
      `<text x="23" y="16" font-family="${FONT_STACK}" font-size="10" font-weight="650" fill="${palette.fg}">${title}</text>` +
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
        `<text x="${num(cx)}" y="${cy + 3.5}" text-anchor="middle" font-family="${FONT_STACK}" font-size="9.5" font-weight="650" fill="${palette.fg}">${val}</text>` +
        `<text x="${num(cx)}" y="61" text-anchor="middle" font-family="${FONT_STACK}" font-size="9" font-weight="500" fill="${palette.fg}" fill-opacity="${palette.mutedOpacity}">${lbl}</text>` +
        (sub
          ? `<text x="${num(cx)}" y="73" text-anchor="middle" font-family="${FONT_STACK}" font-size="8" font-weight="500" fill="${palette.fg}" fill-opacity="${palette.mutedOpacity}">${sub}</text>`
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
        `<text x="${num(cx)}" y="${cy + 3}" text-anchor="middle" font-family="${FONT_STACK}" font-size="8.5" font-weight="650" fill="${palette.fg}">${val}</text>`
      );
    })
    .join("");

  const minPips = rows
    .map((row, mIdx) => {
      const x = 14 + mIdx * 36;
      const val = escapeXml(truncateText(row.displayValue, 5));
      return (
        `<circle cx="${num(x - 4)}" cy="9" r="2.2" fill="${row.accent.color}"/>` +
        `<text x="${num(x + 1)}" y="12" font-family="${FONT_STACK}" font-size="8.5" font-weight="600" fill="${palette.fg}">${val}</text>`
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
    `.ts-widgets-layer text { font-variant-numeric: tabular-nums; user-select: none; }`,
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
