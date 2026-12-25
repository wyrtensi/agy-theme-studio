import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  autoFixThemeContrast,
  compositeOver,
  computeChatGlowPeakBg,
  contrastRatio,
  evaluateThemeContrast,
} from "../src/shared/contrast.ts";
import type { ThemeRecipe } from "../src/shared/types.ts";

function makeDarkRecipe(): ThemeRecipe {
  return {
    schemaVersion: 1,
    id: "deep-indigo",
    name: "Deep Indigo",
    mode: "dark",
    description: "Deep indigo dark theme",
    tags: ["dark"],
    builtIn: true,
    revision: 1,
    createdAt: "2026-12-25T00:00:00.000Z",
    updatedAt: "2026-12-25T00:00:00.000Z",
    seeds: {
      background: "#0c0e16",
      foreground: "#eaedf7",
      primary: "#6c8cff",
      primaryForeground: "#090c14",
      codeForeground: "#dde6ff",
      sidebar: "#090b12",
      card: "#141826",
      homeGlow: "#4c6ef528",
      border: "#2a314888",
      cardBorder: "#323b56aa",
      link: "#7da2ff",
      success: "#4ade80",
      warning: "#fbbf24",
      error: "#f87171",
    },
    syntax: {
      comment: "#8b95b5",
      punctuation: "#a0abc8",
      property: "#7dd3fc",
      deleted: "#f87171",
      inserted: "#4ade80",
      tag: "#f472b6",
      constant: "#c084fc",
      number: "#fbbf24",
      string: "#86efac",
      attrName: "#93c5fd",
      builtin: "#67e8f9",
      operator: "#cbd5e1",
      variable: "#e2e8f0",
      attrValue: "#fde047",
      keyword: "#a78bfa",
      function: "#60a5fa",
      className: "#f9a8d4",
      regex: "#fda4af",
    },
    surfaces: {
      home: {
        enabled: true,
        opacity: 1,
        rendering: "auto",
        mode: "layered",
        layers: [],
      },
      chat: {
        enabled: true,
        opacity: 1,
        rendering: "auto",
        mode: "layered",
        layers: [
          {
            id: "chat-glow",
            type: "auroraMesh",
            name: "Corner Glow",
            enabled: true,
            opacity: 0.8,
            x: 50,
            y: 50,
            scale: 1,
            rotation: 0,
            colors: ["#4c6ef5"],
            speed: 0.5,
            blobs: [
              {
                id: "b1",
                cx: 88,
                cy: 12,
                rx: 38,
                ry: 30,
                color: "#4c6ef5",
                opacity: 0.14,
              },
            ],
          },
        ],
      },
      chatColumn: {
        enabled: false,
        opacity: 1,
        rendering: "auto",
        mode: "layered",
        layers: [],
      },
    },
    triggers: {},
  };
}

function makeLightRecipe(): ThemeRecipe {
  return {
    ...makeDarkRecipe(),
    id: "alabaster-daylight",
    name: "Alabaster Daylight",
    mode: "light",
    seeds: {
      background: "#f3f6fb",
      foreground: "#171c2b",
      primary: "#3656d6",
      primaryForeground: "#ffffff",
      codeForeground: "#1e293b",
      sidebar: "#e9eef7",
      card: "#ffffff",
      homeGlow: "#6c8cff20",
      border: "#cbd5e1aa",
      cardBorder: "#cbd5e1cc",
      link: "#2747c7",
      success: "#15803d",
      warning: "#b45309",
      error: "#b91c1c",
    },
    syntax: {
      ...makeDarkRecipe().syntax,
      comment: "#556078",
    },
    surfaces: {
      ...makeDarkRecipe().surfaces,
      chat: {
        enabled: true,
        opacity: 1,
        rendering: "auto",
        mode: "layered",
        layers: [
          {
            id: "chat-glow-light",
            type: "auroraMesh",
            name: "Soft Pastel Glow",
            enabled: true,
            opacity: 0.6,
            x: 50,
            y: 50,
            scale: 1,
            rotation: 0,
            colors: ["#93c5fd"],
            speed: 0.4,
            pastelMode: true,
            blobs: [
              {
                id: "b1",
                cx: 85,
                cy: 15,
                rx: 35,
                ry: 28,
                color: "#93c5fd",
                opacity: 0.2,
              },
            ],
          },
        ],
      },
    },
  };
}

describe("WCAG AA contrast engine", () => {
  it("computes exact WCAG contrast ratios for black/white and midtones", () => {
    assert.ok(Math.abs(contrastRatio("#ffffff", "#000000") - 21) < 0.01);
    assert.ok(Math.abs(contrastRatio("#000000", "#ffffff") - 21) < 0.01);
    assert.ok(Math.abs(contrastRatio("#777777", "#777777") - 1) < 0.001);
    assert.ok(Math.abs(contrastRatio("#fff", "#000") - 21) < 0.01);
  });

  it("composites translucent colors accurately over opaque backgrounds", () => {
    assert.equal(compositeOver("#ffffff", 0.5, "#000000"), "#808080");
    assert.equal(compositeOver("#ffffff", 0, "#0c0e16"), "#0c0e16");
    assert.equal(compositeOver("#ffffff", 1, "#0c0e16"), "#ffffff");
    // Embedded alpha (#ffffff80 ~ 0.502) multiplied by alpha=1
    const blended = compositeOver("#ffffff80", 1, "#000000");
    assert.equal(blended, "#808080");
  });

  it("evaluates all 16 WCAG AA pairs and passes Deep Indigo dark & Alabaster Daylight light palettes", () => {
    const dark = makeDarkRecipe();
    const darkReport = evaluateThemeContrast(dark);
    assert.equal(darkReport.checks.length, 16);
    assert.equal(darkReport.pass, true, darkReport.warnings.join("; "));
    assert.equal(darkReport.warnings.length, 0);

    const fgGlow = darkReport.checks.find((c) => c.id === "fg/glowPeak");
    assert.ok(fgGlow && fgGlow.ratio >= 13.5, `expected >=13.5, got ${fgGlow?.ratio}`);

    const light = makeLightRecipe();
    const lightReport = evaluateThemeContrast(light);
    assert.equal(lightReport.checks.length, 16);
    assert.equal(lightReport.pass, true, lightReport.warnings.join("; "));
  });

  it("detects low-contrast text, low-contrast comments, and bright chat glow washout", () => {
    const broken = makeDarkRecipe();
    broken.seeds.foreground = "#353a4d";
    broken.syntax.comment = "#252a3a";
    broken.surfaces.chat.layers = [
      {
        id: "blinding-glow",
        type: "auroraMesh",
        name: "Blinding Glow",
        enabled: true,
        opacity: 1,
        x: 50,
        y: 50,
        scale: 1,
        rotation: 0,
        colors: ["#ffffff"],
        speed: 0.5,
        blobs: [
          {
            id: "b1",
            cx: 50,
            cy: 50,
            rx: 50,
            ry: 50,
            color: "#ffffff",
            opacity: 0.85,
          },
        ],
      },
    ];

    const glowPeak = computeChatGlowPeakBg(broken);
    assert.notEqual(glowPeak, broken.seeds.background);

    const report = evaluateThemeContrast(broken);
    assert.equal(report.pass, false);
    assert.ok(report.warnings.length >= 3);
    assert.equal(report.checks.find((c) => c.id === "fg/bg")?.pass, false);
    assert.equal(report.checks.find((c) => c.id === "comment/card")?.pass, false);
    assert.equal(report.checks.find((c) => c.id === "code/glowPeak")?.pass, false);
  });

  it("auto-fixes deliberately broken dark AND light themes (including excessive chat glow) to pass WCAG AA", () => {
    const brokenDark = makeDarkRecipe();
    brokenDark.seeds.foreground = "#222638";
    brokenDark.seeds.codeForeground = "#2a2f44";
    brokenDark.seeds.primary = "#6b7280";
    brokenDark.seeds.primaryForeground = "#7b8290";
    brokenDark.seeds.link = "#1f2b52";
    brokenDark.seeds.success = "#144225";
    brokenDark.seeds.warning = "#4d3808";
    brokenDark.seeds.error = "#4c1d1d";
    brokenDark.syntax.comment = "#1d2233";
    brokenDark.surfaces.chat.layers = [
      {
        id: "blinding",
        type: "auroraMesh",
        name: "Blinding",
        enabled: true,
        opacity: 1,
        x: 50,
        y: 50,
        scale: 1,
        rotation: 0,
        colors: ["#e0f2fe"],
        speed: 0.5,
        blobs: [
          {
            id: "b1",
            cx: 80,
            cy: 20,
            rx: 45,
            ry: 45,
            color: "#e0f2fe",
            opacity: 0.9,
          },
        ],
      },
    ];

    const beforeDark = evaluateThemeContrast(brokenDark);
    assert.equal(beforeDark.pass, false);

    const fixedDark = autoFixThemeContrast(brokenDark);
    assert.ok(fixedDark.adjustments.length > 0);
    // Original recipe must remain unmutated
    assert.equal(brokenDark.seeds.foreground, "#222638");

    const afterDark = evaluateThemeContrast(fixedDark.recipe);
    assert.equal(afterDark.pass, true, afterDark.warnings.join("; "));

    const brokenLight = makeLightRecipe();
    brokenLight.seeds.foreground = "#cfd6e6";
    brokenLight.seeds.codeForeground = "#c4ccdc";
    brokenLight.seeds.primary = "#94a3b8";
    brokenLight.seeds.primaryForeground = "#a3b0c2";
    brokenLight.seeds.link = "#b8c7ff";
    brokenLight.seeds.success = "#a7f3d0";
    brokenLight.seeds.warning = "#fde68a";
    brokenLight.seeds.error = "#fecaca";
    brokenLight.syntax.comment = "#d2d9e6";
    brokenLight.surfaces.chat.layers = [
      {
        id: "dark-blob",
        type: "auroraMesh",
        name: "Dark Blob",
        enabled: true,
        opacity: 1,
        x: 50,
        y: 50,
        scale: 1,
        rotation: 0,
        colors: ["#0f172a"],
        speed: 0.5,
        blobs: [
          {
            id: "b1",
            cx: 80,
            cy: 20,
            rx: 40,
            ry: 40,
            color: "#0f172a",
            opacity: 0.85,
          },
        ],
      },
    ];

    assert.equal(evaluateThemeContrast(brokenLight).pass, false);
    const fixedLight = autoFixThemeContrast(brokenLight);
    assert.ok(fixedLight.adjustments.length > 0);
    const afterLight = evaluateThemeContrast(fixedLight.recipe);
    assert.equal(afterLight.pass, true, afterLight.warnings.join("; "));
  });

  it("accounts for weatherAtmosphere, architecturalScene, and waterSurface in glow peak and auto-fix", () => {
    const baseCommon = {
      enabled: true,
      opacity: 1,
      x: 50,
      y: 50,
      scale: 1,
      rotation: 0,
      speed: 1,
    };

    // 1. weatherAtmosphere glow peak + auto-fix
    const weatherRecipe = makeDarkRecipe();
    weatherRecipe.surfaces.chat.layers = [
      {
        ...baseCommon,
        id: "bright-weather",
        type: "weatherAtmosphere",
        name: "Bright Embers",
        colors: ["#ffffff"],
        kind: "embers",
        density: 40,
        windAngleDeg: 10,
        zone: "full",
        seed: 7,
        glowIntensity: 1,
      },
    ];
    assert.equal(
      computeChatGlowPeakBg(weatherRecipe),
      compositeOver("#ffffff", 0.45, weatherRecipe.seeds.background),
    );
    const fixedWeather = autoFixThemeContrast(weatherRecipe);
    assert.ok(fixedWeather.adjustments.length > 0);
    assert.equal(evaluateThemeContrast(fixedWeather.recipe).pass, true);

    // 2. architecturalScene glow peak (including reflectionColor) + auto-fix
    const archRecipe = makeDarkRecipe();
    archRecipe.surfaces.chat.layers = [
      {
        ...baseCommon,
        id: "bright-arch",
        type: "architecturalScene",
        name: "Bright Shrine",
        colors: ["#6c8cff"],
        sceneKind: "cyberAlley",
        horizonY: 65,
        ambientLightColor: "#334155",
        accentLightColor: "#64748b",
        structureColor: "#141826",
        secondaryStructureColor: "#0c0e16",
        reflectionColor: "#ffffff",
      },
    ];
    assert.equal(
      computeChatGlowPeakBg(archRecipe),
      compositeOver("#ffffff", 0.35, archRecipe.seeds.background),
    );
    const fixedArch = autoFixThemeContrast(archRecipe);
    assert.ok(fixedArch.adjustments.length > 0);
    assert.equal(evaluateThemeContrast(fixedArch.recipe).pass, true);

    // 3. waterSurface glow peak + auto-fix
    const waterRecipe = makeDarkRecipe();
    waterRecipe.surfaces.chat.layers = [
      {
        ...baseCommon,
        id: "bright-water",
        type: "waterSurface",
        name: "Bright Harbor",
        colors: ["#7dd3fc"],
        horizonY: 70,
        deepColor: "#090f1e",
        shallowColor: "#16263f",
        reflectionColor: "#ffffff",
        lightColumnX: 50,
        causticIntensity: 1,
        waveScale: 1,
      },
    ];
    assert.equal(
      computeChatGlowPeakBg(waterRecipe),
      compositeOver("#ffffff", 0.45, waterRecipe.seeds.background),
    );
    const fixedWater = autoFixThemeContrast(waterRecipe);
    assert.ok(fixedWater.adjustments.length > 0);
    assert.equal(evaluateThemeContrast(fixedWater.recipe).pass, true);
  });

  it("catches zero-caustic waterSurface, zero-glow/empty-color weatherAtmosphere, and dark-structure/bright-element architecturalScene washout", () => {
    const baseCommon = {
      enabled: true,
      opacity: 1,
      x: 50,
      y: 50,
      scale: 1,
      rotation: 0,
      speed: 1,
    };

    // 1. waterSurface with causticIntensity === 0 and bright shallowColor on dark theme
    const zeroCausticWater = makeDarkRecipe();
    zeroCausticWater.surfaces.chat.layers = [
      {
        ...baseCommon,
        id: "bright-shallow-water",
        type: "waterSurface",
        name: "Bright Shallow Water",
        colors: [],
        horizonY: 70,
        deepColor: "#0c0e16",
        shallowColor: "#ffffff",
        reflectionColor: "#0c0e16",
        lightColumnX: 50,
        causticIntensity: 0,
        waveScale: 1,
      },
    ];
    assert.equal(
      computeChatGlowPeakBg(zeroCausticWater),
      compositeOver("#ffffff", 0.94, zeroCausticWater.seeds.background),
    );
    assert.equal(evaluateThemeContrast(zeroCausticWater).pass, false);
    const fixedZeroCaustic = autoFixThemeContrast(zeroCausticWater);
    assert.ok(fixedZeroCaustic.adjustments.length > 0);
    const fixedWaterLayer = fixedZeroCaustic.recipe.surfaces.chat.layers[0];
    assert.ok(fixedWaterLayer && fixedWaterLayer.opacity < 0.5);
    assert.equal(
      evaluateThemeContrast(fixedZeroCaustic.recipe).pass,
      true,
      evaluateThemeContrast(fixedZeroCaustic.recipe).warnings.join("; "),
    );

    // 2. weatherAtmosphere with glowIntensity === 0 and empty colors falls back to kind palette + #ffffff
    const zeroGlowWeather = makeDarkRecipe();
    zeroGlowWeather.surfaces.chat.layers = [
      {
        ...baseCommon,
        id: "zero-glow-snow",
        type: "weatherAtmosphere",
        name: "Zero Glow Snow",
        colors: [],
        kind: "snow",
        density: 40,
        windAngleDeg: 0,
        zone: "full",
        seed: 3,
        glowIntensity: 0,
      },
    ];
    assert.equal(
      computeChatGlowPeakBg(zeroGlowWeather),
      compositeOver("#ffffff", 0.24, zeroGlowWeather.seeds.background),
    );
    const fixedZeroGlow = autoFixThemeContrast(zeroGlowWeather);
    assert.ok(fixedZeroGlow.adjustments.length > 0);
    assert.equal(evaluateThemeContrast(fixedZeroGlow.recipe).pass, true);

    // 3. architecturalScene dark structureColor on light theme and bright custom element on dark theme
    const darkStructLight = makeLightRecipe();
    darkStructLight.surfaces.chat.layers = [
      {
        ...baseCommon,
        id: "dark-struct",
        type: "architecturalScene",
        name: "Dark Structure",
        colors: [],
        sceneKind: "rainyWindow",
        horizonY: 68,
        ambientLightColor: "#f3f6fb",
        accentLightColor: "#f3f6fb",
        structureColor: "#0a0e16",
        secondaryStructureColor: "#141826",
      },
    ];
    assert.equal(
      computeChatGlowPeakBg(darkStructLight),
      compositeOver("#0a0e16", 0.65, darkStructLight.seeds.background),
    );
    assert.equal(evaluateThemeContrast(darkStructLight).pass, false);
    const fixedDarkStruct = autoFixThemeContrast(darkStructLight);
    assert.equal(evaluateThemeContrast(fixedDarkStruct.recipe).pass, true);

    const brightElemDark = makeDarkRecipe();
    brightElemDark.surfaces.chat.layers = [
      {
        ...baseCommon,
        id: "bright-elem-arch",
        type: "architecturalScene",
        name: "Bright Lantern Arch",
        colors: [],
        sceneKind: "japaneseShrine",
        horizonY: 68,
        ambientLightColor: "#141826",
        accentLightColor: "#141826",
        structureColor: "#141826",
        secondaryStructureColor: "#0c0e16",
        elements: [
          {
            id: "el-1",
            kind: "lantern",
            x: 50,
            y: 50,
            scale: 1,
            color: "#ffffff",
            opacity: 0.9,
          },
        ],
      },
    ];
    assert.equal(
      computeChatGlowPeakBg(brightElemDark),
      compositeOver("#ffffff", 0.9, brightElemDark.seeds.background),
    );
    assert.equal(evaluateThemeContrast(brightElemDark).pass, false);
    const fixedBrightElem = autoFixThemeContrast(brightElemDark);
    assert.equal(evaluateThemeContrast(fixedBrightElem.recipe).pass, true);
  });

  it("evaluates and auto-fixes WCAG AA contrast for shader and bundledAsset chat surfaces", () => {
    // 1. High-vignette dark indigo shader chat passes WCAG AA >= 4.5:1
    const calmShader = makeDarkRecipe();
    calmShader.surfaces.chat = {
      enabled: true,
      opacity: 1,
      rendering: "auto",
      mode: "shader",
      layers: [],
      shader: {
        kind: "meshGradient",
        colors: ["#0c0e16", "#151c36", "#233466"],
        colorBack: "#0c0e16",
        speed: 0.3,
        scale: 1.1,
        distortion: 0.4,
        swirl: 0.25,
        softness: 0.85,
        grain: 0.03,
        vignette: 0.78,
        seed: 10,
      },
      bundledAsset: {
        file: "calm-chat.webp",
        mime: "image/webp",
        animated: true,
        peakOverlayColor: "#233466",
        peakOverlayOpacity: 0.22,
      },
    };
    const calmReport = evaluateThemeContrast(calmShader);
    assert.equal(calmReport.pass, true, calmReport.warnings.join("; "));
    const fgGlow = calmReport.checks.find((c) => c.id === "fg/glowPeak");
    assert.ok(fgGlow && fgGlow.ratio >= 10, `expected >= 10, got ${fgGlow?.ratio}`);

    // 2. Bright low-vignette shader on dark chat fails contrast and auto-fix calms it
    const blindingShader = makeDarkRecipe();
    blindingShader.surfaces.chat = {
      enabled: true,
      opacity: 1,
      rendering: "auto",
      mode: "shader",
      layers: [],
      shader: {
        kind: "oklchAurora",
        colors: ["#0c0e16", "#ffffff"],
        colorBack: "#0c0e16",
        speed: 0.5,
        scale: 1,
        distortion: 0.5,
        swirl: 0.3,
        softness: 0.8,
        grain: 0.04,
        vignette: 0.05,
        seed: 11,
      },
    };
    const beforeShader = evaluateThemeContrast(blindingShader);
    assert.equal(beforeShader.pass, false);
    const fixedShader = autoFixThemeContrast(blindingShader);
    assert.ok(fixedShader.adjustments.length > 0);
    assert.ok((fixedShader.recipe.surfaces.chat.shader?.vignette ?? 0) > 0.05);
    assert.equal(
      evaluateThemeContrast(fixedShader.recipe).pass,
      true,
      evaluateThemeContrast(fixedShader.recipe).warnings.join("; "),
    );

    // 3. bundledAsset chat with high-opacity bright peakOverlayColor fails contrast and auto-fixes
    const brightBundled = makeDarkRecipe();
    brightBundled.surfaces.chat = {
      enabled: true,
      opacity: 1,
      rendering: "auto",
      mode: "bundledAsset",
      layers: [],
      bundledAsset: {
        file: "scene-bright.webp",
        mime: "image/webp",
        peakOverlayColor: "#f8fafc",
        peakOverlayOpacity: 0.85,
      },
    };
    assert.equal(
      computeChatGlowPeakBg(brightBundled),
      compositeOver("#f8fafc", 0.85, brightBundled.seeds.background),
    );
    assert.equal(evaluateThemeContrast(brightBundled).pass, false);
    const fixedBundled = autoFixThemeContrast(brightBundled);
    // Must preserve immutable peakOverlayOpacity metadata and dim chat.opacity directly
    assert.equal(fixedBundled.recipe.surfaces.chat.bundledAsset?.peakOverlayOpacity, 0.85);
    assert.ok(fixedBundled.recipe.surfaces.chat.opacity < 1);
    assert.equal(
      evaluateThemeContrast(fixedBundled.recipe).pass,
      true,
      evaluateThemeContrast(fixedBundled.recipe).warnings.join("; "),
    );

    // 4. Shader computeChatGlowPeakBg applies surfaceAlpha ONCE and defaults missing colorBack to colors[0]
    const semiShader = makeDarkRecipe();
    semiShader.surfaces.chat = {
      enabled: true,
      opacity: 0.5,
      rendering: "auto",
      mode: "shader",
      layers: [],
      shader: {
        kind: "meshGradient",
        colors: ["#ffffff", "#ffffff"],
        speed: 0.5,
        scale: 1,
        distortion: 0.2,
        swirl: 0.2,
        softness: 0.5,
        grain: 0,
        vignette: 0.5,
        seed: 1,
      },
    };
    // Both colors[0] and colors[1] are #ffffff -> shaderPixel is #ffffff -> composited ONCE at opacity 0.5 over bg
    assert.equal(
      computeChatGlowPeakBg(semiShader),
      compositeOver("#ffffff", 0.5, semiShader.seeds.background),
    );
  });
});
