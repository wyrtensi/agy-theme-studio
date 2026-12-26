import { renderStatusEffect } from "./effects.ts";
import { renderLayer, type RenderedSvgParts } from "./layers.ts";
import { validateSvgXml } from "./sanitizer.ts";
import type {
  BaseStatus,
  ChatStageOptions,
  EffectPulse,
  SurfaceKey,
  ThemeRecipe,
} from "../shared/types.ts";

export interface CompileRuntimeState {
  baseStatus: BaseStatus;
  pulse: EffectPulse | null;
  chatStage?: ChatStageOptions;
}

function renderChatTextScrim(
  recipe: ThemeRecipe,
  chatStage: ChatStageOptions,
): RenderedSvgParts {
  const op = Math.min(0.9, Math.max(0, Number.isFinite(chatStage.scrimOpacity) ? chatStage.scrimOpacity : 0.56));
  if (op <= 0.005) {
    return { defs: "", css: "", body: "" };
  }
  const widthPct = Math.min(100, Math.max(40, Number.isFinite(chatStage.scrimWidthPct) ? chatStage.scrimWidthPct : 72));
  const featherPct = Math.min(30, Math.max(2, Number.isFinite(chatStage.scrimFeatherPct) ? chatStage.scrimFeatherPct : 12));
  const bg = recipe.mode === "dark" ? "#05070c" : recipe.seeds.background;
  const n = (v: number) => Number(v.toFixed(3));
  const p = (v: number) => `${Number(Math.min(100, Math.max(0, v)).toFixed(1))}%`;

  const halfMargin = (100 - widthPct) / 2;
  const defs =
    widthPct >= 99
      ? `<linearGradient id="ts-chat-scrim-h" x1="0%" y1="0%" x2="100%" y2="0%">` +
          `<stop offset="0%" stop-color="${bg}" stop-opacity="${n(op * 0.85)}"/>` +
          `<stop offset="12%" stop-color="${bg}" stop-opacity="${n(op)}"/>` +
          `<stop offset="88%" stop-color="${bg}" stop-opacity="${n(op)}"/>` +
          `<stop offset="100%" stop-color="${bg}" stop-opacity="${n(op * 0.85)}"/>` +
        `</linearGradient>\n`
      : `<linearGradient id="ts-chat-scrim-h" x1="0%" y1="0%" x2="100%" y2="0%">` +
          `<stop offset="0%" stop-color="${bg}" stop-opacity="0"/>` +
          `<stop offset="${p(Math.max(0, halfMargin - featherPct))}" stop-color="${bg}" stop-opacity="0"/>` +
          `<stop offset="${p(Math.max(0, halfMargin - featherPct * 0.3))}" stop-color="${bg}" stop-opacity="${n(op * 0.42)}"/>` +
          `<stop offset="${p(Math.min(48, halfMargin + featherPct * 0.45))}" stop-color="${bg}" stop-opacity="${n(op)}"/>` +
          `<stop offset="${p(Math.max(52, 100 - halfMargin - featherPct * 0.45))}" stop-color="${bg}" stop-opacity="${n(op)}"/>` +
          `<stop offset="${p(Math.min(100, 100 - halfMargin + featherPct * 0.3))}" stop-color="${bg}" stop-opacity="${n(op * 0.42)}"/>` +
          `<stop offset="${p(Math.min(100, 100 - halfMargin + featherPct))}" stop-color="${bg}" stop-opacity="0"/>` +
          `<stop offset="100%" stop-color="${bg}" stop-opacity="0"/>` +
        `</linearGradient>\n`;
  const vGrad =
    `<linearGradient id="ts-chat-scrim-v" x1="0%" y1="0%" x2="0%" y2="100%">` +
      `<stop offset="0%" stop-color="${bg}" stop-opacity="${n(op * 0.42)}"/>` +
      `<stop offset="10%" stop-color="${bg}" stop-opacity="0"/>` +
      `<stop offset="78%" stop-color="${bg}" stop-opacity="0"/>` +
      `<stop offset="92%" stop-color="${bg}" stop-opacity="${n(op * 0.48)}"/>` +
      `<stop offset="100%" stop-color="${bg}" stop-opacity="${n(op * 0.65)}"/>` +
    `</linearGradient>`;
  const body =
    `<g class="ts-chat-text-scrim" data-chat-stage="vividScrim" data-scrim-width="${Math.round(widthPct)}" data-scrim-opacity="${n(op)}">` +
      `<rect width="100%" height="100%" fill="url(#ts-chat-scrim-h)"/>` +
      `<rect width="100%" height="100%" fill="url(#ts-chat-scrim-v)"/>` +
    `</g>`;
  return { defs: defs + vGrad, css: "", body };
}

export interface CompiledSvgResult {
  svg: string;
  byteLength: number;
}

const SVG_XMLNS = "http://www.w3.org/2000/svg";

function assembleRootSvg(parts: {
  defs: string[];
  css: string[];
  body: string[];
  overlayBody?: string[];
  surfaceOpacity?: number;
  rendering?: "auto" | "pixelated";
}): string {
  const defsContent = parts.defs.filter((d) => d.trim().length > 0).join("\n");
  const baseMotionRule =
    "@media (prefers-reduced-motion: reduce) { * { animation-play-state: paused; } }";
  const cssLines = [
    baseMotionRule,
    ...parts.css.filter((c) => c.trim().length > 0),
  ];
  const cssContent = cssLines.join("\n");
  const bodyContent = parts.body.filter((b) => b.trim().length > 0).join("\n");
  const overlayContent = (parts.overlayBody ?? [])
    .filter((b) => b.trim().length > 0)
    .join("\n");

  const defsBlock = defsContent ? `\n  <defs>\n${defsContent}\n  </defs>` : "";
  const styleBlock = `\n  <style>\n${cssContent}\n  </style>`;

  const opacityAttr =
    typeof parts.surfaceOpacity === "number" && parts.surfaceOpacity < 0.999
      ? ` opacity="${Number(parts.surfaceOpacity.toFixed(3))}"`
      : "";
  const renderAttr =
    parts.rendering === "pixelated" ? ` shape-rendering="crispEdges"` : "";

  const wrappedBody = bodyContent
    ? opacityAttr || renderAttr
      ? `\n  <g${opacityAttr}${renderAttr}>\n${bodyContent}\n  </g>`
      : `\n${bodyContent}`
    : "";
  const overlayBlock = overlayContent ? `\n${overlayContent}` : "";

  // Root <svg> intentionally omits viewBox/width/height so Antigravity never crops via object-fit: cover.
  return `<svg xmlns="${SVG_XMLNS}">${defsBlock}${styleBlock}${wrappedBody}${overlayBlock}\n</svg>`;
}

export function compileSurfaceSvg(
  recipe: ThemeRecipe,
  surface: SurfaceKey,
  runtime?: CompileRuntimeState,
  widgetOverlay?: RenderedSvgParts | null,
): CompiledSvgResult {
  const surfaceRecipe = recipe.surfaces[surface];
  const effectiveWidgets =
    surface !== "chat" && widgetOverlay && widgetOverlay.body.trim().length > 0
      ? widgetOverlay
      : null;

  if (!surfaceRecipe.enabled) {
    const emptySvg = assembleRootSvg({
      defs: effectiveWidgets?.defs ? [effectiveWidgets.defs] : [],
      css: effectiveWidgets?.css ? [effectiveWidgets.css] : [],
      body: [],
      overlayBody: effectiveWidgets ? [effectiveWidgets.body] : [],
    });
    const validation = validateSvgXml(emptySvg);
    if (!validation.ok) {
      throw new Error(
        `Compiled empty SVG failed validation: ${validation.errors.join("; ")}`,
      );
    }
    return { svg: emptySvg, byteLength: validation.byteLength };
  }

  if (surfaceRecipe.mode === "customSvg" && surfaceRecipe.customSvg) {
    const customCheck = validateSvgXml(surfaceRecipe.customSvg);
    if (!customCheck.ok) {
      throw new Error(
        `Custom SVG on "${surface}" failed validation: ${customCheck.errors.join("; ")}`,
      );
    }
    return {
      svg: surfaceRecipe.customSvg,
      byteLength: customCheck.byteLength,
    };
  }

  const defs: string[] = [];
  const css: string[] = [];
  const body: string[] = [];

  if (
    surfaceRecipe.mode === "layered" ||
    surfaceRecipe.mode === "shader" ||
    surfaceRecipe.mode === "bundledAsset"
  ) {
    // Paint the preset's canvas background inside Home & Chat SVGs so live
    // slot switches immediately update the full backdrop color (Antigravity hot-reloads
    // wallpapers immediately while UI chrome seeds wait for Appearance Apply).
    // Never paint an opaque backdrop on chatColumn because it layers above chat.
    if (surface === "home" || surface === "chat") {
      body.push(
        `<rect class="ts-surface-backdrop" width="100%" height="100%" fill="${recipe.seeds.background}"/>`,
      );
    }

    if (surfaceRecipe.layers.length > 0) {
      const sorted = surfaceRecipe.layers
        .map((layer, index) => ({ layer, index }))
        .sort((a, b) => {
          const za = a.layer.zIndex ?? a.index;
          const zb = b.layer.zIndex ?? b.index;
          return za !== zb ? za - zb : a.index - b.index;
        });

      for (const { layer, index } of sorted) {
        const rendered = renderLayer(layer, recipe.mode, surface, `l${index}`);
        if (rendered.defs) defs.push(rendered.defs);
        if (rendered.css) css.push(rendered.css);
        if (rendered.body) body.push(rendered.body);
      }
    } else if (surfaceRecipe.mode === "shader" && surfaceRecipe.shader) {
      // Graceful pure-SVG atmospheric fallback when a shader's baked WebP is absent.
      const sh = surfaceRecipe.shader;
      const cA = sh.colors[1] ?? sh.colors[0] ?? recipe.seeds.primary;
      const cB = sh.colors[2] ?? sh.colors[sh.colors.length - 1] ?? cA;
      const alpha = Number(Math.max(0.08, (1 - sh.vignette) * 0.42).toFixed(3));
      const gradA = `shfb-${surface}-a`;
      const gradB = `shfb-${surface}-b`;
      defs.push(
        `<radialGradient id="${gradA}" cx="22%" cy="18%" r="68%">` +
          `<stop offset="0%" stop-color="${cA}" stop-opacity="${alpha}"/>` +
          `<stop offset="100%" stop-color="${cA}" stop-opacity="0"/>` +
        `</radialGradient>`,
        `<radialGradient id="${gradB}" cx="82%" cy="78%" r="64%">` +
          `<stop offset="0%" stop-color="${cB}" stop-opacity="${Number((alpha * 0.85).toFixed(3))}"/>` +
          `<stop offset="100%" stop-color="${cB}" stop-opacity="0"/>` +
        `</radialGradient>`,
      );
      body.push(
        `<rect width="100%" height="100%" fill="url(#${gradA})"/>`,
        `<rect width="100%" height="100%" fill="url(#${gradB})"/>`,
      );
    }
  }

  if (surface === "chatColumn" && runtime?.chatStage?.mode === "vividScrim") {
    const scrim = renderChatTextScrim(recipe, runtime.chatStage);
    if (scrim.defs) defs.push(scrim.defs);
    if (scrim.body) body.push(scrim.body);
  }

  if (runtime) {
    const effect = renderStatusEffect({
      baseStatus: runtime.baseStatus,
      pulse: runtime.pulse,
      recipe,
      surface,
      chatStage: runtime.chatStage,
    });
    if (effect.defs) defs.push(effect.defs);
    if (effect.css) css.push(effect.css);
    if (effect.body) body.push(effect.body);
  }

  const overlayBody: string[] = [];
  if (effectiveWidgets) {
    if (effectiveWidgets.defs) defs.push(effectiveWidgets.defs);
    if (effectiveWidgets.css) css.push(effectiveWidgets.css);
    overlayBody.push(effectiveWidgets.body);
  }

  const svg = assembleRootSvg({
    defs,
    css,
    body,
    overlayBody,
    surfaceOpacity: surfaceRecipe.opacity,
    rendering: surfaceRecipe.rendering,
  });

  const validation = validateSvgXml(svg);
  if (!validation.ok) {
    throw new Error(
      `Compiled SVG for "${recipe.id}/${surface}" failed validation: ${validation.errors.join("; ")}`,
    );
  }

  return { svg, byteLength: validation.byteLength };
}

export function compileEffectOverlaySvg(
  recipe: ThemeRecipe,
  runtime: CompileRuntimeState,
  widgetOverlay?: RenderedSvgParts | null,
): string {
  const defs: string[] = [];
  const css: string[] = [];
  const body: string[] = [];

  if (runtime.chatStage?.mode === "vividScrim") {
    const scrim = renderChatTextScrim(recipe, runtime.chatStage);
    if (scrim.defs) defs.push(scrim.defs);
    if (scrim.body) body.push(scrim.body);
  }

  const effect = renderStatusEffect({
    baseStatus: runtime.baseStatus,
    pulse: runtime.pulse,
    recipe,
    surface: "chatColumn",
    chatStage: runtime.chatStage,
  });

  if (effect.defs) defs.push(effect.defs);
  if (effect.css) css.push(effect.css);
  if (effect.body) body.push(effect.body);
  const overlayBody: string[] = [];

  if (widgetOverlay && widgetOverlay.body.trim().length > 0) {
    if (widgetOverlay.defs) defs.push(widgetOverlay.defs);
    if (widgetOverlay.css) css.push(widgetOverlay.css);
    overlayBody.push(widgetOverlay.body);
  }

  const svg = assembleRootSvg({
    defs,
    css,
    body,
    overlayBody,
  });

  const validation = validateSvgXml(svg);
  if (!validation.ok) {
    throw new Error(
      `Compiled effect overlay SVG for "${recipe.id}" failed validation: ${validation.errors.join("; ")}`,
    );
  }

  return svg;
}
