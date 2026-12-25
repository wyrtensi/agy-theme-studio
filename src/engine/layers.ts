import { validateSvgFragment } from "./sanitizer.ts";
import type {
  ArchitecturalSceneLayer,
  AuroraMeshLayer,
  BaseLayerSpec,
  CelestialBodyLayer,
  DotGridLayer,
  FloatingBokehLayer,
  GlidingStreaksLayer,
  LayerSpec,
  OrbitalAstrolabeLayer,
  PixelArtSceneLayer,
  PixelBlock,
  ReadingVeilLayer,
  SceneElementSpec,
  ScenicLandscapeLayer,
  SilkRibbonsLayer,
  StarfieldLayer,
  SurfaceKey,
  SvgFragmentLayer,
  ThemeMode,
  TopographicContoursLayer,
  WaterSurfaceLayer,
  WeatherAtmosphereLayer,
} from "../shared/types.ts";

export interface RenderedSvgParts {
  defs: string;
  css: string;
  body: string;
}

const SAFE_HEX_RE =
  /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return Math.min(max, Math.max(min, v));
}

function num(v: number, digits = 2): string {
  if (!Number.isFinite(v)) return "0";
  const rounded = Number(v.toFixed(digits));
  return Object.is(rounded, -0) ? "0" : String(rounded);
}

function safeId(raw: string): string {
  const cleaned = raw.replace(/[^A-Za-z0-9_-]/g, "_").replace(/^_+/, "");
  return cleaned.length > 0 ? cleaned : "item";
}

function escAttr(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function safeColor(color: string | undefined, fallback: string): string {
  if (color && SAFE_HEX_RE.test(color.trim())) {
    return color.trim();
  }
  return fallback;
}

function scaledDur(baseSec: number, speed: number, minSec = 0.6, maxSec = 600): number {
  if (speed <= 0) return baseSec;
  return clamp(baseSec / speed, minSec, maxSec);
}

/** Deterministic Mulberry32 PRNG for reproducible organic scenery/contours/stars. */
function mulberry32(seed: number): () => number {
  let state = (seed | 0) + 0x6d2b79f5;
  return () => {
    state = Math.imul(state ^ (state >>> 15), state | 1);
    state ^= state + Math.imul(state ^ (state >>> 7), state | 61);
    return ((state ^ (state >>> 14)) >>> 0) / 4294967296;
  };
}

function buildResponsiveCss(layer: BaseLayerSpec, cls: string): string {
  const rules: string[] = [];
  const baseOpacity = clamp(layer.opacity, 0, 1);

  const baseDecls = [`opacity: ${num(baseOpacity, 3)};`];
  if (layer.blendMode && layer.blendMode !== "normal") {
    baseDecls.push(`mix-blend-mode: ${layer.blendMode};`);
  }
  rules.push(`.${cls} { ${baseDecls.join(" ")} }`);

  const resp = layer.responsive;
  if (resp) {
    if (typeof resp.reduceOpacityBelowWidth === "number") {
      const compactOp =
        typeof resp.compactOpacity === "number"
          ? clamp(resp.compactOpacity, 0, 1)
          : clamp(baseOpacity * 0.45, 0, 1);
      rules.push(
        `@media (max-width: ${Math.round(resp.reduceOpacityBelowWidth)}px) { .${cls} { opacity: ${num(compactOp, 3)}; } }`,
      );
    }
    if (typeof resp.scaleBelowWidth === "number") {
      const compactScale =
        typeof resp.compactScale === "number" ? clamp(resp.compactScale, 0.1, 4) : 0.78;
      rules.push(
        `@media (max-width: ${Math.round(resp.scaleBelowWidth)}px) { .${cls}-resp { transform: scale(${num(compactScale, 3)}); transform-origin: 50% 50%; } }`,
      );
    }
    if (typeof resp.hideBelowWidth === "number") {
      rules.push(
        `@media (max-width: ${Math.round(resp.hideBelowWidth)}px) { .${cls} { display: none; } }`,
      );
    }
    if (typeof resp.hideBelowHeight === "number") {
      rules.push(
        `@media (max-height: ${Math.round(resp.hideBelowHeight)}px) { .${cls} { display: none; } }`,
      );
    }
    if (resp.hideOnHighContrast) {
      rules.push(`@media (prefers-contrast: more) { .${cls} { display: none; } }`);
    }
    if (resp.disableOnReducedMotion) {
      rules.push(
        `@media (prefers-reduced-motion: reduce) { .${cls} { display: none; } }`,
      );
    }
  }

  rules.push(
    `@media (prefers-reduced-motion: reduce) { .${cls}, .${cls} * { animation: none !important; } .${cls}-smil { display: none; } }`,
  );

  return rules.join("\n");
}

function buildViewBoxTransform(
  layer: BaseLayerSpec,
  width: number,
  height: number,
): string {
  const cx = width / 2;
  const cy = height / 2;
  const dx = ((layer.x - 50) / 100) * width;
  const dy = ((layer.y - 50) / 100) * height;
  const rot = layer.rotation;
  const sc = layer.scale;
  if (
    Math.abs(dx) < 0.001 &&
    Math.abs(dy) < 0.001 &&
    Math.abs(rot) < 0.001 &&
    Math.abs(sc - 1) < 0.001
  ) {
    return "";
  }
  return ` transform="translate(${num(cx + dx)} ${num(cy + dy)}) rotate(${num(rot)}) scale(${num(sc, 3)}) translate(${num(-cx)} ${num(-cy)})"`;
}

function buildCssTransformRule(layer: BaseLayerSpec, cls: string): string {
  const dx = layer.x - 50;
  const dy = layer.y - 50;
  const rot = layer.rotation;
  const sc = layer.scale;
  if (
    Math.abs(dx) < 0.001 &&
    Math.abs(dy) < 0.001 &&
    Math.abs(rot) < 0.001 &&
    Math.abs(sc - 1) < 0.001
  ) {
    return "";
  }
  return `.${cls}-xform { transform: translate(${num(dx)}%, ${num(dy)}%) rotate(${num(rot)}deg) scale(${num(sc, 3)}); transform-origin: 50% 50%; }`;
}

function wrapLayer(
  layer: BaseLayerSpec,
  cls: string,
  innerBody: string,
): string {
  const zAttr =
    typeof layer.zIndex === "number" ? ` data-z-index="${layer.zIndex}"` : "";
  return `<g id="${cls}" class="${cls}" data-layer-type="${escAttr(layer.type)}" data-layer-name="${escAttr(layer.name)}"${zAttr}><g class="${cls}-resp"><g class="${cls}-xform">${innerBody}</g></g></g>`;
}

function renderRegionMask(
  maskId: string,
  region: "full" | "top" | "bottom" | "edges" | "corners" | undefined,
): { defs: string; maskAttr: string } {
  if (!region || region === "full") {
    return { defs: "", maskAttr: "" };
  }

  if (region === "top") {
    return {
      defs: `<linearGradient id="${maskId}-g" x1="0%" y1="0%" x2="0%" y2="100%"><stop offset="0%" stop-color="#ffffff" stop-opacity="1"/><stop offset="28%" stop-color="#ffffff" stop-opacity="0.85"/><stop offset="48%" stop-color="#ffffff" stop-opacity="0"/></linearGradient><mask id="${maskId}"><rect width="100%" height="100%" fill="url(#${maskId}-g)"/></mask>`,
      maskAttr: ` mask="url(#${maskId})"`,
    };
  }

  if (region === "bottom") {
    return {
      defs: `<linearGradient id="${maskId}-g" x1="0%" y1="0%" x2="0%" y2="100%"><stop offset="52%" stop-color="#ffffff" stop-opacity="0"/><stop offset="76%" stop-color="#ffffff" stop-opacity="0.85"/><stop offset="100%" stop-color="#ffffff" stop-opacity="1"/></linearGradient><mask id="${maskId}"><rect width="100%" height="100%" fill="url(#${maskId}-g)"/></mask>`,
      maskAttr: ` mask="url(#${maskId})"`,
    };
  }

  if (region === "edges") {
    return {
      defs: `<linearGradient id="${maskId}-g" x1="0%" y1="0%" x2="100%" y2="0%"><stop offset="0%" stop-color="#ffffff" stop-opacity="1"/><stop offset="18%" stop-color="#ffffff" stop-opacity="0.65"/><stop offset="28%" stop-color="#ffffff" stop-opacity="0"/><stop offset="72%" stop-color="#ffffff" stop-opacity="0"/><stop offset="82%" stop-color="#ffffff" stop-opacity="0.65"/><stop offset="100%" stop-color="#ffffff" stop-opacity="1"/></linearGradient><mask id="${maskId}"><rect width="100%" height="100%" fill="url(#${maskId}-g)"/></mask>`,
      maskAttr: ` mask="url(#${maskId})"`,
    };
  }

  // corners
  return {
    defs: `<radialGradient id="${maskId}-c1" cx="4%" cy="6%" r="36%"><stop offset="0%" stop-color="#ffffff" stop-opacity="1"/><stop offset="70%" stop-color="#ffffff" stop-opacity="0.35"/><stop offset="100%" stop-color="#ffffff" stop-opacity="0"/></radialGradient><radialGradient id="${maskId}-c2" cx="96%" cy="8%" r="36%"><stop offset="0%" stop-color="#ffffff" stop-opacity="1"/><stop offset="70%" stop-color="#ffffff" stop-opacity="0.35"/><stop offset="100%" stop-color="#ffffff" stop-opacity="0"/></radialGradient><radialGradient id="${maskId}-c3" cx="6%" cy="94%" r="34%"><stop offset="0%" stop-color="#ffffff" stop-opacity="0.9"/><stop offset="70%" stop-color="#ffffff" stop-opacity="0.3"/><stop offset="100%" stop-color="#ffffff" stop-opacity="0"/></radialGradient><radialGradient id="${maskId}-c4" cx="94%" cy="94%" r="34%"><stop offset="0%" stop-color="#ffffff" stop-opacity="0.9"/><stop offset="70%" stop-color="#ffffff" stop-opacity="0.3"/><stop offset="100%" stop-color="#ffffff" stop-opacity="0"/></radialGradient><mask id="${maskId}"><rect width="100%" height="100%" fill="#000000"/><rect width="100%" height="100%" fill="url(#${maskId}-c1)"/><rect width="100%" height="100%" fill="url(#${maskId}-c2)"/><rect width="100%" height="100%" fill="url(#${maskId}-c3)"/><rect width="100%" height="100%" fill="url(#${maskId}-c4)"/></mask>`,
    maskAttr: ` mask="url(#${maskId})"`,
  };
}

function renderAuroraMesh(
  layer: AuroraMeshLayer,
  mode: ThemeMode,
  cls: string,
  pfx: string,
): RenderedSvgParts {
  const fallbackColor = safeColor(
    layer.colors[0],
    mode === "dark" ? "#4c6ef5" : "#dbeafe",
  );
  const softness = clamp(layer.softness ?? 0.72, 0.05, 1);
  const midOffset = Math.round(30 + (1 - softness) * 32);
  const outerOffset = Math.round(68 + (1 - softness) * 20);
  const pastelFactor = layer.pastelMode ? 0.82 : 1;

  const blobs =
    layer.blobs.length > 0
      ? layer.blobs
      : [
          {
            id: "default-blob",
            cx: 50,
            cy: 35,
            rx: 42,
            ry: 30,
            color: fallbackColor,
            opacity: 0.2,
          },
        ];

  const defsParts: string[] = [];
  const cssParts: string[] = [];
  const bodyParts: string[] = [];

  for (let i = 0; i < blobs.length; i += 1) {
    const blob = blobs[i];
    const bid = `${pfx}-b${i}-${safeId(blob.id)}`;
    const color = safeColor(blob.color, fallbackColor);
    const peakOp = clamp(blob.opacity * pastelFactor, 0, 1);

    defsParts.push(
      `<radialGradient id="${bid}" cx="50%" cy="50%" r="50%"><stop offset="0%" stop-color="${color}" stop-opacity="${num(peakOp, 3)}"/><stop offset="${midOffset}%" stop-color="${color}" stop-opacity="${num(peakOp * 0.56, 3)}"/><stop offset="${outerOffset}%" stop-color="${color}" stop-opacity="${num(peakOp * 0.16, 3)}"/><stop offset="100%" stop-color="${color}" stop-opacity="0"/></radialGradient>`,
    );

    const driftX = (blob.driftX ?? 0) * 10;
    const driftY = (blob.driftY ?? 0) * 10;
    const animated = layer.speed > 0 && (Math.abs(driftX) > 0.01 || Math.abs(driftY) > 0.01);
    const elClass = `${cls}-b${i}`;

    if (animated) {
      const dur = scaledDur(blob.durationSec ?? 22, layer.speed);
      const phase = clamp(blob.phaseSec ?? 0, 0, 300);
      cssParts.push(
        `@keyframes ${elClass}-kf { 0%, 100% { transform: translate(0px, 0px) scale(1); } 33% { transform: translate(${num(driftX)}px, ${num(-driftY * 0.7)}px) scale(1.04); } 66% { transform: translate(${num(-driftX * 0.65)}px, ${num(driftY)}px) scale(0.97); } }`,
        `.${elClass} { animation: ${elClass}-kf ${num(dur)}s ease-in-out -${num(phase)}s infinite; transform-box: fill-box; transform-origin: center; }`,
      );
    }

    bodyParts.push(
      `<ellipse class="${elClass}" cx="${num(blob.cx * 10)}" cy="${num(blob.cy * 10)}" rx="${num(blob.rx * 10)}" ry="${num(blob.ry * 10)}" fill="url(#${bid})"/>`,
    );
  }

  // Organic Perlin silk-mesh displacement breaks oval banding into natural painterly nebula washes
  const meshFilterId = `${pfx}-mesh`;
  defsParts.push(
    `<filter id="${meshFilterId}" x="-15%" y="-15%" width="130%" height="130%" color-interpolation-filters="sRGB">` +
      `<feTurbulence type="fractalNoise" baseFrequency="0.0045 0.006" numOctaves="2" seed="17" result="noise"/>` +
      `<feDisplacementMap in="SourceGraphic" in2="noise" scale="34" xChannelSelector="R" yChannelSelector="G"/>` +
    `</filter>`,
  );

  const xform = buildViewBoxTransform(layer, 1000, 1000);
  const inner = `<svg x="0" y="0" width="100%" height="100%" viewBox="0 0 1000 1000" preserveAspectRatio="none"><g filter="url(#${meshFilterId})"><g${xform}>${bodyParts.join("")}</g></g></svg>`;

  return {
    defs: defsParts.join("\n"),
    css: cssParts.join("\n"),
    body: wrapLayer(layer, cls, inner),
  };
}

function renderDotGrid(
  layer: DotGridLayer,
  mode: ThemeMode,
  cls: string,
  pfx: string,
): RenderedSvgParts {
  const spacing = clamp(layer.spacingPx, 6, 200);
  const r = clamp(layer.dotRadius, 0.3, 20);
  const baseColor = safeColor(
    layer.colors[0],
    mode === "dark" ? "#7c94d8" : "#64748b",
  );
  const waveColor = safeColor(
    layer.waveColor ?? layer.colors[1],
    mode === "dark" ? "#a5b4fc" : "#3b82f6",
  );

  const patId = `${pfx}-pat`;
  const wavePatId = `${pfx}-wpat`;
  const wavePatBId = `${pfx}-wpat2`;
  const maskId = `${pfx}-mask`;
  const waveMaskId = `${pfx}-wmask`;
  const waveMaskBId = `${pfx}-wmask2`;
  const defsParts: string[] = [];
  const cssParts: string[] = [];
  const secondaryWaveColor =
    layer.colors.length >= 3 ? safeColor(layer.colors[2], waveColor) : null;

  // Fixed-pixel pattern keeps crisp physical dot pitch regardless of panel size.
  defsParts.push(
    `<pattern id="${patId}" width="${num(spacing)}" height="${num(spacing)}" patternUnits="userSpaceOnUse"><circle cx="${num(spacing / 2)}" cy="${num(spacing / 2)}" r="${num(r)}" fill="${baseColor}" fill-opacity="0.72"/></pattern>`,
  );

  let maskAttr = "";
  if (layer.mask === "focus") {
    defsParts.push(
      `<radialGradient id="${maskId}-g" cx="50%" cy="36%" r="66%"><stop offset="0%" stop-color="#ffffff" stop-opacity="1"/><stop offset="48%" stop-color="#ffffff" stop-opacity="0.62"/><stop offset="100%" stop-color="#ffffff" stop-opacity="0.1"/></radialGradient><mask id="${maskId}"><rect width="100%" height="100%" fill="url(#${maskId}-g)"/></mask>`,
    );
    maskAttr = ` mask="url(#${maskId})"`;
  } else if (layer.mask === "radialTop") {
    defsParts.push(
      `<radialGradient id="${maskId}-g" cx="50%" cy="12%" r="60%"><stop offset="0%" stop-color="#ffffff" stop-opacity="1"/><stop offset="55%" stop-color="#ffffff" stop-opacity="0.48"/><stop offset="100%" stop-color="#ffffff" stop-opacity="0"/></radialGradient><mask id="${maskId}"><rect width="100%" height="100%" fill="url(#${maskId}-g)"/></mask>`,
    );
    maskAttr = ` mask="url(#${maskId})"`;
  } else if (layer.mask === "margins") {
    const region = renderRegionMask(maskId, "edges");
    defsParts.push(region.defs);
    maskAttr = region.maskAttr;
  } else if (layer.mask === "corners") {
    const region = renderRegionMask(maskId, "corners");
    defsParts.push(region.defs);
    maskAttr = region.maskAttr;
  }

  if (layer.speed > 0) {
    const breathDur = scaledDur(23, layer.speed);
    cssParts.push(
      `@keyframes ${cls}-gb { 0%, 100% { opacity: 0.78; } 50% { opacity: 1; } }`,
      `.${cls}-base { animation: ${cls}-gb ${num(breathDur)}s ease-in-out infinite; }`,
    );
  }

  let waveBody = "";
  if (layer.waveEnabled && layer.speed > 0) {
    const dur = scaledDur(layer.waveDurationSec ?? 19, layer.speed);
    const bandPct = clamp(layer.waveBandWidth ?? 24, 8, 90);
    const halfBand = clamp(bandPct * 0.45, 8, 36);
    const stopIn = clamp(50 - halfBand, 4, 42);
    const stopOut = clamp(50 + halfBand, 58, 96);
    const dir = layer.waveDirection ?? "horizontal";

    defsParts.push(
      `<pattern id="${wavePatId}" width="${num(spacing)}" height="${num(spacing)}" patternUnits="userSpaceOnUse"><circle cx="${num(spacing / 2)}" cy="${num(spacing / 2)}" r="${num(r * 1.42)}" fill="${waveColor}"/></pattern>`,
    );

    // Moving masks MUST use SMIL <animate> because Chromium does not repaint CSS animations inside <mask>.
    // Full-span feathered spline-eased sweeps avoid boxy edges and deliver silky living-field optics.
    if (dir === "vertical") {
      defsParts.push(
        `<linearGradient id="${waveMaskId}-g" x1="0" y1="0" x2="0.16" y2="1"><stop offset="0%" stop-color="#ffffff" stop-opacity="0"/><stop offset="${num(stopIn)}%" stop-color="#ffffff" stop-opacity="0"/><stop offset="50%" stop-color="#ffffff" stop-opacity="1"/><stop offset="${num(stopOut)}%" stop-color="#ffffff" stop-opacity="0"/><stop offset="100%" stop-color="#ffffff" stop-opacity="0"/></linearGradient><mask id="${waveMaskId}" maskUnits="userSpaceOnUse" x="0" y="0" width="100%" height="100%"><rect x="0" y="-100%" width="100%" height="100%" fill="url(#${waveMaskId}-g)"><animate attributeName="y" values="-100%;100%;100%" keyTimes="0;0.64;1" calcMode="spline" keySplines="0.45 0 0.35 1;0 0 1 1" dur="${num(dur)}s" begin="-2.5s" repeatCount="indefinite"/></rect></mask>`,
      );
    } else if (dir === "radial") {
      defsParts.push(
        `<radialGradient id="${waveMaskId}-g" cx="50%" cy="50%" r="50%"><stop offset="54%" stop-color="#ffffff" stop-opacity="0"/><stop offset="78%" stop-color="#ffffff" stop-opacity="0.95"/><stop offset="100%" stop-color="#ffffff" stop-opacity="0"/></radialGradient><mask id="${waveMaskId}"><rect width="100%" height="100%" fill="#000000"/><circle cx="50%" cy="50%" r="5%" fill="url(#${waveMaskId}-g)"><animate attributeName="r" values="4%;${num(68 + bandPct)}%" dur="${num(dur)}s" repeatCount="indefinite"/><animate attributeName="opacity" values="0;1;0.82;0" keyTimes="0;0.2;0.76;1" dur="${num(dur)}s" repeatCount="indefinite"/></circle></mask>`,
      );
    } else {
      const yTilt = dir === "diagonal" ? "0.28" : "0.08";
      defsParts.push(
        `<linearGradient id="${waveMaskId}-g" x1="0" y1="0" x2="1" y2="${yTilt}"><stop offset="0%" stop-color="#ffffff" stop-opacity="0"/><stop offset="${num(stopIn)}%" stop-color="#ffffff" stop-opacity="0"/><stop offset="50%" stop-color="#ffffff" stop-opacity="1"/><stop offset="${num(stopOut)}%" stop-color="#ffffff" stop-opacity="0"/><stop offset="100%" stop-color="#ffffff" stop-opacity="0"/></linearGradient><mask id="${waveMaskId}" maskUnits="userSpaceOnUse" x="0" y="0" width="100%" height="100%"><rect x="-100%" y="0" width="100%" height="100%" fill="url(#${waveMaskId}-g)"><animate attributeName="x" values="-100%;100%;100%" keyTimes="0;0.62;1" calcMode="spline" keySplines="0.45 0 0.35 1;0 0 1 1" dur="${num(dur)}s" begin="-3s" repeatCount="indefinite"/></rect></mask>`,
      );
    }

    let secondWaveRect = "";
    if (secondaryWaveColor && (dir === "horizontal" || dir === "diagonal")) {
      const durB = scaledDur((layer.waveDurationSec ?? 19) * 1.62, layer.speed);
      defsParts.push(
        `<pattern id="${wavePatBId}" width="${num(spacing)}" height="${num(spacing)}" patternUnits="userSpaceOnUse"><circle cx="${num(spacing / 2)}" cy="${num(spacing / 2)}" r="${num(r * 1.42)}" fill="${secondaryWaveColor}"/></pattern>`,
        `<linearGradient id="${waveMaskBId}-g" x1="0" y1="0" x2="1" y2="-0.22"><stop offset="0%" stop-color="#ffffff" stop-opacity="0"/><stop offset="${num(stopIn)}%" stop-color="#ffffff" stop-opacity="0"/><stop offset="50%" stop-color="#ffffff" stop-opacity="1"/><stop offset="${num(stopOut)}%" stop-color="#ffffff" stop-opacity="0"/><stop offset="100%" stop-color="#ffffff" stop-opacity="0"/></linearGradient><mask id="${waveMaskBId}" maskUnits="userSpaceOnUse" x="0" y="0" width="100%" height="100%"><rect x="100%" y="0" width="100%" height="100%" fill="url(#${waveMaskBId}-g)"><animate attributeName="x" values="100%;-100%;-100%" keyTimes="0;0.62;1" calcMode="spline" keySplines="0.45 0 0.35 1;0 0 1 1" dur="${num(durB)}s" begin="-13s" repeatCount="indefinite"/></rect></mask>`,
      );
      cssParts.push(`@media (max-width: 560px) { .${cls}-wb { opacity: 0; } }`);
      secondWaveRect = `<rect class="${cls}-wb" width="100%" height="100%" fill="url(#${wavePatBId})" fill-opacity="0.54" mask="url(#${waveMaskBId})"/>`;
    }

    waveBody = `<g class="${cls}-smil"${maskAttr}><rect width="100%" height="100%" fill="url(#${wavePatId})" fill-opacity="0.88" mask="url(#${waveMaskId})"/>${secondWaveRect}</g>`;
  }

  const inner = `<rect class="${cls}-base" width="100%" height="100%" fill="url(#${patId})"${maskAttr}/>${waveBody}`;
  const xformCss = buildCssTransformRule(layer, cls);
  if (xformCss) cssParts.push(xformCss);

  return {
    defs: defsParts.join("\n"),
    css: cssParts.join("\n"),
    body: wrapLayer(layer, cls, inner),
  };
}

function renderOrbitalAstrolabe(
  layer: OrbitalAstrolabeLayer,
  mode: ThemeMode,
  cls: string,
  _pfx: string,
): RenderedSvgParts {
  const defaultColor = safeColor(
    layer.colors[0],
    mode === "dark" ? "#7c94d8" : "#475569",
  );
  const accentColor = safeColor(layer.colors[1], defaultColor);
  const cx = layer.x * 10;
  const cy = layer.y * 10;

  const cssParts: string[] = [];
  const bodyParts: string[] = [];

  let maxR = 160;
  for (const orbit of layer.orbits) {
    const r = clamp(orbit.radius, 8, 950);
    if (r > maxR) maxR = r;
    const stroke = safeColor(orbit.color, defaultColor);
    const op = clamp(orbit.opacity ?? 0.35, 0, 1);
    const dash = orbit.dashArray ? ` stroke-dasharray="${escAttr(orbit.dashArray)}"` : "";
    const tilt = orbit.tiltDeg ?? 0;

    if (Math.abs(tilt) > 0.5) {
      const ry = r * Math.max(0.24, Math.abs(Math.cos((tilt * Math.PI) / 180)));
      bodyParts.push(
        `<ellipse cx="${num(cx)}" cy="${num(cy)}" rx="${num(r)}" ry="${num(ry)}" fill="none" stroke="${stroke}" stroke-width="${num(orbit.strokeWidth)}" stroke-opacity="${num(op, 3)}"${dash} transform="rotate(${num(tilt)} ${num(cx)} ${num(cy)})"/>`,
      );
    } else {
      bodyParts.push(
        `<circle cx="${num(cx)}" cy="${num(cy)}" r="${num(r)}" fill="none" stroke="${stroke}" stroke-width="${num(orbit.strokeWidth)}" stroke-opacity="${num(op, 3)}"${dash}/>`,
      );
    }
  }

  if (layer.showTicks) {
    const tickCount = 36;
    const ticks: string[] = [];
    for (let i = 0; i < tickCount; i += 1) {
      const a = (i / tickCount) * Math.PI * 2;
      const major = i % 3 === 0;
      const innerR = maxR - (major ? 10 : 5);
      const outerR = maxR + (major ? 4 : 2);
      const x1 = cx + Math.cos(a) * innerR;
      const y1 = cy + Math.sin(a) * innerR;
      const x2 = cx + Math.cos(a) * outerR;
      const y2 = cy + Math.sin(a) * outerR;
      ticks.push(`M ${num(x1)} ${num(y1)} L ${num(x2)} ${num(y2)}`);
    }
    bodyParts.push(
      `<path d="${ticks.join(" ")}" fill="none" stroke="${defaultColor}" stroke-width="0.9" stroke-opacity="0.32"/>`,
    );
  }

  if (layer.centerMarker) {
    bodyParts.push(
      `<circle cx="${num(cx)}" cy="${num(cy)}" r="4.5" fill="${accentColor}" fill-opacity="0.72"/>`,
      `<path d="M ${num(cx - 14)} ${num(cy)} L ${num(cx + 14)} ${num(cy)} M ${num(cx)} ${num(cy - 14)} L ${num(cx)} ${num(cy + 14)}" stroke="${defaultColor}" stroke-width="0.9" stroke-opacity="0.45"/>`,
    );
  }

  const constellationCount = clamp(layer.constellationPoints ?? 0, 0, 500);
  if (constellationCount > 0) {
    const rand = mulberry32(Math.round(cx * 31 + cy * 17 + constellationCount * 13));
    const goldenAngle = 2.399963229728653;
    for (let i = 0; i < constellationCount; i += 1) {
      const frac = (i + 0.5) / constellationCount;
      const radius = maxR * (0.24 + 0.78 * Math.sqrt(frac));
      const angle = i * goldenAngle + (rand() - 0.5) * 0.25;
      const px = cx + Math.cos(angle) * radius;
      const py = cy + Math.sin(angle) * radius;
      const dotR = 1 + rand() * 1.4;
      const dotOp = 0.22 + rand() * 0.45;
      bodyParts.push(
        `<circle cx="${num(px)}" cy="${num(py)}" r="${num(dotR)}" fill="${i % 2 === 0 ? defaultColor : accentColor}" fill-opacity="${num(dotOp, 2)}"/>`,
      );
    }
  }

  for (let i = 0; i < layer.satellites.length; i += 1) {
    const sat = layer.satellites[i];
    const targetOrbit = layer.orbits[sat.orbitIndex] ?? layer.orbits[0];
    const orbitR = targetOrbit ? clamp(targetOrbit.radius, 8, 950) : maxR * 0.65;
    const rad = (sat.angleDeg * Math.PI) / 180;
    const sx = cx + Math.cos(rad) * orbitR;
    const sy = cy + Math.sin(rad) * orbitR;
    const satColor = safeColor(sat.color, accentColor);
    const satClass = `${cls}-sat${i}`;

    if (layer.speed > 0) {
      const dur = scaledDur(sat.durationSec ?? 48, layer.speed);
      const endDeg = sat.reverse ? -360 : 360;
      cssParts.push(
        `@keyframes ${satClass}-kf { from { transform: rotate(0deg); } to { transform: rotate(${endDeg}deg); } }`,
        `.${satClass} { transform-origin: ${num(cx)}px ${num(cy)}px; animation: ${satClass}-kf ${num(dur)}s linear infinite; }`,
      );
    }

    bodyParts.push(
      `<g class="${satClass}"><circle cx="${num(sx)}" cy="${num(sy)}" r="${num(sat.radius * 2.2)}" fill="${satColor}" fill-opacity="0.18"/><circle cx="${num(sx)}" cy="${num(sy)}" r="${num(sat.radius)}" fill="${satColor}" fill-opacity="0.9"/></g>`,
    );
  }

  const localXform =
    Math.abs(layer.rotation) > 0.001 || Math.abs(layer.scale - 1) > 0.001
      ? ` transform="translate(${num(cx)} ${num(cy)}) rotate(${num(layer.rotation)}) scale(${num(layer.scale, 3)}) translate(${num(-cx)} ${num(-cy)})"`
      : "";

  const inner = `<svg x="0" y="0" width="100%" height="100%" viewBox="0 0 1000 1000" preserveAspectRatio="xMidYMid meet"><g${localXform}>${bodyParts.join("")}</g></svg>`;

  return {
    defs: "",
    css: cssParts.join("\n"),
    body: wrapLayer(layer, cls, inner),
  };
}

function renderCelestialBody(
  layer: CelestialBodyLayer,
  mode: ThemeMode,
  cls: string,
  pfx: string,
): RenderedSvgParts {
  const primaryColor = safeColor(
    layer.colors[0],
    mode === "dark" ? "#93c5fd" : "#f59e0b",
  );
  const secondaryColor = safeColor(
    layer.colors[1],
    mode === "dark" ? "#1e293b" : "#fef3c7",
  );
  const atmoColor = safeColor(layer.atmosphereColor, primaryColor);
  const ringColor = safeColor(layer.ringColor, primaryColor);
  const cx = layer.x * 10;
  const cy = layer.y * 10;
  const r = clamp(layer.radius, 8, 600);
  const spread = clamp(layer.atmosphereSpread ?? r * 0.55, 0, 300);
  const shadowAngle = layer.shadowAngleDeg ?? 35;
  const ringTilt = layer.ringTiltDeg ?? -20;

  const defsParts: string[] = [];
  const cssParts: string[] = [];
  const bodyParts: string[] = [];

  const haloId = `${pfx}-halo`;
  const haloBlurId = `${pfx}-hblur`;
  const bodyGradId = `${pfx}-body`;
  const shadowGradId = `${pfx}-shadow`;
  const clipId = `${pfx}-clip`;
  const surfaceTexId = `${pfx}-stex`;

  defsParts.push(
    `<filter id="${haloBlurId}" x="-65%" y="-65%" width="230%" height="230%" color-interpolation-filters="sRGB"><feGaussianBlur stdDeviation="12"/></filter>`,
    `<clipPath id="${clipId}"><circle cx="${num(cx)}" cy="${num(cy)}" r="${num(r)}"/></clipPath>`,
    `<filter id="${surfaceTexId}" x="-10%" y="-10%" width="120%" height="120%" color-interpolation-filters="sRGB"><feTurbulence type="fractalNoise" baseFrequency="${layer.kind === "moon" ? "0.055 0.055" : "0.015 0.06"}" numOctaves="3" seed="29" result="n"/><feColorMatrix in="n" type="matrix" values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 0.14 0"/></filter>`,
    `<radialGradient id="${haloId}" cx="50%" cy="50%" r="50%"><stop offset="42%" stop-color="${atmoColor}" stop-opacity="0.34"/><stop offset="74%" stop-color="${atmoColor}" stop-opacity="0.11"/><stop offset="100%" stop-color="${atmoColor}" stop-opacity="0"/></radialGradient>`,
  );

  const litOffsetX = 50 - Math.cos((shadowAngle * Math.PI) / 180) * 24;
  const litOffsetY = 50 - Math.sin((shadowAngle * Math.PI) / 180) * 24;

  if (layer.kind === "horizonGlow") {
    defsParts.push(
      `<radialGradient id="${bodyGradId}" cx="50%" cy="50%" r="50%"><stop offset="0%" stop-color="${primaryColor}" stop-opacity="0.52"/><stop offset="55%" stop-color="${atmoColor}" stop-opacity="0.2"/><stop offset="100%" stop-color="${atmoColor}" stop-opacity="0"/></radialGradient>`,
    );
    bodyParts.push(
      `<ellipse filter="url(#${haloBlurId})" cx="${num(cx)}" cy="${num(cy)}" rx="${num(r * 2.4)}" ry="${num(r * 1.1)}" fill="url(#${bodyGradId})"/>`,
    );
  } else {
    if (spread > 0) {
      bodyParts.push(
        `<circle filter="url(#${haloBlurId})" cx="${num(cx)}" cy="${num(cy)}" r="${num(r + spread)}" fill="url(#${haloId})"/>`,
      );
    }

    // Back ring half (multi-band Cassini division)
    if (layer.hasRing) {
      const rx1 = r * 2.24;
      const ry1 = r * 0.5;
      const rx2 = r * 1.88;
      const ry2 = r * 0.42;
      bodyParts.push(
        `<path d="M ${num(cx - rx1)} ${num(cy)} A ${num(rx1)} ${num(ry1)} 0 0 1 ${num(cx + rx1)} ${num(cy)}" fill="none" stroke="${ringColor}" stroke-width="${num(Math.max(1.8, r * 0.065))}" stroke-opacity="0.22" transform="rotate(${num(ringTilt)} ${num(cx)} ${num(cy)})"/>`,
        `<path d="M ${num(cx - rx2)} ${num(cy)} A ${num(rx2)} ${num(ry2)} 0 0 1 ${num(cx + rx2)} ${num(cy)}" fill="none" stroke="${ringColor}" stroke-width="${num(Math.max(2.6, r * 0.09))}" stroke-opacity="0.34" transform="rotate(${num(ringTilt)} ${num(cx)} ${num(cy)})"/>`,
      );
    }

    if (layer.kind === "eclipse") {
      const flareGradId = `${pfx}-eflare`;
      defsParts.push(
        `<radialGradient id="${bodyGradId}" cx="50%" cy="50%" r="50%"><stop offset="70%" stop-color="#05070e" stop-opacity="1"/><stop offset="96%" stop-color="#0b1020" stop-opacity="0.98"/><stop offset="100%" stop-color="${atmoColor}" stop-opacity="0.85"/></radialGradient>`,
        `<radialGradient id="${flareGradId}" cx="50%" cy="50%" r="50%"><stop offset="0%" stop-color="#ffffff" stop-opacity="0.98"/><stop offset="16%" stop-color="#fff8e0" stop-opacity="0.86"/><stop offset="38%" stop-color="${primaryColor}" stop-opacity="0.52"/><stop offset="70%" stop-color="${atmoColor}" stop-opacity="0.16"/><stop offset="100%" stop-color="${atmoColor}" stop-opacity="0"/></radialGradient>`,
      );
      bodyParts.push(
        `<circle filter="url(#${haloBlurId})" cx="${num(cx)}" cy="${num(cy)}" r="${num(r * 1.14)}" fill="none" stroke="${atmoColor}" stroke-width="${num(Math.max(4, r * 0.1))}" stroke-opacity="0.58"/>`,
        `<circle cx="${num(cx)}" cy="${num(cy)}" r="${num(r * 1.04)}" fill="none" stroke="#ffffff" stroke-width="${num(Math.max(1.4, r * 0.03))}" stroke-opacity="0.52"/>`,
        `<circle cx="${num(cx)}" cy="${num(cy)}" r="${num(r)}" fill="url(#${bodyGradId})"/>`,
      );
      const flareX = cx + Math.cos((shadowAngle * Math.PI) / 180) * r;
      const flareY = cy + Math.sin((shadowAngle * Math.PI) / 180) * r;
      const spikeLen = r * 0.42;
      bodyParts.push(
        `<circle cx="${num(flareX)}" cy="${num(flareY)}" r="${num(r * 0.68)}" fill="url(#${flareGradId})"/>`,
        `<path d="M ${num(flareX - spikeLen)} ${num(flareY)} L ${num(flareX + spikeLen)} ${num(flareY)} M ${num(flareX)} ${num(flareY - spikeLen)} L ${num(flareX)} ${num(flareY + spikeLen)}" stroke="#fff8e4" stroke-width="${num(Math.max(0.8, r * 0.018))}" stroke-opacity="0.52" stroke-linecap="round"/>`,
        `<circle cx="${num(flareX)}" cy="${num(flareY)}" r="${num(r * 0.095)}" fill="#ffffff" fill-opacity="0.96"/>`,
      );
    } else if (layer.kind === "sun") {
      defsParts.push(
        `<radialGradient id="${bodyGradId}" cx="45%" cy="45%" r="55%"><stop offset="0%" stop-color="#ffffff" stop-opacity="0.95"/><stop offset="35%" stop-color="${primaryColor}" stop-opacity="0.92"/><stop offset="85%" stop-color="${atmoColor}" stop-opacity="0.72"/><stop offset="100%" stop-color="${atmoColor}" stop-opacity="0"/></radialGradient>`,
      );
      bodyParts.push(
        `<circle cx="${num(cx)}" cy="${num(cy)}" r="${num(r)}" fill="url(#${bodyGradId})"/>`,
      );
    } else {
      // planet or moon with procedural regolith/cloud surface texture & Fresnel rim
      defsParts.push(
        `<radialGradient id="${bodyGradId}" cx="${num(litOffsetX)}%" cy="${num(litOffsetY)}%" r="72%"><stop offset="0%" stop-color="#ffffff" stop-opacity="0.22"/><stop offset="18%" stop-color="${primaryColor}" stop-opacity="0.95"/><stop offset="72%" stop-color="${secondaryColor}" stop-opacity="0.95"/><stop offset="100%" stop-color="#05070e" stop-opacity="0.98"/></radialGradient>`,
        `<linearGradient id="${shadowGradId}" x1="0%" y1="0%" x2="100%" y2="0%" gradientTransform="rotate(${num(shadowAngle)})"><stop offset="0%" stop-color="#000000" stop-opacity="0"/><stop offset="52%" stop-color="#000000" stop-opacity="0.14"/><stop offset="100%" stop-color="#000000" stop-opacity="0.7"/></linearGradient>`,
      );
      bodyParts.push(
        `<circle cx="${num(cx)}" cy="${num(cy)}" r="${num(r)}" fill="url(#${bodyGradId})"/>`,
        `<g clip-path="url(#${clipId})"><rect x="${num(cx - r)}" y="${num(cy - r)}" width="${num(r * 2)}" height="${num(r * 2)}" filter="url(#${surfaceTexId})"/></g>`,
      );

      if (layer.kind === "moon") {
        bodyParts.push(
          `<g clip-path="url(#${clipId})" opacity="0.24">` +
            `<circle cx="${num(cx - r * 0.24)}" cy="${num(cy - r * 0.18)}" r="${num(r * 0.24)}" fill="${secondaryColor}"/>` +
            `<circle cx="${num(cx + r * 0.24)}" cy="${num(cy + r * 0.16)}" r="${num(r * 0.18)}" fill="${secondaryColor}"/>` +
            `<circle cx="${num(cx - r * 0.06)}" cy="${num(cy + r * 0.34)}" r="${num(r * 0.14)}" fill="${secondaryColor}"/>` +
          `</g>`,
        );
      }

      bodyParts.push(
        `<circle cx="${num(cx)}" cy="${num(cy)}" r="${num(r)}" fill="url(#${shadowGradId})"/>`,
        `<circle cx="${num(cx)}" cy="${num(cy)}" r="${num(r)}" fill="none" stroke="${atmoColor}" stroke-width="1.35" stroke-opacity="0.48"/>`,
      );
    }

    // Front ring half (multi-band Cassini division)
    if (layer.hasRing) {
      const rx1 = r * 2.24;
      const ry1 = r * 0.5;
      const rx2 = r * 1.88;
      const ry2 = r * 0.42;
      bodyParts.push(
        `<path d="M ${num(cx - rx1)} ${num(cy)} A ${num(rx1)} ${num(ry1)} 0 0 0 ${num(cx + rx1)} ${num(cy)}" fill="none" stroke="${ringColor}" stroke-width="${num(Math.max(1.8, r * 0.065))}" stroke-opacity="0.34" transform="rotate(${num(ringTilt)} ${num(cx)} ${num(cy)})"/>`,
        `<path d="M ${num(cx - rx2)} ${num(cy)} A ${num(rx2)} ${num(ry2)} 0 0 0 ${num(cx + rx2)} ${num(cy)}" fill="none" stroke="${ringColor}" stroke-width="${num(Math.max(2.6, r * 0.095))}" stroke-opacity="0.58" transform="rotate(${num(ringTilt)} ${num(cx)} ${num(cy)})"/>`,
      );
    }
  }

  const floatAmp = clamp(layer.floatAmplitude ?? 0, 0, 100);
  const floatCls = `${cls}-float`;
  if (floatAmp > 0 && layer.speed > 0) {
    const dur = scaledDur(layer.floatDurationSec ?? 18, layer.speed);
    cssParts.push(
      `@keyframes ${floatCls}-kf { 0%, 100% { transform: translateY(0px); } 50% { transform: translateY(${num(-floatAmp)}px); } }`,
      `.${floatCls} { animation: ${floatCls}-kf ${num(dur)}s ease-in-out infinite; }`,
    );
  }

  const localXform =
    Math.abs(layer.rotation) > 0.001 || Math.abs(layer.scale - 1) > 0.001
      ? ` transform="translate(${num(cx)} ${num(cy)}) rotate(${num(layer.rotation)}) scale(${num(layer.scale, 3)}) translate(${num(-cx)} ${num(-cy)})"`
      : "";

  const inner = `<svg x="0" y="0" width="100%" height="100%" viewBox="0 0 1000 1000" preserveAspectRatio="xMidYMid meet"><g${localXform}><g class="${floatCls}">${bodyParts.join("")}</g></g></svg>`;

  return {
    defs: defsParts.join("\n"),
    css: cssParts.join("\n"),
    body: wrapLayer(layer, cls, inner),
  };
}

function buildSilhouettePath(
  kind: "ridge" | "peaks" | "trees" | "buildings" | "hills",
  yBase: number,
  height: number,
  seed: number,
  density: number,
): string {
  const rand = mulberry32(seed);
  const steps = Math.max(4, Math.min(80, Math.round(density)));
  const dx = 1040 / steps;

  if (kind === "buildings") {
    const parts: string[] = [`M -20 1020`, `L -20 ${num(yBase)}`];
    let x = -20;
    for (let i = 0; i < steps; i += 1) {
      const w = dx * (0.65 + rand() * 0.7);
      const h = height * (0.25 + rand() * 0.75);
      const topY = yBase - h;
      parts.push(`L ${num(x)} ${num(topY)}`);
      if (rand() > 0.72 && w > 18) {
        const notchW = w * 0.35;
        parts.push(
          `L ${num(x + notchW)} ${num(topY)}`,
          `L ${num(x + notchW)} ${num(topY - h * 0.14)}`,
          `L ${num(x + w - notchW)} ${num(topY - h * 0.14)}`,
          `L ${num(x + w - notchW)} ${num(topY)}`,
        );
      }
      parts.push(`L ${num(x + w)} ${num(topY)}`, `L ${num(x + w)} ${num(yBase)}`);
      x += w + dx * 0.08 * rand();
      if (x > 1030) break;
    }
    parts.push(`L 1030 ${num(yBase)}`, `L 1030 1020`, "Z");
    return parts.join(" ");
  }

  if (kind === "trees") {
    const parts: string[] = [`M -20 1020`, `L -20 ${num(yBase)}`];
    for (let i = 0; i <= steps; i += 1) {
      const xCenter = -10 + i * dx + (rand() - 0.5) * dx * 0.35;
      const treeH = height * (0.45 + rand() * 0.65);
      const halfW = dx * (0.48 + rand() * 0.35);
      const tipY = yBase - treeH;
      const midY = yBase - treeH * 0.48;
      parts.push(
        `L ${num(xCenter - halfW)} ${num(yBase)}`,
        `L ${num(xCenter - halfW * 0.55)} ${num(midY)}`,
        `L ${num(xCenter - halfW * 0.75)} ${num(midY + treeH * 0.1)}`,
        `L ${num(xCenter)} ${num(tipY)}`,
        `L ${num(xCenter + halfW * 0.75)} ${num(midY + treeH * 0.1)}`,
        `L ${num(xCenter + halfW * 0.55)} ${num(midY)}`,
        `L ${num(xCenter + halfW)} ${num(yBase)}`,
      );
    }
    parts.push(`L 1030 ${num(yBase)}`, `L 1030 1020`, "Z");
    return parts.join(" ");
  }

  if (kind === "peaks") {
    // Multi-octave organic alpine ridgeline with asymmetric crests & cols (never sawtooth triangles)
    const samples = Math.max(18, steps * 3);
    const stepX = 1040 / samples;
    const p1 = rand() * Math.PI * 2;
    const p2 = rand() * Math.PI * 2;
    const p3 = rand() * Math.PI * 2;
    const parts: string[] = [`M -20 1020`];
    for (let i = 0; i <= samples; i += 1) {
      const t = i / samples;
      const x = -20 + i * stepX;
      const primary = Math.pow(Math.max(0, Math.sin(t * Math.PI * (steps * 0.34) + p1) * 0.5 + 0.5), 1.35);
      const secondary = (Math.sin(t * Math.PI * (steps * 0.78) + p2) * 0.5 + 0.5) * 0.42;
      const crag = (Math.sin(t * Math.PI * (steps * 1.9) + p3) * 0.5 + 0.5) * 0.16;
      const jitter = (rand() - 0.5) * 0.08;
      const elev = clamp(primary * 0.68 + secondary + crag + jitter, 0.12, 1.05);
      parts.push(`L ${num(x)} ${num(yBase - height * elev)}`);
    }
    parts.push(`L 1030 1020`, "Z");
    return parts.join(" ");
  }

  // ridge or hills -> smooth cubic Bezier terrain
  const pts: Array<{ x: number; y: number }> = [];
  for (let i = 0; i <= steps; i += 1) {
    const x = -20 + i * dx;
    const wave =
      kind === "hills"
        ? 0.45 + 0.35 * Math.sin(i * 0.85 + seed) + rand() * 0.2
        : 0.3 + 0.45 * Math.sin(i * 1.15 + seed * 0.7) + rand() * 0.35;
    pts.push({ x, y: yBase - height * clamp(wave, 0.08, 1.05) });
  }

  const parts: string[] = [`M -20 1020`, `L ${num(pts[0].x)} ${num(pts[0].y)}`];
  for (let i = 0; i < pts.length - 1; i += 1) {
    const p0 = pts[i];
    const p1 = pts[i + 1];
    const midX = (p0.x + p1.x) / 2;
    parts.push(
      `C ${num(midX)} ${num(p0.y)} ${num(midX)} ${num(p1.y)} ${num(p1.x)} ${num(p1.y)}`,
    );
  }
  parts.push(`L 1030 1020`, "Z");
  return parts.join(" ");
}

function renderScenicLandscape(
  layer: ScenicLandscapeLayer,
  mode: ThemeMode,
  cls: string,
  pfx: string,
): RenderedSvgParts {
  const horizonY = clamp(layer.horizonY, 0, 100) * 10;
  const horizonGlowColor = safeColor(
    layer.colors[0],
    mode === "dark" ? "#3b82f6" : "#fbbf24",
  );
  const defsParts: string[] = [];
  const cssParts: string[] = [];
  const bodyParts: string[] = [];

  // Subtle horizon atmospheric band shaped by sceneKind
  const hGradId = `${pfx}-hglow`;
  const horizonBandH =
    layer.sceneKind === "cityscape"
      ? 280
      : layer.sceneKind === "coastal"
        ? 260
        : 220;
  const horizonGlowOp =
    layer.sceneKind === "cityscape"
      ? 0.22
      : layer.sceneKind === "coastal"
        ? 0.19
        : 0.16;
  defsParts.push(
    `<linearGradient id="${hGradId}" x1="0%" y1="0%" x2="0%" y2="100%"><stop offset="0%" stop-color="${horizonGlowColor}" stop-opacity="0"/><stop offset="50%" stop-color="${horizonGlowColor}" stop-opacity="${num(horizonGlowOp, 3)}"/><stop offset="100%" stop-color="${horizonGlowColor}" stop-opacity="0"/></linearGradient>`,
  );
  bodyParts.push(
    `<rect x="0" y="${num(Math.max(0, horizonY - horizonBandH * 0.58))}" width="1000" height="${num(horizonBandH)}" fill="url(#${hGradId})"/>`,
  );

  // Drifting clouds / atmospheric mist with soft Gaussian feathering
  if (layer.clouds && layer.clouds.length > 0) {
    const mistBlurId = `${pfx}-mblur`;
    defsParts.push(
      `<filter id="${mistBlurId}" x="-20%" y="-40%" width="140%" height="180%"><feGaussianBlur stdDeviation="11"/></filter>`,
    );
    const cloudEls: string[] = [];
    for (let i = 0; i < layer.clouds.length; i += 1) {
      const c = layer.clouds[i];
      const cx = c.x * 10;
      const cy = c.y * 10;
      const cw = c.width * 10;
      const ch = c.height * 10;
      const cloudColor = safeColor(c.color, horizonGlowColor);
      const cClass = `${cls}-cld${i}`;

      if (layer.speed > 0 && c.driftDurationSec > 0) {
        const dur = scaledDur(c.driftDurationSec, layer.speed);
        cssParts.push(
          `@keyframes ${cClass}-kf { 0%, 100% { transform: translateX(0px); } 50% { transform: translateX(${num(cw * 0.24)}px); } }`,
          `.${cClass} { animation: ${cClass}-kf ${num(dur)}s ease-in-out infinite; }`,
        );
      }

      const d = `M ${num(cx)} ${num(cy + ch * 0.8)} C ${num(cx + cw * 0.16)} ${num(cy + ch * 0.12)} ${num(cx + cw * 0.38)} ${num(cy - ch * 0.12)} ${num(cx + cw * 0.54)} ${num(cy + ch * 0.2)} C ${num(cx + cw * 0.72)} ${num(cy - ch * 0.04)} ${num(cx + cw * 0.88)} ${num(cy + ch * 0.26)} ${num(cx + cw)} ${num(cy + ch * 0.82)} C ${num(cx + cw * 0.72)} ${num(cy + ch * 1.08)} ${num(cx + cw * 0.28)} ${num(cy + ch * 1.06)} ${num(cx)} ${num(cy + ch * 0.8)} Z`;
      cloudEls.push(
        `<path class="${cClass}" d="${d}" fill="${cloudColor}" fill-opacity="${num(clamp(c.opacity, 0, 1), 3)}"/>`,
      );
    }
    bodyParts.push(`<g filter="url(#${mistBlurId})">${cloudEls.join("")}</g>`);
  }

  // Layered silhouettes (back to front) with aerial-perspective depth gradients
  for (let i = 0; i < layer.silhouettes.length; i += 1) {
    const s = layer.silhouettes[i];
    const yBase = clamp((layer.horizonY + s.yOffset) * 10, 40, 1000);
    const height = clamp(s.height * 10, 10, 900);
    const density = s.density ?? (s.kind === "trees" ? 26 : s.kind === "buildings" ? 16 : 9);
    const d = buildSilhouettePath(s.kind, yBase, height, s.seed, density);
    const fill = safeColor(s.color, "#111827");
    const sClass = `${cls}-sil${i}`;
    const silGradId = `${pfx}-sg${i}`;
    const depthFrac = layer.silhouettes.length > 1 ? i / (layer.silhouettes.length - 1) : 1;
    const hazeTopOp = clamp(0.18 * (1 - depthFrac * 0.65), 0.04, 0.2);

    defsParts.push(
      `<linearGradient id="${silGradId}" x1="0%" y1="0%" x2="0%" y2="100%"><stop offset="0%" stop-color="${fill}" stop-opacity="${num(clamp(s.opacity, 0, 1), 3)}"/><stop offset="100%" stop-color="#05080f" stop-opacity="${num(clamp(s.opacity + 0.08, 0, 1), 3)}"/></linearGradient>`,
    );

    if (layer.speed > 0 && s.driftSpeed && s.driftSpeed > 0) {
      const dur = scaledDur(28 / s.driftSpeed, layer.speed);
      cssParts.push(
        `@keyframes ${sClass}-kf { 0%, 100% { transform: translateX(0px); } 50% { transform: translateX(10px); } }`,
        `.${sClass} { animation: ${sClass}-kf ${num(dur)}s ease-in-out infinite; }`,
      );
    }

    const rimStroke =
      s.kind === "ridge" || s.kind === "peaks" || s.kind === "hills"
        ? ` stroke="${horizonGlowColor}" stroke-width="1.1" stroke-opacity="${num(hazeTopOp, 3)}"`
        : "";
    bodyParts.push(
      `<path class="${sClass}" d="${d}" fill="url(#${silGradId})"${rimStroke}/>`,
    );
  }

  // Reflective water plane + soft optical moonlight/horizon shimmer column
  if (layer.water && layer.water.enabled) {
    const wy = clamp(layer.water.y * 10, 0, 990);
    const waterH = 1000 - wy;
    const wColor = safeColor(layer.water.color, "#0f172a");
    const wGradId = `${pfx}-water`;
    const wBlurId = `${pfx}-wblur`;
    const reflOp = clamp(layer.water.reflectionOpacity, 0, 1);

    defsParts.push(
      `<filter id="${wBlurId}" x="-10%" y="-20%" width="120%" height="140%"><feGaussianBlur stdDeviation="2.4"/></filter>`,
      `<linearGradient id="${wGradId}" x1="0%" y1="0%" x2="0%" y2="100%"><stop offset="0%" stop-color="${horizonGlowColor}" stop-opacity="${num(reflOp * 0.34, 3)}"/><stop offset="22%" stop-color="${wColor}" stop-opacity="${num(clamp(reflOp + 0.38, 0, 0.96), 3)}"/><stop offset="100%" stop-color="#04070d" stop-opacity="0.98"/></linearGradient>`,
    );

    bodyParts.push(
      `<rect x="0" y="${num(wy)}" width="1000" height="${num(waterH)}" fill="url(#${wGradId})"/>`,
    );

    const rippleCount = clamp(layer.water.rippleCount ?? 12, 0, 40);
    const rand = mulberry32(Math.round(wy * 19 + rippleCount * 7));
    const shimmerCls = `${cls}-shimmer`;
    if (layer.speed > 0 && layer.water.shimmerSpeed > 0) {
      const dur = scaledDur(9 / layer.water.shimmerSpeed, layer.speed);
      cssParts.push(
        `@keyframes ${shimmerCls}-kf { 0%, 100% { opacity: 0.32; transform: translateX(-5px); } 50% { opacity: 0.78; transform: translateX(7px); } }`,
        `.${shimmerCls} { animation: ${shimmerCls}-kf ${num(dur)}s ease-in-out infinite; }`,
      );
    }

    const shimmerEls: string[] = [];
    for (let i = 0; i < rippleCount; i += 1) {
      const frac = (i + 0.5) / Math.max(1, rippleCount);
      const ry = wy + frac * waterH * 0.88;
      // Concentrate realistic reflection shimmer gently toward center-right light column while keeping natural scatter
      const spread = 120 + frac * 220;
      const rw = (36 + (1 - frac * 0.45) * 95) * (0.7 + rand() * 0.6);
      const centerX = 680 + (rand() - 0.5) * spread * 2;
      const rx = clamp(centerX - rw / 2, 40, 960 - rw);
      const rOp = reflOp * (0.2 + (1 - frac * 0.55) * 0.42) * (0.65 + rand() * 0.35);
      shimmerEls.push(
        `<line class="${shimmerCls}" x1="${num(rx)}" y1="${num(ry)}" x2="${num(rx + rw)}" y2="${num(ry)}" stroke="${horizonGlowColor}" stroke-width="${num(1.1 + (1 - frac) * 1.4)}" stroke-linecap="round" stroke-opacity="${num(rOp, 3)}"/>`,
      );
    }
    bodyParts.push(`<g filter="url(#${wBlurId})">${shimmerEls.join("")}</g>`);
  }

  // Distant cabin/city lights
  if (layer.lights && layer.lights.length > 0) {
    for (let i = 0; i < layer.lights.length; i += 1) {
      const l = layer.lights[i];
      const lx = l.x * 10;
      const ly = l.y * 10;
      const lColor = safeColor(l.color, "#fbbf24");
      const lClass = `${cls}-lgt${i}`;

      if (l.flicker && layer.speed > 0) {
        const dur = scaledDur(4.2 + (i % 4) * 1.3, layer.speed);
        cssParts.push(
          `@keyframes ${lClass}-kf { 0%, 100% { opacity: 0.88; } 50% { opacity: 0.35; } }`,
          `.${lClass} { animation: ${lClass}-kf ${num(dur)}s ease-in-out -${num((i * 1.1) % dur)}s infinite; }`,
        );
      }

      bodyParts.push(
        `<g class="${lClass}"><circle cx="${num(lx)}" cy="${num(ly)}" r="${num(l.size * 2.4)}" fill="${lColor}" fill-opacity="0.22"/><circle cx="${num(lx)}" cy="${num(ly)}" r="${num(l.size)}" fill="${lColor}" fill-opacity="0.92"/></g>`,
      );
    }
  }

  const xform = buildViewBoxTransform(layer, 1000, 1000);
  const inner = `<svg x="0" y="0" width="100%" height="100%" viewBox="0 0 1000 1000" preserveAspectRatio="none" data-scene-kind="${escAttr(layer.sceneKind)}"><g${xform}>${bodyParts.join("")}</g></svg>`;

  return {
    defs: defsParts.join("\n"),
    css: cssParts.join("\n"),
    body: wrapLayer(layer, cls, inner),
  };
}

function renderPixelBlock(
  block: PixelBlock,
  step: number,
  color: string,
  highlightColor: string,
): string {
  const x = Math.round(block.x);
  const y = Math.round(block.y);
  const w = Math.max(1, Math.round(block.width));
  const h = Math.max(1, Math.round(block.height));
  const u = Math.max(1, Math.min(Math.max(1, Math.floor(h / 2)), Math.round(step)));

  if (block.kind === "mountain") {
    const rows: string[] = [];
    const tiers = Math.max(2, Math.floor(h / u));
    for (let t = 0; t < tiers; t += 1) {
      const frac = (t + 1) / tiers;
      const rw = Math.max(u, Math.round(w * frac));
      const rx = x + Math.floor((w - rw) / 2);
      const ry = y + t * u;
      rows.push(`<rect x="${rx}" y="${ry}" width="${rw}" height="${u}" fill="${color}"/>`);
    }
    return rows.join("");
  }

  if (block.kind === "tree") {
    const canopyH = Math.max(u, h - u);
    const trunkW = Math.max(1, Math.floor(w / 3));
    const trunkX = x + Math.floor((w - trunkW) / 2);
    const tiers = Math.max(2, Math.floor(canopyH / u));
    const parts: string[] = [];
    for (let t = 0; t < tiers; t += 1) {
      const frac = (t + 1) / tiers;
      const rw = Math.max(1, Math.round(w * frac));
      const rx = x + Math.floor((w - rw) / 2);
      parts.push(`<rect x="${rx}" y="${y + t * u}" width="${rw}" height="${u}" fill="${color}"/>`);
    }
    parts.push(`<rect x="${trunkX}" y="${y + canopyH}" width="${trunkW}" height="${u}" fill="${color}"/>`);
    return parts.join("");
  }

  if (block.kind === "cloud") {
    const topW = Math.max(1, Math.round(w * 0.6));
    const topX = x + Math.floor((w - topW) / 2);
    const baseH = Math.max(1, Math.ceil(h * 0.6));
    const topH = Math.max(1, h - baseH);
    return (
      `<rect x="${topX}" y="${y}" width="${topW}" height="${topH}" fill="${color}"/>` +
      `<rect x="${x}" y="${y + topH}" width="${w}" height="${baseH}" fill="${color}"/>`
    );
  }

  if (block.kind === "moon") {
    if (w >= 3 && h >= 3) {
      return (
        `<rect x="${x + 1}" y="${y}" width="${w - 2}" height="${h}" fill="${color}"/>` +
        `<rect x="${x}" y="${y + 1}" width="${w}" height="${h - 2}" fill="${color}"/>`
      );
    }
    return `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${color}"/>`;
  }

  if (block.kind === "building") {
    const spireW = w >= 4 ? Math.max(1, Math.floor(w / 3)) : 0;
    const spire =
      spireW > 0
        ? `<rect x="${x + Math.floor((w - spireW) / 2)}" y="${Math.max(0, y - 1)}" width="${spireW}" height="1" fill="${color}"/>`
        : "";
    const antenna =
      w >= 7 && y >= 3
        ? `<rect x="${x + Math.floor(w / 2)}" y="${y - 3}" width="1" height="2" fill="${color}" fill-opacity="0.82"/>`
        : "";
    const shadeW = Math.max(1, Math.floor(w * 0.28));
    const sideShade = `<rect x="${x + w - shadeW}" y="${y}" width="${shadeW}" height="${h}" fill="#000000" fill-opacity="0.22"/>`;
    const roofHighlight = `<rect x="${x}" y="${y}" width="${w}" height="1" fill="${highlightColor}" fill-opacity="0.1"/>`;
    return `${antenna}${spire}<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${color}"/>${sideShade}${roofHighlight}`;
  }

  if (block.kind === "water") {
    const bands: string[] = [];
    for (let row = 0; row < h; row += 1) {
      const op = row % 2 === 0 ? 0.92 : 0.72;
      bands.push(
        `<rect x="${x}" y="${y + row}" width="${w}" height="1" fill="${color}" fill-opacity="${num(op, 2)}"/>`,
      );
      if (row % 2 === 0 && w >= 8) {
        const glintW = Math.max(2, Math.floor(w * 0.12));
        const glintX = x + Math.floor((w - glintW) * (0.25 + (row * 0.17) % 0.5));
        bands.push(
          `<rect x="${glintX}" y="${y + row}" width="${glintW}" height="1" fill="${highlightColor}" fill-opacity="0.22"/>`,
        );
      }
    }
    return bands.join("");
  }

  return `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${color}"/>`;
}

function renderPixelArtScene(
  layer: PixelArtSceneLayer,
  _mode: ThemeMode,
  cls: string,
  _pfx: string,
): RenderedSvgParts {
  const gw = Math.max(8, Math.round(layer.gridWidth));
  const gh = Math.max(8, Math.round(layer.gridHeight));
  const step = clamp(Math.round(layer.pixelSize ?? 1), 1, 8);
  const fallbackColor = safeColor(layer.palette[0] ?? layer.colors[0], "#1e1b38");
  const highlightColor = safeColor(
    layer.palette[layer.palette.length - 1] ?? layer.colors[layer.colors.length - 1],
    "#fef08a",
  );

  const cssParts: string[] = [];
  const bodyParts: string[] = [];

  if (layer.skyGradient && layer.skyGradient.length > 0) {
    const bandCount = layer.skyGradient.length;
    const bandH = Math.ceil(gh / bandCount);
    for (let i = 0; i < bandCount; i += 1) {
      const c = safeColor(layer.skyGradient[i], fallbackColor);
      bodyParts.push(
        `<rect x="0" y="${i * bandH}" width="${gw}" height="${bandH}" fill="${c}"/>`,
      );
    }
  }

  for (let i = 0; i < layer.blocks.length; i += 1) {
    const block = layer.blocks[i];
    const color = safeColor(block.color, fallbackColor);
    const bClass = `${cls}-px${i}`;
    const shouldBlink =
      layer.speed > 0 &&
      (block.blink || (block.kind === "star" && Boolean(layer.twinkleStars)));
    const shouldDrift =
      layer.speed > 0 && typeof block.driftX === "number" && Math.abs(block.driftX) > 0;

    if (shouldBlink && shouldDrift) {
      const dur = scaledDur(10 + (i % 5) * 2, layer.speed);
      const dx = Math.round(block.driftX ?? 0);
      cssParts.push(
        `@keyframes ${bClass}-kf { 0%, 100% { opacity: 1; transform: translateX(0px); } 50% { opacity: 0.35; transform: translateX(${dx}px); } }`,
        `.${bClass} { animation: ${bClass}-kf ${num(dur)}s steps(4, end) -${num((i * 1.3) % dur)}s infinite; }`,
      );
    } else if (shouldBlink) {
      const dur = scaledDur(3.6 + (i % 4) * 1.4, layer.speed);
      cssParts.push(
        `@keyframes ${bClass}-kf { 0%, 100% { opacity: 1; } 50% { opacity: 0.25; } }`,
        `.${bClass} { animation: ${bClass}-kf ${num(dur)}s steps(2, end) -${num((i * 0.9) % dur)}s infinite; }`,
      );
    } else if (shouldDrift) {
      const dur = scaledDur(18 + (i % 4) * 5, layer.speed);
      const dx = Math.round(block.driftX ?? 0);
      cssParts.push(
        `@keyframes ${bClass}-kf { 0%, 100% { transform: translateX(0px); } 50% { transform: translateX(${dx}px); } }`,
        `.${bClass} { animation: ${bClass}-kf ${num(dur)}s steps(${Math.max(2, Math.abs(dx))}, end) infinite; }`,
      );
    }

    const shapes = renderPixelBlock(block, step, color, highlightColor);
    bodyParts.push(
      `<g class="${bClass}" data-pixel-kind="${escAttr(block.kind)}">${shapes}</g>`,
    );
  }

  const xform = buildViewBoxTransform(layer, gw, gh);
  const pixelHint =
    typeof layer.pixelSize === "number" ? ` data-pixel-size="${num(layer.pixelSize)}"` : "";
  const inner = `<svg x="0" y="0" width="100%" height="100%" viewBox="0 0 ${gw} ${gh}" preserveAspectRatio="xMidYMax slice" shape-rendering="crispEdges"${pixelHint}><g${xform}>${bodyParts.join("")}</g></svg>`;

  return {
    defs: "",
    css: cssParts.join("\n"),
    body: wrapLayer(layer, cls, inner),
  };
}

function buildSilkRibbonPath(
  yStart: number,
  yEnd: number,
  amplitude: number,
  frequency: number,
  phaseOffset: number,
): string {
  const segments = Math.max(4, Math.min(20, Math.round(frequency * 4)));
  const xStart = -40;
  const xEnd = 1040;
  const span = xEnd - xStart;
  const ampPx = amplitude * 10;

  const pointAt = (t: number): { x: number; y: number } => {
    const x = xStart + span * t;
    const baseY = (yStart + (yEnd - yStart) * t) * 10;
    const y = baseY + Math.sin(t * Math.PI * 2 * frequency + phaseOffset) * ampPx;
    return { x, y };
  };

  const p0 = pointAt(0);
  const parts: string[] = [`M ${num(p0.x)} ${num(p0.y)}`];
  for (let i = 0; i < segments; i += 1) {
    const t0 = i / segments;
    const t1 = (i + 1) / segments;
    const a = pointAt(t0);
    const b = pointAt(t1);
    const midX = (a.x + b.x) / 2;
    parts.push(
      `C ${num(midX)} ${num(a.y)} ${num(midX)} ${num(b.y)} ${num(b.x)} ${num(b.y)}`,
    );
  }
  return parts.join(" ");
}

function renderSilkRibbons(
  layer: SilkRibbonsLayer,
  mode: ThemeMode,
  cls: string,
  pfx: string,
): RenderedSvgParts {
  const fallbackColor = safeColor(
    layer.colors[0],
    mode === "dark" ? "#38bdf8" : "#60a5fa",
  );
  const photonColor = safeColor(
    layer.photonColor ?? layer.colors[1],
    mode === "dark" ? "#e0f2fe" : "#3b82f6",
  );

  const defsParts: string[] = [];
  const cssParts: string[] = [];
  const bodyParts: string[] = [];

  const regionMask = renderRegionMask(`${pfx}-rm`, layer.region);
  if (regionMask.defs) defsParts.push(regionMask.defs);

  const curtainBlurId = `${pfx}-cblur`;
  const photonBlurId = `${pfx}-pblur`;
  defsParts.push(
    `<filter id="${curtainBlurId}" x="-12%" y="-35%" width="124%" height="170%"><feGaussianBlur stdDeviation="16"/></filter>`,
    `<filter id="${photonBlurId}" x="-10%" y="-25%" width="120%" height="150%"><feGaussianBlur stdDeviation="2.2"/></filter>`,
  );

  for (let i = 0; i < layer.ribbons.length; i += 1) {
    const rib = layer.ribbons[i];
    const color = safeColor(rib.color, fallbackColor);
    const gradId = `${pfx}-rg${i}`;
    const curtainGradId = `${pfx}-cg${i}`;
    const ribOp = clamp(rib.opacity, 0, 1);
    defsParts.push(
      `<linearGradient id="${gradId}" x1="0%" y1="0%" x2="100%" y2="0%"><stop offset="0%" stop-color="${color}" stop-opacity="0"/><stop offset="16%" stop-color="${color}" stop-opacity="${num(ribOp, 3)}"/><stop offset="84%" stop-color="${color}" stop-opacity="${num(ribOp, 3)}"/><stop offset="100%" stop-color="${color}" stop-opacity="0"/></linearGradient>`,
      `<linearGradient id="${curtainGradId}" x1="0%" y1="0%" x2="100%" y2="0%"><stop offset="0%" stop-color="${color}" stop-opacity="0"/><stop offset="22%" stop-color="${color}" stop-opacity="${num(ribOp * 0.42, 3)}"/><stop offset="52%" stop-color="${color}" stop-opacity="${num(ribOp * 0.56, 3)}"/><stop offset="82%" stop-color="${color}" stop-opacity="${num(ribOp * 0.36, 3)}"/><stop offset="100%" stop-color="${color}" stop-opacity="0"/></linearGradient>`,
    );

    const d = buildSilkRibbonPath(
      rib.yStart,
      rib.yEnd,
      rib.amplitude,
      rib.frequency,
      rib.phaseOffset ?? i * 1.1,
    );
    const rClass = `${cls}-r${i}`;
    if (layer.speed > 0) {
      const dur = scaledDur(rib.durationSec ?? 18, layer.speed);
      cssParts.push(
        `@keyframes ${rClass}-kf { 0%, 100% { transform: translateY(0px); opacity: 0.88; } 50% { transform: translateY(${num((i % 2 === 0 ? -1 : 1) * 16)}px); opacity: 1; } }`,
        `.${rClass} { animation: ${rClass}-kf ${num(dur)}s ease-in-out -${num((i * 2.5) % dur)}s infinite; }`,
      );
    }

    // Volumetric soft aurora/silk curtain + delicate translucent filament
    bodyParts.push(
      `<g class="${rClass}">` +
        `<path filter="url(#${curtainBlurId})" d="${d}" fill="none" stroke="url(#${curtainGradId})" stroke-width="${num(Math.max(20, rib.strokeWidth * 15))}" stroke-linecap="round"/>` +
        `<path d="${d}" fill="none" stroke="url(#${gradId})" stroke-width="${num(Math.min(1.8, rib.strokeWidth * 0.85))}" stroke-linecap="round"/>` +
      `</g>`,
    );

    if (layer.photonsEnabled) {
      const pClass = `${cls}-ph${i}`;
      if (layer.speed > 0) {
        const pDur = scaledDur((layer.photonDurationSec ?? 10) + i * 2.2, layer.speed);
        cssParts.push(
          `@keyframes ${pClass}-kf { from { stroke-dashoffset: 1000; } to { stroke-dashoffset: 0; } }`,
          `.${pClass} { stroke-dasharray: 56 944; stroke-dashoffset: 1000; animation: ${pClass}-kf ${num(pDur)}s linear -${num((i * 3.1) % pDur)}s infinite; }`,
        );
      }
      bodyParts.push(
        `<path class="${pClass}" filter="url(#${photonBlurId})" d="${d}" pathLength="1000" fill="none" stroke="${photonColor}" stroke-width="${num(Math.max(1.4, rib.strokeWidth * 0.9))}" stroke-opacity="${num(clamp(ribOp * 0.95, 0.2, 0.85), 3)}" stroke-linecap="round"/>`,
      );
    }
  }

  const xform = buildViewBoxTransform(layer, 1000, 1000);
  const inner = `<svg x="0" y="0" width="100%" height="100%" viewBox="0 0 1000 1000" preserveAspectRatio="none"><g${regionMask.maskAttr}><g${xform}>${bodyParts.join("")}</g></g></svg>`;

  return {
    defs: defsParts.join("\n"),
    css: cssParts.join("\n"),
    body: wrapLayer(layer, cls, inner),
  };
}

function renderTopographicContours(
  layer: TopographicContoursLayer,
  mode: ThemeMode,
  cls: string,
  pfx: string,
): RenderedSvgParts {
  const count = clamp(Math.round(layer.ringCount), 1, 60);
  const sw = clamp(layer.strokeWidth, 0.2, 10);
  const amp = clamp(layer.amplitude, 0, 100);
  const rand = mulberry32(layer.seed);
  const palette =
    layer.colors.length > 0
      ? layer.colors.map((c) => safeColor(c, mode === "dark" ? "#94a3b8" : "#64748b"))
      : [mode === "dark" ? "#94a3b8" : "#64748b"];

  const defsParts: string[] = [];
  const cssParts: string[] = [];
  const bodyParts: string[] = [];

  const regionMask = renderRegionMask(`${pfx}-rm`, layer.region);
  if (regionMask.defs) defsParts.push(regionMask.defs);

  // Dual-massif Swiss cartographic elevation field with major index & minor hairline contours
  const massifs = [
    { cx: 180 + rand() * 190, cy: 220 + rand() * 220, phaseA: rand() * Math.PI * 2, phaseB: rand() * Math.PI * 2, count: Math.max(1, Math.ceil(count * 0.62)) },
    { cx: 680 + rand() * 200, cy: 620 + rand() * 220, phaseA: rand() * Math.PI * 2, phaseB: rand() * Math.PI * 2, count: Math.max(0, Math.floor(count * 0.38)) },
  ];

  const centerX = massifs[0].cx;
  const centerY = massifs[0].cy;
  let globalIdx = 0;

  for (const massif of massifs) {
    for (let rIdx = 0; rIdx < massif.count; rIdx += 1) {
      const frac = (rIdx + 1) / Math.max(1, massif.count);
      const baseRadius = 48 + frac * 460;
      const ptsCount = 18;
      const pts: Array<{ x: number; y: number }> = [];

      for (let k = 0; k < ptsCount; k += 1) {
        const a = (k / ptsCount) * Math.PI * 2;
        const wobble =
          Math.sin(a * 3 + massif.phaseA + rIdx * 0.24) * amp * 1.7 +
          Math.cos(a * 2 + massif.phaseB - rIdx * 0.19) * amp * 1.25 +
          Math.sin(a * 5 + massif.phaseA * 0.5) * amp * 0.45;
        const rad = Math.max(18, baseRadius + wobble);
        pts.push({
          x: massif.cx + Math.cos(a) * rad * 1.24,
          y: massif.cy + Math.sin(a) * rad * 0.82,
        });
      }

      const segs: string[] = [];
      for (let k = 0; k < ptsCount; k += 1) {
        const prev = pts[(k - 1 + ptsCount) % ptsCount];
        const curr = pts[k];
        const next = pts[(k + 1) % ptsCount];
        const after = pts[(k + 2) % ptsCount];

        const cp1x = curr.x + (next.x - prev.x) / 6;
        const cp1y = curr.y + (next.y - prev.y) / 6;
        const cp2x = next.x - (after.x - curr.x) / 6;
        const cp2y = next.y - (after.y - curr.y) / 6;

        if (k === 0) {
          segs.push(`M ${num(curr.x)} ${num(curr.y)}`);
        }
        segs.push(
          `C ${num(cp1x)} ${num(cp1y)} ${num(cp2x)} ${num(cp2y)} ${num(next.x)} ${num(next.y)}`,
        );
      }
      segs.push("Z");

      const isIndex = rIdx % 4 === 0;
      const stroke = palette[globalIdx % palette.length];
      const lineW = isIndex ? sw * 1.35 : sw * 0.82;
      const op = clamp((isIndex ? 0.34 : 0.18) + (1 - frac) * 0.24, 0.08, 0.72);
      bodyParts.push(
        `<path d="${segs.join(" ")}" fill="none" stroke="${stroke}" stroke-width="${num(lineW)}" stroke-opacity="${num(op, 3)}"/>`,
      );
      globalIdx += 1;
    }
  }

  const breatheCls = `${cls}-br`;
  if (layer.speed > 0) {
    const dur = scaledDur(layer.breatheDurationSec ?? 24, layer.speed);
    cssParts.push(
      `@keyframes ${breatheCls}-kf { 0%, 100% { transform: scale(1); opacity: 0.88; } 50% { transform: scale(1.035); opacity: 1; } }`,
      `.${breatheCls} { transform-origin: ${num(centerX)}px ${num(centerY)}px; animation: ${breatheCls}-kf ${num(dur)}s ease-in-out infinite; }`,
    );
  }

  const xform = buildViewBoxTransform(layer, 1000, 1000);
  const inner = `<svg x="0" y="0" width="100%" height="100%" viewBox="0 0 1000 1000" preserveAspectRatio="none"><g${regionMask.maskAttr}><g${xform}><g class="${breatheCls}">${bodyParts.join("")}</g></g></g></svg>`;

  return {
    defs: defsParts.join("\n"),
    css: cssParts.join("\n"),
    body: wrapLayer(layer, cls, inner),
  };
}

function sampleZoneCoord(
  zone: "top" | "edges" | "full" | "corners",
  rand: () => number,
): { x: number; y: number } {
  if (zone === "top") {
    return { x: 2 + rand() * 96, y: 2 + rand() * 36 };
  }
  if (zone === "edges") {
    const leftSide = rand() < 0.5;
    return {
      x: leftSide ? 1.5 + rand() * 19 : 79.5 + rand() * 19,
      y: 3 + rand() * 94,
    };
  }
  if (zone === "corners") {
    const leftSide = rand() < 0.5;
    const topSide = rand() < 0.5;
    return {
      x: leftSide ? 2 + rand() * 22 : 76 + rand() * 22,
      y: topSide ? 2 + rand() * 24 : 74 + rand() * 24,
    };
  }
  return { x: 1.5 + rand() * 97, y: 1.5 + rand() * 97 };
}

function renderStarfield(
  layer: StarfieldLayer,
  mode: ThemeMode,
  cls: string,
  _pfx: string,
): RenderedSvgParts {
  const palette =
    layer.colors.length > 0
      ? layer.colors.map((c) => safeColor(c, mode === "dark" ? "#e2e8f0" : "#64748b"))
      : [mode === "dark" ? "#e2e8f0" : "#64748b"];
  const minR = clamp(layer.minRadius, 0.3, 10);
  const maxR = Math.max(minR, clamp(layer.maxRadius, minR, 20));
  const density = clamp(Math.round(layer.density), 0, 400);
  const rand = mulberry32(layer.seed);

  const cssParts: string[] = [];
  const bodyParts: string[] = [];
  const xformCss = buildCssTransformRule(layer, cls);
  if (xformCss) cssParts.push(xformCss);

  const baseDur = scaledDur(layer.twinkleDurationSec ?? 7, layer.speed);
  if (layer.speed > 0) {
    cssParts.push(
      `@keyframes ${cls}-tw { 0%, 100% { opacity: 0.9; } 50% { opacity: 0.22; } }`,
    );
    for (let p = 0; p < 5; p += 1) {
      const dur = baseDur * (0.82 + p * 0.14);
      const delay = (p * baseDur) / 5;
      cssParts.push(
        `.${cls}-p${p} { animation: ${cls}-tw ${num(dur)}s ease-in-out -${num(delay)}s infinite; }`,
      );
    }
  }

  // Explicit editable stars first
  const explicitStars = layer.stars ?? [];
  for (let i = 0; i < explicitStars.length; i += 1) {
    const s = explicitStars[i];
    const color = safeColor(s.color, palette[i % palette.length]);
    const pIdx = i % 5;
    const styleAttr =
      layer.speed > 0 && typeof s.phaseSec === "number"
        ? ` style="animation-delay: -${num(s.phaseSec)}s;"`
        : "";
    bodyParts.push(
      `<circle class="${cls}-p${pIdx}" cx="${num(s.x)}%" cy="${num(s.y)}%" r="${num(s.radius)}" fill="${color}"${styleAttr}/>`,
    );
  }

  // Seeded procedural stars with true optical magnitude hierarchy & subtle diffraction glints
  const proceduralCount = Math.max(0, density - explicitStars.length);
  for (let i = 0; i < proceduralCount; i += 1) {
    const { x, y } = sampleZoneCoord(layer.zone, rand);
    // Power-law radius bias: many crisp faint background stars, few luminous hero stars
    const mag = Math.pow(rand(), 1.85);
    const r = minR + mag * (maxR - minR);
    const color = palette[Math.floor(rand() * palette.length)];
    const pIdx = i % 5;
    if (mag > 0.84) {
      const flare = r * 4.4;
      bodyParts.push(
        `<g class="${cls}-p${pIdx}"><svg x="${num(x)}%" y="${num(y)}%" overflow="visible">` +
          `<circle cx="0" cy="0" r="${num(r * 2.8)}" fill="${color}" fill-opacity="0.16"/>` +
          `<path d="M ${num(-flare)} 0 L ${num(flare)} 0 M 0 ${num(-flare)} L 0 ${num(flare)}" stroke="${color}" stroke-width="0.55" stroke-opacity="0.42" stroke-linecap="round"/>` +
          `<circle cx="0" cy="0" r="${num(r)}" fill="#ffffff" fill-opacity="0.92"/>` +
        `</svg></g>`,
      );
    } else {
      const starOp = clamp(0.42 + mag * 0.54, 0.35, 0.96);
      bodyParts.push(
        `<circle class="${cls}-p${pIdx}" cx="${num(x)}%" cy="${num(y)}%" r="${num(r)}" fill="${color}" fill-opacity="${num(starOp, 2)}"/>`,
      );
    }
  }

  return {
    defs: "",
    css: cssParts.join("\n"),
    body: wrapLayer(layer, cls, bodyParts.join("")),
  };
}

function renderFloatingBokeh(
  layer: FloatingBokehLayer,
  mode: ThemeMode,
  cls: string,
  pfx: string,
): RenderedSvgParts {
  const fallbackColor = safeColor(
    layer.colors[0],
    mode === "dark" ? "#60a5fa" : "#93c5fd",
  );
  const defsParts: string[] = [];
  const cssParts: string[] = [];
  const farPlane: string[] = [];
  const midPlane: string[] = [];
  const nearPlane: string[] = [];

  const xformCss = buildCssTransformRule(layer, cls);
  if (xformCss) cssParts.push(xformCss);

  const regionMask = renderRegionMask(`${pfx}-rm`, layer.zone);
  if (regionMask.defs) defsParts.push(regionMask.defs);

  // Depth-of-field optical planes: crisp far motes, luminous dual-core mid particles, soft blurred near bokeh
  const baseBlur = clamp(layer.softBlur ?? 0, 0, 40);
  const midBlurId = `${pfx}-bmid`;
  const nearBlurId = `${pfx}-bnear`;
  if (baseBlur > 0) {
    defsParts.push(
      `<filter id="${midBlurId}" x="-40%" y="-40%" width="180%" height="180%"><feGaussianBlur stdDeviation="${num(Math.max(0.8, baseBlur * 0.45))}"/></filter>`,
      `<filter id="${nearBlurId}" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="${num(Math.max(2, baseBlur))}"/></filter>`,
    );
  }

  for (let i = 0; i < layer.particles.length; i += 1) {
    const p = layer.particles[i];
    const color = safeColor(p.color, fallbackColor);
    const gId = `${pfx}-bk${i}`;
    const op = clamp(p.opacity, 0, 1);
    const isFar = p.radius <= 3.2;
    const isNear = p.radius >= 11;

    // Dual-core luminous gradient gives mid/far particles crisp specular hearts like real light motes
    if (isFar || !isNear) {
      defsParts.push(
        `<radialGradient id="${gId}" cx="50%" cy="50%" r="50%">` +
          `<stop offset="0%" stop-color="#ffffff" stop-opacity="${num(clamp(op * 0.95, 0, 1), 3)}"/>` +
          `<stop offset="28%" stop-color="${color}" stop-opacity="${num(op, 3)}"/>` +
          `<stop offset="68%" stop-color="${color}" stop-opacity="${num(op * 0.34, 3)}"/>` +
          `<stop offset="100%" stop-color="${color}" stop-opacity="0"/>` +
        `</radialGradient>`,
      );
    } else {
      defsParts.push(
        `<radialGradient id="${gId}" cx="46%" cy="44%" r="54%">` +
          `<stop offset="0%" stop-color="${color}" stop-opacity="${num(op * 0.88, 3)}"/>` +
          `<stop offset="62%" stop-color="${color}" stop-opacity="${num(op * 0.46, 3)}"/>` +
          `<stop offset="86%" stop-color="${color}" stop-opacity="${num(op * 0.24, 3)}"/>` +
          `<stop offset="100%" stop-color="${color}" stop-opacity="0"/>` +
        `</radialGradient>`,
      );
    }

    const pClass = `${cls}-bk${i}`;
    const dx = p.driftX ?? 0;
    const dy = p.driftY ?? -8;
    if (layer.speed > 0 && (Math.abs(dx) > 0.01 || Math.abs(dy) > 0.01)) {
      const dur = scaledDur(p.durationSec ?? 18, layer.speed);
      const swayX = dx * 0.55;
      const midY = dy * 0.52;
      const delay = ((i * 3.7 + p.x * 0.13) % dur);
      cssParts.push(
        `@keyframes ${pClass}-kf { 0%, 100% { transform: translate(0px, 0px) scale(0.92); opacity: 0.62; } 28% { transform: translate(${num(swayX)}px, ${num(midY)}px) scale(1.06); opacity: 1; } 64% { transform: translate(${num(dx)}px, ${num(dy)}px) scale(0.98); opacity: 0.84; } }`,
        `.${pClass} { animation: ${pClass}-kf ${num(dur)}s ease-in-out -${num(delay)}s infinite; transform-box: fill-box; transform-origin: center; }`,
      );
    }

    const elMarkup = `<circle class="${pClass}" cx="${num(p.x)}%" cy="${num(p.y)}%" r="${num(p.radius)}" fill="url(#${gId})"/>`;
    if (isFar) {
      farPlane.push(elMarkup);
    } else if (isNear) {
      nearPlane.push(elMarkup);
    } else {
      midPlane.push(elMarkup);
    }
  }

  const midFilter = baseBlur > 0 ? ` filter="url(#${midBlurId})"` : "";
  const nearFilter = baseBlur > 0 ? ` filter="url(#${nearBlurId})"` : "";
  const planes = [
    farPlane.length > 0 ? `<g data-depth-plane="far">${farPlane.join("")}</g>` : "",
    midPlane.length > 0 ? `<g data-depth-plane="mid"${midFilter}>${midPlane.join("")}</g>` : "",
    nearPlane.length > 0 ? `<g data-depth-plane="near"${nearFilter}>${nearPlane.join("")}</g>` : "",
  ].join("");

  const inner = `<g${regionMask.maskAttr}>${planes}</g>`;

  return {
    defs: defsParts.join("\n"),
    css: cssParts.join("\n"),
    body: wrapLayer(layer, cls, inner),
  };
}

function renderGlidingStreaks(
  layer: GlidingStreaksLayer,
  mode: ThemeMode,
  cls: string,
  pfx: string,
): RenderedSvgParts {
  const fallbackColor = safeColor(
    layer.colors[0],
    mode === "dark" ? "#e0e7ff" : "#64748b",
  );
  const defsParts: string[] = [];
  const cssParts: string[] = [];
  const bodyParts: string[] = [];

  const xformCss = buildCssTransformRule(layer, cls);
  if (xformCss) cssParts.push(xformCss);

  const regionMask = renderRegionMask(`${pfx}-rm`, layer.zone);
  if (regionMask.defs) defsParts.push(regionMask.defs);

  const streakBlurId = `${pfx}-sbl`;
  defsParts.push(
    `<filter id="${streakBlurId}" x="-40%" y="-40%" width="180%" height="180%" color-interpolation-filters="sRGB"><feGaussianBlur stdDeviation="2"/></filter>`,
  );

  for (let i = 0; i < layer.streaks.length; i += 1) {
    const s = layer.streaks[i];
    const color = safeColor(s.color, fallbackColor);
    const gId = `${pfx}-st${i}`;
    const rad = (s.angleDeg * Math.PI) / 180;
    const dx = Math.cos(rad) * s.length;
    const dy = Math.sin(rad) * s.length;
    const travelX = Math.cos(rad) * (s.length * 1.9);
    const travelY = Math.sin(rad) * (s.length * 1.9);

    defsParts.push(
      `<linearGradient id="${gId}" x1="0%" y1="0%" x2="100%" y2="0%"><stop offset="0%" stop-color="${color}" stop-opacity="0"/><stop offset="68%" stop-color="${color}" stop-opacity="0.58"/><stop offset="94%" stop-color="#ffffff" stop-opacity="0.92"/><stop offset="100%" stop-color="#ffffff" stop-opacity="1"/></linearGradient>`,
    );

    const sClass = `${cls}-st${i}`;
    if (layer.speed > 0) {
      const dur = scaledDur(s.durationSec, layer.speed);
      const delay = clamp(s.delaySec, 0, 120);
      cssParts.push(
        `@keyframes ${sClass}-kf { 0% { opacity: 0; transform: translate(0px, 0px); } 8% { opacity: 0.92; } 22% { opacity: 0; transform: translate(${num(travelX)}px, ${num(travelY)}px); } 100% { opacity: 0; transform: translate(${num(travelX)}px, ${num(travelY)}px); } }`,
        `.${sClass} { opacity: 0; animation: ${sClass}-kf ${num(dur)}s ease-out ${num(delay)}s infinite; }`,
      );
    }

    bodyParts.push(
      `<g class="${sClass}"><svg x="${num(s.xStart)}%" y="${num(s.yStart)}%" overflow="visible">` +
        `<line filter="url(#${streakBlurId})" x1="0" y1="0" x2="${num(dx)}" y2="${num(dy)}" stroke="${color}" stroke-width="${num(s.strokeWidth * 2.6)}" stroke-opacity="0.34" stroke-linecap="round"/>` +
        `<line x1="0" y1="0" x2="${num(dx)}" y2="${num(dy)}" stroke="url(#${gId})" stroke-width="${num(s.strokeWidth)}" stroke-linecap="round"/>` +
        `<circle cx="${num(dx)}" cy="${num(dy)}" r="${num(s.strokeWidth * 1.35)}" fill="#ffffff" fill-opacity="0.9"/>` +
      `</svg></g>`,
    );
  }

  const inner = `<g${regionMask.maskAttr}>${bodyParts.join("")}</g>`;

  return {
    defs: defsParts.join("\n"),
    css: cssParts.join("\n"),
    body: wrapLayer(layer, cls, inner),
  };
}

function renderReadingVeil(
  layer: ReadingVeilLayer,
  mode: ThemeMode,
  cls: string,
  pfx: string,
): RenderedSvgParts {
  const veilColor = safeColor(
    layer.veilColor ?? layer.colors[0],
    mode === "dark" ? "#0c0e16" : "#f3f6fb",
  );
  const threadColor = safeColor(
    layer.edgeThreadColor ?? layer.colors[1],
    mode === "dark" ? "#6c8cff" : "#94a3b8",
  );

  const centerW = clamp(layer.centerWidthPct, 20, 100);
  const feather = clamp(layer.featherPct, 0, 50);
  const leftInner = clamp((100 - centerW) / 2, 0, 45);
  const rightInner = clamp(100 - leftInner, 55, 100);
  const leftOuter = clamp(leftInner - feather, 0, leftInner);
  const rightOuter = clamp(rightInner + feather, rightInner, 100);

  const gradId = `${pfx}-veil`;
  const threadGradId = `${pfx}-thr`;
  const defsParts: string[] = [
    `<linearGradient id="${gradId}" x1="0%" y1="0%" x2="100%" y2="0%"><stop offset="${num(leftOuter)}%" stop-color="${veilColor}" stop-opacity="0"/><stop offset="${num(leftOuter + feather * 0.45)}%" stop-color="${veilColor}" stop-opacity="0.48"/><stop offset="${num(leftInner)}%" stop-color="${veilColor}" stop-opacity="0.92"/><stop offset="${num(rightInner)}%" stop-color="${veilColor}" stop-opacity="0.92"/><stop offset="${num(rightInner + feather * 0.55)}%" stop-color="${veilColor}" stop-opacity="0.48"/><stop offset="${num(rightOuter)}%" stop-color="${veilColor}" stop-opacity="0"/></linearGradient>`,
  ];

  const cssParts: string[] = [];
  const xformCss = buildCssTransformRule(layer, cls);
  if (xformCss) cssParts.push(xformCss);

  const bodyParts: string[] = [
    `<rect width="100%" height="100%" fill="url(#${gradId})"/>`,
  ];

  if (layer.edgeThreads) {
    const threadOp = clamp(layer.edgeThreadOpacity ?? 0.22, 0, 1);
    defsParts.push(
      `<linearGradient id="${threadGradId}" x1="0%" y1="0%" x2="0%" y2="100%"><stop offset="0%" stop-color="${threadColor}" stop-opacity="0"/><stop offset="18%" stop-color="${threadColor}" stop-opacity="${num(threadOp, 3)}"/><stop offset="82%" stop-color="${threadColor}" stop-opacity="${num(threadOp, 3)}"/><stop offset="100%" stop-color="${threadColor}" stop-opacity="0"/></linearGradient>`,
    );
    // Automatically hide vertical reading threads on narrow split panels so double borders never appear.
    cssParts.push(
      `@media (max-width: 640px) { .${cls}-threads { display: none; } }`,
    );
    bodyParts.push(
      `<g class="${cls}-threads"><rect x="${num(leftInner)}%" y="0" width="1" height="100%" fill="url(#${threadGradId})"/><rect x="${num(rightInner)}%" y="0" width="1" height="100%" fill="url(#${threadGradId})"/></g>`,
    );
  }

  return {
    defs: defsParts.join("\n"),
    css: cssParts.join("\n"),
    body: wrapLayer(layer, cls, bodyParts.join("")),
  };
}

function renderSvgFragment(
  layer: SvgFragmentLayer,
  cls: string,
): RenderedSvgParts {
  const check = validateSvgFragment(layer.fragment);
  if (!check.ok) {
    throw new Error(
      `Invalid svgFragment in layer "${layer.id}": ${check.errors.join("; ")}`,
    );
  }

  const vbAttr = layer.viewBox
    ? ` viewBox="${escAttr(layer.viewBox.trim())}"`
    : "";
  const parAttr = layer.preserveAspectRatio
    ? ` preserveAspectRatio="${escAttr(layer.preserveAspectRatio.trim())}"`
    : "";

  const xformCss = buildCssTransformRule(layer, cls);
  const inner = `<svg x="0" y="0" width="100%" height="100%"${vbAttr}${parAttr}>${layer.fragment}</svg>`;

  return {
    defs: "",
    css: xformCss,
    body: wrapLayer(layer, cls, inner),
  };
}

function renderWeatherAtmosphere(
  layer: WeatherAtmosphereLayer,
  mode: ThemeMode,
  cls: string,
  pfx: string,
): RenderedSvgParts {
  const kind = layer.kind;
  const densityRaw = clamp(Math.round(layer.density), 0, 300);
  const windDeg = clamp(layer.windAngleDeg, -180, 180);
  const windRad = (windDeg * Math.PI) / 180;
  const glow = clamp(layer.glowIntensity ?? 0.35, 0, 1);

  const kindHash =
    kind === "rain"
      ? 101
      : kind === "snow"
        ? 211
        : kind === "petals"
          ? 307
          : kind === "embers"
            ? 401
            : kind === "dustMotes"
              ? 503
              : 607;
  const rand = mulberry32((layer.seed | 0) ^ kindHash);

  const defaultPalette: Record<WeatherAtmosphereLayer["kind"], [string, string, string]> = {
    rain: mode === "dark" ? ["#a8c7fa", "#7dd3fc", "#e2efff"] : ["#64748b", "#94a3b8", "#cbd5e1"],
    snow: mode === "dark" ? ["#eef4ff", "#cbdcf7", "#ffffff"] : ["#94a3b8", "#cbd5e1", "#e2e8f0"],
    petals: mode === "dark" ? ["#f2b5c8", "#e88da8", "#fbe0ea"] : ["#d98ca4", "#c97490", "#f0bfd0"],
    embers: ["#ffcf7a", "#f28a4b", "#fff1c7"],
    dustMotes: mode === "dark" ? ["#f2d399", "#a8c7fa", "#fff4d9"] : ["#b89758", "#6f9c7f", "#d9c293"],
    fogDrifts: mode === "dark" ? ["#8ca3bf", "#657d9c", "#b8cde3"] : ["#cbd5e1", "#e2e8f0", "#f1f5f9"],
  };
  const fb = defaultPalette[kind];
  const c0 = safeColor(layer.colors[0], fb[0]);
  const c1 = safeColor(layer.colors[1], fb[1]);
  const c2 = safeColor(layer.colors[2], fb[2]);

  const defsParts: string[] = [];
  const cssParts: string[] = [];
  const farPlane: string[] = [];
  const midPlane: string[] = [];
  const nearPlane: string[] = [];

  const xformCss = buildCssTransformRule(layer, cls);
  if (xformCss) cssParts.push(xformCss);

  const regionMask = renderRegionMask(`${pfx}-rm`, layer.zone);
  if (regionMask.defs) defsParts.push(regionMask.defs);

  const midBlurId = `${pfx}-wmb`;
  const nearBlurId = `${pfx}-wnb`;
  const usesViewBox = kind === "rain" || kind === "fogDrifts";

  if (kind === "rain") {
    const count = clamp(densityRaw, 0, 150);
    const farCount = Math.round(count * 0.42);
    const midCount = Math.round(count * 0.36);
    const nearCount = Math.max(0, count - farCount - midCount);
    const extraScale = densityRaw > 150 ? 1 + (densityRaw - 150) / 600 : 1;

    const gradFar = `${pfx}-rf`;
    const gradMid = `${pfx}-rmg`;
    const gradNear = `${pfx}-rn`;
    defsParts.push(
      `<filter id="${nearBlurId}" x="-20%" y="-20%" width="140%" height="140%" color-interpolation-filters="sRGB"><feGaussianBlur stdDeviation="1.35"/></filter>`,
      `<linearGradient id="${gradFar}" x1="0%" y1="0%" x2="0%" y2="100%"><stop offset="0%" stop-color="${c0}" stop-opacity="0"/><stop offset="72%" stop-color="${c0}" stop-opacity="${num(clamp(0.24 + glow * 0.24, 0.1, 0.7), 3)}"/><stop offset="100%" stop-color="#ffffff" stop-opacity="${num(clamp(0.32 + glow * 0.36, 0.15, 0.85), 3)}"/></linearGradient>`,
      `<linearGradient id="${gradMid}" x1="0%" y1="0%" x2="0%" y2="100%"><stop offset="0%" stop-color="${c1}" stop-opacity="0"/><stop offset="68%" stop-color="${c1}" stop-opacity="${num(clamp(0.34 + glow * 0.28, 0.14, 0.82), 3)}"/><stop offset="100%" stop-color="#ffffff" stop-opacity="${num(clamp(0.45 + glow * 0.4, 0.2, 0.95), 3)}"/></linearGradient>`,
      `<linearGradient id="${gradNear}" x1="0%" y1="0%" x2="0%" y2="100%"><stop offset="0%" stop-color="${c2}" stop-opacity="0"/><stop offset="64%" stop-color="${c0}" stop-opacity="${num(clamp(0.42 + glow * 0.3, 0.18, 0.9), 3)}"/><stop offset="100%" stop-color="#ffffff" stop-opacity="${num(clamp(0.55 + glow * 0.4, 0.25, 0.98), 3)}"/></linearGradient>`,
    );

    const sinW = Math.sin(windRad);
    const cosW = Math.cos(windRad);
    const dirY = cosW >= 0 ? Math.max(0.28, cosW) : Math.min(-0.28, cosW);
    const normLen = Math.hypot(sinW, dirY) || 1;
    const ux = sinW / normLen;
    const uy = dirY / normLen;
    const fallDist = 1180;
    const travelX = ux * fallDist;
    const travelY = uy * fallDist;

    if (layer.speed > 0) {
      const durFar = scaledDur(2.15, layer.speed, 0.35, 40);
      const durMid = scaledDur(1.38, layer.speed, 0.28, 30);
      const durNear = scaledDur(0.92, layer.speed, 0.22, 22);
      cssParts.push(
        `@keyframes ${cls}-rfall { 0% { transform: translate(0px, 0px); opacity: 0; } 8% { opacity: 1; } 88% { opacity: 0.95; } 100% { transform: translate(${num(travelX)}px, ${num(travelY)}px); opacity: 0; } }`,
        `.${cls}-rf { animation: ${cls}-rfall ${num(durFar)}s linear infinite; }`,
        `.${cls}-rm { animation: ${cls}-rfall ${num(durMid)}s linear infinite; }`,
        `.${cls}-rn { animation: ${cls}-rfall ${num(durNear)}s linear infinite; }`,
      );
    }

    const emitRain = (
      target: string[],
      n: number,
      minLen: number,
      maxLen: number,
      strokeW: number,
      gradId: string,
      planeCls: string,
      baseDur: number,
    ) => {
      for (let i = 0; i < n; i += 1) {
        const startX = -160 + rand() * 1320;
        const startY = -220 + rand() * 440;
        const streakLen = (minLen + rand() * (maxLen - minLen)) * extraScale;
        const x2 = startX + ux * streakLen;
        const y2 = startY + uy * streakLen;
        const delay = rand() * baseDur;
        const styleAttr =
          layer.speed > 0 ? ` style="animation-delay: -${num(delay)}s;"` : "";
        target.push(
          `<line class="${planeCls}" x1="${num(startX)}" y1="${num(startY)}" x2="${num(x2)}" y2="${num(y2)}" stroke="url(#${gradId})" stroke-width="${num(strokeW)}" stroke-linecap="round"${styleAttr}/>`,
        );
      }
    };

    emitRain(farPlane, farCount, 30, 52, 0.72, gradFar, `${cls}-rf`, scaledDur(2.15, layer.speed, 0.35, 40));
    emitRain(midPlane, midCount, 54, 86, 1.15, gradMid, `${cls}-rm`, scaledDur(1.38, layer.speed, 0.28, 30));
    emitRain(nearPlane, nearCount, 84, 128, 1.65, gradNear, `${cls}-rn`, scaledDur(0.92, layer.speed, 0.22, 22));
  } else if (kind === "snow") {
    // Aspect-safe percentage coordinates so snowflakes stay truly circular on wide and narrow viewports
    const count = clamp(densityRaw, 0, 140);
    const farCount = Math.round(count * 0.44);
    const midCount = Math.round(count * 0.36);
    const nearCount = Math.max(0, count - farCount - midCount);

    const flakeGrad = `${pfx}-sfg`;
    defsParts.push(
      `<filter id="${midBlurId}" x="-60%" y="-60%" width="220%" height="220%" color-interpolation-filters="sRGB"><feGaussianBlur stdDeviation="0.9"/></filter>`,
      `<filter id="${nearBlurId}" x="-80%" y="-80%" width="260%" height="260%" color-interpolation-filters="sRGB"><feGaussianBlur stdDeviation="2.1"/></filter>`,
      `<radialGradient id="${flakeGrad}" cx="50%" cy="50%" r="50%"><stop offset="0%" stop-color="#ffffff" stop-opacity="${num(clamp(0.75 + glow * 0.25, 0.5, 1), 3)}"/><stop offset="48%" stop-color="${c0}" stop-opacity="${num(clamp(0.55 + glow * 0.28, 0.3, 0.9), 3)}"/><stop offset="100%" stop-color="${c1}" stop-opacity="0"/></radialGradient>`,
    );

    const driftX = Math.sin(windRad) * 220;
    if (layer.speed > 0) {
      const dFar = scaledDur(19, layer.speed);
      const dMid = scaledDur(13, layer.speed);
      const dNear = scaledDur(9.5, layer.speed);
      cssParts.push(
        `@keyframes ${cls}-sw1 { 0% { transform: translate(0px, -60px); opacity: 0; } 12% { opacity: 0.92; } 35% { transform: translate(${num(driftX * 0.35 + 22)}px, 280px); } 68% { transform: translate(${num(driftX * 0.7 - 20)}px, 600px); opacity: 0.85; } 100% { transform: translate(${num(driftX + 10)}px, 920px); opacity: 0; } }`,
        `@keyframes ${cls}-sw2 { 0% { transform: translate(0px, -60px); opacity: 0; } 12% { opacity: 0.9; } 38% { transform: translate(${num(driftX * 0.38 - 26)}px, 300px); } 72% { transform: translate(${num(driftX * 0.72 + 24)}px, 640px); opacity: 0.82; } 100% { transform: translate(${num(driftX - 12)}px, 920px); opacity: 0; } }`,
        `.${cls}-sf0 { animation: ${cls}-sw1 ${num(dFar)}s ease-in-out infinite; }`,
        `.${cls}-sf1 { animation: ${cls}-sw2 ${num(dFar * 1.12)}s ease-in-out infinite; }`,
        `.${cls}-sm0 { animation: ${cls}-sw1 ${num(dMid)}s ease-in-out infinite; }`,
        `.${cls}-sm1 { animation: ${cls}-sw2 ${num(dMid * 1.1)}s ease-in-out infinite; }`,
        `.${cls}-sn0 { animation: ${cls}-sw1 ${num(dNear)}s ease-in-out infinite; }`,
        `.${cls}-sn1 { animation: ${cls}-sw2 ${num(dNear * 1.08)}s ease-in-out infinite; }`,
      );
    }

    const emitSnow = (
      target: string[],
      n: number,
      rMin: number,
      rMax: number,
      opMin: number,
      opMax: number,
      clsBase: string,
      durRef: number,
    ) => {
      for (let i = 0; i < n; i += 1) {
        const cxPct = -4 + rand() * 108;
        const cyPct = -4 + rand() * 24;
        const r = rMin + rand() * (rMax - rMin);
        const op = opMin + rand() * (opMax - opMin);
        const delay = rand() * durRef;
        const styleAttr =
          layer.speed > 0 ? ` style="animation-delay: -${num(delay)}s;"` : "";
        target.push(
          `<circle class="${clsBase}${i % 2}" cx="${num(cxPct)}%" cy="${num(cyPct)}%" r="${num(r)}" fill="url(#${flakeGrad})" opacity="${num(op, 3)}"${styleAttr}/>`,
        );
      }
    };

    emitSnow(farPlane, farCount, 1.3, 2.3, 0.36, 0.64, `${cls}-sf`, scaledDur(19, layer.speed));
    emitSnow(midPlane, midCount, 2.6, 4.2, 0.5, 0.82, `${cls}-sm`, scaledDur(13, layer.speed));
    emitSnow(nearPlane, nearCount, 4.6, 7.2, 0.42, 0.72, `${cls}-sn`, scaledDur(9.5, layer.speed));
  } else if (kind === "petals") {
    // Aspect-safe percentage-anchored botanical petals so blossoms never stretch on widescreen
    const count = clamp(densityRaw, 0, 96);
    const farCount = Math.round(count * 0.4);
    const midCount = Math.round(count * 0.38);
    const nearCount = Math.max(0, count - farCount - midCount);

    const pGradA = `${pfx}-pga`;
    const pGradB = `${pfx}-pgb`;
    defsParts.push(
      `<filter id="${midBlurId}" x="-60%" y="-60%" width="220%" height="220%" color-interpolation-filters="sRGB"><feGaussianBlur stdDeviation="0.65"/></filter>`,
      `<filter id="${nearBlurId}" x="-80%" y="-80%" width="260%" height="260%" color-interpolation-filters="sRGB"><feGaussianBlur stdDeviation="1.9"/></filter>`,
      `<linearGradient id="${pGradA}" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" stop-color="${c2}" stop-opacity="${num(clamp(0.74 + glow * 0.24, 0.45, 0.98), 3)}"/><stop offset="58%" stop-color="${c0}" stop-opacity="${num(clamp(0.68 + glow * 0.22, 0.4, 0.92), 3)}"/><stop offset="100%" stop-color="${c1}" stop-opacity="0.38"/></linearGradient>`,
      `<linearGradient id="${pGradB}" x1="15%" y1="0%" x2="85%" y2="100%"><stop offset="0%" stop-color="#ffffff" stop-opacity="${num(clamp(0.45 + glow * 0.35, 0.3, 0.88), 3)}"/><stop offset="48%" stop-color="${c0}" stop-opacity="0.78"/><stop offset="100%" stop-color="${c1}" stop-opacity="0.48"/></linearGradient>`,
    );

    const driftX = Math.sin(windRad) * 340 + (Math.abs(windDeg) < 4 ? 170 : 0);
    if (layer.speed > 0) {
      const dFar = scaledDur(17, layer.speed);
      const dMid = scaledDur(12.5, layer.speed);
      const dNear = scaledDur(9.2, layer.speed);
      cssParts.push(
        `@keyframes ${cls}-pt1 { 0% { transform: translate(0px, -50px) rotate(0deg) scaleX(1); opacity: 0; } 12% { opacity: 0.92; } 36% { transform: translate(${num(driftX * 0.38 + 28)}px, 280px) rotate(118deg) scaleX(0.68); } 70% { transform: translate(${num(driftX * 0.72 - 22)}px, 600px) rotate(248deg) scaleX(1.04); opacity: 0.82; } 100% { transform: translate(${num(driftX)}px, 920px) rotate(360deg) scaleX(0.76); opacity: 0; } }`,
        `@keyframes ${cls}-pt2 { 0% { transform: translate(0px, -50px) rotate(35deg) scaleX(0.82); opacity: 0; } 14% { opacity: 0.88; } 40% { transform: translate(${num(driftX * 0.4 - 32)}px, 320px) rotate(-102deg) scaleX(1.05); } 74% { transform: translate(${num(driftX * 0.76 + 24)}px, 640px) rotate(-224deg) scaleX(0.64); opacity: 0.78; } 100% { transform: translate(${num(driftX)}px, 920px) rotate(-325deg) scaleX(0.92); opacity: 0; } }`,
        `.${cls}-pf0 { animation: ${cls}-pt1 ${num(dFar)}s ease-in-out infinite; transform-box: fill-box; transform-origin: center; }`,
        `.${cls}-pf1 { animation: ${cls}-pt2 ${num(dFar * 1.14)}s ease-in-out infinite; transform-box: fill-box; transform-origin: center; }`,
        `.${cls}-pm0 { animation: ${cls}-pt1 ${num(dMid)}s ease-in-out infinite; transform-box: fill-box; transform-origin: center; }`,
        `.${cls}-pm1 { animation: ${cls}-pt2 ${num(dMid * 1.12)}s ease-in-out infinite; transform-box: fill-box; transform-origin: center; }`,
        `.${cls}-pn0 { animation: ${cls}-pt1 ${num(dNear)}s ease-in-out infinite; transform-box: fill-box; transform-origin: center; }`,
        `.${cls}-pn1 { animation: ${cls}-pt2 ${num(dNear * 1.1)}s ease-in-out infinite; transform-box: fill-box; transform-origin: center; }`,
      );
    }

    const buildPetalPath = (rx: number, ry: number): string =>
      `M 0 ${num(-ry)} C ${num(rx * 1.15)} ${num(-ry * 0.52)} ${num(rx * 0.92)} ${num(ry * 0.62)} ${num(rx * 0.16)} ${num(ry)} C 0 ${num(ry * 0.74)} 0 ${num(ry * 0.74)} ${num(-rx * 0.16)} ${num(ry)} C ${num(-rx * 0.92)} ${num(ry * 0.62)} ${num(-rx * 1.15)} ${num(-ry * 0.52)} 0 ${num(-ry)} Z`;

    const emitPetals = (
      target: string[],
      n: number,
      sMin: number,
      sMax: number,
      opMin: number,
      opMax: number,
      clsBase: string,
      durRef: number,
    ) => {
      for (let i = 0; i < n; i += 1) {
        const pxPct = -8 + rand() * 114;
        const pyPct = -4 + rand() * 26;
        const sz = sMin + rand() * (sMax - sMin);
        const op = opMin + rand() * (opMax - opMin);
        const delay = rand() * durRef;
        const grad = i % 2 === 0 ? pGradA : pGradB;
        const styleAttr =
          layer.speed > 0 ? ` style="animation-delay: -${num(delay)}s;"` : "";
        target.push(
          `<svg x="${num(pxPct)}%" y="${num(pyPct)}%" overflow="visible"><path class="${clsBase}${i % 2}" d="${buildPetalPath(sz * 0.62, sz)}" fill="url(#${grad})" opacity="${num(op, 3)}"${styleAttr}/></svg>`,
        );
      }
    };

    emitPetals(farPlane, farCount, 4.2, 6.8, 0.4, 0.68, `${cls}-pf`, scaledDur(17, layer.speed));
    emitPetals(midPlane, midCount, 7.2, 11.2, 0.55, 0.84, `${cls}-pm`, scaledDur(12.5, layer.speed));
    emitPetals(nearPlane, nearCount, 12.2, 17.5, 0.44, 0.74, `${cls}-pn`, scaledDur(9.2, layer.speed));
  } else if (kind === "embers") {
    // Aspect-safe percentage-anchored circular dual-core embers (never stretched into wide ovals)
    const count = clamp(densityRaw, 0, 120);
    const farCount = Math.round(count * 0.4);
    const midCount = Math.round(count * 0.38);
    const nearCount = Math.max(0, count - farCount - midCount);

    const eGradA = `${pfx}-ega`;
    const eGradB = `${pfx}-egb`;
    defsParts.push(
      `<filter id="${midBlurId}" x="-80%" y="-80%" width="260%" height="260%" color-interpolation-filters="sRGB"><feGaussianBlur stdDeviation="${num(0.85 + glow * 0.6)}"/></filter>`,
      `<filter id="${nearBlurId}" x="-100%" y="-100%" width="300%" height="300%" color-interpolation-filters="sRGB"><feGaussianBlur stdDeviation="${num(1.8 + glow * 1.1)}"/></filter>`,
      `<radialGradient id="${eGradA}" cx="50%" cy="50%" r="50%"><stop offset="0%" stop-color="#ffffff" stop-opacity="${num(clamp(0.84 + glow * 0.16, 0.6, 1), 3)}"/><stop offset="28%" stop-color="${c0}" stop-opacity="${num(clamp(0.76 + glow * 0.22, 0.5, 0.98), 3)}"/><stop offset="64%" stop-color="${c1}" stop-opacity="${num(clamp(0.32 + glow * 0.36, 0.15, 0.72), 3)}"/><stop offset="100%" stop-color="${c1}" stop-opacity="0"/></radialGradient>`,
      `<radialGradient id="${eGradB}" cx="50%" cy="50%" r="50%"><stop offset="0%" stop-color="${c2}" stop-opacity="${num(clamp(0.84 + glow * 0.16, 0.6, 1), 3)}"/><stop offset="32%" stop-color="${c0}" stop-opacity="${num(clamp(0.72 + glow * 0.24, 0.45, 0.96), 3)}"/><stop offset="70%" stop-color="${c1}" stop-opacity="${num(clamp(0.24 + glow * 0.34, 0.12, 0.64), 3)}"/><stop offset="100%" stop-color="${c1}" stop-opacity="0"/></radialGradient>`,
    );

    const windDrift = Math.sin(windRad) * 160;
    if (layer.speed > 0) {
      const dFar = scaledDur(13.5, layer.speed);
      const dMid = scaledDur(9.4, layer.speed);
      const dNear = scaledDur(6.8, layer.speed);
      cssParts.push(
        `@keyframes ${cls}-em1 { 0% { transform: translate(0px, 40px) scale(0.72); opacity: 0; } 14% { opacity: 0.96; } 38% { transform: translate(${num(windDrift * 0.38 + 30)}px, -240px) scale(1.08); opacity: 0.76; } 68% { transform: translate(${num(windDrift * 0.72 - 26)}px, -500px) scale(0.88); opacity: 0.92; } 100% { transform: translate(${num(windDrift + 12)}px, -780px) scale(0.45); opacity: 0; } }`,
        `@keyframes ${cls}-em2 { 0% { transform: translate(0px, 40px) scale(0.78); opacity: 0; } 16% { opacity: 0.92; } 42% { transform: translate(${num(windDrift * 0.42 - 34)}px, -270px) scale(0.95); opacity: 0.68; } 74% { transform: translate(${num(windDrift * 0.76 + 26)}px, -540px) scale(1.06); opacity: 0.86; } 100% { transform: translate(${num(windDrift - 14)}px, -810px) scale(0.42); opacity: 0; } }`,
        `.${cls}-ef0 { animation: ${cls}-em1 ${num(dFar)}s ease-in-out infinite; transform-box: fill-box; transform-origin: center; }`,
        `.${cls}-ef1 { animation: ${cls}-em2 ${num(dFar * 1.15)}s ease-in-out infinite; transform-box: fill-box; transform-origin: center; }`,
        `.${cls}-em0 { animation: ${cls}-em1 ${num(dMid)}s ease-in-out infinite; transform-box: fill-box; transform-origin: center; }`,
        `.${cls}-em1 { animation: ${cls}-em2 ${num(dMid * 1.12)}s ease-in-out infinite; transform-box: fill-box; transform-origin: center; }`,
        `.${cls}-en0 { animation: ${cls}-em1 ${num(dNear)}s ease-in-out infinite; transform-box: fill-box; transform-origin: center; }`,
        `.${cls}-en1 { animation: ${cls}-em2 ${num(dNear * 1.08)}s ease-in-out infinite; transform-box: fill-box; transform-origin: center; }`,
      );
    }

    const emitEmbers = (
      target: string[],
      n: number,
      rMin: number,
      rMax: number,
      clsBase: string,
      durRef: number,
    ) => {
      for (let i = 0; i < n; i += 1) {
        const exPct = 3 + rand() * 94;
        const eyPct = 74 + rand() * 28;
        const r = rMin + rand() * (rMax - rMin);
        const haloR = r * (2.2 + glow * 1.4);
        const grad = i % 2 === 0 ? eGradA : eGradB;
        const delay = rand() * durRef;
        const styleAttr =
          layer.speed > 0 ? ` style="animation-delay: -${num(delay)}s;"` : "";
        target.push(
          `<svg x="${num(exPct)}%" y="${num(eyPct)}%" overflow="visible"><g class="${clsBase}${i % 2}"${styleAttr}><circle cx="0" cy="0" r="${num(haloR)}" fill="url(#${grad})"/><circle cx="0" cy="0" r="${num(r * 0.55)}" fill="#ffffff" fill-opacity="${num(clamp(0.78 + glow * 0.22, 0.55, 1), 3)}"/></g></svg>`,
        );
      }
    };

    emitEmbers(farPlane, farCount, 1.3, 2.3, `${cls}-ef`, scaledDur(13.5, layer.speed));
    emitEmbers(midPlane, midCount, 2.4, 4.0, `${cls}-em`, scaledDur(9.4, layer.speed));
    emitEmbers(nearPlane, nearCount, 4.0, 6.2, `${cls}-en`, scaledDur(6.8, layer.speed));
  } else if (kind === "dustMotes") {
    // Aspect-safe percentage-anchored circular sunlit motes
    const count = clamp(densityRaw, 0, 120);
    const farCount = Math.round(count * 0.42);
    const midCount = Math.round(count * 0.36);
    const nearCount = Math.max(0, count - farCount - midCount);

    const dGradA = `${pfx}-dga`;
    const dGradB = `${pfx}-dgb`;
    defsParts.push(
      `<filter id="${midBlurId}" x="-80%" y="-80%" width="260%" height="260%" color-interpolation-filters="sRGB"><feGaussianBlur stdDeviation="1.0"/></filter>`,
      `<filter id="${nearBlurId}" x="-100%" y="-100%" width="300%" height="300%" color-interpolation-filters="sRGB"><feGaussianBlur stdDeviation="2.8"/></filter>`,
      `<radialGradient id="${dGradA}" cx="50%" cy="50%" r="50%"><stop offset="0%" stop-color="#ffffff" stop-opacity="${num(clamp(0.68 + glow * 0.3, 0.4, 0.98), 3)}"/><stop offset="38%" stop-color="${c0}" stop-opacity="${num(clamp(0.55 + glow * 0.28, 0.3, 0.88), 3)}"/><stop offset="100%" stop-color="${c0}" stop-opacity="0"/></radialGradient>`,
      `<radialGradient id="${dGradB}" cx="50%" cy="50%" r="50%"><stop offset="0%" stop-color="${c2}" stop-opacity="${num(clamp(0.65 + glow * 0.28, 0.35, 0.95), 3)}"/><stop offset="44%" stop-color="${c1}" stop-opacity="${num(clamp(0.45 + glow * 0.28, 0.25, 0.82), 3)}"/><stop offset="100%" stop-color="${c1}" stop-opacity="0"/></radialGradient>`,
    );

    const biasX = Math.sin(windRad) * 40;
    const biasY = -24 - Math.cos(windRad) * 14;
    if (layer.speed > 0) {
      const dFar = scaledDur(24, layer.speed);
      const dMid = scaledDur(18, layer.speed);
      const dNear = scaledDur(14, layer.speed);
      cssParts.push(
        `@keyframes ${cls}-dm1 { 0%, 100% { transform: translate(0px, 0px) scale(0.9); opacity: 0.35; } 33% { transform: translate(${num(biasX + 24)}px, ${num(biasY * 0.6)}px) scale(1.12); opacity: 0.95; } 66% { transform: translate(${num(biasX * 0.4 - 20)}px, ${num(biasY)}px) scale(0.98); opacity: 0.68; } }`,
        `@keyframes ${cls}-dm2 { 0%, 100% { transform: translate(0px, 0px) scale(0.94); opacity: 0.42; } 38% { transform: translate(${num(biasX - 22)}px, ${num(-biasY * 0.5)}px) scale(1.08); opacity: 0.88; } 72% { transform: translate(${num(biasX * 0.6 + 18)}px, ${num(biasY * 0.7)}px) scale(0.88); opacity: 0.56; } }`,
        `.${cls}-df0 { animation: ${cls}-dm1 ${num(dFar)}s ease-in-out infinite; transform-box: fill-box; transform-origin: center; }`,
        `.${cls}-df1 { animation: ${cls}-dm2 ${num(dFar * 1.15)}s ease-in-out infinite; transform-box: fill-box; transform-origin: center; }`,
        `.${cls}-dm0 { animation: ${cls}-dm1 ${num(dMid)}s ease-in-out infinite; transform-box: fill-box; transform-origin: center; }`,
        `.${cls}-dm1 { animation: ${cls}-dm2 ${num(dMid * 1.12)}s ease-in-out infinite; transform-box: fill-box; transform-origin: center; }`,
        `.${cls}-dn0 { animation: ${cls}-dm1 ${num(dNear)}s ease-in-out infinite; transform-box: fill-box; transform-origin: center; }`,
        `.${cls}-dn1 { animation: ${cls}-dm2 ${num(dNear * 1.1)}s ease-in-out infinite; transform-box: fill-box; transform-origin: center; }`,
      );
    }

    const emitMotes = (
      target: string[],
      n: number,
      rMin: number,
      rMax: number,
      opMin: number,
      opMax: number,
      clsBase: string,
      durRef: number,
    ) => {
      for (let i = 0; i < n; i += 1) {
        const mxPct = 3 + rand() * 94;
        const myPct = 3 + rand() * 94;
        const r = rMin + rand() * (rMax - rMin);
        const op = opMin + rand() * (opMax - opMin);
        const grad = i % 2 === 0 ? dGradA : dGradB;
        const delay = rand() * durRef;
        const styleAttr =
          layer.speed > 0 ? ` style="animation-delay: -${num(delay)}s;"` : "";
        target.push(
          `<circle class="${clsBase}${i % 2}" cx="${num(mxPct)}%" cy="${num(myPct)}%" r="${num(r)}" fill="url(#${grad})" opacity="${num(op, 3)}"${styleAttr}/>`,
        );
      }
    };

    emitMotes(farPlane, farCount, 1.4, 2.6, 0.34, 0.62, `${cls}-df`, scaledDur(24, layer.speed));
    emitMotes(midPlane, midCount, 3.0, 5.2, 0.42, 0.78, `${cls}-dm`, scaledDur(18, layer.speed));
    emitMotes(nearPlane, nearCount, 6.0, 10.5, 0.24, 0.48, `${cls}-dn`, scaledDur(14, layer.speed));
  } else {
    // fogDrifts: Perlin-warped drifting mist curtains across 3 depth planes
    const fogFilterId = `${pfx}-fperlin`;
    const fGradA = `${pfx}-fga`;
    const fGradB = `${pfx}-fgb`;
    const dispScale = clamp(34 + glow * 26, 26, 68);

    defsParts.push(
      `<filter id="${fogFilterId}" x="-20%" y="-25%" width="140%" height="150%" color-interpolation-filters="sRGB">` +
        `<feGaussianBlur in="SourceGraphic" stdDeviation="16" result="soft"/>` +
        `<feTurbulence type="fractalNoise" baseFrequency="0.006 0.014" numOctaves="3" seed="${Math.abs((layer.seed | 0) % 997) + 3}" result="noise"/>` +
        `<feDisplacementMap in="soft" in2="noise" scale="${num(dispScale)}" xChannelSelector="R" yChannelSelector="G"/>` +
      `</filter>`,
      `<linearGradient id="${fGradA}" x1="0%" y1="0%" x2="100%" y2="0%"><stop offset="0%" stop-color="${c0}" stop-opacity="0"/><stop offset="28%" stop-color="${c0}" stop-opacity="${num(clamp(0.24 + glow * 0.22, 0.12, 0.56), 3)}"/><stop offset="56%" stop-color="${c2}" stop-opacity="${num(clamp(0.28 + glow * 0.24, 0.14, 0.6), 3)}"/><stop offset="84%" stop-color="${c1}" stop-opacity="${num(clamp(0.18 + glow * 0.16, 0.08, 0.42), 3)}"/><stop offset="100%" stop-color="${c1}" stop-opacity="0"/></linearGradient>`,
      `<linearGradient id="${fGradB}" x1="0%" y1="0%" x2="100%" y2="12%"><stop offset="0%" stop-color="${c1}" stop-opacity="0"/><stop offset="34%" stop-color="${c1}" stop-opacity="${num(clamp(0.22 + glow * 0.2, 0.1, 0.5), 3)}"/><stop offset="68%" stop-color="${c0}" stop-opacity="${num(clamp(0.26 + glow * 0.2, 0.12, 0.54), 3)}"/><stop offset="100%" stop-color="${c0}" stop-opacity="0"/></linearGradient>`,
    );

    const ribbonCount = clamp(Math.max(3, Math.round(densityRaw / 14)), 3, 12);
    const driftSign = Math.sin(windRad) >= 0 ? 1 : -1;
    const driftAmt = (70 + Math.abs(Math.sin(windRad)) * 90) * driftSign;

    if (layer.speed > 0) {
      const dFar = scaledDur(46, layer.speed);
      const dMid = scaledDur(34, layer.speed);
      const dNear = scaledDur(24, layer.speed);
      cssParts.push(
        `@keyframes ${cls}-fg1 { 0%, 100% { transform: translate(${num(-driftAmt * 0.5)}px, 0px); opacity: 0.72; } 50% { transform: translate(${num(driftAmt * 0.5)}px, -12px); opacity: 1; } }`,
        `@keyframes ${cls}-fg2 { 0%, 100% { transform: translate(${num(driftAmt * 0.45)}px, 8px); opacity: 0.68; } 50% { transform: translate(${num(-driftAmt * 0.45)}px, -10px); opacity: 0.96; } }`,
        `.${cls}-ff { animation: ${cls}-fg1 ${num(dFar)}s ease-in-out infinite; }`,
        `.${cls}-fm { animation: ${cls}-fg2 ${num(dMid)}s ease-in-out infinite; }`,
        `.${cls}-fn { animation: ${cls}-fg1 ${num(dNear)}s ease-in-out infinite; }`,
      );
    }

    for (let i = 0; i < ribbonCount; i += 1) {
      const bandY = 180 + (i / Math.max(1, ribbonCount - 1)) * 680 + (rand() - 0.5) * 60;
      const bandH = 95 + rand() * 110;
      const bandW = 760 + rand() * 440;
      const bandX = -160 + rand() * 380;
      const grad = i % 2 === 0 ? fGradA : fGradB;
      const d = `M ${num(bandX)} ${num(bandY + bandH * 0.6)} C ${num(bandX + bandW * 0.28)} ${num(bandY - bandH * 0.2)} ${num(bandX + bandW * 0.68)} ${num(bandY + bandH * 0.24)} ${num(bandX + bandW)} ${num(bandY + bandH * 0.48)} C ${num(bandX + bandW * 0.72)} ${num(bandY + bandH * 1.15)} ${num(bandX + bandW * 0.32)} ${num(bandY + bandH * 0.96)} ${num(bandX)} ${num(bandY + bandH * 0.6)} Z`;
      const planeIdx = i % 3;
      const planeCls = planeIdx === 0 ? `${cls}-ff` : planeIdx === 1 ? `${cls}-fm` : `${cls}-fn`;
      const el = `<path class="${planeCls}" filter="url(#${fogFilterId})" d="${d}" fill="url(#${grad})"/>`;
      if (planeIdx === 0) farPlane.push(el);
      else if (planeIdx === 1) midPlane.push(el);
      else nearPlane.push(el);
    }
  }

  // Optional window glass condensation droplets & vertical trails (aspect-safe percentage anchors)
  let dropletsMarkup = "";
  if (layer.glassDroplets) {
    const dropGradId = `${pfx}-drg`;
    const trailGradId = `${pfx}-drt`;
    defsParts.push(
      `<radialGradient id="${dropGradId}" cx="42%" cy="66%" r="54%"><stop offset="0%" stop-color="#ffffff" stop-opacity="${num(clamp(0.32 + glow * 0.32, 0.2, 0.72), 3)}"/><stop offset="56%" stop-color="${c0}" stop-opacity="0.22"/><stop offset="88%" stop-color="${c2}" stop-opacity="0.34"/><stop offset="100%" stop-color="${c0}" stop-opacity="0"/></radialGradient>`,
      `<linearGradient id="${trailGradId}" x1="0%" y1="0%" x2="0%" y2="100%"><stop offset="0%" stop-color="${c0}" stop-opacity="0"/><stop offset="65%" stop-color="${c0}" stop-opacity="0.22"/><stop offset="100%" stop-color="#ffffff" stop-opacity="0.42"/></linearGradient>`,
    );

    if (layer.speed > 0) {
      const creepDur = scaledDur(16, layer.speed);
      cssParts.push(
        `@keyframes ${cls}-dcreep { 0% { transform: translateY(0px); opacity: 0.72; } 78% { transform: translateY(42px); opacity: 0.88; } 100% { transform: translateY(58px); opacity: 0; } }`,
        `.${cls}-dslide { animation: ${cls}-dcreep ${num(creepDur)}s ease-in infinite; }`,
      );
    }

    const dropParts: string[] = [];
    const dropRand = mulberry32(((layer.seed | 0) + 9137) ^ 0x51a3);
    for (let i = 0; i < 16; i += 1) {
      const dxPct = 5 + dropRand() * 90;
      const dyPct = 7 + dropRand() * 82;
      const rx = 2.2 + dropRand() * 3.8;
      const ry = rx * (1.18 + dropRand() * 0.3);
      dropParts.push(
        `<svg x="${num(dxPct)}%" y="${num(dyPct)}%" overflow="visible"><ellipse cx="0" cy="0" rx="${num(rx)}" ry="${num(ry)}" fill="url(#${dropGradId})"/><circle cx="${num(-rx * 0.24)}" cy="${num(-ry * 0.26)}" r="${num(Math.max(0.6, rx * 0.22))}" fill="#ffffff" fill-opacity="0.58"/></svg>`,
      );
    }
    for (let t = 0; t < 5; t += 1) {
      const txPct = 11 + t * 19.5 + (dropRand() - 0.5) * 7;
      const tyPct = 12 + dropRand() * 34;
      const tLen = 110 + dropRand() * 140;
      const wobble = (dropRand() - 0.5) * 14;
      const delay = dropRand() * 12;
      const styleAttr =
        layer.speed > 0 ? ` style="animation-delay: -${num(delay)}s;"` : "";
      dropParts.push(
        `<svg x="${num(txPct)}%" y="${num(tyPct)}%" overflow="visible"><g class="${cls}-dslide"${styleAttr}>` +
          `<path d="M 0 0 C ${num(wobble)} ${num(tLen * 0.35)} ${num(-wobble * 0.7)} ${num(tLen * 0.7)} ${num(wobble * 0.3)} ${num(tLen)}" fill="none" stroke="url(#${trailGradId})" stroke-width="1.5" stroke-linecap="round"/>` +
          `<ellipse cx="${num(wobble * 0.3)}" cy="${num(tLen + 2)}" rx="2.6" ry="3.6" fill="url(#${dropGradId})"/>` +
        `</g></svg>`,
      );
    }
    dropletsMarkup = `<g data-weather-droplets="true">${dropParts.join("")}</g>`;
  }

  const midFilterAttr =
    kind === "snow" || kind === "petals" || kind === "embers" || kind === "dustMotes"
      ? ` filter="url(#${midBlurId})"`
      : "";
  const nearFilterAttr =
    kind === "rain" || kind === "snow" || kind === "petals" || kind === "embers" || kind === "dustMotes"
      ? ` filter="url(#${nearBlurId})"`
      : "";

  const planesCore = [
    `<g data-depth-plane="far">${farPlane.join("")}</g>`,
    `<g data-depth-plane="mid"${midFilterAttr}>${midPlane.join("")}</g>`,
    `<g data-depth-plane="near"${nearFilterAttr}>${nearPlane.join("")}</g>`,
  ].join("");

  const inner = usesViewBox
    ? `<g${regionMask.maskAttr} data-weather-kind="${escAttr(kind)}" data-weather-density="${densityRaw}"><svg x="0" y="0" width="100%" height="100%" viewBox="0 0 1000 1000" preserveAspectRatio="none">${planesCore}</svg>${dropletsMarkup}</g>`
    : `<g${regionMask.maskAttr} data-weather-kind="${escAttr(kind)}" data-weather-density="${densityRaw}">${planesCore}${dropletsMarkup}</g>`;

  return {
    defs: defsParts.join("\n"),
    css: cssParts.join("\n"),
    body: wrapLayer(layer, cls, inner),
  };
}

function renderCustomSceneElement(
  el: SceneElementSpec,
  index: number,
  speed: number,
  cls: string,
  pfx: string,
  fallbackColor: string,
  defsParts: string[],
  cssParts: string[],
): string {
  const sc = clamp(el.scale, 0.1, 10);
  const col = safeColor(el.color, fallbackColor);
  const op = clamp(el.opacity, 0, 1);
  const elCls = `${cls}-ce${index}`;
  const glowId = `${pfx}-ceg${index}`;

  let animCls = "";
  if (el.animated && speed > 0) {
    animCls = ` class="${elCls}"`;
    if (el.kind === "lantern" || el.kind === "foliage") {
      const dur = scaledDur(6.4 + (index % 3) * 1.4, speed);
      cssParts.push(
        `@keyframes ${elCls}-kf { 0%, 100% { transform: rotate(-2.5deg); } 50% { transform: rotate(2.5deg); } }`,
        `.${elCls} { transform-origin: 0px -22px; animation: ${elCls}-kf ${num(dur)}s ease-in-out infinite; }`,
      );
    } else if (el.kind === "boat") {
      const dur = scaledDur(7.5, speed);
      cssParts.push(
        `@keyframes ${elCls}-kf { 0%, 100% { transform: translateY(0px) rotate(-1.2deg); } 50% { transform: translateY(-4px) rotate(1.4deg); } }`,
        `.${elCls} { transform-origin: 0px 0px; animation: ${elCls}-kf ${num(dur)}s ease-in-out infinite; }`,
      );
    } else if (el.kind === "beam") {
      const dur = scaledDur(11, speed);
      cssParts.push(
        `@keyframes ${elCls}-kf { 0%, 100% { transform: rotate(-9deg); opacity: 0.72; } 50% { transform: rotate(9deg); opacity: 1; } }`,
        `.${elCls} { transform-origin: 0px 0px; animation: ${elCls}-kf ${num(dur)}s ease-in-out infinite; }`,
      );
    } else {
      const dur = scaledDur(5.2 + (index % 4) * 1.1, speed);
      cssParts.push(
        `@keyframes ${elCls}-kf { 0%, 100% { opacity: 0.74; } 50% { opacity: 1; } }`,
        `.${elCls} { animation: ${elCls}-kf ${num(dur)}s ease-in-out infinite; }`,
      );
    }
  }

  let shape = "";
  switch (el.kind) {
    case "lantern":
      defsParts.push(
        `<radialGradient id="${glowId}" cx="50%" cy="50%" r="50%"><stop offset="0%" stop-color="#ffffff" stop-opacity="0.9"/><stop offset="35%" stop-color="${col}" stop-opacity="0.58"/><stop offset="100%" stop-color="${col}" stop-opacity="0"/></radialGradient>`,
      );
      shape =
        `<circle cx="0" cy="4" r="44" fill="url(#${glowId})"/>` +
        `<line x1="0" y1="-26" x2="0" y2="-11" stroke="${col}" stroke-width="1.2" stroke-opacity="0.65"/>` +
        `<rect x="-6" y="-12" width="12" height="3" rx="1" fill="#1b1514"/>` +
        `<ellipse cx="0" cy="4" rx="11" ry="15" fill="${col}" fill-opacity="0.92"/>` +
        `<ellipse cx="0" cy="4" rx="6" ry="10" fill="#fff7e6" fill-opacity="0.62"/>` +
        `<path d="M -9 0 Q 0 2 9 0 M -9 7 Q 0 9 9 7" fill="none" stroke="#1b1514" stroke-width="0.9" stroke-opacity="0.45"/>` +
        `<rect x="-5" y="18" width="10" height="3" rx="1" fill="#1b1514"/>`;
      break;
    case "windowGlow":
      defsParts.push(
        `<radialGradient id="${glowId}" cx="50%" cy="50%" r="50%"><stop offset="0%" stop-color="${col}" stop-opacity="0.72"/><stop offset="65%" stop-color="${col}" stop-opacity="0.18"/><stop offset="100%" stop-color="${col}" stop-opacity="0"/></radialGradient>`,
      );
      shape =
        `<ellipse cx="0" cy="0" rx="46" ry="38" fill="url(#${glowId})"/>` +
        `<rect x="-14" y="-18" width="28" height="36" rx="2" fill="${col}" fill-opacity="0.78"/>` +
        `<path d="M 0 -18 L 0 18 M -14 0 L 14 0" stroke="#0c0e14" stroke-width="1.8" stroke-opacity="0.55"/>`;
      break;
    case "beam":
      defsParts.push(
        `<linearGradient id="${glowId}" x1="0%" y1="50%" x2="100%" y2="50%"><stop offset="0%" stop-color="${col}" stop-opacity="0.55"/><stop offset="55%" stop-color="${col}" stop-opacity="0.18"/><stop offset="100%" stop-color="${col}" stop-opacity="0"/></linearGradient>`,
      );
      shape = `<path d="M 0 -6 L 260 -62 L 260 62 L 0 6 Z" fill="url(#${glowId})"/>`;
      break;
    case "torii":
      shape =
        `<path d="M -64 -52 Q 0 -38 64 -52 L 58 -42 Q 0 -30 -58 -42 Z" fill="${col}"/>` +
        `<rect x="-48" y="-32" width="96" height="7" rx="1.5" fill="${col}"/>` +
        `<rect x="-4" y="-42" width="8" height="14" fill="${col}"/>` +
        `<path d="M -34 -42 L -40 52 L -31 52 L -26 -42 Z" fill="${col}"/>` +
        `<path d="M 34 -42 L 40 52 L 31 52 L 26 -42 Z" fill="${col}"/>`;
      break;
    case "pagoda":
      shape =
        `<line x1="0" y1="-74" x2="0" y2="-50" stroke="${col}" stroke-width="2.2"/>` +
        `<path d="M -26 -44 Q 0 -54 26 -44 L 18 -38 L -18 -38 Z" fill="${col}"/>` +
        `<rect x="-13" y="-38" width="26" height="16" fill="${col}"/>` +
        `<path d="M -36 -20 Q 0 -30 36 -20 L 26 -14 L -26 -14 Z" fill="${col}"/>` +
        `<rect x="-18" y="-14" width="36" height="18" fill="${col}"/>` +
        `<path d="M -46 6 Q 0 -4 46 6 L 34 12 L -34 12 Z" fill="${col}"/>` +
        `<rect x="-24" y="12" width="48" height="26" fill="${col}"/>`;
      break;
    case "lighthouse":
      shape =
        `<path d="M -14 48 L -9 -28 L 9 -28 L 14 48 Z" fill="${col}"/>` +
        `<rect x="-13" y="-33" width="26" height="5" fill="${col}"/>` +
        `<rect x="-8" y="-46" width="16" height="13" fill="#fff4d2" fill-opacity="0.88"/>` +
        `<path d="M -11 -46 Q 0 -62 11 -46 Z" fill="${col}"/>`;
      break;
    case "arch":
      shape =
        `<path d="M -52 54 L -52 -10 C -52 -46 -26 -64 0 -64 C 26 -64 52 -46 52 -10 L 52 54" fill="none" stroke="${col}" stroke-width="3.2"/>` +
        `<path d="M -44 54 L -44 -10 C -44 -38 -22 -54 0 -54 C 22 -54 44 -38 44 -10 L 44 54" fill="none" stroke="${col}" stroke-width="1.2" stroke-opacity="0.65"/>`;
      break;
    case "foliage":
      shape =
        `<path d="M 0 -24 C 6 -2 12 16 4 42" fill="none" stroke="${col}" stroke-width="1.6"/>` +
        `<path d="M 2 -12 C 18 -18 26 -8 10 -2 Z" fill="${col}" fill-opacity="0.85"/>` +
        `<path d="M 4 2 C -14 -4 -22 6 -6 12 Z" fill="${col}" fill-opacity="0.8"/>` +
        `<path d="M 7 14 C 22 10 28 20 12 24 Z" fill="${col}" fill-opacity="0.82"/>` +
        `<path d="M 6 24 C -10 22 -18 32 -3 36 Z" fill="${col}" fill-opacity="0.75"/>`;
      break;
    case "sign":
      defsParts.push(
        `<radialGradient id="${glowId}" cx="50%" cy="50%" r="50%"><stop offset="0%" stop-color="${col}" stop-opacity="0.52"/><stop offset="100%" stop-color="${col}" stop-opacity="0"/></radialGradient>`,
      );
      shape =
        `<ellipse cx="0" cy="0" rx="28" ry="48" fill="url(#${glowId})"/>` +
        `<rect x="-11" y="-34" width="22" height="68" rx="3" fill="#0c1118" stroke="${col}" stroke-width="1.8"/>` +
        `<path d="M -5 -22 L 5 -22 M 0 -22 L 0 -10 M -6 -2 L 6 -2 M -5 6 L 5 6 M -4 16 L 4 16 M 0 12 L 0 24" stroke="${col}" stroke-width="1.8" stroke-linecap="round"/>`;
      break;
    case "boat":
      shape =
        `<path d="M -28 2 L 28 2 L 19 11 L -20 11 Z" fill="${col}"/>` +
        `<line x1="-2" y1="2" x2="-2" y2="-24" stroke="${col}" stroke-width="1.6"/>` +
        `<path d="M -1 -22 L 16 -3 L -1 -3 Z" fill="${col}" fill-opacity="0.72"/>`;
      break;
  }

  return `<svg x="${num(el.x)}%" y="${num(el.y)}%" overflow="visible"><g data-scene-element="${escAttr(el.kind)}" data-element-id="${escAttr(el.id)}" transform="scale(${num(sc, 3)})" opacity="${num(op, 3)}"><g${animCls}>${shape}</g></g></svg>`;
}

function renderArchitecturalScene(
  layer: ArchitecturalSceneLayer,
  mode: ThemeMode,
  cls: string,
  pfx: string,
): RenderedSvgParts {
  const hyPct = clamp(layer.horizonY, 10, 95);
  const hy = hyPct * 10;
  const detail = layer.detailLevel ?? "standard";
  const showBeam = layer.showLightBeam !== false;

  const ambient = safeColor(
    layer.ambientLightColor,
    mode === "dark" ? "#3b65a8" : "#dce8dc",
  );
  const accent = safeColor(
    layer.accentLightColor,
    mode === "dark" ? "#ebb866" : "#b86b52",
  );
  const struct = safeColor(
    layer.structureColor,
    mode === "dark" ? "#101622" : "#3a4a42",
  );
  const struct2 = safeColor(
    layer.secondaryStructureColor,
    mode === "dark" ? "#090d14" : "#5a6c62",
  );
  const refl = safeColor(layer.reflectionColor, accent);

  const defsParts: string[] = [];
  const cssParts: string[] = [];
  // Split architecture:
  // - stripParts render in full-bleed horizon-locked 1000x1000 preserveAspectRatio="none"
  //   so horizonY aligns pixel-perfectly with waterSurface across 1280x800 and 440x800.
  // - landmarkParts render in percentage-anchored aspect-safe <svg x="...%" y="...%" overflow="visible">
  //   so architectural towers, domes, torii, arches, foliage, and lanterns keep true proportions
  //   and never crop off-screen on wide or narrow viewports.
  const stripParts: string[] = [];
  const landmarkParts: string[] = [];

  const xformCss = buildCssTransformRule(layer, cls);
  if (xformCss) cssParts.push(xformCss);
  cssParts.push(
    `@media (max-width: 640px) { .${cls}-lm { transform: scale(0.72); } }`,
    `@media (max-width: 500px) { .${cls}-lm { transform: scale(0.6); } }`,
  );

  const softBlurId = `${pfx}-asbl`;
  const wideBlurId = `${pfx}-awbl`;
  const skyGradId = `${pfx}-asky`;
  defsParts.push(
    `<filter id="${softBlurId}" x="-45%" y="-45%" width="190%" height="190%" color-interpolation-filters="sRGB"><feGaussianBlur stdDeviation="8"/></filter>`,
    `<filter id="${wideBlurId}" x="-50%" y="-50%" width="200%" height="200%" color-interpolation-filters="sRGB"><feGaussianBlur stdDeviation="20"/></filter>`,
    `<linearGradient id="${skyGradId}" x1="0%" y1="0%" x2="0%" y2="100%"><stop offset="0%" stop-color="${ambient}" stop-opacity="0"/><stop offset="56%" stop-color="${ambient}" stop-opacity="${mode === "dark" ? "0.22" : "0.34"}"/><stop offset="100%" stop-color="${ambient}" stop-opacity="0"/></linearGradient>`,
  );

  stripParts.push(
    `<rect x="-40" y="${num(Math.max(-40, hy - 340))}" width="1080" height="440" fill="url(#${skyGradId})"/>`,
  );

  if (layer.sceneKind === "rainyWindow") {
    const beamGrad = `${pfx}-rwbm`;
    const sillGlow = `${pfx}-rwsg`;
    const bokehGradA = `${pfx}-rwbka`;
    const bokehGradB = `${pfx}-rwbkb`;
    const roofGrad = `${pfx}-rwrf`;
    const isLight = mode === "light";
    defsParts.push(
      `<linearGradient id="${beamGrad}" x1="10%" y1="0%" x2="88%" y2="100%"><stop offset="0%" stop-color="${accent}" stop-opacity="${isLight ? "0.24" : "0.18"}"/><stop offset="58%" stop-color="${ambient}" stop-opacity="${isLight ? "0.14" : "0.08"}"/><stop offset="100%" stop-color="${ambient}" stop-opacity="0"/></linearGradient>`,
      `<radialGradient id="${sillGlow}" cx="50%" cy="50%" r="50%"><stop offset="0%" stop-color="#fffdf8" stop-opacity="0.92"/><stop offset="28%" stop-color="${accent}" stop-opacity="0.58"/><stop offset="68%" stop-color="${accent}" stop-opacity="0.16"/><stop offset="100%" stop-color="${accent}" stop-opacity="0"/></radialGradient>`,
      `<radialGradient id="${bokehGradA}" cx="50%" cy="50%" r="50%"><stop offset="0%" stop-color="${accent}" stop-opacity="${isLight ? "0.42" : "0.48"}"/><stop offset="55%" stop-color="${accent}" stop-opacity="${isLight ? "0.18" : "0.2"}"/><stop offset="100%" stop-color="${accent}" stop-opacity="0"/></radialGradient>`,
      `<radialGradient id="${bokehGradB}" cx="50%" cy="50%" r="50%"><stop offset="0%" stop-color="${refl}" stop-opacity="${isLight ? "0.4" : "0.46"}"/><stop offset="55%" stop-color="${refl}" stop-opacity="${isLight ? "0.16" : "0.18"}"/><stop offset="100%" stop-color="${refl}" stop-opacity="0"/></radialGradient>`,
      `<linearGradient id="${roofGrad}" x1="0%" y1="0%" x2="0%" y2="100%"><stop offset="0%" stop-color="${struct2}" stop-opacity="${isLight ? "0.28" : "0.52"}"/><stop offset="100%" stop-color="${struct2}" stop-opacity="${isLight ? "0.44" : "0.82"}"/></linearGradient>`,
    );

    // Layered distant gabled/hipped rooftops in soft aerial perspective (no blocky flat stair-steps)
    const skyY = clamp(hy, 420, 780);
    stripParts.push(
      // Far atmospheric hill & distant gabled ridge
      `<path d="M -40 1020 L -40 ${num(skyY + 24)} C 120 ${num(skyY - 38)} 290 ${num(skyY - 20)} 470 ${num(skyY + 12)} C 660 ${num(skyY - 46)} 840 ${num(skyY - 26)} 1040 ${num(skyY + 10)} L 1040 1020 Z" fill="${ambient}" fill-opacity="${isLight ? "0.42" : "0.22"}"/>`,
      // Midground traditional pitched & gabled Japanese/European twilight rooftops
      `<path d="M -40 1020 L -40 ${num(skyY + 70)} L 52 ${num(skyY + 70)} L 118 ${num(skyY + 14)} L 184 ${num(skyY + 70)} L 218 ${num(skyY + 70)} L 260 ${num(skyY + 34)} L 336 ${num(skyY + 34)} L 372 ${num(skyY + 86)} L 598 ${num(skyY + 96)} L 654 ${num(skyY + 36)} L 728 ${num(skyY + 36)} L 774 ${num(skyY + 74)} L 818 ${num(skyY + 74)} L 878 ${num(skyY + 18)} L 946 ${num(skyY + 72)} L 1040 ${num(skyY + 62)} L 1040 1020 Z" fill="url(#${roofGrad})"/>`,
    );

    // Circular out-of-focus bokeh streetlamps/blossom lights outside the pane
    const bokehDots =
      detail === "minimal"
        ? [
            { x: 14, y: hyPct - 4, r: 30, g: bokehGradA },
            { x: 86, y: hyPct - 6, r: 34, g: bokehGradB },
          ]
        : [
            { x: 11, y: hyPct - 5, r: 34, g: bokehGradA },
            { x: 22, y: hyPct + 4, r: 22, g: bokehGradB },
            { x: 31, y: hyPct - 10, r: 24, g: bokehGradA },
            { x: 71, y: hyPct - 9, r: 32, g: bokehGradB },
            { x: 83, y: hyPct - 2, r: 28, g: bokehGradA },
            ...(detail === "rich"
              ? [
                  { x: 17, y: hyPct + 12, r: 18, g: bokehGradA },
                  { x: 78, y: hyPct + 11, r: 22, g: bokehGradB },
                  { x: 91, y: hyPct - 8, r: 20, g: bokehGradA },
                ]
              : []),
          ];
    for (const b of bokehDots) {
      landmarkParts.push(
        `<svg x="${num(b.x)}%" y="${num(b.y)}%" overflow="visible"><circle cx="0" cy="0" r="${num(b.r)}" fill="url(#${b.g})"/></svg>`,
      );
    }

    if (showBeam) {
      stripParts.push(
        `<path d="M 80 0 L 420 0 L 820 920 L 470 920 Z" fill="url(#${beamGrad})"/>`,
      );
    }

    // Perimeter wooden window framing & outer mullions (keeping central 72% wide open!)
    const sillY = 924;
    const frameOp = isLight ? "0.78" : "0.94";
    stripParts.push(
      // Outer jambs & header
      `<rect x="0" y="0" width="34" height="1000" fill="${struct}" fill-opacity="${frameOp}"/>`,
      `<rect x="966" y="0" width="34" height="1000" fill="${struct}" fill-opacity="${frameOp}"/>`,
      `<rect x="0" y="0" width="1000" height="42" fill="${struct}" fill-opacity="${frameOp}"/>`,
      // Slender perimeter mullions pushed cleanly to outer edges (x=142 and x=858)
      `<rect x="136" y="38" width="10" height="${num(sillY - 34)}" fill="${struct}" fill-opacity="${isLight ? "0.52" : "0.8"}"/>`,
      `<rect x="854" y="38" width="10" height="${num(sillY - 34)}" fill="${struct}" fill-opacity="${isLight ? "0.52" : "0.8"}"/>`,
      `<rect x="30" y="154" width="940" height="10" fill="${struct}" fill-opacity="${isLight ? "0.5" : "0.78"}"/>`,
      // Warm beveled windowsill apron at bottom
      `<rect x="0" y="${num(sillY - 10)}" width="1000" height="14" fill="${struct}" fill-opacity="${frameOp}"/>`,
      `<rect x="0" y="${num(sillY + 4)}" width="1000" height="${num(1000 - sillY)}" fill="${struct2}" fill-opacity="${frameOp}"/>`,
      `<line x1="34" y1="${num(sillY - 9)}" x2="966" y2="${num(sillY - 9)}" stroke="${accent}" stroke-width="1.6" stroke-opacity="${isLight ? "0.55" : "0.34"}"/>`,
    );

    if (detail === "rich") {
      // Delicate corner blossom branch peeking outside upper-left glass
      landmarkParts.push(
        `<svg x="3%" y="5%" overflow="visible"><g class="${cls}-lm" opacity="${isLight ? "0.55" : "0.68"}">` +
          `<path d="M 0 18 C 52 24 102 42 152 72" fill="none" stroke="${struct}" stroke-width="2.4" stroke-linecap="round"/>` +
          `<path d="M 68 32 C 88 18 112 16 132 22" fill="none" stroke="${struct}" stroke-width="1.5" stroke-linecap="round"/>` +
          `<circle cx="72" cy="30" r="6" fill="${refl}" fill-opacity="0.72"/>` +
          `<circle cx="114" cy="20" r="5" fill="${accent}" fill-opacity="0.68"/>` +
          `<circle cx="144" cy="68" r="6.5" fill="${refl}" fill-opacity="0.75"/>` +
          `<circle cx="96" cy="48" r="4.5" fill="${accent}" fill-opacity="0.65"/>` +
        `</g></svg>`,
      );
    }

    if (detail !== "minimal") {
      // Sculpted warm wooden/brass shoji table lantern perched cleanly on right windowsill
      const lanCls = `${cls}-rwlan`;
      if (layer.speed > 0) {
        const dur = scaledDur(5.4, layer.speed);
        cssParts.push(
          `@keyframes ${lanCls}-kf { 0%, 100% { opacity: 0.86; } 50% { opacity: 1; } }`,
          `.${lanCls} { animation: ${lanCls}-kf ${num(dur)}s ease-in-out infinite; }`,
        );
      }
      landmarkParts.push(
        `<svg x="90%" y="91.5%" overflow="visible"><g class="${cls}-lm ${lanCls}">` +
          `<circle cx="0" cy="-32" r="78" fill="url(#${sillGlow})"/>` +
          // Stepped plinth base
          `<rect x="-20" y="-6" width="40" height="6" rx="1.5" fill="${struct}"/>` +
          `<rect x="-15" y="-11" width="30" height="5" rx="1" fill="${struct2}"/>` +
          // Tapered glass & wood lantern body
          `<path d="M -13 -11 L -16 -46 L 16 -46 L 13 -11 Z" fill="${accent}" fill-opacity="0.34" stroke="${struct}" stroke-width="2.2"/>` +
          `<line x1="-5" y1="-46" x2="-4" y2="-11" stroke="${struct}" stroke-width="1.2" stroke-opacity="0.72"/>` +
          `<line x1="5" y1="-46" x2="4" y2="-11" stroke="${struct}" stroke-width="1.2" stroke-opacity="0.72"/>` +
          // Warm candle flame heart
          `<ellipse cx="0" cy="-26" rx="6.5" ry="11" fill="${accent}" fill-opacity="0.9"/>` +
          `<ellipse cx="0" cy="-24" rx="3" ry="6" fill="#fffdf6" fill-opacity="0.92"/>` +
          // Curved pitched lantern cap + finial ring
          `<path d="M -21 -46 Q 0 -62 21 -46 Z" fill="${struct}"/>` +
          `<circle cx="0" cy="-60" r="3.2" fill="none" stroke="${struct}" stroke-width="1.6"/>` +
        `</g></svg>`,
      );
    }
  } else if (layer.sceneKind === "japaneseShrine") {
    const lanGlow = `${pfx}-jslg`;
    const pathRefl = `${pfx}-jspr`;
    defsParts.push(
      `<radialGradient id="${lanGlow}" cx="50%" cy="50%" r="50%"><stop offset="0%" stop-color="#fff8e8" stop-opacity="0.9"/><stop offset="30%" stop-color="${accent}" stop-opacity="0.52"/><stop offset="68%" stop-color="${accent}" stop-opacity="0.14"/><stop offset="100%" stop-color="${accent}" stop-opacity="0"/></radialGradient>`,
      `<linearGradient id="${pathRefl}" x1="0%" y1="0%" x2="0%" y2="100%"><stop offset="0%" stop-color="${refl}" stop-opacity="0.36"/><stop offset="55%" stop-color="${refl}" stop-opacity="0.12"/><stop offset="100%" stop-color="${refl}" stop-opacity="0"/></linearGradient>`,
    );

    // Misty Kyoto mountain ridge & ground plane locked to exact horizonY
    stripParts.push(
      `<path d="M -40 1020 L -40 ${num(hy - 48)} C 140 ${num(hy - 134)} 320 ${num(hy - 84)} 520 ${num(hy - 118)} C 720 ${num(hy - 148)} 890 ${num(hy - 88)} 1040 ${num(hy - 116)} L 1040 1020 Z" fill="${struct2}" fill-opacity="0.72"/>`,
      `<rect x="-40" y="${num(hy)}" width="1080" height="${num(1020 - hy)}" fill="${struct2}"/>`,
    );

    if (detail !== "minimal") {
      // Wet stone approach path (sando) & warm reflection centered directly under Torii (x=72%)
      stripParts.push(
        `<path d="M 648 ${num(hy + 32)} L 792 ${num(hy + 32)} L 868 1020 L 572 1020 Z" fill="${struct}" fill-opacity="0.58"/>`,
        `<path filter="url(#${softBlurId})" d="M 656 ${num(hy + 38)} L 784 ${num(hy + 38)} L 826 ${num(Math.min(1010, hy + 240))} L 614 ${num(Math.min(1010, hy + 240))} Z" fill="url(#${pathRefl})"/>`,
      );
    }

    // Tiered pagoda anchored cleanly at (20%, horizonY%) — stays proportionate & visible on 440x800
    const tiers = detail === "rich" ? 4 : detail === "standard" ? 3 : 2;
    const pagodaParts: string[] = [];
    for (let t = 0; t < tiers; t += 1) {
      const w = 104 - t * 18;
      const tierY = -36 - t * 42;
      pagodaParts.push(
        `<rect x="${num(-w * 0.34)}" y="${num(tierY)}" width="${num(w * 0.68)}" height="32" fill="${struct}"/>`,
        `<path d="M ${num(-w * 0.66)} ${num(tierY + 4)} Q ${num(-w * 0.25)} ${num(tierY - 12)} 0 ${num(tierY - 16)} Q ${num(w * 0.25)} ${num(tierY - 12)} ${num(w * 0.66)} ${num(tierY + 4)} L ${num(w * 0.48)} ${num(tierY + 11)} L ${num(-w * 0.48)} ${num(tierY + 11)} Z" fill="${struct}"/>`,
      );
      if (detail !== "minimal") {
        pagodaParts.push(
          `<rect x="-6" y="${num(tierY + 11)}" width="12" height="10" rx="1" fill="${accent}" fill-opacity="0.34"/>`,
        );
      }
    }
    const topSpireY = -36 - tiers * 42;
    pagodaParts.push(
      `<line x1="0" y1="${num(topSpireY - 14)}" x2="0" y2="${num(topSpireY + 28)}" stroke="${struct}" stroke-width="3" stroke-linecap="round"/>`,
      `<rect x="-44" y="-6" width="88" height="16" fill="${struct}"/>`,
    );
    landmarkParts.push(
      `<svg x="20%" y="${num(hyPct + 1)}%" overflow="visible"><g class="${cls}-lm" data-shrine-part="pagoda">${pagodaParts.join("")}</g></svg>`,
    );

    // Proportionate vermilion Torii gate anchored at (72%, horizonY + 4%)
    // All vermilion members share ONE outer <g opacity="0.86" fill="${accent}"> so pillar/lintel overlaps NEVER double-compound!
    const toriiH = 232;
    const swayCls = `${cls}-jslan`;
    if (detail !== "minimal" && layer.speed > 0) {
      const dur = scaledDur(7.2, layer.speed);
      cssParts.push(
        `@keyframes ${swayCls}-kf { 0%, 100% { transform: rotate(-2.2deg); } 50% { transform: rotate(2.2deg); } }`,
        `.${swayCls} { transform-box: fill-box; transform-origin: 50% 0%; animation: ${swayCls}-kf ${num(dur)}s ease-in-out infinite; }`,
      );
    }

    const toriiLanterns =
      detail !== "minimal"
        ? [-104, 104]
            .map(
              (lx) =>
                `<g class="${swayCls}">` +
                  `<line x1="${lx}" y1="${num(-toriiH + 58)}" x2="${lx}" y2="${num(-toriiH + 68)}" stroke="${struct}" stroke-width="1.6"/>` +
                  `<circle cx="${lx}" cy="${num(-toriiH + 82)}" r="48" fill="url(#${lanGlow})"/>` +
                  `<rect x="${lx - 5}" y="${num(-toriiH + 67)}" width="10" height="3" rx="1" fill="${struct}"/>` +
                  `<ellipse cx="${lx}" cy="${num(-toriiH + 82)}" rx="10" ry="14" fill="${accent}" fill-opacity="0.94"/>` +
                  `<ellipse cx="${lx}" cy="${num(-toriiH + 82)}" rx="5.2" ry="9" fill="#fff8e8" fill-opacity="0.78"/>` +
                  `<rect x="${lx - 4}" y="${num(-toriiH + 95)}" width="8" height="3" rx="1" fill="${struct}"/>` +
                `</g>`,
            )
            .join("")
        : "";

    landmarkParts.push(
      `<svg x="72%" y="${num(hyPct + 4)}%" overflow="visible"><g class="${cls}-lm" data-shrine-part="torii">` +
        // Unified vermilion body (zero overlap rectangles!)
        `<g fill="${accent}" opacity="0.86">` +
          `<path d="M -132 ${num(-toriiH + 2)} Q 0 ${num(-toriiH + 22)} 132 ${num(-toriiH + 2)} L 126 ${num(-toriiH + 14)} Q 0 ${num(-toriiH + 32)} -126 ${num(-toriiH + 14)} Z"/>` +
          `<rect x="-112" y="${num(-toriiH + 46)}" width="224" height="14" rx="2"/>` +
          `<path d="M -78 ${num(-toriiH + 16)} L -88 0 L -68 0 L -60 ${num(-toriiH + 16)} Z"/>` +
          `<path d="M 78 ${num(-toriiH + 16)} L 88 0 L 68 0 L 60 ${num(-toriiH + 16)} Z"/>` +
        `</g>` +
        // Dark kasagi roof cap, central gakuzuka tablet & nemaki stone base collars
        `<path d="M -146 ${num(-toriiH - 14)} Q 0 ${num(-toriiH + 12)} 146 ${num(-toriiH - 14)} L 136 ${num(-toriiH + 4)} Q 0 ${num(-toriiH + 24)} -136 ${num(-toriiH + 4)} Z" fill="${struct}"/>` +
        `<rect x="-9" y="${num(-toriiH + 20)}" width="18" height="30" rx="1.5" fill="${struct}" stroke="${accent}" stroke-width="1.1" stroke-opacity="0.55"/>` +
        `<rect x="-93" y="-24" width="28" height="26" rx="2" fill="${struct}"/>` +
        `<rect x="65" y="-24" width="28" height="26" rx="2" fill="${struct}"/>` +
        toriiLanterns +
      `</g></svg>`,
    );

    if (detail === "rich") {
      // Top corner pine boughs (never cropped!) + sculpted traditional stone lantern (toro)
      landmarkParts.push(
        `<svg x="0%" y="0%" overflow="visible"><g class="${cls}-lm" fill="${struct}" fill-opacity="0.82">` +
          `<path d="M -10 -4 C 68 12 146 34 212 68 C 158 64 114 58 66 64 C 102 82 138 96 168 112 C 108 102 52 94 -10 104 Z"/>` +
        `</g></svg>`,
        `<svg x="100%" y="0%" overflow="visible"><g class="${cls}-lm" fill="${struct}" fill-opacity="0.78">` +
          `<path d="M 10 -4 C -62 16 -134 38 -196 66 C -144 62 -102 58 -58 64 C -92 80 -122 92 -152 106 C -96 98 -44 92 10 98 Z"/>` +
        `</g></svg>`,
        `<svg x="37%" y="${num(hyPct + 6)}%" overflow="visible"><g class="${cls}-lm" data-shrine-part="toro">` +
          `<circle cx="0" cy="-42" r="34" fill="url(#${lanGlow})"/>` +
          // Stepped base (kiso) & tapered shaft (sao)
          `<path d="M -18 0 L -14 -8 L 14 -8 L 18 0 Z" fill="${struct}"/>` +
          `<path d="M -7 -8 L -5 -30 L 5 -30 L 7 -8 Z" fill="${struct}"/>` +
          // Flared middle platform (chudai)
          `<path d="M -14 -30 L -11 -35 L 11 -35 L 14 -30 Z" fill="${struct}"/>` +
          // Carved firebox (hibukuro) with warm inner glow
          `<rect x="-9" y="-48" width="18" height="13" rx="1" fill="${struct}"/>` +
          `<rect x="-5" y="-45" width="10" height="8" rx="1" fill="${accent}" fill-opacity="0.9"/>` +
          `<rect x="-2.5" y="-43.5" width="5" height="5" rx="0.5" fill="#fff8e8" fill-opacity="0.78"/>` +
          // Upturned sweeping pagoda roof cap (kasa) & lotus finial (hoju)
          `<path d="M -21 -47 Q -8 -54 0 -61 Q 8 -54 21 -47 L 15 -45 L -15 -45 Z" fill="${struct}"/>` +
          `<circle cx="0" cy="-63" r="2.8" fill="${struct}"/>` +
        `</g></svg>`,
      );
    }
  } else if (layer.sceneKind === "lighthouseCoast") {
    const beamGradL = `${pfx}-lhbl`;
    const beamGradR = `${pfx}-lhbr`;
    const lanternGlow = `${pfx}-lhlg`;
    const foamGrad = `${pfx}-lhfm`;
    defsParts.push(
      `<linearGradient id="${beamGradL}" x1="100%" y1="50%" x2="0%" y2="50%"><stop offset="0%" stop-color="#fff8e0" stop-opacity="0.56"/><stop offset="22%" stop-color="${accent}" stop-opacity="0.32"/><stop offset="68%" stop-color="${accent}" stop-opacity="0.09"/><stop offset="100%" stop-color="${accent}" stop-opacity="0"/></linearGradient>`,
      `<linearGradient id="${beamGradR}" x1="0%" y1="50%" x2="100%" y2="50%"><stop offset="0%" stop-color="#fff8e0" stop-opacity="0.46"/><stop offset="30%" stop-color="${accent}" stop-opacity="0.2"/><stop offset="100%" stop-color="${accent}" stop-opacity="0"/></linearGradient>`,
      `<radialGradient id="${lanternGlow}" cx="50%" cy="50%" r="50%"><stop offset="0%" stop-color="#ffffff" stop-opacity="0.96"/><stop offset="28%" stop-color="${accent}" stop-opacity="0.64"/><stop offset="68%" stop-color="${accent}" stop-opacity="0.16"/><stop offset="100%" stop-color="${accent}" stop-opacity="0"/></radialGradient>`,
      `<linearGradient id="${foamGrad}" x1="0%" y1="0%" x2="100%" y2="0%"><stop offset="0%" stop-color="${ambient}" stop-opacity="0"/><stop offset="35%" stop-color="#ffffff" stop-opacity="0.28"/><stop offset="100%" stop-color="${ambient}" stop-opacity="0"/></linearGradient>`,
    );

    // Distant left headland & sea stack locked to exact horizonY
    if (detail === "rich") {
      stripParts.push(
        `<path d="M -20 ${num(hy + 2)} C 30 ${num(hy - 30)} 110 ${num(hy - 36)} 188 ${num(hy + 2)} Z" fill="${struct2}" fill-opacity="0.72"/>`,
        `<path d="M 212 ${num(hy + 2)} L 222 ${num(hy - 42)} L 238 ${num(hy - 34)} L 250 ${num(hy + 2)} Z" fill="${struct2}" fill-opacity="0.68"/>`,
      );
    }

    // Sculpted rocky headland, lighthouse tower, keeper's cottage & sweeping beacon anchored
    // at EXACT (77%, horizonY%) — aligns pixel-perfectly with waterSurface(horizonY, lightColumnX: 77)
    // on BOTH 1280x800 AND 440x800!
    const cliffH = 44;
    const towerH = 196;
    const lanternY = -cliffH - towerH - 16;

    const beamCls = `${cls}-lhbeam`;
    if (showBeam && layer.speed > 0) {
      const dur = scaledDur(14, layer.speed);
      cssParts.push(
        `@keyframes ${beamCls}-kf { 0%, 100% { transform: rotate(-6deg) scaleX(0.92); opacity: 0.72; } 45% { transform: rotate(4deg) scaleX(1.06); opacity: 1; } 78% { transform: rotate(-2deg) scaleX(0.84); opacity: 0.54; } }`,
        `.${beamCls} { transform-origin: 0px ${num(lanternY)}px; animation: ${beamCls}-kf ${num(dur)}s ease-in-out infinite; }`,
      );
    }

    const beamMarkup = showBeam
      ? `<g class="${beamCls}" data-lighthouse-beam="true" filter="url(#${softBlurId})">` +
          `<path d="M 0 ${num(lanternY - 7)} L -760 ${num(lanternY - 112)} L -760 ${num(lanternY + 90)} L 0 ${num(lanternY + 7)} Z" fill="url(#${beamGradL})"/>` +
          `<path d="M 0 ${num(lanternY - 5)} L 340 ${num(lanternY - 54)} L 340 ${num(lanternY + 46)} L 0 ${num(lanternY + 5)} Z" fill="url(#${beamGradR})"/>` +
        `</g>`
      : "";

    const cottageMarkup =
      detail !== "minimal"
        ? `<g data-lighthouse-part="cottage">` +
            `<path d="M 36 ${num(-cliffH - 18)} L 60 ${num(-cliffH - 36)} L 84 ${num(-cliffH - 18)} L 84 ${num(-cliffH + 4)} L 36 ${num(-cliffH + 4)} Z" fill="${struct}"/>` +
            `<rect x="48" y="${num(-cliffH - 14)}" width="9" height="10" rx="1" fill="${accent}" fill-opacity="0.88"/>` +
            `<rect x="64" y="${num(-cliffH - 14)}" width="9" height="10" rx="1" fill="${accent}" fill-opacity="0.74"/>` +
          `</g>`
        : "";

    landmarkParts.push(
      `<svg x="77%" y="${num(hyPct)}%" overflow="visible"><g class="${cls}-lm">` +
        beamMarkup +
        // Rocky headland rising cleanly ABOVE the waterline (y = 0 is exact horizonY!)
        `<path d="M -185 3 L -132 -14 L -88 -34 L -42 ${num(-cliffH - 4)} L 98 ${num(-cliffH - 2)} L 190 -24 L 360 3 Z" fill="${struct}"/>` +
        `<path d="M -154 3 L -96 -18 L -34 -12 L 42 -28 L 138 -14 L 260 3 Z" fill="${struct2}" fill-opacity="0.78"/>` +
        // Subtle coastal sea-foam waterline seam
        `<line x1="-195" y1="2" x2="185" y2="2" stroke="url(#${foamGrad})" stroke-width="2" stroke-linecap="round"/>` +
        cottageMarkup +
        // Striped tapered lighthouse tower + gallery + glazed lantern room
        `<g data-lighthouse-part="tower">` +
          `<rect x="-26" y="${num(-cliffH - 10)}" width="52" height="14" rx="2" fill="${struct2}"/>` +
          `<path d="M -22 ${num(-cliffH - 8)} L -14 ${num(-cliffH - towerH)} L 14 ${num(-cliffH - towerH)} L 22 ${num(-cliffH - 8)} Z" fill="${struct}"/>` +
          `<path d="M -19 ${num(-cliffH - 52)} L -17 ${num(-cliffH - 84)} L 17 ${num(-cliffH - 84)} L 19 ${num(-cliffH - 52)} Z" fill="${ambient}" fill-opacity="0.48"/>` +
          `<path d="M -16.5 ${num(-cliffH - 122)} L -15 ${num(-cliffH - 154)} L 15 ${num(-cliffH - 154)} L 16.5 ${num(-cliffH - 122)} Z" fill="${ambient}" fill-opacity="0.48"/>` +
          `<rect x="-20" y="${num(-cliffH - towerH - 6)}" width="40" height="7" rx="1.5" fill="${struct2}"/>` +
          `<circle cx="0" cy="${num(lanternY)}" r="54" fill="url(#${lanternGlow})"/>` +
          `<rect x="-12" y="${num(-cliffH - towerH - 28)}" width="24" height="22" rx="2" fill="${accent}" fill-opacity="0.94"/>` +
          `<rect x="-6.5" y="${num(-cliffH - towerH - 24)}" width="13" height="14" rx="1" fill="#ffffff" fill-opacity="0.9"/>` +
          `<path d="M -15 ${num(-cliffH - towerH - 28)} Q 0 ${num(-cliffH - towerH - 48)} 15 ${num(-cliffH - towerH - 28)} Z" fill="${struct2}"/>` +
          `<line x1="0" y1="${num(-cliffH - towerH - 46)}" x2="0" y2="${num(-cliffH - towerH - 59)}" stroke="${struct2}" stroke-width="2" stroke-linecap="round"/>` +
        `</g>` +
      `</g></svg>`,
    );
  } else if (layer.sceneKind === "greenhouseGlass") {
    const rayGrad = `${pfx}-ghray`;
    defsParts.push(
      `<linearGradient id="${rayGrad}" x1="12%" y1="0%" x2="88%" y2="100%"><stop offset="0%" stop-color="${accent}" stop-opacity="${mode === "light" ? "0.32" : "0.24"}"/><stop offset="52%" stop-color="${ambient}" stop-opacity="${mode === "light" ? "0.16" : "0.1"}"/><stop offset="100%" stop-color="${ambient}" stop-opacity="0"/></linearGradient>`,
    );

    // Sunlit volumetric god-rays through vaulted glass panes
    if (showBeam) {
      const rayCls = `${cls}-ghrays`;
      if (layer.speed > 0) {
        const dur = scaledDur(18, layer.speed);
        cssParts.push(
          `@keyframes ${rayCls}-kf { 0%, 100% { opacity: 0.74; } 50% { opacity: 1; } }`,
          `.${rayCls} { animation: ${rayCls}-kf ${num(dur)}s ease-in-out infinite; }`,
        );
      }
      stripParts.push(
        `<g class="${rayCls}" filter="url(#${wideBlurId})">` +
          `<path d="M 80 -20 L 290 -20 L 620 980 L 340 980 Z" fill="url(#${rayGrad})"/>` +
          `<path d="M 380 -20 L 540 -20 L 890 980 L 680 980 Z" fill="url(#${rayGrad})"/>` +
          (detail === "rich"
            ? `<path d="M -20 40 L 120 -20 L 360 980 L 140 980 Z" fill="url(#${rayGrad})"/>`
            : "") +
        `</g>`,
      );
    }

    // Full-frame vaulted Victorian ironwork glass arches (apex at y=28 ALWAYS visible on 1280x800 and 440x800!)
    stripParts.push(
      `<g data-greenhouse-part="ironwork" fill="none" stroke="${struct}">` +
        `<path d="M 34 1020 L 34 310 C 34 118 236 28 500 28 C 764 28 966 118 966 310 L 966 1020" stroke-width="5" stroke-opacity="0.54"/>` +
        `<path d="M 62 1020 L 62 322 C 62 146 250 58 500 58 C 750 58 938 146 938 322 L 938 1020" stroke-width="2" stroke-opacity="0.38"/>` +
        `<path d="M 148 1020 L 148 368 C 148 216 306 138 500 138 C 694 138 852 216 852 368 L 852 1020" stroke-width="1.5" stroke-opacity="0.24"/>` +
        `<line x1="34" y1="310" x2="966" y2="310" stroke-width="2.2" stroke-opacity="0.32"/>` +
        `<line x1="500" y1="28" x2="500" y2="142" stroke-width="2" stroke-opacity="0.38"/>` +
        `<line x1="252" y1="74" x2="306" y2="178" stroke-width="1.4" stroke-opacity="0.28"/>` +
        `<line x1="748" y1="74" x2="694" y2="178" stroke-width="1.4" stroke-opacity="0.28"/>` +
      `</g>`,
    );

    const botSway = `${cls}-ghbot`;
    if (layer.speed > 0) {
      const dur = scaledDur(9.5, layer.speed);
      cssParts.push(
        `@keyframes ${botSway}-kf { 0%, 100% { transform: rotate(-1.6deg); } 50% { transform: rotate(1.6deg); } }`,
        `.${botSway} { transform-box: fill-box; transform-origin: 50% 0%; animation: ${botSway}-kf ${num(dur)}s ease-in-out infinite; }`,
      );
    }

    // Crisp circular spandrel filigree & trailing vines anchored at top corners (never chopped!)
    if (detail === "rich") {
      landmarkParts.push(
        `<svg x="6%" y="7%" overflow="visible"><g class="${cls}-lm" fill="none" stroke="${struct}" stroke-width="1.5" stroke-opacity="0.36">` +
          `<circle cx="28" cy="36" r="22"/><circle cx="28" cy="36" r="10"/><circle cx="68" cy="10" r="12"/>` +
        `</g></svg>`,
        `<svg x="94%" y="7%" overflow="visible"><g class="${cls}-lm" fill="none" stroke="${struct}" stroke-width="1.5" stroke-opacity="0.36">` +
          `<circle cx="-28" cy="36" r="22"/><circle cx="-28" cy="36" r="10"/><circle cx="-68" cy="10" r="12"/>` +
        `</g></svg>`,
      );
    }

    if (detail !== "minimal") {
      landmarkParts.push(
        `<svg x="9%" y="4%" overflow="visible"><g class="${cls}-lm"><g class="${botSway}" fill="${struct}" fill-opacity="0.56">` +
          `<path d="M 0 0 C -8 76 12 148 -4 232" fill="none" stroke="${struct}" stroke-width="1.8" stroke-opacity="0.58"/>` +
          `<path d="M -2 46 C 24 38 34 54 8 62 Z M 2 92 C -26 86 -32 104 -4 110 Z M 6 140 C 32 134 38 152 10 158 Z M -2 188 C -26 184 -30 202 -6 208 Z"/>` +
        `</g></g></svg>`,
        `<svg x="91%" y="4%" overflow="visible"><g class="${cls}-lm"><g class="${botSway}" fill="${struct}" fill-opacity="0.52">` +
          `<path d="M 0 0 C 10 72 -12 142 4 222" fill="none" stroke="${struct}" stroke-width="1.8" stroke-opacity="0.54"/>` +
          `<path d="M 2 44 C -24 38 -32 54 -6 62 Z M -2 90 C 26 84 32 102 4 108 Z M -6 138 C -32 134 -36 152 -8 158 Z M 2 184 C 24 180 28 198 6 204 Z"/>` +
        `</g></g></svg>`,
      );
    }

    // Lush layered corner ferns & palm fronds anchored at bottom-left and bottom-right (ALWAYS visible!)
    landmarkParts.push(
      `<svg x="0%" y="100%" overflow="visible"><g class="${cls}-lm" data-greenhouse-part="foliage">` +
        `<path d="M -12 12 C 18 -118 82 -212 192 -252 C 138 -164 108 -78 112 12 Z" fill="${struct2}" fill-opacity="0.62"/>` +
        `<path d="M -12 12 C 62 -92 154 -152 268 -162 C 182 -106 134 -52 114 12 Z" fill="${struct}" fill-opacity="0.5"/>` +
        `<path d="M -12 12 C -2 -74 36 -144 92 -184 C 62 -114 54 -48 64 12 Z" fill="${struct}" fill-opacity="0.44"/>` +
      `</g></svg>`,
      `<svg x="100%" y="100%" overflow="visible"><g class="${cls}-lm" data-greenhouse-part="foliage">` +
        `<path d="M 12 12 C -18 -118 -82 -212 -192 -252 C -138 -164 -108 -78 -112 12 Z" fill="${struct2}" fill-opacity="0.62"/>` +
        `<path d="M 12 12 C -62 -92 -154 -152 -268 -162 C -182 -106 -134 -52 -114 12 Z" fill="${struct}" fill-opacity="0.5"/>` +
        `<path d="M 12 12 C 2 -74 -36 -144 -92 -184 C -62 -114 -54 -48 -64 12 Z" fill="${struct}" fill-opacity="0.44"/>` +
      `</g></svg>`,
    );
  } else if (layer.sceneKind === "cyberAlley") {
    const wetRefractId = `${pfx}-capl`;
    const reflPoolA = `${pfx}-cara`;
    const reflPoolB = `${pfx}-carb`;
    const alleyGlow = `${pfx}-caag`;
    const signGlowA = `${pfx}-casga`;
    const signGlowB = `${pfx}-casgb`;
    defsParts.push(
      `<filter id="${wetRefractId}" x="-20%" y="-20%" width="140%" height="140%" color-interpolation-filters="sRGB">` +
        `<feGaussianBlur in="SourceGraphic" stdDeviation="4.5" result="soft"/>` +
        `<feTurbulence type="fractalNoise" baseFrequency="0.015 0.065" numOctaves="2" seed="41" result="noise"/>` +
        `<feDisplacementMap in="soft" in2="noise" scale="18" xChannelSelector="R" yChannelSelector="G"/>` +
      `</filter>`,
      `<linearGradient id="${reflPoolA}" x1="0%" y1="0%" x2="0%" y2="100%"><stop offset="0%" stop-color="${accent}" stop-opacity="0.46"/><stop offset="55%" stop-color="${accent}" stop-opacity="0.16"/><stop offset="100%" stop-color="${accent}" stop-opacity="0"/></linearGradient>`,
      `<linearGradient id="${reflPoolB}" x1="0%" y1="0%" x2="0%" y2="100%"><stop offset="0%" stop-color="${refl}" stop-opacity="0.42"/><stop offset="58%" stop-color="${refl}" stop-opacity="0.14"/><stop offset="100%" stop-color="${refl}" stop-opacity="0"/></linearGradient>`,
      `<radialGradient id="${alleyGlow}" cx="50%" cy="50%" r="50%"><stop offset="0%" stop-color="${ambient}" stop-opacity="0.28"/><stop offset="100%" stop-color="${ambient}" stop-opacity="0"/></radialGradient>`,
      `<radialGradient id="${signGlowA}" cx="50%" cy="50%" r="50%"><stop offset="0%" stop-color="${accent}" stop-opacity="0.4"/><stop offset="55%" stop-color="${accent}" stop-opacity="0.14"/><stop offset="100%" stop-color="${accent}" stop-opacity="0"/></radialGradient>`,
      `<radialGradient id="${signGlowB}" cx="50%" cy="50%" r="50%"><stop offset="0%" stop-color="${refl}" stop-opacity="0.38"/><stop offset="55%" stop-color="${refl}" stop-opacity="0.14"/><stop offset="100%" stop-color="${refl}" stop-opacity="0"/></radialGradient>`,
    );

    // Deep vanishing-point haze & stepped perspective alley silhouettes (smooth atmospheric depth, no abrupt top seams)
    stripParts.push(
      `<ellipse filter="url(#${wideBlurId})" cx="500" cy="${num(hy - 40)}" rx="280" ry="200" fill="url(#${alleyGlow})"/>`,
      // Far background city canyon towers
      `<path d="M 190 ${num(hy + 12)} L 190 ${num(hy - 210)} L 285 ${num(hy - 210)} L 285 ${num(hy - 140)} L 365 ${num(hy - 140)} L 365 ${num(hy + 12)} Z" fill="${struct2}" fill-opacity="0.72"/>`,
      `<path d="M 635 ${num(hy + 12)} L 635 ${num(hy - 152)} L 718 ${num(hy - 152)} L 718 ${num(hy - 226)} L 810 ${num(hy - 226)} L 810 ${num(hy + 12)} Z" fill="${struct2}" fill-opacity="0.72"/>`,
      // Stepped foreground left & right building facades framing the alley
      `<path d="M -20 1020 L -20 0 L 118 0 L 118 112 L 178 134 L 178 248 L 216 266 L 216 ${num(hy + 22)} L -20 ${num(hy + 150)} Z" fill="${struct}"/>`,
      `<path d="M 1020 1020 L 1020 0 L 882 0 L 882 104 L 822 128 L 822 238 L 784 258 L 784 ${num(hy + 22)} L 1020 ${num(hy + 150)} Z" fill="${struct}"/>`,
      // Subtle rain-lit cornice & facade edge highlights
      `<path d="M 118 0 L 118 112 L 178 134 L 178 248 L 216 266 L 216 ${num(hy + 20)}" fill="none" stroke="${accent}" stroke-width="1" stroke-opacity="0.22"/>`,
      `<path d="M 882 0 L 882 104 L 822 128 L 822 238 L 784 258 L 784 ${num(hy + 20)}" fill="none" stroke="${refl}" stroke-width="1" stroke-opacity="0.22"/>`,
      // Rain-slicked asphalt floor anchored at exact horizonY
      `<rect x="-20" y="${num(hy + 20)}" width="1040" height="${num(1000 - hy)}" fill="${struct2}"/>`,
    );

    if (detail === "rich") {
      // Sagging overhead alley cables visible near top + integrated multi-pane facade window clusters
      stripParts.push(
        `<g fill="none" stroke="${struct2}" stroke-width="1.4" stroke-opacity="0.82">` +
          `<path d="M 118 68 Q 500 154 882 62"/>` +
          `<path d="M 178 158 Q 500 222 822 152"/>` +
        `</g>`,
        `<g opacity="0.34">` +
          `<rect x="34" y="180" width="14" height="24" rx="1" fill="${accent}"/><rect x="56" y="180" width="14" height="24" rx="1" fill="${accent}" fill-opacity="0.5"/>` +
          `<rect x="34" y="222" width="14" height="24" rx="1" fill="${accent}" fill-opacity="0.45"/>` +
          `<rect x="930" y="168" width="14" height="24" rx="1" fill="${refl}"/><rect x="952" y="168" width="14" height="24" rx="1" fill="${refl}" fill-opacity="0.5"/>` +
          `<rect x="952" y="210" width="14" height="24" rx="1" fill="${refl}" fill-opacity="0.45"/>` +
        `</g>`,
      );
    }

    // Perlin-warped wet asphalt reflection pools aligned directly below the two vertical signs (x=22% and x=78%)
    stripParts.push(
      `<g data-alley-part="reflections" filter="url(#${wetRefractId})">` +
        `<path d="M 186 ${num(hy + 24)} L 258 ${num(hy + 24)} L 236 ${num(Math.min(1000, hy + 300))} L 136 ${num(Math.min(1000, hy + 300))} Z" fill="url(#${reflPoolA})"/>` +
        `<path d="M 742 ${num(hy + 24)} L 814 ${num(hy + 24)} L 864 ${num(Math.min(1000, hy + 296))} L 764 ${num(Math.min(1000, hy + 296))} Z" fill="url(#${reflPoolB})"/>` +
        (detail !== "minimal"
          ? `<path d="M 454 ${num(hy + 22)} L 546 ${num(hy + 22)} L 568 ${num(Math.min(990, hy + 220))} L 432 ${num(Math.min(990, hy + 220))} Z" fill="${ambient}" fill-opacity="0.16"/>`
          : "") +
      `</g>`,
    );

    if (showBeam) {
      const spotG = `${pfx}-casp`;
      defsParts.push(
        `<linearGradient id="${spotG}" x1="50%" y1="0%" x2="50%" y2="100%"><stop offset="0%" stop-color="${refl}" stop-opacity="0.18"/><stop offset="100%" stop-color="${refl}" stop-opacity="0"/></linearGradient>`,
      );
      stripParts.push(
        `<path filter="url(#${wideBlurId})" d="M 442 ${num(hy - 180)} L 558 ${num(hy - 180)} L 680 ${num(hy + 40)} L 320 ${num(hy + 40)} Z" fill="url(#${spotG})"/>`,
      );
    }

    // Aspect-safe refined vertical rain-noir signs anchored cleanly on left & right walls
    const signCls = `${cls}-casign`;
    if (layer.speed > 0) {
      const dur = scaledDur(8.4, layer.speed);
      cssParts.push(
        `@keyframes ${signCls}-kf { 0%, 100% { opacity: 0.94; } 48% { opacity: 0.84; } 50% { opacity: 0.72; } 52% { opacity: 0.96; } }`,
        `.${signCls} { animation: ${signCls}-kf ${num(dur)}s ease-in-out infinite; }`,
      );
    }

    landmarkParts.push(
      // Left coral vertical signboard with mounting brackets, double bezel & architectural geometric glyphs
      `<svg x="22%" y="${num(hyPct - 14)}%" overflow="visible"><g class="${cls}-lm ${signCls}" data-alley-part="signs">` +
        `<ellipse cx="0" cy="0" rx="74" ry="118" fill="url(#${signGlowA})"/>` +
        `<line x1="-26" y1="-54" x2="-18" y2="-54" stroke="${struct2}" stroke-width="3"/><line x1="-26" y1="54" x2="-18" y2="54" stroke="${struct2}" stroke-width="3"/>` +
        `<rect x="-18" y="-76" width="36" height="152" rx="4" fill="${struct2}" stroke="${accent}" stroke-width="1.8" stroke-opacity="0.9"/>` +
        `<rect x="-13" y="-70" width="26" height="140" rx="2" fill="none" stroke="${accent}" stroke-width="0.7" stroke-opacity="0.38"/>` +
        // Stylized top lantern diamond emblem + clean stepped vertical calligraphy motif
        `<path d="M 0 -58 L 7 -48 L 0 -38 L -7 -48 Z" fill="none" stroke="${accent}" stroke-width="1.6"/>` +
        `<path d="M -8 -24 L 8 -24 M -6 -16 L 6 -16 L 6 -2 L -6 -2 Z M 0 -24 L 0 8" fill="none" stroke="${accent}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>` +
        `<path d="M -8 22 L 8 22 M -5 30 L 5 30 M 0 22 L 0 54 M -7 46 Q 0 42 7 46" fill="none" stroke="${accent}" stroke-width="1.7" stroke-linecap="round"/>` +
      `</g></svg>`,
      // Right rain-cyan vertical signboard
      `<svg x="78%" y="${num(hyPct - 12)}%" overflow="visible"><g class="${cls}-lm ${signCls}" data-alley-part="signs">` +
        `<ellipse cx="0" cy="0" rx="70" ry="110" fill="url(#${signGlowB})"/>` +
        `<line x1="16" y1="-48" x2="24" y2="-48" stroke="${struct2}" stroke-width="3"/><line x1="16" y1="48" x2="24" y2="48" stroke="${struct2}" stroke-width="3"/>` +
        `<rect x="-16" y="-68" width="32" height="136" rx="4" fill="${struct2}" stroke="${refl}" stroke-width="1.8" stroke-opacity="0.9"/>` +
        `<rect x="-11" y="-62" width="22" height="124" rx="2" fill="none" stroke="${refl}" stroke-width="0.7" stroke-opacity="0.38"/>` +
        `<circle cx="0" cy="-46" r="6" fill="none" stroke="${refl}" stroke-width="1.6"/>` +
        `<path d="M -7 -26 L 7 -26 M -7 -14 L 7 -14 M -7 -26 L -7 -4 M 7 -26 L 7 -4 M -5 -4 L 5 -4" fill="none" stroke="${refl}" stroke-width="1.6" stroke-linecap="round"/>` +
        `<path d="M -7 12 L 7 12 M 0 12 L 0 44 M -6 26 L 6 26 M -8 44 L 8 44" fill="none" stroke="${refl}" stroke-width="1.6" stroke-linecap="round"/>` +
      `</g></svg>`,
    );
  } else {
    // desertObservatory: eroded natural canyon mesas + aspect-safe hemispherical observatory dome
    const slitGlow = `${pfx}-dosg`;
    const guideBeam = `${pfx}-dogb`;
    defsParts.push(
      `<radialGradient id="${slitGlow}" cx="50%" cy="50%" r="50%"><stop offset="0%" stop-color="#fff8e0" stop-opacity="0.92"/><stop offset="34%" stop-color="${accent}" stop-opacity="0.5"/><stop offset="70%" stop-color="${accent}" stop-opacity="0.14"/><stop offset="100%" stop-color="${accent}" stop-opacity="0"/></radialGradient>`,
      `<linearGradient id="${guideBeam}" x1="100%" y1="100%" x2="0%" y2="0%"><stop offset="0%" stop-color="${accent}" stop-opacity="0.28"/><stop offset="55%" stop-color="${ambient}" stop-opacity="0.09"/><stop offset="100%" stop-color="${ambient}" stop-opacity="0"/></linearGradient>`,
    );

    // Eroded natural sandstone mesas & weathered canyon talus slopes (no flat sharp trapezoids!)
    stripParts.push(
      // Far eroded canyon buttes
      `<path d="M -20 1020 L -20 ${num(hy - 18)} C 24 ${num(hy - 22)} 48 ${num(hy - 44)} 78 ${num(hy - 78)} L 106 ${num(hy - 84)} L 138 ${num(hy - 82)} C 168 ${num(hy - 88)} 206 ${num(hy - 84)} 234 ${num(hy - 78)} C 262 ${num(hy - 62)} 288 ${num(hy - 32)} 346 ${num(hy - 18)} C 412 ${num(hy - 12)} 452 ${num(hy - 30)} 488 ${num(hy - 64)} C 524 ${num(hy - 74)} 576 ${num(hy - 68)} 622 ${num(hy - 60)} C 668 ${num(hy - 46)} 696 ${num(hy - 26)} 748 ${num(hy - 20)} C 846 ${num(hy - 24)} 942 ${num(hy - 38)} 1020 ${num(hy - 28)} L 1020 1020 Z" fill="${struct2}" fill-opacity="0.74"/>`,
      // Foreground stepped canyon plateau ridge
      `<path d="M -20 1020 L -20 ${num(hy + 46)} C 80 ${num(hy + 30)} 172 ${num(hy + 28)} 264 ${num(hy + 48)} C 356 ${num(hy + 66)} 448 ${num(hy + 58)} 538 ${num(hy + 44)} C 594 ${num(hy + 32)} 636 ${num(hy + 14)} 684 ${num(hy + 12)} L 866 ${num(hy + 10)} C 932 ${num(hy + 16)} 978 ${num(hy + 34)} 1020 ${num(hy + 44)} L 1020 1020 Z" fill="${struct}"/>`,
      `<path d="M 632 ${num(hy + 16)} C 708 ${num(hy + 10)} 794 ${num(hy + 10)} 876 ${num(hy + 12)}" fill="none" stroke="${accent}" stroke-width="1.2" stroke-opacity="0.26"/>`,
    );

    // Aspect-safe hemispherical astronomical observatory anchored on the canyon plateau at (74%, horizonY + 1%)
    const slitCls = `${cls}-doslit`;
    if (layer.speed > 0) {
      const dur = scaledDur(7.6, layer.speed);
      cssParts.push(
        `@keyframes ${slitCls}-kf { 0%, 100% { opacity: 0.82; } 50% { opacity: 1; } }`,
        `.${slitCls} { animation: ${slitCls}-kf ${num(dur)}s ease-in-out infinite; }`,
      );
    }

    const beamEl = showBeam
      ? `<path filter="url(#${softBlurId})" d="M -16 -120 L -230 -440 L -172 -460 L 0 -124 Z" fill="url(#${guideBeam})"/>`
      : "";

    landmarkParts.push(
      `<svg x="74%" y="${num(hyPct + 1.5)}%" overflow="visible"><g class="${cls}-lm" data-observatory-part="dome">` +
        beamEl +
        // Warm interior slit radiance (radial gradient — zero filter clipping)
        `<circle class="${slitCls}" cx="-14" cy="-106" r="64" fill="url(#${slitGlow})"/>` +
        // Low support wing + glowing control-room window
        `<rect x="52" y="-42" width="70" height="46" rx="2" fill="${struct2}"/>` +
        `<rect x="72" y="-26" width="24" height="9" rx="1" fill="${accent}" fill-opacity="0.78"/>` +
        // Cylindrical masonry drum base
        `<rect x="-70" y="-60" width="140" height="64" rx="2" fill="${struct}"/>` +
        `<line x1="-72" y1="-60" x2="72" y2="-60" stroke="${ambient}" stroke-width="2" stroke-opacity="0.34"/>` +
        // Perfectly circular hemispherical dome
        `<path d="M -66 -60 A 66 66 0 0 1 66 -60 Z" fill="${struct}"/>` +
        `<path d="M -66 -60 A 66 66 0 0 1 66 -60" fill="none" stroke="${ambient}" stroke-width="1.5" stroke-opacity="0.34"/>` +
        // Open shutter slit glowing warmly + angled telescope barrel peeking out
        `<path class="${slitCls}" d="M -23 -120 C -17 -100 -15 -80 -15 -60 L 3 -60 C 3 -80 1 -102 -5 -124 Z" fill="${accent}" fill-opacity="0.86"/>` +
        `<path d="M -8 -94 L -36 -140 L -27 -146 L 1 -100 Z" fill="${struct2}"/>` +
      `</g></svg>`,
    );

    if (detail === "rich") {
      // Secondary circular auxiliary dome perched on distant left sandstone mesa
      landmarkParts.push(
        `<svg x="16%" y="${num(hyPct - 8)}%" overflow="visible"><g class="${cls}-lm">` +
          `<rect x="-22" y="-16" width="44" height="20" fill="${struct2}"/>` +
          `<path d="M -20 -16 A 20 20 0 0 1 20 -16 Z" fill="${struct2}"/>` +
          `<path d="M -20 -16 A 20 20 0 0 1 20 -16" fill="none" stroke="${ambient}" stroke-width="1" stroke-opacity="0.28"/>` +
        `</g></svg>`,
      );
    }
  }

  // Render any custom editable elements (aspect-safe percentage anchors)
  if (layer.elements && layer.elements.length > 0) {
    const customEls: string[] = [];
    for (let i = 0; i < layer.elements.length; i += 1) {
      customEls.push(
        renderCustomSceneElement(
          layer.elements[i],
          i,
          layer.speed,
          cls,
          pfx,
          accent,
          defsParts,
          cssParts,
        ),
      );
    }
    landmarkParts.push(`<g data-scene-elements="custom">${customEls.join("")}</g>`);
  }

  const inner =
    `<g data-architectural-scene="${escAttr(layer.sceneKind)}" data-detail-level="${escAttr(detail)}">` +
      `<svg x="0" y="0" width="100%" height="100%" viewBox="0 0 1000 1000" preserveAspectRatio="none">${stripParts.join("")}</svg>` +
      `${landmarkParts.join("")}` +
    `</g>`;

  return {
    defs: defsParts.join("\n"),
    css: cssParts.join("\n"),
    body: wrapLayer(layer, cls, inner),
  };
}

function renderWaterSurface(
  layer: WaterSurfaceLayer,
  mode: ThemeMode,
  cls: string,
  pfx: string,
): RenderedSvgParts {
  const hy = clamp(layer.horizonY, 0, 98) * 10;
  const waterH = Math.max(20, 1000 - hy);
  const deep = safeColor(layer.deepColor, mode === "dark" ? "#060b14" : "#3a556e");
  const shallow = safeColor(layer.shallowColor, mode === "dark" ? "#14273d" : "#7fa4bf");
  const refl = safeColor(layer.reflectionColor, mode === "dark" ? "#9dc4f2" : "#e8f3fa");
  const colX = clamp(layer.lightColumnX, 0, 100) * 10;
  const caustic = clamp(layer.causticIntensity, 0, 1);
  const waveScale = clamp(layer.waveScale, 0.1, 10);

  const defsParts: string[] = [];
  const cssParts: string[] = [];
  const bodyParts: string[] = [];

  const baseGradId = `${pfx}-wbase`;
  const mistGradId = `${pfx}-wmist`;
  const colGradId = `${pfx}-wcol`;
  const causticGradId = `${pfx}-wcaust`;
  const refractFilterId = `${pfx}-wref`;
  const blurFilterId = `${pfx}-wbl`;
  const clipId = `${pfx}-wclip`;

  const freqX = clamp(0.011 / Math.sqrt(waveScale), 0.003, 0.035);
  const freqY = clamp(0.048 / Math.sqrt(waveScale), 0.012, 0.12);
  const dispScale = clamp(waveScale * 15, 4, 54);

  defsParts.push(
    `<clipPath id="${clipId}"><rect x="-60" y="${num(hy)}" width="1120" height="${num(waterH + 60)}"/></clipPath>`,
    `<filter id="${blurFilterId}" x="-15%" y="-20%" width="130%" height="140%" color-interpolation-filters="sRGB"><feGaussianBlur stdDeviation="3.2"/></filter>`,
    `<filter id="${refractFilterId}" x="-15%" y="-15%" width="130%" height="130%" color-interpolation-filters="sRGB">` +
      `<feTurbulence type="fractalNoise" baseFrequency="${num(freqX, 4)} ${num(freqY, 4)}" numOctaves="3" seed="31" result="noise"/>` +
      `<feDisplacementMap in="SourceGraphic" in2="noise" scale="${num(dispScale)}" xChannelSelector="R" yChannelSelector="G"/>` +
    `</filter>`,
    `<linearGradient id="${baseGradId}" x1="0%" y1="0%" x2="0%" y2="100%">` +
      `<stop offset="0%" stop-color="${shallow}" stop-opacity="0.94"/>` +
      `<stop offset="38%" stop-color="${shallow}" stop-opacity="0.72"/>` +
      `<stop offset="100%" stop-color="${deep}" stop-opacity="0.98"/>` +
    `</linearGradient>`,
    `<linearGradient id="${mistGradId}" x1="0%" y1="0%" x2="0%" y2="100%">` +
      `<stop offset="0%" stop-color="${refl}" stop-opacity="${num(clamp(0.18 + caustic * 0.24, 0.1, 0.52), 3)}"/>` +
      `<stop offset="100%" stop-color="${refl}" stop-opacity="0"/>` +
    `</linearGradient>`,
    `<linearGradient id="${colGradId}" x1="0%" y1="0%" x2="0%" y2="100%">` +
      `<stop offset="0%" stop-color="#ffffff" stop-opacity="${num(clamp(0.24 + caustic * 0.36, 0.12, 0.68), 3)}"/>` +
      `<stop offset="34%" stop-color="${refl}" stop-opacity="${num(clamp(0.2 + caustic * 0.32, 0.1, 0.58), 3)}"/>` +
      `<stop offset="82%" stop-color="${refl}" stop-opacity="${num(clamp(caustic * 0.16, 0.03, 0.24), 3)}"/>` +
      `<stop offset="100%" stop-color="${refl}" stop-opacity="0"/>` +
    `</linearGradient>`,
    `<linearGradient id="${causticGradId}" x1="0%" y1="0%" x2="100%" y2="0%">` +
      `<stop offset="0%" stop-color="${refl}" stop-opacity="0"/>` +
      `<stop offset="22%" stop-color="${refl}" stop-opacity="${num(clamp(caustic * 0.44, 0.04, 0.52), 3)}"/>` +
      `<stop offset="50%" stop-color="#ffffff" stop-opacity="${num(clamp(caustic * 0.38, 0.04, 0.48), 3)}"/>` +
      `<stop offset="78%" stop-color="${refl}" stop-opacity="${num(clamp(caustic * 0.42, 0.04, 0.5), 3)}"/>` +
      `<stop offset="100%" stop-color="${refl}" stop-opacity="0"/>` +
    `</linearGradient>`,
  );

  const caustClsA = `${cls}-wca`;
  const caustClsB = `${cls}-wcb`;
  const glintCls = `${cls}-wgl`;
  if (layer.speed > 0) {
    const durA = scaledDur(11, layer.speed);
    const durB = scaledDur(15, layer.speed);
    const durG = scaledDur(6.8, layer.speed);
    cssParts.push(
      `@keyframes ${caustClsA}-kf { 0%, 100% { transform: translateX(-20px); opacity: 0.64; } 50% { transform: translateX(22px); opacity: 1; } }`,
      `@keyframes ${caustClsB}-kf { 0%, 100% { transform: translateX(18px); opacity: 0.58; } 50% { transform: translateX(-20px); opacity: 0.94; } }`,
      `@keyframes ${glintCls}-kf { 0%, 100% { transform: translateX(-7px) scaleX(0.94); opacity: 0.56; } 50% { transform: translateX(7px) scaleX(1.06); opacity: 0.98; } }`,
      `.${caustClsA} { animation: ${caustClsA}-kf ${num(durA)}s ease-in-out infinite; }`,
      `.${caustClsB} { animation: ${caustClsB}-kf ${num(durB)}s ease-in-out infinite; }`,
      `.${glintCls} { transform-box: fill-box; transform-origin: center; animation: ${glintCls}-kf ${num(durG)}s ease-in-out infinite; }`,
    );
  }

  // Base deep-to-shallow water plane + horizon sheen
  bodyParts.push(
    `<rect x="-40" y="${num(hy)}" width="1080" height="${num(waterH + 40)}" fill="url(#${baseGradId})"/>`,
    `<rect x="-40" y="${num(hy)}" width="1080" height="${num(Math.min(72, waterH * 0.28))}" fill="url(#${mistGradId})"/>`,
  );

  // Caustic ribbons spanning water plane inside stationary Perlin refraction filter
  const causticRibbons: string[] = [];
  if (caustic > 0.01) {
    const ribbonCount = 6;
    for (let i = 0; i < ribbonCount; i += 1) {
      const frac = (i + 0.5) / ribbonCount;
      const ry = hy + frac * waterH * 0.9;
      const amp = (4 + frac * 10) * clamp(waveScale, 0.4, 3);
      const sw = 1.1 + frac * 2.2;
      const d = `M -80 ${num(ry)} C 180 ${num(ry - amp)} 380 ${num(ry + amp)} 640 ${num(ry - amp * 0.7)} C 820 ${num(ry + amp * 0.8)} 960 ${num(ry - amp * 0.4)} 1080 ${num(ry)}`;
      causticRibbons.push(
        `<path class="${i % 2 === 0 ? caustClsA : caustClsB}" d="${d}" fill="none" stroke="url(#${causticGradId})" stroke-width="${num(sw)}" stroke-linecap="round"/>`,
      );
    }
  }

  // Shimmering vertical reflection light column centered at lightColumnX
  const topHalfW = 16 + waveScale * 5;
  const botHalfW = 72 + waveScale * 22;
  const glintBars: string[] = [];
  const rand = mulberry32(Math.round(hy * 13 + colX * 7 + waveScale * 100));
  const barCount = 12;
  for (let i = 0; i < barCount; i += 1) {
    const frac = (i + 0.35) / barCount;
    const by = hy + 4 + frac * waterH * 0.9;
    const halfSpan = (topHalfW + (botHalfW - topHalfW) * frac) * (0.65 + rand() * 0.55);
    const jitter = (rand() - 0.5) * halfSpan * 0.45;
    const x1 = colX + jitter - halfSpan;
    const x2 = colX + jitter + halfSpan;
    const sw = 1.2 + frac * 2.6;
    const op = clamp((0.26 + caustic * 0.48) * (1 - frac * 0.48), 0.08, 0.86);
    const delay = (i * 0.65) % 6.8;
    const styleAttr =
      layer.speed > 0 ? ` style="animation-delay: -${num(delay)}s;"` : "";
    glintBars.push(
      `<line class="${glintCls}" x1="${num(x1)}" y1="${num(by)}" x2="${num(x2)}" y2="${num(by)}" stroke="${i % 3 === 0 ? "#ffffff" : refl}" stroke-width="${num(sw)}" stroke-opacity="${num(op, 3)}" stroke-linecap="round"${styleAttr}/>`,
    );
  }

  bodyParts.push(
    `<g clip-path="url(#${clipId})">` +
      `<g filter="url(#${refractFilterId})">` +
        `<path filter="url(#${blurFilterId})" d="M ${num(colX - topHalfW)} ${num(hy)} L ${num(colX + topHalfW)} ${num(hy)} L ${num(colX + botHalfW)} 1020 L ${num(colX - botHalfW)} 1020 Z" fill="url(#${colGradId})"/>` +
        `<g data-water-part="caustics">${causticRibbons.join("")}</g>` +
        `<g data-water-part="light-column">${glintBars.join("")}</g>` +
      `</g>` +
      `<line x1="-40" y1="${num(hy)}" x2="1040" y2="${num(hy)}" stroke="${refl}" stroke-width="1.1" stroke-opacity="${num(clamp(0.18 + caustic * 0.25, 0.1, 0.48), 3)}"/>` +
    `</g>`,
  );

  const xform = buildViewBoxTransform(layer, 1000, 1000);
  const inner = `<svg x="0" y="0" width="100%" height="100%" viewBox="0 0 1000 1000" preserveAspectRatio="none" data-water-horizon="${num(layer.horizonY)}" data-light-column-x="${num(layer.lightColumnX)}"><g${xform}>${bodyParts.join("")}</g></svg>`;

  return {
    defs: defsParts.join("\n"),
    css: cssParts.join("\n"),
    body: wrapLayer(layer, cls, inner),
  };
}

export function renderLayer(
  layer: LayerSpec,
  mode: ThemeMode,
  surface: SurfaceKey,
  idPrefix: string,
): RenderedSvgParts {
  if (!layer.enabled || layer.opacity <= 0) {
    return { defs: "", css: "", body: "" };
  }

  const pfx = `${safeId(idPrefix)}-${safeId(surface)}-${safeId(layer.id)}`;
  const cls = `ts-${pfx}`;
  const responsiveCss = buildResponsiveCss(layer, cls);

  let rendered: RenderedSvgParts;
  switch (layer.type) {
    case "auroraMesh":
      rendered = renderAuroraMesh(layer, mode, cls, pfx);
      break;
    case "dotGrid":
      rendered = renderDotGrid(layer, mode, cls, pfx);
      break;
    case "orbitalAstrolabe":
      rendered = renderOrbitalAstrolabe(layer, mode, cls, pfx);
      break;
    case "celestialBody":
      rendered = renderCelestialBody(layer, mode, cls, pfx);
      break;
    case "scenicLandscape":
      rendered = renderScenicLandscape(layer, mode, cls, pfx);
      break;
    case "pixelArtScene":
      rendered = renderPixelArtScene(layer, mode, cls, pfx);
      break;
    case "silkRibbons":
      rendered = renderSilkRibbons(layer, mode, cls, pfx);
      break;
    case "topographicContours":
      rendered = renderTopographicContours(layer, mode, cls, pfx);
      break;
    case "starfield":
      rendered = renderStarfield(layer, mode, cls, pfx);
      break;
    case "floatingBokeh":
      rendered = renderFloatingBokeh(layer, mode, cls, pfx);
      break;
    case "glidingStreaks":
      rendered = renderGlidingStreaks(layer, mode, cls, pfx);
      break;
    case "readingVeil":
      rendered = renderReadingVeil(layer, mode, cls, pfx);
      break;
    case "svgFragment":
      rendered = renderSvgFragment(layer, cls);
      break;
    case "weatherAtmosphere":
      rendered = renderWeatherAtmosphere(layer, mode, cls, pfx);
      break;
    case "architecturalScene":
      rendered = renderArchitecturalScene(layer, mode, cls, pfx);
      break;
    case "waterSurface":
      rendered = renderWaterSurface(layer, mode, cls, pfx);
      break;
  }

  const combinedCss = [responsiveCss, rendered.css]
    .filter((chunk) => chunk.trim().length > 0)
    .join("\n");

  return {
    defs: rendered.defs,
    css: combinedCss,
    body: rendered.body,
  };
}
