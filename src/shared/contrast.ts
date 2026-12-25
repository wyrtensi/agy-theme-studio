import type {
  ContrastCheck,
  ContrastReport,
  ThemeMode,
  ThemeRecipe,
  WeatherAtmosphereLayer,
} from "./types.ts";

function weatherDefaultPalette(
  kind: WeatherAtmosphereLayer["kind"],
  mode: ThemeMode,
): readonly [string, string, string] {
  switch (kind) {
    case "rain":
      return mode === "dark"
        ? ["#a8c7fa", "#7dd3fc", "#e2efff"]
        : ["#64748b", "#94a3b8", "#cbd5e1"];
    case "snow":
      return mode === "dark"
        ? ["#eef4ff", "#cbdcf7", "#ffffff"]
        : ["#94a3b8", "#cbd5e1", "#e2e8f0"];
    case "petals":
      return mode === "dark"
        ? ["#f2b5c8", "#e88da8", "#fbe0ea"]
        : ["#d98ca4", "#c97490", "#f0bfd0"];
    case "embers":
      return ["#ffcf7a", "#f28a4b", "#fff1c7"];
    case "dustMotes":
      return mode === "dark"
        ? ["#f2d399", "#a8c7fa", "#fff4d9"]
        : ["#b89758", "#6f9c7f", "#d9c293"];
    case "fogDrifts":
      return mode === "dark"
        ? ["#8ca3bf", "#657d9c", "#b8cde3"]
        : ["#cbd5e1", "#e2e8f0", "#f1f5f9"];
  }
}

interface RgbaColor {
  r: number;
  g: number;
  b: number;
  a: number;
}

interface HslColor {
  h: number;
  s: number;
  l: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function parseHexColor(hex: string): RgbaColor {
  const cleaned = hex.trim().replace(/^#/, "");
  if (cleaned.length === 3 || cleaned.length === 4) {
    const r = Number.parseInt(cleaned[0] + cleaned[0], 16);
    const g = Number.parseInt(cleaned[1] + cleaned[1], 16);
    const b = Number.parseInt(cleaned[2] + cleaned[2], 16);
    const a =
      cleaned.length === 4
        ? Number.parseInt(cleaned[3] + cleaned[3], 16) / 255
        : 1;
    if ([r, g, b, a].some((n) => Number.isNaN(n))) {
      throw new Error(`Invalid hex color: ${hex}`);
    }
    return { r, g, b, a };
  }
  if (cleaned.length === 6 || cleaned.length === 8) {
    const r = Number.parseInt(cleaned.slice(0, 2), 16);
    const g = Number.parseInt(cleaned.slice(2, 4), 16);
    const b = Number.parseInt(cleaned.slice(4, 6), 16);
    const a =
      cleaned.length === 8
        ? Number.parseInt(cleaned.slice(6, 8), 16) / 255
        : 1;
    if ([r, g, b, a].some((n) => Number.isNaN(n))) {
      throw new Error(`Invalid hex color: ${hex}`);
    }
    return { r, g, b, a };
  }
  throw new Error(`Invalid hex color: ${hex}`);
}

function rgbToHex(r: number, g: number, b: number): string {
  const toByte = (v: number) =>
    Math.round(clamp(v, 0, 255))
      .toString(16)
      .padStart(2, "0");
  return `#${toByte(r)}${toByte(g)}${toByte(b)}`;
}

function rgbToHsl(r: number, g: number, b: number): HslColor {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const delta = max - min;
  const l = (max + min) / 2;

  if (delta === 0) {
    return { h: 0, s: 0, l };
  }

  const s = l > 0.5 ? delta / (2 - max - min) : delta / (max + min);
  let h = 0;
  if (max === rn) {
    h = ((gn - bn) / delta + (gn < bn ? 6 : 0)) / 6;
  } else if (max === gn) {
    h = ((bn - rn) / delta + 2) / 6;
  } else {
    h = ((rn - gn) / delta + 4) / 6;
  }

  return { h, s, l };
}

function hslToRgb(h: number, s: number, l: number): { r: number; g: number; b: number } {
  const sn = clamp(s, 0, 1);
  const ln = clamp(l, 0, 1);

  if (sn === 0) {
    const v = Math.round(ln * 255);
    return { r: v, g: v, b: v };
  }

  const hueToChannel = (p: number, q: number, tInput: number): number => {
    let t = tInput;
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };

  const q = ln < 0.5 ? ln * (1 + sn) : ln + sn - ln * sn;
  const p = 2 * ln - q;
  const r = hueToChannel(p, q, h + 1 / 3);
  const g = hueToChannel(p, q, h);
  const b = hueToChannel(p, q, h - 1 / 3);

  return {
    r: Math.round(r * 255),
    g: Math.round(g * 255),
    b: Math.round(b * 255),
  };
}

function relativeLuminanceFromRgb(r: number, g: number, b: number): number {
  const linearize = (channel: number): number => {
    const c = channel / 255;
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  return (
    0.2126 * linearize(r) +
    0.7152 * linearize(g) +
    0.0722 * linearize(b)
  );
}

export function compositeOver(
  fgHex: string,
  alpha: number,
  bgHex: string,
): string {
  const fg = parseHexColor(fgHex);
  const bg = parseHexColor(bgHex);
  const effectiveAlpha = clamp(fg.a * clamp(alpha, 0, 1), 0, 1);

  const r = fg.r * effectiveAlpha + bg.r * (1 - effectiveAlpha);
  const g = fg.g * effectiveAlpha + bg.g * (1 - effectiveAlpha);
  const b = fg.b * effectiveAlpha + bg.b * (1 - effectiveAlpha);
  return rgbToHex(r, g, b);
}

export function contrastRatio(fgHex: string, bgHex: string): number {
  const bg = parseHexColor(bgHex);
  const fg = parseHexColor(fgHex);

  const resolvedFg =
    fg.a < 1 ? parseHexColor(compositeOver(fgHex, 1, bgHex)) : fg;

  const lFg = relativeLuminanceFromRgb(resolvedFg.r, resolvedFg.g, resolvedFg.b);
  const lBg = relativeLuminanceFromRgb(bg.r, bg.g, bg.b);

  const lighter = Math.max(lFg, lBg);
  const darker = Math.min(lFg, lBg);
  return (lighter + 0.05) / (darker + 0.05);
}

export function computeChatGlowPeakBg(recipe: ThemeRecipe): string {
  const baseBg = compositeOver(recipe.seeds.background, 1, "#000000");
  const chat = recipe.surfaces.chat;
  if (!chat.enabled) {
    return baseBg;
  }

  const candidates: string[] = [baseBg];

  if (chat.mode === "bundledAsset" || chat.mode === "shader") {
    const surfaceAlpha = clamp(chat.opacity, 0, 1);

    if (chat.bundledAsset?.peakOverlayColor) {
      const peakAlpha = clamp(
        chat.bundledAsset.peakOverlayOpacity ?? 0.35,
        0,
        1,
      );
      if (peakAlpha > 0) {
        candidates.push(
          compositeOver(
            chat.bundledAsset.peakOverlayColor,
            surfaceAlpha * peakAlpha,
            baseBg,
          ),
        );
      }
    }

    if (chat.mode === "shader" && chat.shader) {
      const rawShaderBack =
        chat.shader.colorBack ?? chat.shader.colors[0] ?? baseBg;
      candidates.push(compositeOver(rawShaderBack, surfaceAlpha, baseBg));

      // Reading-center vignette calms shader luminance toward rawShaderBack in shader space,
      // then composites the resulting pixel over baseBg by surfaceAlpha ONCE.
      const centerDamp = clamp(1 - clamp(chat.shader.vignette, 0, 0.85) * 0.94, 0.14, 1);
      for (const color of chat.shader.colors) {
        const shaderPixel = compositeOver(color, centerDamp, rawShaderBack);
        candidates.push(compositeOver(shaderPixel, surfaceAlpha, baseBg));
      }
    }
  } else if (chat.mode === "layered") {
    for (const layer of chat.layers) {
      if (!layer.enabled || layer.opacity <= 0) {
        continue;
      }
      const layerAlpha = clamp(chat.opacity * layer.opacity, 0, 1);

      if (layer.type === "auroraMesh") {
        for (const blob of layer.blobs) {
          if (blob.opacity <= 0) continue;
          candidates.push(
            compositeOver(blob.color, layerAlpha * blob.opacity, baseBg),
          );
        }
      } else if (layer.type === "floatingBokeh") {
        for (const particle of layer.particles) {
          if (particle.opacity <= 0) continue;
          candidates.push(
            compositeOver(particle.color, layerAlpha * particle.opacity, baseBg),
          );
        }
      } else if (layer.type === "celestialBody") {
        const glowColor = layer.atmosphereColor ?? layer.colors[0];
        if (glowColor) {
          candidates.push(compositeOver(glowColor, layerAlpha * 0.45, baseBg));
        }
      } else if (layer.type === "weatherAtmosphere") {
        const glow = clamp(layer.glowIntensity ?? 0.35, 0, 1);
        const weatherAlpha = layerAlpha * Math.max(0.24, glow * 0.45);
        const palette =
          layer.colors.length > 0
            ? layer.colors
            : [...weatherDefaultPalette(layer.kind, recipe.mode), "#ffffff"];
        for (const color of palette) {
          candidates.push(compositeOver(color, weatherAlpha, baseBg));
        }
      } else if (layer.type === "architecturalScene") {
        const sceneAlpha = layerAlpha * 0.35;
        const structureAlpha = layerAlpha * 0.65;
        candidates.push(
          compositeOver(layer.ambientLightColor, sceneAlpha, baseBg),
          compositeOver(layer.accentLightColor, sceneAlpha, baseBg),
          compositeOver(layer.structureColor, structureAlpha, baseBg),
          compositeOver(layer.secondaryStructureColor, structureAlpha, baseBg),
        );
        if (layer.reflectionColor) {
          candidates.push(
            compositeOver(layer.reflectionColor, sceneAlpha, baseBg),
          );
        }
        if (layer.elements) {
          for (const elem of layer.elements) {
            if (elem.opacity <= 0) continue;
            candidates.push(
              compositeOver(
                elem.color,
                layerAlpha * clamp(elem.opacity, 0, 1),
                baseBg,
              ),
            );
          }
        }
      } else if (layer.type === "waterSurface") {
        const waterAlpha =
          layerAlpha * Math.max(0.12, clamp(layer.causticIntensity, 0, 1) * 0.45);
        candidates.push(
          compositeOver(layer.shallowColor, layerAlpha * 0.94, baseBg),
          compositeOver(layer.deepColor, layerAlpha * 0.98, baseBg),
          compositeOver(layer.reflectionColor, waterAlpha, baseBg),
          compositeOver("#ffffff", layerAlpha * 0.12, baseBg),
        );
      }
    }
  } else {
    return baseBg;
  }

  // Pick the glow stop that pushes the background furthest toward washout:
  // brightest stop for dark backgrounds, darkest stop for light backgrounds.
  const baseRgb = parseHexColor(baseBg);
  const baseLum = relativeLuminanceFromRgb(baseRgb.r, baseRgb.g, baseRgb.b);
  const isDarkBg = recipe.mode === "dark" ? true : recipe.mode === "light" ? false : baseLum < 0.5;

  let peakBg = baseBg;
  let peakLum = baseLum;

  for (const candidate of candidates) {
    const rgb = parseHexColor(candidate);
    const lum = relativeLuminanceFromRgb(rgb.r, rgb.g, rgb.b);
    if (isDarkBg ? lum > peakLum : lum < peakLum) {
      peakLum = lum;
      peakBg = candidate;
    }
  }

  return peakBg;
}

export function evaluateThemeContrast(recipe: ThemeRecipe): ContrastReport {
  const bg = compositeOver(recipe.seeds.background, 1, "#000000");
  const cardBg = compositeOver(recipe.seeds.card, 1, bg);
  const glowPeakBg = computeChatGlowPeakBg(recipe);
  const primaryBg = compositeOver(recipe.seeds.primary, 1, bg);

  const pairs: Array<{
    id: string;
    label: string;
    fgKey: string;
    bgKey: string;
    fgColor: string;
    bgColor: string;
    minRatio: number;
  }> = [
    {
      id: "fg/bg",
      label: "Foreground on Background",
      fgKey: "seeds.foreground",
      bgKey: "seeds.background",
      fgColor: recipe.seeds.foreground,
      bgColor: bg,
      minRatio: 4.5,
    },
    {
      id: "fg/card",
      label: "Foreground on Card",
      fgKey: "seeds.foreground",
      bgKey: "seeds.card",
      fgColor: recipe.seeds.foreground,
      bgColor: cardBg,
      minRatio: 4.5,
    },
    {
      id: "fg/glowPeak",
      label: "Foreground on Chat Glow Peak",
      fgKey: "seeds.foreground",
      bgKey: "chat.glowPeak",
      fgColor: recipe.seeds.foreground,
      bgColor: glowPeakBg,
      minRatio: 4.5,
    },
    {
      id: "primaryFg/primary",
      label: "Primary Foreground on Primary",
      fgKey: "seeds.primaryForeground",
      bgKey: "seeds.primary",
      fgColor: recipe.seeds.primaryForeground,
      bgColor: primaryBg,
      minRatio: 4.5,
    },
    {
      id: "code/bg",
      label: "Code Foreground on Background",
      fgKey: "seeds.codeForeground",
      bgKey: "seeds.background",
      fgColor: recipe.seeds.codeForeground,
      bgColor: bg,
      minRatio: 4.5,
    },
    {
      id: "code/card",
      label: "Code Foreground on Card",
      fgKey: "seeds.codeForeground",
      bgKey: "seeds.card",
      fgColor: recipe.seeds.codeForeground,
      bgColor: cardBg,
      minRatio: 4.5,
    },
    {
      id: "code/glowPeak",
      label: "Code Foreground on Chat Glow Peak",
      fgKey: "seeds.codeForeground",
      bgKey: "chat.glowPeak",
      fgColor: recipe.seeds.codeForeground,
      bgColor: glowPeakBg,
      minRatio: 4.5,
    },
    {
      id: "link/bg",
      label: "Link on Background",
      fgKey: "seeds.link",
      bgKey: "seeds.background",
      fgColor: recipe.seeds.link,
      bgColor: bg,
      minRatio: 3.0,
    },
    {
      id: "link/card",
      label: "Link on Card",
      fgKey: "seeds.link",
      bgKey: "seeds.card",
      fgColor: recipe.seeds.link,
      bgColor: cardBg,
      minRatio: 3.0,
    },
    {
      id: "success/bg",
      label: "Success on Background",
      fgKey: "seeds.success",
      bgKey: "seeds.background",
      fgColor: recipe.seeds.success,
      bgColor: bg,
      minRatio: 3.0,
    },
    {
      id: "warning/bg",
      label: "Warning on Background",
      fgKey: "seeds.warning",
      bgKey: "seeds.background",
      fgColor: recipe.seeds.warning,
      bgColor: bg,
      minRatio: 3.0,
    },
    {
      id: "error/bg",
      label: "Error on Background",
      fgKey: "seeds.error",
      bgKey: "seeds.background",
      fgColor: recipe.seeds.error,
      bgColor: bg,
      minRatio: 3.0,
    },
    {
      id: "error/card",
      label: "Error on Card",
      fgKey: "seeds.error",
      bgKey: "seeds.card",
      fgColor: recipe.seeds.error,
      bgColor: cardBg,
      minRatio: 3.0,
    },
    {
      id: "comment/bg",
      label: "Syntax Comment on Background",
      fgKey: "syntax.comment",
      bgKey: "seeds.background",
      fgColor: recipe.syntax.comment,
      bgColor: bg,
      minRatio: 3.0,
    },
    {
      id: "comment/card",
      label: "Syntax Comment on Card",
      fgKey: "syntax.comment",
      bgKey: "seeds.card",
      fgColor: recipe.syntax.comment,
      bgColor: cardBg,
      minRatio: 3.0,
    },
    {
      id: "comment/glowPeak",
      label: "Syntax Comment on Chat Glow Peak",
      fgKey: "syntax.comment",
      bgKey: "chat.glowPeak",
      fgColor: recipe.syntax.comment,
      bgColor: glowPeakBg,
      minRatio: 3.0,
    },
  ];

  const checks: ContrastCheck[] = pairs.map((pair) => {
    const ratio = contrastRatio(pair.fgColor, pair.bgColor);
    const pass = ratio >= pair.minRatio;
    return {
      ...pair,
      ratio,
      pass,
    };
  });

  const warnings = checks
    .filter((c) => !c.pass)
    .map(
      (c) =>
        `${c.id} contrast ${c.ratio.toFixed(2)}:1 is below WCAG AA ${c.minRatio.toFixed(1)}:1 (${c.fgColor} on ${c.bgColor})`,
    );

  return {
    pass: warnings.length === 0,
    glowPeakBg,
    checks,
    warnings,
  };
}

function minContrastAgainst(fgHex: string, backgrounds: string[]): number {
  let lowest = Number.POSITIVE_INFINITY;
  for (const bg of backgrounds) {
    const ratio = contrastRatio(fgHex, bg);
    if (ratio < lowest) {
      lowest = ratio;
    }
  }
  return lowest;
}

function nudgeColorForContrast(
  fgHex: string,
  backgrounds: string[],
  targetRatio: number,
  preferredDirection?: "lighter" | "darker",
): { hex: string; changed: boolean } {
  if (minContrastAgainst(fgHex, backgrounds) >= targetRatio) {
    return { hex: fgHex, changed: false };
  }

  const parsed = parseHexColor(fgHex);
  const { h, s, l } = rgbToHsl(parsed.r, parsed.g, parsed.b);

  const searchDirection = (dir: "lighter" | "darker"): { hex: string; delta: number; ratio: number } => {
    const steps = 100;
    let bestHex = fgHex;
    let bestRatio = minContrastAgainst(fgHex, backgrounds);

    for (let i = 1; i <= steps; i += 1) {
      const t = i / steps;
      const nextL = dir === "lighter" ? l + (1 - l) * t : l * (1 - t);
      // Gradually desaturate only near the extreme white/black ends so pure
      // white or pure black remains reachable when needed.
      const nextS = t > 0.85 ? s * (1 - (t - 0.85) / 0.15) : s;
      const rgb = hslToRgb(h, nextS, nextL);
      const candidate = rgbToHex(rgb.r, rgb.g, rgb.b);
      const ratio = minContrastAgainst(candidate, backgrounds);

      if (ratio >= targetRatio) {
        return { hex: candidate, delta: Math.abs(nextL - l), ratio };
      }
      if (ratio > bestRatio) {
        bestRatio = ratio;
        bestHex = candidate;
      }
    }

    return { hex: bestHex, delta: 1, ratio: bestRatio };
  };

  if (preferredDirection) {
    const primary = searchDirection(preferredDirection);
    if (primary.ratio >= targetRatio) {
      return { hex: primary.hex, changed: primary.hex.toLowerCase() !== fgHex.toLowerCase() };
    }
    const opposite = searchDirection(preferredDirection === "lighter" ? "darker" : "lighter");
    const chosen = opposite.ratio > primary.ratio ? opposite : primary;
    return { hex: chosen.hex, changed: chosen.hex.toLowerCase() !== fgHex.toLowerCase() };
  }

  const lighter = searchDirection("lighter");
  const darker = searchDirection("darker");

  if (lighter.ratio >= targetRatio && darker.ratio >= targetRatio) {
    const chosen = lighter.delta <= darker.delta ? lighter : darker;
    return { hex: chosen.hex, changed: chosen.hex.toLowerCase() !== fgHex.toLowerCase() };
  }
  if (lighter.ratio >= targetRatio) {
    return { hex: lighter.hex, changed: lighter.hex.toLowerCase() !== fgHex.toLowerCase() };
  }
  if (darker.ratio >= targetRatio) {
    return { hex: darker.hex, changed: darker.hex.toLowerCase() !== fgHex.toLowerCase() };
  }

  const best = lighter.ratio >= darker.ratio ? lighter : darker;
  return { hex: best.hex, changed: best.hex.toLowerCase() !== fgHex.toLowerCase() };
}

export function autoFixThemeContrast(recipe: ThemeRecipe): {
  recipe: ThemeRecipe;
  adjustments: string[];
} {
  const next: ThemeRecipe = structuredClone(recipe);
  const adjustments: string[] = [];

  const bg = compositeOver(next.seeds.background, 1, "#000000");
  const bgParsed = parseHexColor(bg);
  const bgLum = relativeLuminanceFromRgb(bgParsed.r, bgParsed.g, bgParsed.b);
  const preferredDir: "lighter" | "darker" = bgLum < 0.5 ? "lighter" : "darker";

  // 1. Tame excessive chat glow layers if they wash out contrast against background.
  const chat = next.surfaces.chat;
  if (chat.enabled && chat.mode === "layered") {
    let glowPeak = computeChatGlowPeakBg(next);
    const extremeFg = preferredDir === "lighter" ? "#ffffff" : "#000000";
    let glowIterations = 0;

    while (
      glowIterations < 16 &&
      (contrastRatio(extremeFg, glowPeak) < 7.0 ||
        contrastRatio(bg, glowPeak) > 1.65)
    ) {
      let scaledAny = false;
      for (const layer of chat.layers) {
        if (!layer.enabled) continue;
        if (layer.type === "auroraMesh") {
          for (const blob of layer.blobs) {
            if (blob.opacity > 0.04) {
              blob.opacity = Number((blob.opacity * 0.72).toFixed(3));
              scaledAny = true;
            }
          }
        } else if (layer.type === "floatingBokeh") {
          for (const particle of layer.particles) {
            if (particle.opacity > 0.04) {
              particle.opacity = Number((particle.opacity * 0.72).toFixed(3));
              scaledAny = true;
            }
          }
        } else if (layer.type === "celestialBody" && layer.opacity > 0.08) {
          layer.opacity = Number((layer.opacity * 0.72).toFixed(3));
          scaledAny = true;
        } else if (layer.type === "weatherAtmosphere") {
          const curGlow = layer.glowIntensity ?? 0.35;
          let layerScaled = false;
          if (curGlow > 0.08) {
            layer.glowIntensity = Number((curGlow * 0.72).toFixed(3));
            layerScaled = true;
          }
          if (layer.opacity > 0.04) {
            layer.opacity = Number((layer.opacity * 0.72).toFixed(3));
            layerScaled = true;
          }
          if (layerScaled) scaledAny = true;
        } else if (layer.type === "architecturalScene" && layer.opacity > 0.04) {
          layer.opacity = Number((layer.opacity * 0.72).toFixed(3));
          scaledAny = true;
        } else if (layer.type === "waterSurface") {
          let layerScaled = false;
          if (layer.causticIntensity > 0.08) {
            layer.causticIntensity = Number(
              (layer.causticIntensity * 0.72).toFixed(3),
            );
            layerScaled = true;
          }
          if (layer.opacity > 0.04) {
            layer.opacity = Number((layer.opacity * 0.72).toFixed(3));
            layerScaled = true;
          }
          if (layerScaled) scaledAny = true;
        }
      }
      if (!scaledAny) break;
      glowPeak = computeChatGlowPeakBg(next);
      glowIterations += 1;
    }

    if (glowIterations > 0) {
      adjustments.push(
        `Reduced chat glow intensity to preserve readability (glow peak ${glowPeak})`,
      );
    }
  } else if (chat.enabled && (chat.mode === "shader" || chat.mode === "bundledAsset")) {
    let glowPeak = computeChatGlowPeakBg(next);
    const extremeFg = preferredDir === "lighter" ? "#ffffff" : "#000000";
    let shaderIterations = 0;
    const hasPreBakedWebp = Boolean(chat.customAsset || chat.bundledAsset);

    while (
      shaderIterations < 16 &&
      (contrastRatio(extremeFg, glowPeak) < 7.0 ||
        contrastRatio(bg, glowPeak) > 1.65)
    ) {
      let adjusted = false;
      // For unbaked live shader configs, raise vignette first. When a pre-baked WebP
      // (bundledAsset or customAsset) is active, NEVER mutate immutable peakOverlayOpacity
      // metadata — lower chat.opacity directly so the rendered wallpaper actually dims.
      if (
        chat.mode === "shader" &&
        !hasPreBakedWebp &&
        chat.shader &&
        chat.shader.vignette < 0.85
      ) {
        chat.shader.vignette = Number(
          Math.min(0.85, chat.shader.vignette + 0.12).toFixed(3),
        );
        adjusted = true;
      } else if (chat.opacity > 0.05) {
        chat.opacity = Number(Math.max(0.05, chat.opacity * 0.72).toFixed(3));
        adjusted = true;
      }
      if (!adjusted) break;
      glowPeak = computeChatGlowPeakBg(next);
      shaderIterations += 1;
    }

    if (shaderIterations > 0) {
      adjustments.push(
        `Calmed chat ${chat.mode} backdrop to preserve readability (glow peak ${glowPeak})`,
      );
    }
  }

  const cardBg = compositeOver(next.seeds.card, 1, bg);
  const glowPeakBg = computeChatGlowPeakBg(next);

  // 2. Fix primaryForeground / primary pair first.
  const primaryBg = compositeOver(next.seeds.primary, 1, bg);
  const maxPrimaryContrast = Math.max(
    contrastRatio("#ffffff", primaryBg),
    contrastRatio("#000000", primaryBg),
  );
  if (maxPrimaryContrast < 4.6) {
    // Mid-luminance primary cannot reach 4.55 against either pure white or black;
    // nudge primary slightly to create headroom.
    const primaryRes = nudgeColorForContrast(
      next.seeds.primary,
      [preferredDir === "lighter" ? "#000000" : "#ffffff"],
      4.8,
      preferredDir,
    );
    if (primaryRes.changed) {
      adjustments.push(
        `Adjusted seeds.primary ${next.seeds.primary} -> ${primaryRes.hex}`,
      );
      next.seeds.primary = primaryRes.hex;
    }
  }

  const resolvedPrimaryBg = compositeOver(next.seeds.primary, 1, bg);
  const primaryFgRes = nudgeColorForContrast(
    next.seeds.primaryForeground,
    [resolvedPrimaryBg],
    4.55,
  );
  if (primaryFgRes.changed) {
    adjustments.push(
      `Adjusted seeds.primaryForeground ${next.seeds.primaryForeground} -> ${primaryFgRes.hex}`,
    );
    next.seeds.primaryForeground = primaryFgRes.hex;
  }

  // 3. Fix core text and accent tokens against bg, card, and chat glow peak.
  const seedTargets: Array<{
    key: "foreground" | "codeForeground" | "link" | "success" | "warning" | "error";
    bgs: string[];
    minRatio: number;
  }> = [
    { key: "foreground", bgs: [bg, cardBg, glowPeakBg], minRatio: 4.55 },
    { key: "codeForeground", bgs: [bg, cardBg, glowPeakBg], minRatio: 4.55 },
    { key: "link", bgs: [bg, cardBg], minRatio: 3.05 },
    { key: "success", bgs: [bg], minRatio: 3.05 },
    { key: "warning", bgs: [bg], minRatio: 3.05 },
    { key: "error", bgs: [bg, cardBg], minRatio: 3.05 },
  ];

  for (const target of seedTargets) {
    const current = next.seeds[target.key];
    const res = nudgeColorForContrast(
      current,
      target.bgs,
      target.minRatio,
      preferredDir,
    );
    if (res.changed) {
      adjustments.push(
        `Adjusted seeds.${target.key} ${current} -> ${res.hex}`,
      );
      next.seeds[target.key] = res.hex;
    }
  }

  // 4. Fix syntax.comment against bg, card, and chat glow peak.
  const commentRes = nudgeColorForContrast(
    next.syntax.comment,
    [bg, cardBg, glowPeakBg],
    3.05,
    preferredDir,
  );
  if (commentRes.changed) {
    adjustments.push(
      `Adjusted syntax.comment ${next.syntax.comment} -> ${commentRes.hex}`,
    );
    next.syntax.comment = commentRes.hex;
  }

  return { recipe: next, adjustments };
}
