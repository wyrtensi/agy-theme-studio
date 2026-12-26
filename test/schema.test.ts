import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  RESERVED_THEME_LABELS,
  isSafeId,
  normalizeWorkspacePath,
  resolveAntigravityRoot,
  resolvePluginDataDir,
  resolveSafeSubpath,
} from "../src/shared/paths.ts";
import {
  animationKindSchema,
  antigravityThemeSchema,
  architecturalSceneLayerSchema,
  bundledAssetRefSchema,
  effectPlacementSchema,
  isReservedLabel,
  isSafeBundledAssetFile,
  isSafeMetricKey,
  isValidBoundedRegex,
  pinsStoreSchema,
  runtimeStoreSchema,
  settingsStoreSchema,
  shaderKindSchema,
  shaderSurfaceConfigSchema,
  surfaceModeSchema,
  themePatchSchema,
  themeRecipeSchema,
  triggerConfigSchema,
  triggerKeySchema,
  validateThemeId,
  waterSurfaceLayerSchema,
  weatherAtmosphereLayerSchema,
  widgetConfigSchema,
  widgetPlacementSchema,
  widgetPositionConfigSchema,
  widgetStyleSchema,
} from "../src/shared/schema.ts";
import { DEFAULT_SETTINGS } from "../src/server/store.ts";
import {
  ANIMATION_KINDS,
  EFFECT_PLACEMENTS,
  LAYER_TYPES,
  SHADER_KINDS,
  SYNTAX_KEYS,
  TRIGGER_KEYS,
  WIDGET_ANCHOR_X,
  WIDGET_ANCHOR_Y,
  WIDGET_PIN_TARGETS,
  WIDGET_PLACEMENTS,
  WIDGET_STYLES,
} from "../src/shared/types.ts";
import type { LayerSpec, ThemeRecipe } from "../src/shared/types.ts";

function makeBaseRecipe(): ThemeRecipe {
  return {
    schemaVersion: 1,
    id: "deep-indigo-custom",
    name: "Deep Indigo",
    mode: "dark",
    description: "Deep indigo theme with breathing dot grid on home and clean chat.",
    tags: ["dark", "minimal"],
    builtIn: true,
    revision: 1,
    createdAt: "2026-12-25T00:00:00.000Z",
    updatedAt: "2026-12-25T00:00:00.000Z",
    seeds: {
      background: "#0c0e16",
      foreground: "#e4e8f5",
      primary: "#6c8cff",
      primaryForeground: "#0b0e17",
      codeForeground: "#d9e3ff",
      sidebar: "#090b12",
      card: "#131724",
      homeGlow: "#4c6ef528",
      border: "#2a314888",
      cardBorder: "#323b56aa",
      link: "#7da2ff",
      success: "#4ade80",
      warning: "#fbbf24",
      error: "#f87171",
      sidebarStrong: "#070910",
      cardStrong: "#181d2e",
      borderStrong: "#485378cc",
      cardBorderStrong: "#56638ecc",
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
        layers: [],
      },
      chatColumn: {
        enabled: false,
        opacity: 0.9,
        rendering: "auto",
        mode: "layered",
        layers: [],
      },
    },
    triggers: {
      messageSent: {
        enabled: true,
        animation: "waterRippleUp",
        intensity: 0.35,
        durationMs: 2800,
        cooldownMs: 4000,
      },
      turnDone: {
        enabled: true,
        animation: "halo",
        intensity: 0.3,
        durationMs: 2200,
        autoReturnMs: 8000,
      },
    },
  };
}

function makeAll16Layers(): LayerSpec[] {
  const common = {
    enabled: true,
    opacity: 0.7,
    x: 50,
    y: 50,
    scale: 1,
    rotation: 0,
    colors: ["#6c8cff", "#a78bfa"],
    speed: 1,
    responsive: {
      hideBelowWidth: 640,
      disableOnReducedMotion: true,
    },
  };

  return [
    {
      ...common,
      id: "l-aurora",
      type: "auroraMesh",
      name: "Aurora Mesh",
      blobs: [
        {
          id: "b1",
          cx: 20,
          cy: 15,
          rx: 40,
          ry: 35,
          color: "#4c6ef5",
          opacity: 0.25,
          driftX: 8,
          driftY: 5,
          durationSec: 28,
        },
      ],
      softness: 0.8,
      pastelMode: false,
    },
    {
      ...common,
      id: "l-dots",
      type: "dotGrid",
      name: "Breathing Dots",
      spacingPx: 28,
      dotRadius: 1.2,
      mask: "margins",
      waveEnabled: true,
      waveColor: "#6c8cff",
      waveDurationSec: 12,
      waveDirection: "horizontal",
      waveBandWidth: 22,
    },
    {
      ...common,
      id: "l-astrolabe",
      type: "orbitalAstrolabe",
      name: "Astrolabe",
      orbits: [{ id: "o1", radius: 120, strokeWidth: 1, dashArray: "4 6", opacity: 0.4 }],
      satellites: [{ id: "s1", orbitIndex: 0, radius: 3, angleDeg: 45, durationSec: 40 }],
      constellationPoints: 24,
      showTicks: true,
      centerMarker: true,
    },
    {
      ...common,
      id: "l-celestial",
      type: "celestialBody",
      name: "Distant Planet",
      kind: "planet",
      radius: 90,
      atmosphereColor: "#6c8cff",
      atmosphereSpread: 24,
      shadowAngleDeg: 35,
      hasRing: true,
      ringColor: "#93c5fd",
      ringTiltDeg: -18,
      floatAmplitude: 6,
      floatDurationSec: 20,
    },
    {
      ...common,
      id: "l-landscape",
      type: "scenicLandscape",
      name: "Midnight Ridge",
      sceneKind: "mountains",
      horizonY: 72,
      silhouettes: [
        {
          id: "ridge-1",
          kind: "ridge",
          yOffset: 0,
          height: 28,
          color: "#14192b",
          opacity: 0.9,
          seed: 42,
          density: 6,
        },
      ],
      water: {
        enabled: true,
        y: 72,
        color: "#0b1122",
        reflectionOpacity: 0.35,
        shimmerSpeed: 1,
        rippleCount: 6,
      },
      clouds: [
        {
          id: "c1",
          x: 20,
          y: 25,
          width: 24,
          height: 6,
          color: "#334155",
          opacity: 0.25,
          driftDurationSec: 90,
        },
      ],
      lights: [{ id: "lt1", x: 64, y: 70, size: 2, color: "#fbbf24", flicker: true }],
    },
    {
      ...common,
      id: "l-pixel",
      type: "pixelArtScene",
      name: "Pixel Dusk",
      gridWidth: 96,
      gridHeight: 54,
      pixelSize: 2,
      palette: ["#0f172a", "#1e293b", "#38bdf8", "#fbbf24"],
      skyGradient: ["#0b1020", "#1e1b4b"],
      blocks: [
        {
          id: "bld1",
          kind: "building",
          x: 10,
          y: 30,
          width: 12,
          height: 24,
          color: "#1e293b",
        },
        {
          id: "win1",
          kind: "window",
          x: 14,
          y: 36,
          width: 2,
          height: 2,
          color: "#fbbf24",
          blink: true,
        },
      ],
      twinkleStars: true,
    },
    {
      ...common,
      id: "l-silk",
      type: "silkRibbons",
      name: "Aurora Silk",
      ribbons: [
        {
          id: "r1",
          yStart: 30,
          yEnd: 40,
          amplitude: 16,
          frequency: 2,
          strokeWidth: 2,
          color: "#6c8cff",
          opacity: 0.45,
          durationSec: 24,
        },
      ],
      photonsEnabled: true,
      photonColor: "#c4b5fd",
      photonDurationSec: 9,
      region: "top",
    },
    {
      ...common,
      id: "l-topo",
      type: "topographicContours",
      name: "Topographic Contours",
      ringCount: 7,
      strokeWidth: 1,
      amplitude: 14,
      seed: 17,
      breatheDurationSec: 32,
      region: "corners",
    },
    {
      ...common,
      id: "l-stars",
      type: "starfield",
      name: "Starfield",
      density: 45,
      zone: "top",
      minRadius: 0.6,
      maxRadius: 1.8,
      seed: 7,
      twinkleDurationSec: 6,
      stars: [{ id: "st1", x: 25, y: 12, radius: 1.4, color: "#ffffff", phaseSec: 1.2 }],
    },
    {
      ...common,
      id: "l-bokeh",
      type: "floatingBokeh",
      name: "Fireflies",
      particles: [
        {
          id: "p1",
          x: 12,
          y: 80,
          radius: 5,
          color: "#6ee7b7",
          opacity: 0.4,
          driftX: 6,
          driftY: -10,
          durationSec: 18,
        },
      ],
      zone: "edges",
      softBlur: 4,
    },
    {
      ...common,
      id: "l-streaks",
      type: "glidingStreaks",
      name: "Gliding Streaks",
      streaks: [
        {
          id: "sk1",
          xStart: 15,
          yStart: 10,
          angleDeg: 28,
          length: 120,
          strokeWidth: 1.5,
          color: "#93c5fd",
          durationSec: 14,
          delaySec: 3,
        },
      ],
      zone: "top",
    },
    {
      ...common,
      id: "l-veil",
      type: "readingVeil",
      name: "Reading Veil",
      centerWidthPct: 68,
      veilColor: "#0c0e16",
      featherPct: 16,
      edgeThreads: true,
      edgeThreadColor: "#6c8cff",
      edgeThreadOpacity: 0.2,
    },
    {
      ...common,
      id: "l-frag",
      type: "svgFragment",
      name: "Custom Emblem",
      fragment: `<g opacity="0.5"><path d="M10 10 L50 50" stroke="#6c8cff"/></g>`,
      viewBox: "0 0 100 100",
      preserveAspectRatio: "xMidYMid meet",
    },
    {
      ...common,
      id: "l-weather",
      type: "weatherAtmosphere",
      name: "Midnight Rain",
      kind: "rain",
      density: 42,
      windAngleDeg: -14,
      zone: "full",
      seed: 101,
      glassDroplets: true,
      glowIntensity: 0.35,
    },
    {
      ...common,
      id: "l-arch",
      type: "architecturalScene",
      name: "Rainy Shrine",
      sceneKind: "japaneseShrine",
      horizonY: 66,
      ambientLightColor: "#38bdf8",
      accentLightColor: "#fbbf24",
      structureColor: "#141826",
      secondaryStructureColor: "#0c0e16",
      reflectionColor: "#6c8cff",
      showLightBeam: true,
      detailLevel: "rich",
      elements: [
        {
          id: "el-torii",
          kind: "torii",
          x: 50,
          y: 64,
          scale: 1,
          color: "#f87171",
          opacity: 0.85,
          animated: false,
        },
        {
          id: "el-lantern",
          kind: "lantern",
          x: 34,
          y: 68,
          scale: 0.8,
          color: "#fbbf24",
          opacity: 0.9,
          animated: true,
        },
      ],
    },
    {
      ...common,
      id: "l-water",
      type: "waterSurface",
      name: "Harbor Water",
      horizonY: 72,
      deepColor: "#090f1e",
      shallowColor: "#182848",
      reflectionColor: "#7dd3fc",
      lightColumnX: 62,
      causticIntensity: 0.4,
      waveScale: 1.25,
    },
  ];
}

describe("paths utilities", () => {
  it("resolves PLUGIN_DATA with strict precedence: cliDataDir > PLUGIN_DATA > default", () => {
    const fakeHome = path.resolve("/tmp/fake-home");

    const fromCli = resolvePluginDataDir({
      cliDataDir: "/tmp/cli-data",
      env: { PLUGIN_DATA: "/tmp/env-data" },
      homeDir: fakeHome,
    });
    assert.equal(fromCli, path.resolve("/tmp/cli-data"));

    const fromEnv = resolvePluginDataDir({
      env: { PLUGIN_DATA: "/tmp/env-data" },
      homeDir: fakeHome,
    });
    assert.equal(fromEnv, path.resolve("/tmp/env-data"));

    const fromDefault = resolvePluginDataDir({
      env: {},
      homeDir: fakeHome,
    });
    assert.equal(
      fromDefault,
      path.resolve(fakeHome, ".gemini", "antigravity", "plugin_data", "agy-theme-studio"),
    );
  });

  it("resolves Antigravity root from env override or home directory", () => {
    const fakeHome = path.resolve("/tmp/fake-home");
    assert.equal(
      resolveAntigravityRoot({ env: {}, homeDir: fakeHome }),
      path.resolve(fakeHome, ".gemini", "antigravity"),
    );
    assert.equal(
      resolveAntigravityRoot({
        env: { ANTIGRAVITY_DIR: "/tmp/custom-agy" },
        homeDir: fakeHome,
      }),
      path.resolve("/tmp/custom-agy"),
    );
  });

  it("validates safe IDs and rejects traversal, paths, drive letters, null bytes, and reserved device names", () => {
    assert.equal(isSafeId("deep-indigo-custom"), true);
    assert.equal(isSafeId("ec33ebf9-0cba-4100-8142-c61503f6c587"), true);
    assert.equal(isSafeId("preset_01.v2"), true);

    const unsafe = [
      "",
      "../evil",
      "..\\evil",
      "a/b",
      "a\\b",
      "C:\\Windows",
      "c:foo",
      "bad\0id",
      ".hidden",
      "..",
      "foo..bar",
      "has space",
      "CON",
      "nul.txt",
      "a".repeat(129),
    ];
    for (const id of unsafe) {
      assert.equal(isSafeId(id), false, `expected "${id}" to be rejected`);
      assert.equal(validateThemeId(id).ok, false, `expected validateThemeId("${id}") to fail`);
    }
  });

  it("normalizes Windows and POSIX workspace paths consistently", () => {
    assert.equal(normalizeWorkspacePath("D:\\Projects\\Workspace\\"), "d:/projects/workspace");
    assert.equal(normalizeWorkspacePath("C:\\Work\\Alice\\Proj"), "c:/work/alice/proj");
    assert.equal(normalizeWorkspacePath("d:/Projects//Workspace///"), "d:/projects/workspace");
    assert.equal(normalizeWorkspacePath("C:\\"), "c:/");
    assert.equal(normalizeWorkspacePath("/home/alice/repo/"), "/home/alice/repo");
    assert.equal(normalizeWorkspacePath("/"), "/");
    assert.equal(normalizeWorkspacePath("   "), "");
  });

  it("prevents path traversal and escaping symlinks in resolveSafeSubpath", () => {
    const tmpRoot = mkdtempSync(path.join(os.tmpdir(), "ts-paths-"));
    const outsideDir = mkdtempSync(path.join(os.tmpdir(), "ts-outside-"));
    try {
      const assetsDir = path.join(tmpRoot, "assets");
      mkdirSync(assetsDir, { recursive: true });
      writeFileSync(path.join(assetsDir, "ok.svg"), "<svg/>", "utf8");
      writeFileSync(path.join(outsideDir, "secret.txt"), "nope", "utf8");

      assert.equal(
        resolveSafeSubpath(tmpRoot, "assets/ok.svg"),
        path.resolve(tmpRoot, "assets", "ok.svg"),
      );
      assert.equal(resolveSafeSubpath(tmpRoot, "../outside/secret.txt"), null);
      assert.equal(resolveSafeSubpath(tmpRoot, "assets/../../evil.svg"), null);
      assert.equal(resolveSafeSubpath(tmpRoot, "C:\\Windows\\system.ini"), null);
      assert.equal(resolveSafeSubpath(tmpRoot, "/etc/passwd"), null);
      assert.equal(resolveSafeSubpath(tmpRoot, "assets/bad\0.svg"), null);
      assert.equal(resolveSafeSubpath(tmpRoot, ""), null);

      const linkPath = path.join(assetsDir, "escape-link");
      let symlinkCreated = false;
      try {
        symlinkSync(outsideDir, linkPath, "junction");
        symlinkCreated = true;
      } catch {
        // Symlink creation may require elevated rights on some Windows setups; skip only if OS blocks it.
      }
      if (symlinkCreated) {
        assert.equal(resolveSafeSubpath(tmpRoot, "assets/escape-link/secret.txt"), null);
        assert.equal(resolveSafeSubpath(tmpRoot, "assets/escape-link/new-file.svg"), null);
      }
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true });
      rmSync(outsideDir, { recursive: true, force: true });
    }
  });
});

describe("schema validation", () => {
  it("recognizes all reserved built-in Antigravity theme labels case-insensitively", () => {
    assert.ok(RESERVED_THEME_LABELS.size >= 17);
    assert.equal(isReservedLabel("Default"), true);
    assert.equal(isReservedLabel("  default dark "), true);
    assert.equal(isReservedLabel("tokyo night"), true);
    assert.equal(isReservedLabel("SOLARIZED DARK"), true);
    assert.equal(isReservedLabel("Catppuccin"), true);
    assert.equal(isReservedLabel("Vesper"), true);

    assert.equal(isReservedLabel("AGY Theme Studio"), false);
    assert.equal(isReservedLabel("Deep Indigo"), false);
    assert.equal(isReservedLabel("Midnight Ridge"), false);
  });

  it("validates full ThemeRecipe with all 18 Prism syntax keys, 16 layer types, 24 animations, 11 placements, and 30 triggers", () => {
    assert.equal(SYNTAX_KEYS.length, 18);
    assert.equal(LAYER_TYPES.length, 16);
    assert.equal(ANIMATION_KINDS.length, 24);
    assert.equal(EFFECT_PLACEMENTS.length, 11);
    assert.equal(TRIGGER_KEYS.length, 30);

    const recipe = makeBaseRecipe();
    recipe.surfaces.home.layers = makeAll16Layers();
    recipe.triggers.firstPromptOfDay = {
      enabled: true,
      animation: "auroraCurtain",
      intensity: 0.35,
      durationMs: 3000,
    };
    recipe.triggers.subagentFinished = {
      enabled: true,
      animation: "sonarPing",
      intensity: 0.32,
      durationMs: 2400,
    };
    recipe.triggers.burstActivity = {
      enabled: true,
      animation: "emberRise",
      intensity: 0.3,
      durationMs: 2600,
    };
    recipe.triggers["toolCall:git"] = {
      enabled: true,
      animation: "cometTrace",
      intensity: 0.36,
      durationMs: 2200,
      placement: "topEdge",
      zoneMode: "alternate",
      variants: ["cometTrace", "prismSpark"],
      variationMode: "cycle",
      hueJitterDeg: 18,
    };

    const parsed = themeRecipeSchema.safeParse(recipe);
    assert.equal(parsed.success, true, parsed.success ? "" : parsed.error.message);

    for (const anim of [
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
    ] as const) {
      assert.equal(animationKindSchema.safeParse(anim).success, true);
    }
    for (const pl of EFFECT_PLACEMENTS) {
      assert.equal(effectPlacementSchema.safeParse(pl).success, true);
    }
    for (const trig of [
      "firstPromptOfDay",
      "subagentFinished",
      "burstActivity",
      "otherSessionDone",
      "otherSessionError",
      "otherSessionSignal",
      "toolCall:search",
      "toolCall:mcp",
      "toolCall:git",
      "toolCall:test",
      "testPassed",
      "testFailed",
      "planReady",
      "swarmActivity",
      "checkpointCompacted",
    ] as const) {
      assert.equal(triggerKeySchema.safeParse(trig).success, true);
    }

    assert.equal(
      triggerConfigSchema.safeParse({
        enabled: true,
        animation: "cometTrace",
        intensity: 0.35,
        durationMs: 2000,
        hueJitterDeg: 46,
      }).success,
      false,
    );

    // Reject out-of-bounds or unsafe values on the 3 new layer schemas
    const [weather, arch, water] = recipe.surfaces.home.layers.slice(-3);
    assert.equal(
      weatherAtmosphereLayerSchema.safeParse({ ...weather, glowIntensity: 1.5 }).success,
      false,
    );
    assert.equal(
      architecturalSceneLayerSchema.safeParse({
        ...arch,
        elements: [
          {
            id: "../bad",
            kind: "lantern",
            x: 50,
            y: 50,
            scale: 1,
            color: "#fbbf24",
            opacity: 0.8,
          },
        ],
      }).success,
      false,
    );
    assert.equal(
      waterSurfaceLayerSchema.safeParse({ ...water, causticIntensity: -0.2 }).success,
      false,
    );
  });

  it("rejects translucent core seeds (#rrggbbaa) while accepting translucent extra seeds", () => {
    const recipe = makeBaseRecipe();
    recipe.seeds.background = "#0c0e16cc";
    const res = themeRecipeSchema.safeParse(recipe);
    assert.equal(res.success, false);

    const recipe2 = makeBaseRecipe();
    recipe2.seeds.homeGlow = "#4c6ef544";
    recipe2.seeds.border = "#2a314899";
    assert.equal(themeRecipeSchema.safeParse(recipe2).success, true);
  });

  it("rejects missing Prism syntax keys and reserved theme names", () => {
    const recipe = makeBaseRecipe();
    const brokenSyntax = { ...recipe.syntax } as Record<string, string>;
    delete brokenSyntax.regex;
    const resSyntax = themeRecipeSchema.safeParse({ ...recipe, syntax: brokenSyntax });
    assert.equal(resSyntax.success, false);

    const reservedName = { ...recipe, name: "Tokyo Night" };
    const resReserved = themeRecipeSchema.safeParse(reservedName);
    assert.equal(resReserved.success, false);
  });

  it("validates themePatchSchema, pinsStoreSchema, settingsStoreSchema, runtimeStoreSchema, and antigravityThemeSchema", () => {
    const patchRes = themePatchSchema.safeParse({
      name: "Custom Indigo",
      seeds: { primary: "#818cf8" },
      syntax: { keyword: "#c4b5fd" },
    });
    assert.equal(patchRes.success, true);

    const pinsRes = pinsStoreSchema.safeParse({
      schemaVersion: 1,
      global: { dark: "deep-indigo", light: "alabaster-daylight" },
      projects: { "d:/projects/workspace": { dark: "midnight-ridge" } },
      sessions: {},
      chats: { "conv-123": { light: "paper-editorial" } },
    });
    assert.equal(pinsRes.success, true);

    const settingsRes = settingsStoreSchema.safeParse({
      schemaVersion: 1,
      watcherEnabled: true,
      paused: false,
      language: "en",
      activeHostMode: "dark",
      cooldownMs: 4000,
      minSwapGapMs: 1200,
      doneAutoReturnMs: 8000,
      workingTimeoutMs: 600000,
      passiveTranscriptTriggers: false,
      longRunMilestonesMs: [60000, 180000],
      contextHighThreshold: 0.8,
    });
    assert.equal(settingsRes.success, true);
    if (settingsRes.success) {
      assert.equal(settingsRes.data.includeChildSessions, true);
      assert.equal(settingsRes.data.reactionScope, "active");
      assert.equal(settingsRes.data.lockedSessionId, null);
      assert.deepEqual(settingsRes.data.crossSessionSignals, {
        enabled: false,
        onDone: true,
        onError: true,
        onSubagentFinished: true,
        onLongRun: false,
        allowThemeSwitch: false,
      });
    }
    assert.equal(DEFAULT_SETTINGS.minSwapGapMs, 250);
    assert.equal(DEFAULT_SETTINGS.cooldownMs, 1500);
    assert.equal(DEFAULT_SETTINGS.passiveTranscriptTriggers, true);
    assert.equal(DEFAULT_SETTINGS.includeChildSessions, true);

    const runtimeRes = runtimeStoreSchema.safeParse({
      schemaVersion: 1,
      updatedAt: 1766620000000,
      lastActiveConversationId: "conv-123",
      conversations: {
        "conv-123": {
          conversationId: "conv-123",
          workspacePaths: ["d:/projects/workspace"],
          baseStatus: "working",
          statusChangedAt: 1766620000000,
          lastEventAt: 1766620000000,
          lastSessionStartAt: 1766619900000,
          pulse: {
            nonce: "n1",
            trigger: "firstPromptOfDay",
            animation: "prismRefraction",
            durationMs: 2800,
            createdAt: 1766620000000,
            expiresAt: 1766622800000,
          },
        },
      },
    });
    assert.equal(runtimeRes.success, true);

    const recipe = makeBaseRecipe();
    const agyRes = antigravityThemeSchema.safeParse({
      id: "live-dark",
      label: "AGY Theme Studio",
      mode: "dark",
      seeds: recipe.seeds,
      syntax: recipe.syntax,
      wallpapers: {
        home: { src: "assets/live-dark-home-a.svg", rendering: "auto", opacity: 1 },
        chat: { src: "assets/live-dark-chat-a.svg", rendering: "auto", opacity: 0.95 },
      },
    });
    assert.equal(agyRes.success, true);

    const agyReserved = antigravityThemeSchema.safeParse({
      id: "bad-1",
      label: "Dracula",
      mode: "dark",
      seeds: recipe.seeds,
      syntax: recipe.syntax,
    });
    assert.equal(agyReserved.success, false);
  });

  it("validates v3 shader surface configs, all 15 ShaderKinds, and strict bundledAsset basename safety", () => {
    assert.equal(SHADER_KINDS.length, 15);
    for (const kind of SHADER_KINDS) {
      assert.equal(shaderKindSchema.safeParse(kind).success, true);
    }
    for (const sceneKind of [
      "rainWindow",
      "starlightHorizon",
      "sunlitCanopy",
      "oceanHorizon",
    ] as const) {
      assert.equal(shaderKindSchema.safeParse(sceneKind).success, true);
    }
    assert.equal(surfaceModeSchema.safeParse("shader").success, true);
    assert.equal(surfaceModeSchema.safeParse("bundledAsset").success, true);

    const validShader = {
      kind: "fluidCaustics" as const,
      colors: ["#0e1018", "#4f7dff", "#a8c7fa"],
      colorBack: "#0e1018",
      speed: 0.5,
      scale: 1.0,
      distortion: 0.6,
      swirl: 0.4,
      softness: 0.7,
      grain: 0.05,
      vignette: 0.25,
      seed: 42,
      params: { shape: 6, angle: 15, smooth: true },
    };
    assert.equal(shaderSurfaceConfigSchema.safeParse(validShader).success, true);

    // Reject out-of-range shader fields
    assert.equal(
      shaderSurfaceConfigSchema.safeParse({ ...validShader, colors: ["#0e1018"] }).success,
      false,
    );
    assert.equal(
      shaderSurfaceConfigSchema.safeParse({
        ...validShader,
        colors: ["#111", "#222", "#333", "#444", "#555", "#666", "#777"],
      }).success,
      false,
    );
    assert.equal(
      shaderSurfaceConfigSchema.safeParse({ ...validShader, speed: 0.01 }).success,
      false,
    );
    assert.equal(
      shaderSurfaceConfigSchema.safeParse({ ...validShader, grain: 0.5 }).success,
      false,
    );
    assert.equal(
      shaderSurfaceConfigSchema.safeParse({ ...validShader, vignette: 0.95 }).success,
      false,
    );

    // Bundled asset strict safe basename validation
    for (const good of ["deep-indigo-home.webp", "scene_01.png", "poster.v2.jpg"]) {
      assert.equal(isSafeBundledAssetFile(good), true, `expected ${good} to pass`);
      assert.equal(
        bundledAssetRefSchema.safeParse({
          file: good,
          mime: good.endsWith(".png")
            ? "image/png"
            : good.endsWith(".jpg")
              ? "image/jpeg"
              : "image/webp",
          animated: good.endsWith(".webp"),
          width: 1280,
          height: 800,
          peakOverlayColor: "#233466",
          peakOverlayOpacity: 0.22,
        }).success,
        true,
      );
    }

    for (const bad of [
      "../escape.webp",
      "..\\escape.webp",
      "thumbs/deep-indigo.webp",
      "sub\\deep-indigo.webp",
      "/etc/passwd.webp",
      "C:\\evil.webp",
      ".hidden.webp",
      "bad..name.webp",
      "image.gif",
      "vector.svg",
      "CON.webp",
      "space name.webp",
    ]) {
      assert.equal(isSafeBundledAssetFile(bad), false, `expected ${bad} to be rejected`);
      assert.equal(
        bundledAssetRefSchema.safeParse({ file: bad, mime: "image/webp" }).success,
        false,
      );
    }

    // Backwards compatibility: recipe with shader & bundledAsset on surfaces validates cleanly
    const v3Recipe = makeBaseRecipe();
    v3Recipe.surfaces.home = {
      ...v3Recipe.surfaces.home,
      mode: "shader",
      shader: validShader,
      bundledAsset: {
        file: "deep-indigo-home.webp",
        mime: "image/webp",
        animated: true,
        width: 1280,
        height: 800,
      },
    };
    assert.equal(themeRecipeSchema.safeParse(v3Recipe).success, true);
  });

  it("blocks Object.prototype keys in isSafeId/isSafeMetricKey and rejects ReDoS regexes in isValidBoundedRegex", () => {
    for (const protoKey of [
      "__proto__",
      "constructor",
      "prototype",
      "toString",
      "valueOf",
      "hasOwnProperty",
    ]) {
      assert.equal(isSafeId(protoKey), false, `isSafeId must reject ${protoKey}`);
      assert.equal(
        isSafeMetricKey(protoKey),
        false,
        `isSafeMetricKey must reject ${protoKey}`,
      );
    }

    // Valid safe extraction regexes
    for (const okRe of [
      "latency=([0-9.]+)ms",
      "reset_min=(\\d+)",
      "(\\d+)%",
      "^v[0-9]+\\.[0-9]+$",
      "status:\\s*([a-zA-Z0-9_-]+)",
      "([0-9]+)\\s*%",
    ]) {
      assert.equal(isValidBoundedRegex(okRe), true, `Expected valid regex: ${okRe}`);
    }

    // ReDoS nested quantifiers, optional high-count reps, quantified alternations, & backreferences must be rejected
    for (const badRe of [
      "(a+)+$",
      "(a*)*$",
      "((a+))+$",
      "(a|b+)+$",
      "(a|aa)+",
      "(a?){25}a{25}",
      "(a{1,5})+$",
      "([a-z]+)\\1",
      "a".repeat(257),
    ]) {
      assert.equal(
        isValidBoundedRegex(badRe),
        false,
        `Expected unsafe/oversized regex to be rejected: ${badRe}`,
      );
    }
  });

  it("validates all 14 widget styles, 12 widget placements, free WidgetPositionConfig bounds, pinTo targets, and backwards-compatible widgets without position", () => {
    assert.equal(WIDGET_STYLES.length, 14);
    for (const style of WIDGET_STYLES) {
      assert.equal(widgetStyleSchema.safeParse(style).success, true);
    }
    assert.equal(widgetStyleSchema.safeParse("unknownStyle").success, false);
    assert.equal(WIDGET_PLACEMENTS.length, 12);
    assert.deepEqual(WIDGET_ANCHOR_X, ["left", "center", "right"]);
    assert.deepEqual(WIDGET_ANCHOR_Y, ["top", "center", "bottom"]);
    assert.deepEqual(WIDGET_PIN_TARGETS, [
      "columnEdge",
      "headerBelow",
      "composerTop",
      "outerMargin",
    ]);

    for (const placement of WIDGET_PLACEMENTS) {
      assert.equal(widgetPlacementSchema.safeParse(placement).success, true);
    }
    assert.equal(widgetPlacementSchema.safeParse("invalidPlacement").success, false);

    // Backwards-compatible legacy widget without `position`
    const legacyWidget = {
      id: "legacy-hud",
      name: "Legacy HUD",
      style: "glassPill",
      placement: "topRight",
      metrics: [
        {
          id: "m1",
          label: "Load",
          sourceId: "src-1",
          valueKey: "load",
        },
      ],
    };
    const legacyParsed = widgetConfigSchema.safeParse(legacyWidget);
    assert.equal(legacyParsed.success, true);
    if (legacyParsed.success) {
      assert.equal(legacyParsed.data.position, undefined);
    }

    // Valid custom widget with all pinTo targets
    for (const pinTo of WIDGET_PIN_TARGETS) {
      const posRes = widgetPositionConfigSchema.safeParse({
        xPct: 37.5,
        yPct: 82.25,
        anchorX: "center",
        anchorY: "bottom",
        offsetX: -12,
        offsetY: -88,
        pinTo,
      });
      assert.equal(posRes.success, true, `Expected pinTo="${pinTo}" to pass`);
    }

    // Out-of-range and non-finite bounds rejected
    const invalidPositions = [
      { xPct: -1, yPct: 50, anchorX: "left", anchorY: "top", offsetX: 0, offsetY: 0 },
      { xPct: 101, yPct: 50, anchorX: "left", anchorY: "top", offsetX: 0, offsetY: 0 },
      { xPct: 50, yPct: -0.1, anchorX: "left", anchorY: "top", offsetX: 0, offsetY: 0 },
      { xPct: 50, yPct: 100.5, anchorX: "left", anchorY: "top", offsetX: 0, offsetY: 0 },
      { xPct: Number.NaN, yPct: 50, anchorX: "left", anchorY: "top", offsetX: 0, offsetY: 0 },
      { xPct: 50, yPct: Number.POSITIVE_INFINITY, anchorX: "left", anchorY: "top", offsetX: 0, offsetY: 0 },
      { xPct: 50, yPct: 50, anchorX: "left", anchorY: "top", offsetX: -401, offsetY: 0 },
      { xPct: 50, yPct: 50, anchorX: "left", anchorY: "top", offsetX: 401, offsetY: 0 },
      { xPct: 50, yPct: 50, anchorX: "left", anchorY: "top", offsetX: 0, offsetY: -401 },
      { xPct: 50, yPct: 50, anchorX: "left", anchorY: "top", offsetX: 0, offsetY: 401 },
      { xPct: 50, yPct: 50, anchorX: "middle", anchorY: "top", offsetX: 0, offsetY: 0 },
      { xPct: 50, yPct: 50, anchorX: "left", anchorY: "top", offsetX: 0, offsetY: 0, pinTo: "unknownTarget" },
    ];
    for (const badPos of invalidPositions) {
      assert.equal(
        widgetPositionConfigSchema.safeParse(badPos).success,
        false,
        `Expected invalid position to fail: ${JSON.stringify(badPos)}`,
      );
    }

    const customWidgetRes = widgetConfigSchema.safeParse({
      ...legacyWidget,
      placement: "custom",
      position: {
        xPct: 24,
        yPct: 76,
        anchorX: "left",
        anchorY: "bottom",
        offsetX: 16,
        offsetY: -20,
      },
    });
    assert.equal(customWidgetRes.success, true);
  });
});
