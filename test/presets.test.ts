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
import { SHADER_KINDS, type SurfaceRecipe } from "../src/shared/types.ts";

const PROJECT_ROOT = fileURLToPath(new URL("..", import.meta.url));
const BUNDLED_DIR = path.join(PROJECT_ROOT, "assets", "bundled");
const THUMBS_DIR = path.join(BUNDLED_DIR, "thumbs");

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
  "rainy-midnight-glass",
  "alpine-starlight-ridge",
  "botanical-sunlit-glass",
  "moonlit-coastal-tide",
] as const;

const SCENIC_SVG_PRESET_IDS = [
  "kyoto-rain-shrine",
  "lighthouse-storm-coast",
  "sunlit-greenhouse",
  "neon-rain-alley",
  "sakura-evening-window",
  "hearth-observatory",
] as const;

const EXPECTED_PRESET_IDS = [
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
  "kyoto-rain-shrine",
  "lighthouse-storm-coast",
  "sunlit-greenhouse",
  "neon-rain-alley",
  "sakura-evening-window",
  "hearth-observatory",
  "rainy-midnight-glass",
  "alpine-starlight-ridge",
  "botanical-sunlit-glass",
  "moonlit-coastal-tide",
] as const;

function parseHexLuminance(hex: string): number {
  const clean = hex.trim().replace(/^#/, "");
  const r = Number.parseInt(clean.slice(0, 2), 16) / 255;
  const g = Number.parseInt(clean.slice(2, 4), 16) / 255;
  const b = Number.parseInt(clean.slice(4, 6), 16) / 255;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

describe("Curated 21 built-in presets", () => {
  it("contains all 21 required curated presets and getBuiltInPreset returns isolated copies", () => {
    assert.equal(BUILT_IN_PRESETS.length, 21);
    const ids = BUILT_IN_PRESETS.map((p) => p.id);
    for (const expectedId of EXPECTED_PRESET_IDS) {
      assert.ok(ids.includes(expectedId), `Missing built-in preset "${expectedId}"`);
      const fetched = getBuiltInPreset(expectedId);
      assert.ok(fetched, `getBuiltInPreset("${expectedId}") returned undefined`);
      assert.equal(fetched.id, expectedId);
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
    assert.equal(lightPresets.length, 5);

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

  it("includes figurative scenicLandscape, pixelated pixelArtScene, and all 6 v2 auteur architectural/weather/water themes", () => {
    const ridge = getBuiltInPreset("midnight-ridge");
    assert.ok(ridge?.surfaces.home.layers.some((l) => l.type === "scenicLandscape"));

    const forest = getBuiltInPreset("forest-firefly-canopy");
    assert.ok(forest?.surfaces.home.layers.some((l) => l.type === "scenicLandscape"));

    const pixelDusk = getBuiltInPreset("pixel-dusk");
    assert.equal(pixelDusk?.surfaces.home.mode, "shader");
    assert.ok(pixelDusk?.surfaces.home.layers.some((l) => l.type === "pixelArtScene"));

    const kyoto = getBuiltInPreset("kyoto-rain-shrine");
    assert.ok(
      kyoto?.surfaces.home.layers.some(
        (l) => l.type === "architecturalScene" && l.sceneKind === "japaneseShrine",
      ),
    );
    assert.ok(
      kyoto?.surfaces.home.layers.some(
        (l) => l.type === "weatherAtmosphere" && l.kind === "rain" && l.glassDroplets === false,
      ),
    );

    const lighthouse = getBuiltInPreset("lighthouse-storm-coast");
    assert.ok(
      lighthouse?.surfaces.home.layers.some(
        (l) => l.type === "architecturalScene" && l.sceneKind === "lighthouseCoast",
      ),
    );
    assert.ok(lighthouse?.surfaces.home.layers.some((l) => l.type === "waterSurface"));
    assert.ok(lighthouse?.surfaces.home.layers.some((l) => l.type === "celestialBody" && l.kind === "moon"));

    const greenhouse = getBuiltInPreset("sunlit-greenhouse");
    assert.equal(greenhouse?.mode, "light");
    assert.ok(
      greenhouse?.surfaces.home.layers.some(
        (l) => l.type === "architecturalScene" && l.sceneKind === "greenhouseGlass",
      ),
    );
    assert.ok(
      greenhouse?.surfaces.home.layers.some(
        (l) => l.type === "weatherAtmosphere" && l.kind === "dustMotes",
      ),
    );

    const alley = getBuiltInPreset("neon-rain-alley");
    assert.ok(
      alley?.surfaces.home.layers.some(
        (l) => l.type === "architecturalScene" && l.sceneKind === "cyberAlley",
      ),
    );
    assert.equal(alley?.triggers.turnDone?.animation, "prismRefraction");

    const sakura = getBuiltInPreset("sakura-evening-window");
    assert.equal(sakura?.mode, "light");
    assert.ok(
      sakura?.surfaces.home.layers.some(
        (l) => l.type === "architecturalScene" && l.sceneKind === "rainyWindow",
      ),
    );
    assert.ok(
      sakura?.surfaces.home.layers.some(
        (l) => l.type === "weatherAtmosphere" && l.kind === "petals",
      ),
    );
    assert.equal(sakura?.triggers.chatSwitched?.animation, "petalDrift");

    const hearth = getBuiltInPreset("hearth-observatory");
    assert.ok(
      hearth?.surfaces.home.layers.some(
        (l) => l.type === "architecturalScene" && l.sceneKind === "desertObservatory",
      ),
    );
    assert.ok(hearth?.surfaces.home.layers.some((l) => l.type === "celestialBody" && l.kind === "eclipse"));
    assert.ok(
      hearth?.surfaces.home.layers.some(
        (l) => l.type === "weatherAtmosphere" && l.kind === "embers",
      ),
    );
    assert.equal(hearth?.triggers.messageSent?.animation, "emberRise");
  });

  it("ships all 15 abstract & scene presets as shader recipes backed by valid bundled WebP assets & thumbs while keeping 6 scenic presets untouched", () => {
    const usedKinds = new Set<string>();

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

    // All 15 shader kinds must be showcased across the built-in fleet
    for (const kind of SHADER_KINDS) {
      assert.ok(
        usedKinds.has(kind),
        `Shader kind "${kind}" is not used by any built-in preset`,
      );
    }

    // 6 scenic presets remain untouched layered SVG compositions
    for (const id of SCENIC_SVG_PRESET_IDS) {
      const preset = getBuiltInPreset(id);
      assert.ok(preset, `Missing scenic preset "${id}"`);
      assert.equal(preset.surfaces.home.mode, "layered");
      assert.equal(preset.surfaces.chat.mode, "layered");
    }

    // Total assets/bundled/ footprint stays within budget (< 75 MiB, every file strictly <= 4 MiB)
    let totalBytes = 0;
    for (const entry of readdirSync(BUNDLED_DIR)) {
      const full = path.join(BUNDLED_DIR, entry);
      const st = statSync(full);
      if (st.isFile()) totalBytes += st.size;
    }
    for (const entry of readdirSync(THUMBS_DIR)) {
      const full = path.join(THUMBS_DIR, entry);
      const st = statSync(full);
      if (st.isFile()) totalBytes += st.size;
    }
    assert.ok(
      totalBytes < 75 * 1024 * 1024,
      `assets/bundled/ total size ${totalBytes} bytes exceeds 75 MiB budget`,
    );
  });
});
