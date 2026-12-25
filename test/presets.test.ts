import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { BUILT_IN_PRESETS, getBuiltInPreset } from "../src/engine/presets.ts";
import {
  compileEffectOverlaySvg,
  compileSurfaceSvg,
} from "../src/engine/compiler.ts";
import {
  MAX_RASTER_BYTES,
  MAX_SVG_BYTES,
  checkReadabilityGuard,
  validateRasterAsset,
  validateSvgXml,
} from "../src/engine/sanitizer.ts";
import { evaluateThemeContrast } from "../src/shared/contrast.ts";
import { isReservedLabel, themeRecipeSchema } from "../src/shared/schema.ts";
import type { SurfaceRecipe } from "../src/shared/types.ts";

const PROJECT_ROOT = fileURLToPath(new URL("..", import.meta.url));
const BUNDLED_DIR = path.join(PROJECT_ROOT, "assets", "bundled");
const THUMBS_DIR = path.join(BUNDLED_DIR, "thumbs");

const MAX_SCENIC_HOME_BYTES = 900 * 1024;
const MAX_SCENIC_CHAT_BYTES = 450 * 1024;

const SHADER_PRESET_IDS = [
  "deep-indigo",
  "alabaster-daylight",
  "calm-space-observatory",
  "midnight-ridge",
  "pixel-dusk",
  "aurora-silk",
  "topographic-dusk",
  "forest-firefly-canopy",
  "monochrome-ink",
  "paper-editorial",
  "bioluminescent-drift",
] as const;

const SCENIC_ART_PRESET_IDS = [
  "kyoto-rain-shrine",
  "sakura-evening-window",
  "rainy-midnight-glass",
  "alpine-starlight-ridge",
  "botanical-sunlit-glass",
  "moonlit-coastal-tide",
] as const;

const REMOVED_LEGACY_PRESET_IDS = [
  "lighthouse-storm-coast",
  "sunlit-greenhouse",
  "neon-rain-alley",
  "hearth-observatory",
] as const;

const EXPECTED_PRESET_IDS = [
  ...SHADER_PRESET_IDS,
  ...SCENIC_ART_PRESET_IDS,
] as const;

const ACTIVE_SHADER_KINDS = [
  "meshGradient",
  "grainGradient",
  "liquidMetal",
  "godRays",
  "water",
  "flutedGlass",
  "smokeRing",
  "neuroNoise",
  "warp",
  "oklchAurora",
  "fluidCaustics",
] as const;

function parseHexLuminance(hex: string): number {
  const clean = hex.trim().replace(/^#/, "");
  const r = Number.parseInt(clean.slice(0, 2), 16) / 255;
  const g = Number.parseInt(clean.slice(2, 4), 16) / 255;
  const b = Number.parseInt(clean.slice(4, 6), 16) / 255;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

describe("Curated 17 built-in presets", () => {
  it("contains all 17 curated presets (11 shader + 6 scenic art), excludes removed legacy SVG presets, and returns isolated copies", () => {
    assert.equal(BUILT_IN_PRESETS.length, 17);
    const ids = BUILT_IN_PRESETS.map((p) => p.id);
    for (const expectedId of EXPECTED_PRESET_IDS) {
      assert.ok(ids.includes(expectedId), `Missing built-in preset "${expectedId}"`);
      const fetched = getBuiltInPreset(expectedId);
      assert.ok(fetched, `getBuiltInPreset("${expectedId}") returned undefined`);
      assert.equal(fetched.id, expectedId);
    }

    for (const removedId of REMOVED_LEGACY_PRESET_IDS) {
      assert.equal(
        getBuiltInPreset(removedId),
        undefined,
        `Removed legacy preset "${removedId}" must not be present`,
      );
    }

    assert.equal(getBuiltInPreset("does-not-exist"), undefined);

    // Mutating returned preset must not mutate BUILT_IN_PRESETS
    const copy = getBuiltInPreset("deep-indigo");
    assert.ok(copy);
    copy.name = "Mutated";
    assert.equal(getBuiltInPreset("deep-indigo")?.name, "Deep Indigo");
  });

  it("every built-in preset passes schema, WCAG AA (including chat glow peak), readability guard, non-reserved label, and strict SVG compilation", () => {
    for (const preset of BUILT_IN_PRESETS) {
      const parsed = themeRecipeSchema.safeParse(preset);
      assert.equal(
        parsed.success,
        true,
        `Preset "${preset.id}" failed themeRecipeSchema: ${
          parsed.success ? "" : JSON.stringify(parsed.error.issues)
        }`,
      );

      assert.equal(
        isReservedLabel(preset.name),
        false,
        `Preset "${preset.id}" uses reserved label "${preset.name}"`,
      );

      const contrast = evaluateThemeContrast(preset);
      assert.equal(
        contrast.pass,
        true,
        `Preset "${preset.id}" failed WCAG AA contrast: ${contrast.warnings.join("; ")}`,
      );

      const readability = checkReadabilityGuard(preset);
      assert.equal(
        readability.hasCenterChatLayers,
        false,
        `Preset "${preset.id}" has prohibited center chat layers: ${readability.warnings.join("; ")}`,
      );
      assert.equal(readability.warnings.length, 0);

      for (const surface of ["home", "chat", "chatColumn"] as const) {
        const compiled = compileSurfaceSvg(preset, surface);
        assert.ok(
          compiled.byteLength <= MAX_SVG_BYTES,
          `Preset "${preset.id}" ${surface} exceeds 512 KiB (${compiled.byteLength})`,
        );

        const xml = validateSvgXml(compiled.svg);
        assert.equal(
          xml.ok,
          true,
          `Preset "${preset.id}" ${surface} failed SVG XML validation: ${xml.errors.join("; ")}`,
        );

        const rootTag = compiled.svg.match(/<svg\b[^>]*>/)?.[0] ?? "";
        assert.doesNotMatch(rootTag, /\bviewBox=/, `${preset.id}/${surface} has root viewBox`);
        assert.doesNotMatch(rootTag, /\bwidth=/, `${preset.id}/${surface} has root width`);
        assert.doesNotMatch(rootTag, /\bheight=/, `${preset.id}/${surface} has root height`);
      }

      // Also compiles cleanly with an active waterRippleUp pulse
      const withPulse = compileEffectOverlaySvg(preset, {
        baseStatus: "working",
        pulse: {
          nonce: "test-pulse",
          trigger: "messageSent",
          animation: "waterRippleUp",
          durationMs: 2500,
          createdAt: 1,
          expiresAt: 2501,
        },
      });
      assert.equal(validateSvgXml(withPulse).ok, true);
    }
  });

  it("light presets use light pastel glow tints rather than dark tints at low alpha", () => {
    const lightPresets = BUILT_IN_PRESETS.filter((p) => p.mode === "light");
    assert.equal(lightPresets.length, 4);

    for (const preset of lightPresets) {
      for (const surface of [preset.surfaces.home, preset.surfaces.chat]) {
        for (const layer of surface.layers) {
          if (layer.type === "auroraMesh") {
            for (const blob of layer.blobs) {
              const lum = parseHexLuminance(blob.color);
              assert.ok(
                lum >= 0.65,
                `Light preset "${preset.id}" aurora blob "${blob.id}" color ${blob.color} is too dark (lum=${lum.toFixed(2)})`,
              );
            }
          }
        }
      }
    }
  });

  it("ships 11 WebGL2 shader presets and 6 static bundledAsset scenic art presets with valid WebP pairs, thumbs, and zero orphan files", () => {
    const usedKinds = new Set<string>();
    const expectedBundledFiles = new Set<string>();

    for (const id of SHADER_PRESET_IDS) {
      const preset = getBuiltInPreset(id);
      assert.ok(preset, `Missing shader preset "${id}"`);

      for (const surfaceKey of ["home", "chat"] as const) {
        const surface: SurfaceRecipe = preset.surfaces[surfaceKey];
        assert.equal(
          surface.mode,
          "shader",
          `Expected "${id}/${surfaceKey}" to use mode "shader"`,
        );
        const shader = surface.shader;
        assert.ok(shader, `Missing shader config on "${id}/${surfaceKey}"`);
        usedKinds.add(shader.kind);

        const bundledAsset = surface.bundledAsset;
        assert.ok(
          bundledAsset,
          `Missing bundledAsset on "${id}/${surfaceKey}"`,
        );
        expectedBundledFiles.add(bundledAsset.file);

        const assetPath = path.join(BUNDLED_DIR, bundledAsset.file);
        const thumbPath = path.join(THUMBS_DIR, bundledAsset.file);

        assert.equal(
          existsSync(assetPath),
          true,
          `Missing bundled shader WebP: ${assetPath}`,
        );
        assert.equal(
          existsSync(thumbPath),
          true,
          `Missing bundled shader thumbnail: ${thumbPath}`,
        );

        const assetBytes = readFileSync(assetPath);
        assert.ok(
          assetBytes.byteLength > 0 && assetBytes.byteLength <= MAX_RASTER_BYTES,
          `Bundled asset "${bundledAsset.file}" out of size bounds: ${assetBytes.byteLength}`,
        );
        const assetCheck = validateRasterAsset(assetBytes, "webp");
        assert.equal(
          assetCheck.ok,
          true,
          `Invalid WebP asset "${bundledAsset.file}": ${assetCheck.errors.join("; ")}`,
        );
        assert.equal(assetCheck.mime, "image/webp");

        const thumbBytes = readFileSync(thumbPath);
        assert.ok(
          thumbBytes.byteLength > 0 && thumbBytes.byteLength <= 128 * 1024,
          `Thumbnail "${bundledAsset.file}" out of size bounds: ${thumbBytes.byteLength}`,
        );
        const thumbCheck = validateRasterAsset(thumbBytes, "webp");
        assert.equal(
          thumbCheck.ok,
          true,
          `Invalid WebP thumbnail "${bundledAsset.file}": ${thumbCheck.errors.join("; ")}`,
        );
        assert.equal(thumbCheck.mime, "image/webp");
      }
    }

    for (const kind of ACTIVE_SHADER_KINDS) {
      assert.ok(
        usedKinds.has(kind),
        `Active shader kind "${kind}" is not used by any built-in shader preset`,
      );
    }

    for (const id of SCENIC_ART_PRESET_IDS) {
      const preset = getBuiltInPreset(id);
      assert.ok(preset, `Missing scenic art preset "${id}"`);

      for (const surfaceKey of ["home", "chat"] as const) {
        const surface: SurfaceRecipe = preset.surfaces[surfaceKey];
        assert.equal(
          surface.mode,
          "bundledAsset",
          `Expected scenic preset "${id}/${surfaceKey}" to use mode "bundledAsset"`,
        );
        assert.equal(
          surface.layers.length,
          0,
          `Scenic preset "${id}/${surfaceKey}" must not carry legacy SVG clipart layers`,
        );

        const bundledAsset = surface.bundledAsset;
        assert.ok(bundledAsset, `Missing bundledAsset on "${id}/${surfaceKey}"`);
        assert.equal(bundledAsset.file, `${id}-${surfaceKey}.webp`);
        assert.equal(bundledAsset.mime, "image/webp");
        assert.equal(bundledAsset.animated, false);
        assert.equal(bundledAsset.width, 1920);
        assert.equal(bundledAsset.height, 1200);
        expectedBundledFiles.add(bundledAsset.file);

        const assetPath = path.join(BUNDLED_DIR, bundledAsset.file);
        const thumbPath = path.join(THUMBS_DIR, bundledAsset.file);
        assert.equal(existsSync(assetPath), true, `Missing scenic WebP: ${assetPath}`);
        assert.equal(existsSync(thumbPath), true, `Missing scenic thumb: ${thumbPath}`);

        const assetBytes = readFileSync(assetPath);
        const maxBytes = surfaceKey === "home" ? MAX_SCENIC_HOME_BYTES : MAX_SCENIC_CHAT_BYTES;
        assert.ok(
          assetBytes.byteLength > 0 && assetBytes.byteLength <= maxBytes,
          `Scenic asset "${bundledAsset.file}" (${assetBytes.byteLength} B) exceeds ${maxBytes} B budget`,
        );
        const assetCheck = validateRasterAsset(assetBytes, "webp");
        assert.equal(assetCheck.ok, true, `Invalid WebP "${bundledAsset.file}": ${assetCheck.errors.join("; ")}`);
        assert.equal(assetCheck.mime, "image/webp");

        const thumbBytes = readFileSync(thumbPath);
        assert.ok(
          thumbBytes.byteLength > 0 && thumbBytes.byteLength <= 128 * 1024,
          `Scenic thumb "${bundledAsset.file}" out of bounds: ${thumbBytes.byteLength}`,
        );
        const thumbCheck = validateRasterAsset(thumbBytes, "webp");
        assert.equal(thumbCheck.ok, true, `Invalid WebP thumb "${bundledAsset.file}": ${thumbCheck.errors.join("; ")}`);
      }

      // Delicate pure-vector outer-margin chatColumn accents with readingVeil, zero architectural clipart
      assert.equal(preset.surfaces.chatColumn.enabled, true);
      assert.ok(
        preset.surfaces.chatColumn.layers.some((l) => l.type === "readingVeil"),
        `Scenic preset "${id}" chatColumn must include a readingVeil`,
      );
      assert.equal(
        preset.surfaces.chatColumn.layers.some((l) => l.type === "architecturalScene"),
        false,
        `Scenic preset "${id}" chatColumn must not contain architecturalScene clipart`,
      );
    }

    // Sakura keeps its petalDrift chatSwitched trigger enabled
    const sakura = getBuiltInPreset("sakura-evening-window");
    assert.equal(sakura?.mode, "light");
    assert.equal(sakura?.triggers.chatSwitched?.enabled, true);
    assert.equal(sakura?.triggers.chatSwitched?.animation, "petalDrift");

    // Zero orphan WebP files in assets/bundled/ or assets/bundled/thumbs/
    let totalBytes = 0;
    for (const entry of readdirSync(BUNDLED_DIR)) {
      const full = path.join(BUNDLED_DIR, entry);
      const st = statSync(full);
      if (st.isFile()) {
        assert.ok(
          expectedBundledFiles.has(entry),
          `Orphan file found in assets/bundled/: "${entry}"`,
        );
        totalBytes += st.size;
      }
    }
    for (const entry of readdirSync(THUMBS_DIR)) {
      const full = path.join(THUMBS_DIR, entry);
      const st = statSync(full);
      if (st.isFile()) {
        assert.ok(
          expectedBundledFiles.has(entry),
          `Orphan thumbnail found in assets/bundled/thumbs/: "${entry}"`,
        );
        totalBytes += st.size;
      }
    }
    assert.ok(
      totalBytes < 75 * 1024 * 1024,
      `assets/bundled/ total size ${totalBytes} bytes exceeds 75 MiB budget`,
    );
  });
});
