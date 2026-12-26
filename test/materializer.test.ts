import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";

import {
  LIVE_THEME_LABEL,
  MAX_TOTAL_THEME_FILES,
  ThemeMaterializer,
} from "../src/engine/materializer.ts";
import { exportThemeBundle } from "../src/engine/importer.ts";
import { BUILT_IN_PRESETS, getBuiltInPreset } from "../src/engine/presets.ts";
import { validateSvgXml } from "../src/engine/sanitizer.ts";
import { PluginStore } from "../src/server/store.ts";
import type {
  EffectPulse,
  ThemePluginJson,
  ThemeRecipe,
  WidgetConfig,
} from "../src/shared/types.ts";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeFakePng(sizeBytes: number): Buffer {
  const buf = Buffer.alloc(sizeBytes, 0x42);
  // Standard PNG signature bytes
  buf[0] = 0x89;
  buf[1] = 0x50;
  buf[2] = 0x4e;
  buf[3] = 0x47;
  buf[4] = 0x0d;
  buf[5] = 0x0a;
  buf[6] = 0x1a;
  buf[7] = 0x0a;
  return buf;
}

function makePulse(nonce: string, nowMs: number): EffectPulse {
  return {
    nonce,
    trigger: "messageSent",
    animation: "waterRippleUp",
    color: "#6c8cff",
    intensity: 0.42,
    durationMs: 2600,
    createdAt: nowMs,
    expiresAt: nowMs + 2600,
  };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("PluginStore persistence & corrupt JSON recovery", () => {
  it("recovers cleanly from truncated/corrupt library.json and runtime.json without throwing", () => {
    const dataDir = makeTempDir("ts-store-corrupt-");
    writeFileSync(path.join(dataDir, "library.json"), "{ truncated json...", "utf8");
    writeFileSync(path.join(dataDir, "runtime.json"), "not even json!!!", "utf8");
    writeFileSync(path.join(dataDir, "pins.json"), JSON.stringify({ schemaVersion: 999 }), "utf8");
    writeFileSync(path.join(dataDir, "settings.json"), '{"schemaVersion":1,"paused":"nope"}', "utf8");

    const store = new PluginStore(dataDir);

    const library = store.loadLibrary();
    assert.equal(library.themes.length, BUILT_IN_PRESETS.length);

    const runtime = store.loadRuntime();
    assert.equal(runtime.schemaVersion, 1);
    assert.deepEqual(runtime.conversations, {});

    const pins = store.loadPins();
    assert.equal(pins.global.dark, "deep-indigo");
    assert.equal(pins.global.light, "alabaster-daylight");

    const settings = store.loadSettings();
    assert.equal(settings.watcherEnabled, true);
    assert.equal(settings.paused, false);

    // Corrupt files should have been backed up
    const files = readdirSync(dataDir);
    assert.ok(files.some((f) => f.startsWith("library.json.corrupt.")));
    assert.ok(files.some((f) => f.startsWith("runtime.json.corrupt.")));
    assert.ok(store.getRecoveryWarnings().length >= 4);
  });

  it("merges built-in overrides with custom themes and resets built-ins on deleteTheme", () => {
    const dataDir = makeTempDir("ts-store-merge-");
    const store = new PluginStore(dataDir);

    const deepIndigo = getBuiltInPreset("deep-indigo")!;
    deepIndigo.description = "Custom override description";
    deepIndigo.revision = 2;
    store.saveTheme(deepIndigo);

    const custom: ThemeRecipe = {
      ...getBuiltInPreset("deep-indigo")!,
      id: "custom-midnight",
      name: "Custom Midnight",
      builtIn: false,
      revision: 1,
    };
    store.saveTheme(custom);

    const loaded = store.loadLibrary();
    assert.equal(loaded.themeMap.get("deep-indigo")?.description, "Custom override description");
    assert.equal(loaded.themeMap.get("deep-indigo")?.builtIn, true);
    assert.equal(loaded.themeMap.get("custom-midnight")?.builtIn, false);

    const resetRes = store.deleteTheme("deep-indigo");
    assert.deepEqual(resetRes, { deleted: false, resetBuiltIn: true });
    assert.notEqual(
      store.getTheme("deep-indigo")?.description,
      "Custom override description",
    );

    const delRes = store.deleteTheme("custom-midnight");
    assert.deepEqual(delRes, { deleted: true, resetBuiltIn: false });
    assert.equal(store.getTheme("custom-midnight"), undefined);
  });
});

describe("ThemeMaterializer dual live-slot A/B engine", () => {
  it("alternates A/B SVG slots on transitions, deduplicates unchanged states, and enforces minSwapGapMs", () => {
    const dataDir = makeTempDir("ts-mat-data-");
    const pluginRoot = makeTempDir("ts-mat-root-");
    let clock = 10_000;

    const store = new PluginStore(dataDir);
    const mat = new ThemeMaterializer(store, pluginRoot, {
      minSwapGapMs: 1200,
      now: () => clock,
    });

    const midnight = structuredClone(getBuiltInPreset("deep-indigo")!);
    midnight.surfaces.home.mode = "layered";
    midnight.surfaces.chat.mode = "layered";
    const aurora = structuredClone(getBuiltInPreset("aurora-silk")!);
    aurora.surfaces.home.mode = "layered";
    aurora.surfaces.chat.mode = "layered";

    // 1. Initial write -> slot a
    const r1 = mat.updateLiveSlot("dark", {
      recipe: midnight,
      baseStatus: "idle",
      pulse: null,
      nowMs: clock,
    });
    assert.equal(r1.ok, true);
    assert.equal(r1.updated, true);
    assert.equal(r1.slot, "a");
    assert.equal(r1.seedsChanged, false);

    const liveJson1 = JSON.parse(
      readFileSync(path.join(pluginRoot, "themes", "live-dark.json"), "utf8"),
    ) as ThemePluginJson;
    assert.equal(liveJson1.label, LIVE_THEME_LABEL);
    assert.equal(liveJson1.wallpapers?.chat?.src, "assets/live-dark-chat-a.svg");
    assert.ok(existsSync(path.join(pluginRoot, "assets", "live-dark-chat-a.svg")));

    // 2. Identical state -> dedup skips disk write
    clock += 5000;
    const rDedup = mat.updateLiveSlot("dark", {
      recipe: midnight,
      baseStatus: "idle",
      pulse: null,
      nowMs: clock,
    });
    assert.equal(rDedup.ok, true);
    assert.equal(rDedup.updated, false);
    assert.equal(rDedup.slot, "a");

    // 3. Different status inside minSwapGapMs -> coalesced unless forceSwap
    clock = 10_500;
    const rCoalesced = mat.updateLiveSlot("dark", {
      recipe: midnight,
      baseStatus: "working",
      pulse: null,
      nowMs: clock,
    });
    assert.equal(rCoalesced.ok, true);
    assert.equal(rCoalesced.updated, false);

    // 4. After minSwapGapMs -> swaps to slot b
    clock = 12_500;
    const r2 = mat.updateLiveSlot("dark", {
      recipe: midnight,
      baseStatus: "working",
      pulse: null,
      nowMs: clock,
    });
    assert.equal(r2.ok, true);
    assert.equal(r2.updated, true);
    assert.equal(r2.slot, "b");
    assert.equal(r2.seedsChanged, false);

    const liveJson2 = JSON.parse(
      readFileSync(path.join(pluginRoot, "themes", "live-dark.json"), "utf8"),
    ) as ThemePluginJson;
    assert.equal(liveJson2.wallpapers?.chat?.src, "assets/live-dark-chat-b.svg");
    assert.ok(existsSync(path.join(pluginRoot, "assets", "live-dark-chat-b.svg")));

    // 5. Switch to different palette with forceSwap -> swaps back to slot a and flags seedsChanged
    clock = 12_600;
    const r3 = mat.updateLiveSlot("dark", {
      recipe: aurora,
      baseStatus: "idle",
      pulse: null,
      forceSwap: true,
      nowMs: clock,
    });
    assert.equal(r3.ok, true);
    assert.equal(r3.updated, true);
    assert.equal(r3.slot, "a");
    assert.equal(r3.seedsChanged, true);
  });

  it("resolves shader & bundledAsset to assets/bundled/, routes status/pulse SVGs to chatColumn, respects precedence, and preserves bundled files on cleanup", () => {
    const dataDir = makeTempDir("ts-mat-v3-data-");
    const pluginRoot = makeTempDir("ts-mat-v3-root-");
    const bundledSrcDir = makeTempDir("ts-mat-v3-bundled-src-");
    const fakeWebp = Buffer.from([
      0x52, 0x49, 0x46, 0x46, 0x10, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
      0x56, 0x50, 0x38, 0x58,
    ]);
    writeFileSync(path.join(bundledSrcDir, "deep-indigo-home.webp"), fakeWebp);
    writeFileSync(path.join(bundledSrcDir, "deep-indigo-chat.webp"), fakeWebp);

    const store = new PluginStore(dataDir);
    const mat = new ThemeMaterializer(store, pluginRoot, {
      minSwapGapMs: 0,
      bundledSourceDir: bundledSrcDir,
    });

    const deepIndigo = getBuiltInPreset("deep-indigo")!;
    const pulse = makePulse("pulse-v3-1", 60_000);
    const res1 = mat.updateLiveSlot("dark", {
      recipe: deepIndigo,
      baseStatus: "working",
      pulse,
      forceSwap: true,
      nowMs: 60_000,
    });
    assert.equal(res1.ok, true);
    assert.equal(res1.slot, "a");

    const liveJson1 = JSON.parse(
      readFileSync(path.join(pluginRoot, "themes", "live-dark.json"), "utf8"),
    ) as ThemePluginJson;
    assert.equal(liveJson1.wallpapers?.home?.src, "assets/bundled/deep-indigo-home.webp");
    assert.equal(liveJson1.wallpapers?.chat?.src, "assets/bundled/deep-indigo-chat.webp");
    assert.equal(liveJson1.wallpapers?.chatColumn?.src, "assets/live-dark-chatColumn-a.svg");
    assert.ok(existsSync(path.join(pluginRoot, "assets", "bundled", "deep-indigo-home.webp")));
    assert.ok(existsSync(path.join(pluginRoot, "assets", "bundled", "deep-indigo-chat.webp")));

    const colSvg = readFileSync(
      path.join(pluginRoot, liveJson1.wallpapers!.chatColumn!.src),
      "utf8",
    );
    assert.equal(validateSvgXml(colSvg).ok, true);
    assert.ok(colSvg.includes('data-effect-animation="waterRippleUp"'));
    assert.ok(colSvg.includes('data-column-rails="true"'));

    // Next update rotates chatColumn slot a -> b while keeping chat WebP unchanged!
    const res2 = mat.updateLiveSlot("dark", {
      recipe: deepIndigo,
      baseStatus: "done",
      pulse: null,
      forceSwap: true,
      nowMs: 62_000,
    });
    assert.equal(res2.ok, true);
    assert.equal(res2.slot, "b");
    const liveJson2 = JSON.parse(
      readFileSync(path.join(pluginRoot, "themes", "live-dark.json"), "utf8"),
    ) as ThemePluginJson;
    assert.equal(liveJson2.wallpapers?.chat?.src, "assets/bundled/deep-indigo-chat.webp");
    assert.equal(liveJson2.wallpapers?.chatColumn?.src, "assets/live-dark-chatColumn-b.svg");

    // Precedence: customAsset overrides bundledAsset on shader mode
    const customWebpId = store.saveCustomAsset("deep-indigo", "chat", "webp", fakeWebp);
    const overridden = structuredClone(deepIndigo);
    overridden.surfaces.chat.customAsset = {
      assetId: customWebpId,
      mime: "image/webp",
      ext: "webp",
      byteLength: fakeWebp.byteLength,
    };
    const resCustom = mat.updateLiveSlot("dark", {
      recipe: overridden,
      baseStatus: "idle",
      pulse: null,
      forceSwap: true,
      nowMs: 64_000,
    });
    assert.equal(resCustom.ok, true);
    const liveCustom = JSON.parse(
      readFileSync(path.join(pluginRoot, "themes", "live-dark.json"), "utf8"),
    ) as ThemePluginJson;
    assert.equal(liveCustom.wallpapers?.chat?.src, `assets/custom/${customWebpId}`);

    // Graceful SVG fallback when bundledAsset is missing on disk
    const missingBundled = structuredClone(deepIndigo);
    missingBundled.surfaces.home.bundledAsset = {
      file: "nonexistent-shader.webp",
      mime: "image/webp",
    };
    const resFallback = mat.updateLiveSlot("dark", {
      recipe: missingBundled,
      baseStatus: "idle",
      pulse: null,
      forceSwap: true,
      nowMs: 66_000,
    });
    assert.equal(resFallback.ok, true);
    const liveFb = JSON.parse(
      readFileSync(path.join(pluginRoot, "themes", "live-dark.json"), "utf8"),
    ) as ThemePluginJson;
    assert.match(liveFb.wallpapers?.home?.src ?? "", /^assets\/live-dark-home-[ab]\.svg$/);

    // Static preset cleanup must NEVER delete assets/bundled/
    const extraBundled = path.join(pluginRoot, "assets", "bundled", "preset-keep.webp");
    mkdirSync(path.dirname(extraBundled), { recursive: true });
    writeFileSync(extraBundled, fakeWebp);
    mat.reconcileAll();
    assert.ok(existsSync(extraBundled));
    assert.ok(existsSync(path.join(pluginRoot, "assets", "bundled", "deep-indigo-home.webp")));
  });

  it("enforces <= 32 total theme JSONs (2 live + <= 30 static) and cleans stale static presets", () => {
    const dataDir = makeTempDir("ts-mat-cap-data-");
    const pluginRoot = makeTempDir("ts-mat-cap-root-");
    const store = new PluginStore(dataDir);
    const base = getBuiltInPreset("deep-indigo")!;

    // Create 35 custom themes and try to publish all of them.
    for (let i = 1; i <= 35; i += 1) {
      const id = `custom-theme-${String(i).padStart(2, "0")}`;
      const recipe: ThemeRecipe = {
        ...structuredClone(base),
        id,
        name: `Custom Theme ${i}`,
        builtIn: false,
        publishedStatic: true,
      };
      store.saveTheme(recipe);
    }

    // Plant a stale unpublished preset JSON in themes/
    const mat = new ThemeMaterializer(store, pluginRoot);
    const firstReconcile = mat.reconcileAll();
    assert.equal(firstReconcile.ok, true);
    assert.equal(firstReconcile.publishedCount, 30);

    const themesDir = path.join(pluginRoot, "themes");
    writeFileSync(path.join(themesDir, "preset-stale-orphan.json"), "{}", "utf8");

    // Unpublish one preset and reconcile again
    store.setPublishedStatic("custom-theme-01", false);
    const secondReconcile = mat.reconcileAll();
    assert.equal(secondReconcile.ok, true);
    assert.equal(secondReconcile.publishedCount, 29);
    assert.equal(secondReconcile.removedStaticCount, 2);

    const jsonFiles = readdirSync(themesDir).filter((f) => f.endsWith(".json"));
    assert.ok(jsonFiles.length <= MAX_TOTAL_THEME_FILES);
    assert.ok(jsonFiles.includes("live-dark.json"));
    assert.ok(jsonFiles.includes("live-light.json"));
    assert.ok(!jsonFiles.includes("preset-stale-orphan.json"));
    assert.ok(!jsonFiles.includes("preset-custom-theme-01.json"));
  });

  it("routes status effects to chatColumn when chat uses a >512 KiB custom PNG asset", () => {
    const dataDir = makeTempDir("ts-mat-raster-data-");
    const pluginRoot = makeTempDir("ts-mat-raster-root-");
    const store = new PluginStore(dataDir);

    const largePng = makeFakePng(600 * 1024); // 600 KiB > 512 KiB SVG cap
    const assetId = store.saveCustomAsset("raster-theme", "chat", "png", largePng);

    const recipe: ThemeRecipe = {
      ...getBuiltInPreset("deep-indigo")!,
      id: "raster-theme",
      name: "Raster Space",
      builtIn: false,
    };
    recipe.surfaces.chat = {
      enabled: true,
      opacity: 0.9,
      rendering: "auto",
      mode: "customAsset",
      layers: [],
      customAsset: {
        assetId,
        mime: "image/png",
        ext: "png",
        byteLength: largePng.byteLength,
        originalName: "nebula.png",
      },
    };
    store.saveTheme(recipe);

    const mat = new ThemeMaterializer(store, pluginRoot);
    const pulse = makePulse("pulse-raster-1", 50_000);
    const res = mat.updateLiveSlot("dark", {
      recipe,
      baseStatus: "working",
      pulse,
      forceSwap: true,
      nowMs: 50_000,
    });

    assert.equal(res.ok, true);
    assert.equal(res.updated, true);

    const liveJson = JSON.parse(
      readFileSync(path.join(pluginRoot, "themes", "live-dark.json"), "utf8"),
    ) as ThemePluginJson;

    // Chat keeps the full PNG asset unchanged
    assert.equal(liveJson.wallpapers?.chat?.src, `assets/custom/${assetId}`);
    const copiedPngPath = path.join(pluginRoot, "assets", "custom", assetId);
    assert.ok(existsSync(copiedPngPath));
    assert.equal(readFileSync(copiedPngPath).byteLength, largePng.byteLength);

    // Status effects are routed to chatColumn A/B SVG
    assert.equal(
      liveJson.wallpapers?.chatColumn?.src,
      `assets/live-dark-chatColumn-${res.slot}.svg`,
    );
    const colSvg = readFileSync(
      path.join(pluginRoot, liveJson.wallpapers!.chatColumn!.src),
      "utf8",
    );
    assert.equal(validateSvgXml(colSvg).ok, true);
    assert.ok(colSvg.includes('data-effect-animation="waterRippleUp"'));
  });

  it("returns structured { ok: false, readOnly: true } without throwing when PLUGIN_ROOT is unwritable", () => {
    const dataDir = makeTempDir("ts-mat-ro-data-");
    const parentDir = makeTempDir("ts-mat-ro-parent-");
    // A regular file at pluginRoot prevents creating `themes/` or `assets/` on Windows & POSIX.
    const blockedRoot = path.join(parentDir, "readonly-sentinel");
    writeFileSync(blockedRoot, "not-a-directory", "utf8");

    const store = new PluginStore(dataDir);
    const mat = new ThemeMaterializer(store, blockedRoot);

    const reconcileRes = mat.reconcileAll();
    assert.equal(reconcileRes.ok, false);
    assert.equal(reconcileRes.readOnly, true);
    assert.ok(typeof reconcileRes.error === "string" && reconcileRes.error.length > 0);

    const slotRes = mat.updateLiveSlot("dark", {
      recipe: getBuiltInPreset("deep-indigo")!,
      baseStatus: "idle",
      pulse: null,
      forceSwap: true,
    });
    assert.equal(slotRes.ok, false);
    assert.equal(slotRes.readOnly, true);
    assert.equal(slotRes.updated, false);
  });

  it("emits chatColumn widgets even when preset chatColumn is disabled, keeps chat WebP untouched, and excludes widgets.json from exportThemeBundle", () => {
    const dataDir = makeTempDir("ts-mat-widgets-data-");
    const pluginRoot = makeTempDir("ts-mat-widgets-root-");
    const bundledSrcDir = makeTempDir("ts-mat-widgets-bundled-");
    const fakeWebp = Buffer.from([
      0x52, 0x49, 0x46, 0x46, 0x10, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
      0x56, 0x50, 0x38, 0x58,
    ]);
    writeFileSync(path.join(bundledSrcDir, "deep-indigo-home.webp"), fakeWebp);
    writeFileSync(path.join(bundledSrcDir, "deep-indigo-chat.webp"), fakeWebp);

    const store = new PluginStore(dataDir);
    store.upsertDataSource({
      id: "private-source",
      name: "Local Metric Endpoint",
      enabled: true,
      kind: "httpJson",
      url: "http://127.0.0.1:9000/metrics.json",
      headers: { Authorization: "Bearer never-export-this-token" },
      pollIntervalMs: 60_000,
      timeoutMs: 3000,
      extract: [],
    });
    store.pushWidgetData("private-source", { pct: 76, remMin: 125 });

    const widget: WidgetConfig = {
      id: "top-hud",
      name: "Live HUD",
      enabled: true,
      style: "glassPill",
      placement: "topCenter",
      surfaces: "chatColumn",
      opacity: 0.94,
      scale: 1,
      metrics: [
        {
          id: "m1",
          label: "Capacity",
          sourceId: "private-source",
          valueKey: "pct",
          subtitleKey: "remMin",
          subtitleFormat: "durationMin",
          unit: "%",
        },
      ],
    };
    store.upsertWidget(widget);

    // Explicitly disable chatColumn on the preset to verify widgets still emit chatColumn.
    const recipe = structuredClone(getBuiltInPreset("deep-indigo")!);
    recipe.surfaces.chatColumn.enabled = false;

    const mat = new ThemeMaterializer(store, pluginRoot, {
      minSwapGapMs: 0,
      bundledSourceDir: bundledSrcDir,
    });

    const r1 = mat.updateLiveSlot("dark", {
      recipe,
      baseStatus: "idle",
      pulse: null,
      forceSwap: true,
      nowMs: 10_000,
    });
    assert.equal(r1.ok, true);
    assert.equal(r1.updated, true);

    const liveJson1 = JSON.parse(
      readFileSync(path.join(pluginRoot, "themes", "live-dark.json"), "utf8"),
    ) as ThemePluginJson;
    // Animated WebP on chat remains completely untouched
    assert.equal(liveJson1.wallpapers?.chat?.src, "assets/bundled/deep-indigo-chat.webp");
    // chatColumn is emitted specifically for the live widget
    assert.equal(
      liveJson1.wallpapers?.chatColumn?.src,
      `assets/live-dark-chatColumn-${r1.slot}.svg`,
    );

    const colSvg1 = readFileSync(
      path.join(pluginRoot, liveJson1.wallpapers!.chatColumn!.src),
      "utf8",
    );
    assert.equal(validateSvgXml(colSvg1).ok, true);
    assert.ok(colSvg1.includes('class="ts-widgets-layer"'));
    assert.ok(colSvg1.includes("76%"));
    assert.ok(colSvg1.includes("2h 5m"));

    // Also verify SVG-chat preset with disabled chatColumn still emits chatColumn for widgets
    const svgRecipe = structuredClone(getBuiltInPreset("deep-indigo")!);
    svgRecipe.surfaces.home.mode = "layered";
    svgRecipe.surfaces.chat.mode = "layered";
    svgRecipe.surfaces.chatColumn.enabled = false;
    const rSvg = mat.updateLiveSlot("dark", {
      recipe: svgRecipe,
      baseStatus: "idle",
      pulse: null,
      forceSwap: true,
      nowMs: 12_000,
    });
    assert.equal(rSvg.ok, true);
    const liveSvgJson = JSON.parse(
      readFileSync(path.join(pluginRoot, "themes", "live-dark.json"), "utf8"),
    ) as ThemePluginJson;
    assert.ok(liveSvgJson.wallpapers?.chatColumn?.src);
    const svgChat = readFileSync(
      path.join(pluginRoot, liveSvgJson.wallpapers!.chat!.src),
      "utf8",
    );
    assert.equal(svgChat.includes("ts-widgets-layer"), false);

    // Updating pushed data changes widgetsFingerprint and swaps slot A/B
    store.pushWidgetData("private-source", { pct: 64, remMin: 95 });
    const r2 = mat.updateLiveSlot("dark", {
      recipe: svgRecipe,
      baseStatus: "idle",
      pulse: null,
      nowMs: 14_000,
    });
    assert.equal(r2.ok, true);
    assert.equal(r2.updated, true);
    assert.notEqual(r2.slot, rSvg.slot);

    // exportThemeBundle must NEVER leak widgets.json data, URLs, or headers
    const exported = exportThemeBundle(store, "deep-indigo");
    assert.equal(exported.ok, true);
    assert.ok(exported.json);
    assert.equal(exported.json.includes("never-export-this-token"), false);
    assert.equal(exported.json.includes("private-source"), false);
    assert.equal(exported.json.includes("127.0.0.1:9000"), false);
  });

  it("chatStageMode='vividScrim' promotes vivid home wallpaper to chat and layers a feathered text scrim beneath boosted animations", () => {
    const dataDir = makeTempDir("ts-mat-vivid-data-");
    const pluginRoot = makeTempDir("ts-mat-vivid-root-");
    const bundledSrcDir = makeTempDir("ts-mat-vivid-bundled-");
    const store = new PluginStore(dataDir);

    const fakeWebp = Buffer.from([
      0x52, 0x49, 0x46, 0x46, 0x10, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
      0x56, 0x50, 0x38, 0x20, 0x00, 0x00, 0x00, 0x00,
    ]);
    writeFileSync(path.join(bundledSrcDir, "deep-indigo-home.webp"), fakeWebp);
    writeFileSync(path.join(bundledSrcDir, "deep-indigo-chat.webp"), fakeWebp);

    const mat = new ThemeMaterializer(store, pluginRoot, {
      minSwapGapMs: 0,
      bundledSourceDir: bundledSrcDir,
    });
    const deepIndigo = getBuiltInPreset("deep-indigo")!;
    const pulse = makePulse("vivid-pulse-1", 10_000);

    // 1. Default matte mode uses dimmed chat asset and emits no text scrim
    const matteRes = mat.updateLiveSlot("dark", {
      recipe: deepIndigo,
      baseStatus: "working",
      pulse,
      forceSwap: true,
      nowMs: 10_000,
    });
    assert.equal(matteRes.ok, true);
    const matteJson = JSON.parse(
      readFileSync(path.join(pluginRoot, "themes", "live-dark.json"), "utf8"),
    ) as ThemePluginJson;
    assert.equal(matteJson.wallpapers?.chat?.src, "assets/bundled/deep-indigo-chat.webp");
    const matteCol = readFileSync(
      path.join(pluginRoot, matteJson.wallpapers!.chatColumn!.src),
      "utf8",
    );
    assert.equal(matteCol.includes("ts-chat-text-scrim"), false);

    // 2. Switching to vividScrim promotes home asset to chat, applies custom backdrop/scrim/width/feather, and renders scrim BEFORE effects
    store.updateSettings({
      chatStageMode: "vividScrim",
      chatBackdropOpacity: 0.92,
      chatScrimOpacity: 0.62,
      chatScrimWidthPct: 64,
      chatScrimFeatherPct: 16,
      chatEffectBoost: 1.5,
    });
    const vividRes = mat.updateLiveSlot("dark", {
      recipe: deepIndigo,
      baseStatus: "working",
      pulse,
      nowMs: 12_000,
    });
    assert.equal(vividRes.ok, true);
    assert.equal(vividRes.updated, true);
    assert.notEqual(vividRes.slot, matteRes.slot);

    const vividJson = JSON.parse(
      readFileSync(path.join(pluginRoot, "themes", "live-dark.json"), "utf8"),
    ) as ThemePluginJson;
    assert.equal(vividJson.wallpapers?.chat?.src, "assets/bundled/deep-indigo-home.webp");
    assert.equal(vividJson.wallpapers?.chat?.opacity, 0.92);

    const vividCol = readFileSync(
      path.join(pluginRoot, vividJson.wallpapers!.chatColumn!.src),
      "utf8",
    );
    assert.equal(validateSvgXml(vividCol).ok, true);
    const scrimIdx = vividCol.indexOf('data-chat-stage="vividScrim"');
    const effectIdx = vividCol.indexOf('data-effect-animation="waterRippleUp"');
    assert.ok(scrimIdx > 0, "vividScrim must render feathered text scrim on chatColumn");
    assert.ok(vividCol.includes('data-scrim-width="64"'), "scrim width must reflect settings");
    assert.ok(effectIdx > scrimIdx, "reaction animations must layer ABOVE the text scrim");

    // 3. Setting scrimOpacity to 0 keeps the vivid home wallpaper while omitting scrim rects
    store.updateSettings({ chatScrimOpacity: 0 });
    const clearRes = mat.updateLiveSlot("dark", {
      recipe: deepIndigo,
      baseStatus: "idle",
      pulse: null,
      nowMs: 14_000,
    });
    assert.equal(clearRes.ok, true);
    assert.equal(clearRes.updated, true);
    const clearJson = JSON.parse(
      readFileSync(path.join(pluginRoot, "themes", "live-dark.json"), "utf8"),
    ) as ThemePluginJson;
    assert.equal(clearJson.wallpapers?.chat?.src, "assets/bundled/deep-indigo-home.webp");
    const clearCol = readFileSync(
      path.join(pluginRoot, clearJson.wallpapers!.chatColumn!.src),
      "utf8",
    );
    assert.equal(clearCol.includes("ts-chat-text-scrim"), false);

    // 4. Bundled scenic theme with a readingVeil layer on `chat` forwards it to `chatColumn` in matte mode
    store.updateSettings({ chatStageMode: "matte" });
    const scenic = structuredClone(deepIndigo);
    scenic.id = "scenic-veil-test";
    scenic.surfaces.chat.mode = "bundledAsset";
    scenic.surfaces.chat.layers = [
      {
        id: "scenic-veil",
        type: "readingVeil",
        name: "Scenic Reading Veil",
        enabled: true,
        opacity: 0.55,
        x: 50,
        y: 50,
        scale: 1,
        rotation: 0,
        colors: ["#0e1018", "#a8c7fa"],
        speed: 0,
        centerWidthPct: 68,
        veilColor: "#0e1018",
        featherPct: 14,
      },
    ];
    scenic.surfaces.chatColumn.enabled = false;
    scenic.surfaces.chatColumn.layers = [];
    const scenicRes = mat.updateLiveSlot("dark", {
      recipe: scenic,
      baseStatus: "idle",
      pulse: null,
      forceSwap: true,
      nowMs: 16_000,
    });
    assert.equal(scenicRes.ok, true);
    const scenicJson = JSON.parse(
      readFileSync(path.join(pluginRoot, "themes", "live-dark.json"), "utf8"),
    ) as ThemePluginJson;
    const scenicCol = readFileSync(
      path.join(pluginRoot, scenicJson.wallpapers!.chatColumn!.src),
      "utf8",
    );
    assert.equal(validateSvgXml(scenicCol).ok, true);
    assert.ok(scenicCol.includes("-veil"), "bundledAsset chat readingVeil must forward onto chatColumn");
  });
});
