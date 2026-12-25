import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";

import {
  exportThemeBundle,
  importInstalledPluginThemes,
  importThemeBundle,
} from "../src/engine/importer.ts";
import { getBuiltInPreset } from "../src/engine/presets.ts";
import { PluginStore } from "../src/server/store.ts";
import type { ThemeRecipe } from "../src/shared/types.ts";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeFakePng(sizeBytes: number): Buffer {
  const buf = Buffer.alloc(sizeBytes, 0x2a);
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

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("exportThemeBundle & importThemeBundle", () => {
  it("round-trips a procedural preset inline cleanly", () => {
    const sourceDir = makeTempDir("ts-imp-src-");
    const targetDir = makeTempDir("ts-imp-dst-");
    const srcStore = new PluginStore(sourceDir);
    const dstStore = new PluginStore(targetDir);

    const custom: ThemeRecipe = {
      ...getBuiltInPreset("aurora-silk")!,
      id: "aurora-export-test",
      name: "Aurora Export Test",
      builtIn: false,
    };
    srcStore.saveTheme(custom);

    const exported = exportThemeBundle(srcStore, custom.id);
    assert.equal(exported.ok, true);
    assert.equal(exported.inline, true);
    assert.ok(typeof exported.json === "string" && exported.json.length > 0);
    assert.equal(exported.omittedLargeAssets.length, 0);

    const imported = importThemeBundle(dstStore, { json: exported.json });
    assert.equal(imported.ok, true);
    assert.equal(imported.recipe?.id, "aurora-export-test");
    assert.equal(imported.recipe?.name, "Aurora Export Test");
    assert.equal(imported.contrast?.pass, true);
    assert.ok(dstStore.getTheme("aurora-export-test"));
  });

  it("rejects malicious SVG payloads (<script>, <!DOCTYPE, traversal IDs) on import", () => {
    const dataDir = makeTempDir("ts-imp-sec-");
    const store = new PluginStore(dataDir);

    const badScriptRecipe: ThemeRecipe = {
      ...getBuiltInPreset("deep-indigo")!,
      id: "malicious-script",
      name: "Malicious Script",
      builtIn: false,
    };
    badScriptRecipe.surfaces.chat.mode = "customSvg";
    badScriptRecipe.surfaces.chat.customSvg =
      '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>';

    const resScript = importThemeBundle(store, {
      json: JSON.stringify(badScriptRecipe),
    });
    assert.equal(resScript.ok, false);
    assert.ok(resScript.errors.some((e) => e.toLowerCase().includes("script")));
    assert.equal(store.getTheme("malicious-script"), undefined);

    const badTraversal = {
      ...getBuiltInPreset("deep-indigo")!,
      id: "../escape-id",
      name: "Traversal Theme",
      builtIn: false,
    };
    const resTraversal = importThemeBundle(store, {
      json: JSON.stringify(badTraversal),
    });
    assert.equal(resTraversal.ok, false);
  });

  it("switches to disk bundle export for >512 KiB rasters and supports excludeLargeAssets", () => {
    const dataDir = makeTempDir("ts-imp-large-");
    const targetDir = makeTempDir("ts-imp-large-dst-");
    const store = new PluginStore(dataDir);
    const dstStore = new PluginStore(targetDir);

    const bigPng = makeFakePng(580 * 1024); // > 512 KiB
    const assetId = store.saveCustomAsset("big-raster", "chat", "png", bigPng);

    const recipe: ThemeRecipe = {
      ...getBuiltInPreset("deep-indigo")!,
      id: "big-raster",
      name: "Big Raster",
      builtIn: false,
    };
    recipe.surfaces.chat = {
      enabled: true,
      opacity: 0.95,
      rendering: "auto",
      mode: "customAsset",
      layers: [],
      customAsset: {
        assetId,
        mime: "image/png",
        ext: "png",
        byteLength: bigPng.byteLength,
        originalName: "sky.png",
      },
    };
    store.saveTheme(recipe);

    // 1. Default export switches to disk file
    const diskExport = exportThemeBundle(store, "big-raster");
    assert.equal(diskExport.ok, true);
    assert.equal(diskExport.inline, false);
    assert.ok(diskExport.filePath && existsSync(diskExport.filePath));
    assert.equal(diskExport.json, undefined);

    // Round-trip from disk bundle restores custom raster into target store
    const importedFromDisk = importThemeBundle(dstStore, {
      filePath: diskExport.filePath,
    });
    assert.equal(importedFromDisk.ok, true);
    assert.equal(importedFromDisk.recipe?.surfaces.chat.mode, "customAsset");
    const restoredRef = importedFromDisk.recipe?.surfaces.chat.customAsset;
    assert.ok(restoredRef);
    const restoredBytes = dstStore.readCustomAsset(restoredRef!.assetId, restoredRef!.ext);
    assert.equal(restoredBytes?.byteLength, bigPng.byteLength);

    // 2. excludeLargeAssets strips the >512 KiB raster and returns inline JSON
    const strippedExport = exportThemeBundle(store, "big-raster", {
      excludeLargeAssets: true,
    });
    assert.equal(strippedExport.ok, true);
    assert.equal(strippedExport.inline, true);
    assert.equal(strippedExport.omittedLargeAssets.length, 1);
    assert.ok(typeof strippedExport.json === "string");

    // 3. Rejects non-.json outputPath
    const badPathExport = exportThemeBundle(store, "big-raster", {
      outputPath: path.join(dataDir, "not-json.sh"),
    });
    assert.equal(badPathExport.ok, false);
    assert.ok(badPathExport.error?.includes(".json"));
  });
});

describe("importInstalledPluginThemes", () => {
  it("imports valid sibling plugin themes and blocks symlinks outside plugin root", () => {
    const dataDir = makeTempDir("ts-plugins-data-");
    const pluginsRoot = makeTempDir("ts-plugins-root-");
    const outsideDir = makeTempDir("ts-plugins-outside-");

    const store = new PluginStore(dataDir);

    // Secret SVG outside plugin root
    const outsideSvg = path.join(outsideDir, "secret.svg");
    writeFileSync(
      outsideSvg,
      '<svg xmlns="http://www.w3.org/2000/svg"><rect width="100%" height="100%" fill="#ff0000"/></svg>',
      "utf8",
    );

    // Sibling plugin: calm-space-floating-theme
    const siblingDir = path.join(pluginsRoot, "calm-space-floating-theme");
    mkdirSync(path.join(siblingDir, "themes"), { recursive: true });
    mkdirSync(path.join(siblingDir, "assets"), { recursive: true });

    const safeSvg =
      '<svg xmlns="http://www.w3.org/2000/svg"><rect width="100%" height="100%" fill="#0c0e16"/></svg>';
    writeFileSync(path.join(siblingDir, "assets", "chat.svg"), safeSvg, "utf8");

    // Attempt symlink escape for home wallpaper (fallback to skipped test assertion if OS blocks symlink creation)
    const symlinkPath = path.join(siblingDir, "assets", "escaped-home.svg");
    let symlinkCreated = false;
    try {
      symlinkSync(outsideSvg, symlinkPath);
      symlinkCreated = true;
    } catch {
      symlinkCreated = false;
    }

    const base = getBuiltInPreset("deep-indigo")!;
    const pluginThemeJson = {
      id: "calm-space",
      label: "Calm Space Floating",
      mode: "dark",
      seeds: {
        background: base.seeds.background,
        foreground: base.seeds.foreground,
        primary: base.seeds.primary,
        primaryForeground: base.seeds.primaryForeground,
        codeForeground: base.seeds.codeForeground,
        card: base.seeds.card,
      },
      syntax: base.syntax,
      wallpapers: {
        chat: { src: "assets/chat.svg", opacity: 0.9 },
        ...(symlinkCreated
          ? { home: { src: "assets/escaped-home.svg", opacity: 1 } }
          : {}),
        chatColumn: { src: "../outside.svg", opacity: 1 },
      },
    };

    // Note: chatColumn with "../outside.svg" would fail antigravityThemeSchema directly,
    // so test valid relative symlink on `home` separately from traversal rejection.
    delete (pluginThemeJson.wallpapers as Record<string, unknown>).chatColumn;

    writeFileSync(
      path.join(siblingDir, "themes", "calm-space.json"),
      "// JSONC comment supported\n" + JSON.stringify(pluginThemeJson, null, 2),
      "utf8",
    );

    // Also place an agy-theme-studio dir that must be skipped
    mkdirSync(path.join(pluginsRoot, "agy-theme-studio", "themes"), { recursive: true });
    writeFileSync(
      path.join(pluginsRoot, "agy-theme-studio", "themes", "live-dark.json"),
      JSON.stringify({ ...pluginThemeJson, id: "live-dark", label: "AGY Theme Studio" }),
      "utf8",
    );

    const imported = importInstalledPluginThemes(pluginsRoot, store);
    assert.equal(imported.length, 1);
    assert.equal(imported[0].pluginName, "calm-space-floating-theme");
    assert.equal(imported[0].importedAssets.length, 1);

    const saved = store.getTheme(imported[0].themeId);
    assert.ok(saved);
    assert.equal(saved?.surfaces.chat.mode, "customAsset");
    assert.ok(saved?.surfaces.chat.customAsset);

    // Custom asset copied into PLUGIN_DATA/custom-assets/
    const storedAssets = readdirSync(store.customAssetsDir);
    assert.equal(storedAssets.length, 1);

    if (symlinkCreated) {
      assert.equal(imported[0].skippedAssets.length, 1);
      assert.equal(saved?.surfaces.home.enabled, false);
    }
  });
});
