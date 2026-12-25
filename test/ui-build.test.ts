import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  ANIMATION_KINDS,
  EFFECT_PLACEMENTS,
  LAYER_TYPES,
  SHADER_KINDS,
  TRIGGER_KEYS,
  WIDGET_PIN_TARGETS,
  WIDGET_PLACEMENTS,
  WIDGET_STYLES,
} from "../src/shared/types.ts";
import { DICTIONARIES, t, type I18nKey } from "../src/ui/i18n.ts";

const projectRoot = fileURLToPath(new URL("..", import.meta.url));
const bundlePath = path.join(projectRoot, "dist", "ui", "index.html");

const MAX_BUNDLE_BYTES = 1024 * 1024; // 1 MiB
const EXPECTED_TABS = ["presets", "palette", "wallpapers", "reactions", "pins", "widgets"] as const;

test("UI single-file bundle exists, is < 1 MiB, CSP-safe, and includes all 6 workspace tabs & v3+widgets features", () => {
  assert.equal(
    existsSync(bundlePath),
    true,
    `Expected built UI bundle at ${bundlePath}. Run "npm run build:ui" first.`,
  );

  const stats = statSync(bundlePath);
  assert.ok(stats.size > 1024, `UI bundle looks unexpectedly tiny (${stats.size} bytes)`);
  assert.ok(
    stats.size < MAX_BUNDLE_BYTES,
    `UI bundle (${stats.size} bytes) must be strictly under 1 MiB (${MAX_BUNDLE_BYTES} bytes)`,
  );

  const html = readFileSync(bundlePath, "utf8");

  // Strict CSP safety: zero external network script or stylesheet links
  assert.equal(
    /<script[^>]+src\s*=\s*["']https?:/i.test(html),
    false,
    "Built single-file HTML must not contain external <script src=\"http...\"> tags",
  );
  assert.equal(
    /<link[^>]+href\s*=\s*["']https?:/i.test(html),
    false,
    "Built single-file HTML must not contain external <link href=\"http...\"> tags",
  );

  // All 6 workspace tab IDs must be present
  for (const tabId of EXPECTED_TABS) {
    assert.ok(
      html.includes(`data-tab="${tabId}"`),
      `Built UI HTML must include tab "${tabId}"`,
    );
  }

  // Must inline both script and style blocks
  assert.ok(/<style\b/i.test(html), "Built single-file HTML should inline CSS <style>");
  assert.ok(/<script\b/i.test(html), "Built single-file HTML should inline JS <script>");

  // v2 + v3 Studio UI features must be present in the compiled single-file bundle
  for (const token of [
    "weatherAtmosphere",
    "architecturalScene",
    "waterSurface",
    "prismRefraction",
    "emberRise",
    "auroraCurtain",
    "sonarPing",
    "petalDrift",
    "firstPromptOfDay",
    "subagentFinished",
    "burstActivity",
    "presets.filter.scenes",
    "presets.filter.shaders",
    "reactions.quickTest",
    "get_asset_preview",
    "bake_shader_wallpaper",
    "oklchAurora",
    "fluidCaustics",
    "shader.bake.cta",
    "tab.widgets",
    "list_widgets",
    "manage_data_source",
    "manage_widget",
    "push_widget_data",
    "widgets.stage.title",
    "widgets.sources.title",
    "widgets.list.title",
    "hairlineBar",
    "glassPill",
    "metricCard",
    "ringGauge",
    "AGY Theme Studio",
    "deep-indigo",
    "alabaster-daylight",
    "widgets-stage__drag",
    "widgets-stage__composer",
    "widgets-stage__guides",
    "w-anchor-grid",
    "composerTop",
    "outerMargin",
    "headerBelow",
    "columnEdge",
    "widgets.pos.reset",
    "w-style-picker",
    "w-style-tile",
    "minimalLine",
    "thinStrip",
    "segmentedBar",
    "dualBar",
    "microDot",
    "floatingText",
    "verticalRail",
    "arcGauge",
    "sparkStrip",
    "telemetryHud",
    "widgets.starter.minimalLine",
    "widgets.starter.verticalRail",
    "rainWindow",
    "starlightHorizon",
    "sunlitCanopy",
    "oceanHorizon",
    "edgeBeacon",
    "cornerFlare",
    "horizonShimmer",
    "starlightDrift",
    "chromaticWave",
    "liquidCausticEdge",
    "otherSessionDone",
    "otherSessionError",
    "otherSessionSignal",
    "readingCorridor",
    "pins.sessions.title",
    "pins.routing.title",
    "hostPresetHint",
    "banner.hostPresetTitle",
    "reactions.latency.title",
    "reactions.group.swarm",
    "composerBottom",
    "bothRails",
    "ambientWash",
    "hueJitterDeg",
    "variationMode",
    "includeChildSessions",
  ]) {
    assert.ok(
      html.includes(token),
      `Built UI HTML must include token "${token}"`,
    );
  }

  // Rebrand check: zero legacy product names in compiled UI bundle
  const lowerHtml = html.toLowerCase();
  for (const encoded of ["d3ktaHVi", "V3kgSHVi", "d3lfaHVi"]) {
    const legacy = Buffer.from(encoded, "base64").toString("utf8").toLowerCase();
    assert.equal(lowerHtml.includes(legacy), false, "Bundle must not contain legacy branding");
  }
});

test("i18n EN and RU dictionaries have identical key sets and non-empty translations", () => {
  const enKeys = Object.keys(DICTIONARIES.en).sort();
  const ruKeys = Object.keys(DICTIONARIES.ru).sort();

  assert.deepEqual(
    ruKeys,
    enKeys,
    "RU and EN i18n dictionaries must contain the exact same set of keys",
  );

  for (const key of enKeys as I18nKey[]) {
    assert.ok(
      DICTIONARIES.en[key].trim().length > 0,
      `EN translation for "${key}" must be non-empty`,
    );
    assert.ok(
      DICTIONARIES.ru[key].trim().length > 0,
      `RU translation for "${key}" must be non-empty`,
    );
  }

  // Verify placeholder interpolation works in both languages
  assert.equal(
    t("en", "palette.wcagPassAll", { count: 16 }),
    "All 16 checks pass",
  );
  assert.equal(
    t("ru", "palette.wcagPassAll", { count: 16 }),
    "Все 16 проверок пройдены",
  );
});

test("i18n covers all 16 layers, 15 shader kinds, 19 animations, 21 triggers, and v2/v3 keys", () => {
  // All 16 layer types
  assert.equal(LAYER_TYPES.length, 16);
  for (const layerType of LAYER_TYPES) {
    const key = `layer.${layerType}` as I18nKey;
    assert.ok(DICTIONARIES.en[key], `Missing EN key "${key}"`);
    assert.ok(DICTIONARIES.ru[key], `Missing RU key "${key}"`);
  }

  // All 15 shader kinds
  assert.equal(SHADER_KINDS.length, 15);
  for (const shaderKind of SHADER_KINDS) {
    const key = `shader.kind.${shaderKind}` as I18nKey;
    assert.ok(DICTIONARIES.en[key], `Missing EN key "${key}"`);
    assert.ok(DICTIONARIES.ru[key], `Missing RU key "${key}"`);
  }

  // All 24 animation kinds
  assert.equal(ANIMATION_KINDS.length, 24);
  for (const anim of ANIMATION_KINDS) {
    const key = `anim.${anim}` as I18nKey;
    assert.ok(DICTIONARIES.en[key], `Missing EN key "${key}"`);
    assert.ok(DICTIONARIES.ru[key], `Missing RU key "${key}"`);
  }

  // All 30 triggers + descriptions
  assert.equal(TRIGGER_KEYS.length, 30);
  for (const trigger of TRIGGER_KEYS) {
    const nameKey = `trigger.${trigger}` as I18nKey;
    const descKey = `trigger.${trigger}.desc` as I18nKey;
    assert.ok(DICTIONARIES.en[nameKey], `Missing EN key "${nameKey}"`);
    assert.ok(DICTIONARIES.ru[nameKey], `Missing RU key "${nameKey}"`);
    assert.ok(DICTIONARIES.en[descKey], `Missing EN key "${descKey}"`);
    assert.ok(DICTIONARIES.ru[descKey], `Missing RU key "${descKey}"`);
  }

  // Filters & v3 studio keys
  assert.equal(t("en", "presets.filter.shaders"), "Shaders");
  assert.equal(t("ru", "presets.filter.shaders"), "Шейдеры");
  assert.equal(t("en", "presets.filter.scenes"), "Scenes");
  assert.equal(t("ru", "presets.filter.scenes"), "Сцены");

  const requiredKeys: I18nKey[] = [
    "reactions.quickTest",
    "wallpapers.mode.shader",
    "wallpapers.mode.bundledAsset",
    "wallpapers.stage.wide",
    "wallpapers.stage.split",
    "wallpapers.stage.compact",
    "wallpapers.stage.chatOverlay",
    "shader.bake.cta",
    "shader.bake.animated",
    "shader.bake.static",
    "field.kind",
    "field.density",
    "field.windAngleDeg",
    "field.zone",
    "field.seed",
    "field.glassDroplets",
    "field.glowIntensity",
    "field.sceneKind",
    "field.horizonY",
    "field.ambientLightColor",
    "field.accentLightColor",
    "field.structureColor",
    "field.secondaryStructureColor",
    "field.reflectionColor",
    "field.showLightBeam",
    "field.detailLevel",
    "field.deepColor",
    "field.shallowColor",
    "field.lightColumnX",
    "field.causticIntensity",
    "field.waveScale",
    "field.elements",
    "field.addElement",
    "field.elementItem",
    "field.color",
    "field.animated",
    "tab.widgets",
    "widgets.globalEnabled",
    "widgets.stage.title",
    "widgets.stage.testPulse",
    "widgets.sources.title",
    "widgets.sources.tpl.http",
    "widgets.sources.tpl.file",
    "widgets.sources.tpl.push",
    "widgets.list.title",
    "widgets.style.hairlineBar",
    "widgets.style.glassPill",
    "widgets.style.metricCard",
    "widgets.style.ringGauge",
    "widgets.styleGroup.bars",
    "widgets.styleGroup.compact",
    "widgets.styleGroup.telemetry",
    "widgets.starter.minimalLine",
    "widgets.starter.dualBar",
    "widgets.starter.verticalRail",
    "widgets.starter.arcGauge",
    "widgets.verticalRail.hint",
    "widgets.verticalRail.moveBtn",
    "widgets.stage.snap",
    "widgets.stage.free",
    "widgets.stage.composerPlaceholder",
    "widgets.pos.title",
    "widgets.pos.pinTo",
    "widgets.pos.xPct",
    "widgets.pos.yPct",
    "widgets.pos.offsetX",
    "widgets.pos.offsetY",
    "widgets.pos.anchorX",
    "widgets.pos.anchorY",
    "widgets.pos.reset",
    "widgets.pivot.left",
    "widgets.pivot.center",
    "widgets.pivot.right",
    "widgets.pivot.top",
    "widgets.pivot.bottom",
    "presets.pinSession",
    "presets.pinChat",
    "presets.pinnedBadge",
    "shader.param.readingCorridor",
    "reactions.group.crossSession",
    "reactions.scope.label",
    "reactions.scope.active",
    "reactions.scope.lockedSession",
    "reactions.scope.all",
    "reactions.cross.toggle",
    "pins.sessions.title",
    "pins.routing.title",
    "banner.hostPresetTitle",
    "banner.hostPresetBody",
    "reactions.group.swarm",
    "reactions.latency.title",
    "reactions.latency.swapGap",
    "reactions.latency.cooldown",
    "reactions.latency.childSessions",
    "reactions.placement",
    "reactions.zoneMode",
    "reactions.variationMode",
    "reactions.hueJitter",
    "reactions.variants",
    "pins.sessions.children",
  ];
  for (const zone of EFFECT_PLACEMENTS) {
    const key = `reactions.zone.${zone}` as I18nKey;
    assert.ok(DICTIONARIES.en[key]?.trim(), `Missing EN key "${key}"`);
    assert.ok(DICTIONARIES.ru[key]?.trim(), `Missing RU key "${key}"`);
  }
  assert.equal(WIDGET_STYLES.length, 14);
  for (const style of WIDGET_STYLES) {
    const key = `widgets.style.${style}` as I18nKey;
    assert.ok(DICTIONARIES.en[key]?.trim(), `Missing EN key "${key}"`);
    assert.ok(DICTIONARIES.ru[key]?.trim(), `Missing RU key "${key}"`);
  }
  for (const placement of WIDGET_PLACEMENTS) {
    const key = `widgets.placement.${placement}` as I18nKey;
    assert.ok(DICTIONARIES.en[key]?.trim(), `Missing EN key "${key}"`);
    assert.ok(DICTIONARIES.ru[key]?.trim(), `Missing RU key "${key}"`);
  }
  for (const pin of WIDGET_PIN_TARGETS) {
    const key = `widgets.pin.${pin}` as I18nKey;
    assert.ok(DICTIONARIES.en[key]?.trim(), `Missing EN key "${key}"`);
    assert.ok(DICTIONARIES.ru[key]?.trim(), `Missing RU key "${key}"`);
  }
  for (const key of requiredKeys) {
    assert.ok(DICTIONARIES.en[key]?.trim(), `Missing EN key "${key}"`);
    assert.ok(DICTIONARIES.ru[key]?.trim(), `Missing RU key "${key}"`);
  }

  assert.equal(t("en", "field.elementItem", { index: 2 }), "Element #2");
  assert.equal(t("ru", "field.elementItem", { index: 2 }), "Элемент №2");
});
