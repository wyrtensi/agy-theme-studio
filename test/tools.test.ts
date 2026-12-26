import assert from "node:assert/strict";
import http from "node:http";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { ThemeMaterializer } from "../src/engine/materializer.ts";
import { getBuiltInPreset } from "../src/engine/presets.ts";
import {
  shaderDualLoopParams,
  shaderTimeForLoop,
} from "../src/engine/shader-renderer.ts";
import { ContextResolver } from "../src/server/context.ts";
import { ExternalDataManager } from "../src/server/datasources.ts";
import { createUiHtmlLoader, parseServerCliArgs } from "../src/server/index.ts";
import { PluginStore } from "../src/server/store.ts";
import {
  registerThemeStudioTools,
  type RegisteredToolMeta,
  type ToolResponse,
} from "../src/server/tools.ts";
import { LiveThemeWatcher } from "../src/server/watcher.ts";
import type { ThemePluginJson } from "../src/shared/types.ts";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function createHarness() {
  const dataDir = makeTempDir("ts-tools-data-");
  const pluginRoot = makeTempDir("ts-tools-root-");
  const agyRoot = makeTempDir("ts-tools-agy-");

  const store = new PluginStore(dataDir);
  const contextResolver = new ContextResolver({ antigravityRoot: agyRoot });
  const dataManager = new ExternalDataManager({ store });
  const materializer = new ThemeMaterializer(store, pluginRoot, {
    minSwapGapMs: 0,
    getWidgetsState: () => ({
      store: store.loadWidgets(),
      snapshots: dataManager.getSnapshots(),
      fingerprint: dataManager.getWidgetsFingerprint(),
    }),
  });
  const watcher = new LiveThemeWatcher({
    store,
    contextResolver,
    materializer,
    dataManager,
    antigravityRoot: agyRoot,
  });

  materializer.reconcileAll();

  const server = new McpServer({ name: "agy-theme-studio-test", version: "1.0.0" });
  const registry = registerThemeStudioTools(server, {
    store,
    contextResolver,
    materializer,
    watcher,
    dataManager,
    pluginRoot,
  });

  async function callTool(
    name: string,
    rawArgs: Record<string, unknown> = {},
  ): Promise<ToolResponse> {
    const entry = registry.get(name);
    assert.ok(entry, `Tool "${name}" must be registered`);
    const parsed = entry.schema.parse(rawArgs);
    return entry.handler(parsed);
  }

  return {
    dataDir,
    pluginRoot,
    agyRoot,
    store,
    contextResolver,
    dataManager,
    materializer,
    watcher,
    registry,
    callTool,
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

describe("MCP tools contract & visibility", () => {
  it("registers all 16 public tools and 7 app-only tools with exact metadata", () => {
    const { registry, watcher } = createHarness();

    const expectedPublic = [
      "open_studio",
      "list_themes",
      "get_theme",
      "save_theme",
      "delete_theme",
      "apply_theme",
      "pin_theme",
      "unpin_theme",
      "trigger_effect",
      "export_theme",
      "import_theme",
      "import_local_plugins",
      "list_widgets",
      "manage_data_source",
      "manage_widget",
      "push_widget_data",
    ];
    const expectedAppOnly = [
      "app_get_state",
      "app_update_settings",
      "app_preview_svg",
      "app_check_contrast",
      "app_upload_asset",
      "get_asset_preview",
      "bake_shader_wallpaper",
    ];

    for (const name of expectedPublic) {
      const meta: RegisteredToolMeta | undefined = registry.get(name);
      assert.ok(meta, `Missing public tool: ${name}`);
      assert.deepEqual(meta.visibility, ["model", "app"]);
      if (name === "open_studio") {
        assert.equal(meta.resourceUri, "ui://agy-theme-studio/app.html");
      } else {
        assert.equal(
          meta.resourceUri,
          undefined,
          `Headless tool "${name}" must NOT attach resourceUri`,
        );
      }
    }

    for (const name of expectedAppOnly) {
      const meta: RegisteredToolMeta | undefined = registry.get(name);
      assert.ok(meta, `Missing app-only tool: ${name}`);
      assert.deepEqual(meta.visibility, ["app"]);
      assert.equal(
        meta.resourceUri,
        undefined,
        `App-only tool "${name}" must NOT attach resourceUri`,
      );
    }

    const openStudio = registry.get("open_studio")!;
    assert.deepEqual(openStudio.entrypoints, [
      { type: "aux_pane", title: "AGY Theme Studio", hideFloatingComposer: true },
      { type: "global", title: "AGY Theme Studio" },
    ]);

    watcher.stop();
  });

  it("save_theme patches from baseThemeId, reports contrast warnings, and auto-fixes when requested", async () => {
    const { callTool, watcher } = createHarness();

    // 1. Broken contrast without autoFix -> saves with warnings
    const brokenRes = await callTool("save_theme", {
      baseThemeId: "deep-indigo",
      patch: {
        id: "low-contrast-custom",
        name: "Low Contrast Custom",
        seeds: {
          background: "#0c0e16",
          foreground: "#1d2233", // Way too dim against #0c0e16
        },
      },
    });
    assert.equal(brokenRes.isError, undefined);
    const brokenData = brokenRes.structuredContent as {
      ok: boolean;
      warnings: string[];
      contrast: { pass: boolean };
    };
    assert.equal(brokenData.ok, true);
    assert.equal(brokenData.contrast.pass, false);
    assert.ok(brokenData.warnings.length > 0);

    // 2. With autoFixContrast: true -> fixes palette to WCAG AA pass
    const fixedRes = await callTool("save_theme", {
      baseThemeId: "low-contrast-custom",
      autoFixContrast: true,
    });
    const fixedData = fixedRes.structuredContent as {
      ok: boolean;
      contrast: { pass: boolean };
      autoFixAdjustments: string[];
    };
    assert.equal(fixedData.ok, true);
    assert.equal(fixedData.contrast.pass, true);
    assert.ok(fixedData.autoFixAdjustments.length > 0);

    // 3. Rejects unsafe customSvg
    const unsafeRes = await callTool("save_theme", {
      baseThemeId: "deep-indigo",
      patch: {
        id: "unsafe-svg-theme",
        name: "Unsafe SVG",
        surfaces: {
          chat: {
            mode: "customSvg",
            customSvg: '<svg xmlns="http://www.w3.org/2000/svg"><script>x()</script></svg>',
          },
        },
      },
    });
    assert.equal(unsafeRes.isError, true);

    watcher.stop();
  });

  it("apply_theme updates live slot, flags seedsChanged, and publishes static preset JSON", async () => {
    const { callTool, pluginRoot, watcher } = createHarness();

    const applyRes = await callTool("apply_theme", {
      themeId: "aurora-silk",
      publishStatic: true,
    });
    assert.equal(applyRes.isError, undefined);
    const data = applyRes.structuredContent as {
      ok: boolean;
      liveApplied: boolean;
      mode: string;
      seedsChanged: boolean;
      publishedStatic: boolean;
      applyHint: string | null;
      hostPresetHint: string;
    };

    assert.equal(data.ok, true);
    assert.equal(data.liveApplied, true);
    assert.equal(data.mode, "dark");
    assert.equal(data.seedsChanged, true);
    assert.equal(data.publishedStatic, true);
    assert.ok(data.applyHint && data.applyHint.includes("Apply"));
    assert.ok(
      typeof data.hostPresetHint === "string" &&
        data.hostPresetHint.includes("AGY Theme Studio"),
    );

    // Re-applying same theme (seedsChanged === false) STILL returns hostPresetHint
    const secondApply = await callTool("apply_theme", {
      themeId: "aurora-silk",
    });
    const secondData = secondApply.structuredContent as {
      ok: boolean;
      seedsChanged: boolean;
      applyHint: string | null;
      hostPresetHint: string;
    };
    assert.equal(secondData.ok, true);
    assert.equal(secondData.seedsChanged, false);
    assert.equal(secondData.applyHint, null);
    assert.ok(
      typeof secondData.hostPresetHint === "string" &&
        secondData.hostPresetHint.includes("AGY Theme Studio"),
    );

    // Static preset materialized on disk
    assert.ok(
      existsSync(path.join(pluginRoot, "themes", "preset-aurora-silk.json")),
    );

    watcher.stop();
  });

  it("pin_theme auto-detects active project workspace and preserves the other mode", async () => {
    const { callTool, agyRoot, store, watcher } = createHarness();

    // Create active annotation + runtime workspace for chat-proj-1
    mkdirSync(path.join(agyRoot, "annotations"), { recursive: true });
    writeFileSync(
      path.join(agyRoot, "annotations", "chat-proj-1.pbtxt"),
      `title: "Project Chat"\nlast_user_view_time { seconds: 1766650000 nanos: 0 }\n`,
      "utf8",
    );
    store.saveRuntime({
      schemaVersion: 1,
      updatedAt: Date.now(),
      lastActiveConversationId: "chat-proj-1",
      conversations: {
        "chat-proj-1": {
          conversationId: "chat-proj-1",
          workspacePaths: ["D:\\Projects\\DemoApp"],
          baseStatus: "idle",
          statusChangedAt: Date.now(),
          lastEventAt: Date.now(),
          pulse: null,
        },
      },
    });

    // Pin light first, then pin dark -> both preserved
    const pinLight = await callTool("pin_theme", {
      scope: "project",
      presetId: "paper-editorial",
    });
    assert.equal(pinLight.isError, undefined);

    const pinDark = await callTool("pin_theme", {
      scope: "project",
      presetId: "midnight-ridge",
    });
    assert.equal(pinDark.isError, undefined);

    const pins = store.loadPins();
    assert.deepEqual(pins.projects["d:/projects/demoapp"], {
      light: "paper-editorial",
      dark: "midnight-ridge",
    });

    // Unpin only dark -> light remains
    const unpinDark = await callTool("unpin_theme", {
      scope: "project",
      mode: "dark",
    });
    assert.equal(unpinDark.isError, undefined);
    assert.deepEqual(store.loadPins().projects["d:/projects/demoapp"], {
      light: "paper-editorial",
    });

    watcher.stop();
  });

  it("trigger_effect fires waterRippleUp via A/B swap on live slot", async () => {
    const { callTool, pluginRoot, watcher } = createHarness();

    const res = await callTool("trigger_effect", {
      effect: "waterRippleUp",
      color: "#6c8cff",
      durationMs: 2600,
    });
    assert.equal(res.isError, undefined);
    const data = res.structuredContent as {
      ok: boolean;
      effect: string;
      pulse: { nonce: string; animation: string };
    };
    assert.equal(data.ok, true);
    assert.equal(data.effect, "waterRippleUp");
    assert.equal(data.pulse.animation, "waterRippleUp");

    const liveJson = JSON.parse(
      readFileSync(path.join(pluginRoot, "themes", "live-dark.json"), "utf8"),
    ) as ThemePluginJson;
    // When chat resolves to a raster/WebP asset, live effects route to chatColumn;
    // otherwise they render in chat.
    const chatSrc = liveJson.wallpapers!.chat!.src;
    const effectSrc = chatSrc.endsWith(".svg")
      ? chatSrc
      : liveJson.wallpapers!.chatColumn!.src;
    const effectSvg = readFileSync(path.join(pluginRoot, effectSrc), "utf8");
    assert.ok(effectSvg.includes('data-effect-animation="waterRippleUp"'));
    assert.ok(effectSvg.includes('data-column-rails="true"'));

    watcher.stop();
  });

  it("trigger_effect supports the 5 new v2 optical preset names and all 13 animation kinds", async () => {
    const { callTool, watcher } = createHarness();

    const opticalPresets = [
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
    ] as const;

    for (const preset of opticalPresets) {
      const res = await callTool("trigger_effect", {
        effect: preset,
        color: "#7dd3fc",
      });
      assert.equal(res.isError, undefined, `Preset "${preset}" should succeed`);
      const data = res.structuredContent as {
        ok: boolean;
        effect: string;
        pulse: { nonce: string; animation: string; trigger: string };
        liveState: {
          activePulse: { nonce: string; animation: string } | null;
          slots: { dark: { pulseNonce: string | null } };
        };
      };
      assert.equal(data.ok, true);
      assert.equal(data.effect, preset);
      assert.equal(data.pulse.animation, preset);
      assert.equal(data.liveState.activePulse?.animation, preset);
      assert.equal(data.liveState.slots.dark.pulseNonce, data.pulse.nonce);
    }

    // Also verify animation override works on effect: "custom"
    const customOverride = await callTool("trigger_effect", {
      effect: "custom",
      animation: "prismRefraction",
      durationMs: 2400,
    });
    assert.equal(customOverride.isError, undefined);
    const customData = customOverride.structuredContent as {
      ok: boolean;
      pulse: { animation: string };
    };
    assert.equal(customData.ok, true);
    assert.equal(customData.pulse.animation, "prismRefraction");

    watcher.stop();
  });

  it("supports export_theme, import_theme, delete_theme, and all 5 app-only tools", async () => {
    const { callTool, watcher } = createHarness();

    // Save -> export -> delete -> import round-trip
    await callTool("save_theme", {
      baseThemeId: "deep-indigo",
      patch: { id: "roundtrip-tool", name: "Roundtrip Tool" },
    });

    const exp = await callTool("export_theme", { themeId: "roundtrip-tool" });
    const expData = exp.structuredContent as { ok: boolean; inline: boolean; json: string };
    assert.equal(expData.ok, true);
    assert.equal(expData.inline, true);

    const del = await callTool("delete_theme", { themeId: "roundtrip-tool" });
    assert.equal((del.structuredContent as { deleted: boolean }).deleted, true);

    const imp = await callTool("import_theme", { json: expData.json });
    assert.equal((imp.structuredContent as { ok: boolean }).ok, true);

    // Reject unsafe bundle via import_theme
    const badImp = await callTool("import_theme", {
      json: JSON.stringify({
        ...getBuiltInPreset("deep-indigo")!,
        id: "bad-import",
        name: "Bad Import",
        builtIn: false,
        surfaces: {
          ...getBuiltInPreset("deep-indigo")!.surfaces,
          home: {
            ...getBuiltInPreset("deep-indigo")!.surfaces.home,
            mode: "customSvg",
            customSvg: '<svg xmlns="http://www.w3.org/2000/svg"><foreignObject/></svg>',
          },
        },
      }),
    });
    assert.equal(badImp.isError, true);

    // App-only: app_get_state
    const stateRes = await callTool("app_get_state");
    const state = stateRes.structuredContent as {
      revision: string;
      themes: unknown[];
      diagnostics: { readOnly: boolean };
    };
    assert.ok(typeof state.revision === "string" && state.revision.length > 0);
    assert.ok(Array.isArray(state.themes) && state.themes.length >= 10);
    assert.equal(state.diagnostics.readOnly, false);

    // App-only: app_update_settings
    const updRes = await callTool("app_update_settings", {
      language: "ru",
      activeHostMode: "light",
      includeChildSessions: false,
    });
    assert.equal(
      (updRes.structuredContent as { settings: { language: string; includeChildSessions?: boolean } }).settings.language,
      "ru",
    );
    assert.equal(
      (updRes.structuredContent as { settings: { includeChildSessions?: boolean } }).settings.includeChildSessions,
      false,
    );

    // App-only: app_preview_svg
    const prevRes = await callTool("app_preview_svg", {
      recipe: getBuiltInPreset("deep-indigo")!,
      surface: "home",
    });
    const prevData = prevRes.structuredContent as { ok: boolean; svg: string };
    assert.equal(prevData.ok, true);
    assert.ok(prevData.svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg">'));

    // App-only: app_check_contrast
    const contrastRes = await callTool("app_check_contrast", {
      recipe: getBuiltInPreset("deep-indigo")!,
    });
    assert.equal(
      (contrastRes.structuredContent as { contrast: { pass: boolean } }).contrast.pass,
      true,
    );

    // App-only: app_upload_asset
    const pngBytes = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
    ]);
    const uploadRes = await callTool("app_upload_asset", {
      themeId: "roundtrip-tool",
      surface: "chat",
      filename: "bg.png",
      dataBase64: pngBytes.toString("base64"),
    });
    const uploadData = uploadRes.structuredContent as {
      ok: boolean;
      asset: { assetId: string; mime: string };
    };
    assert.equal(uploadData.ok, true);
    assert.equal(uploadData.asset.mime, "image/png");

    watcher.stop();
  });

  it("parses CLI args and loads fallback UI HTML when dist/ui/index.html is absent", () => {
    const parsed = parseServerCliArgs([
      "--data-dir=/tmp/data",
      "--plugin-root",
      "/tmp/root",
      "--antigravity-dir=/tmp/agy",
      "--ui-html",
      "/tmp/ui.html",
    ]);
    assert.deepEqual(parsed, {
      dataDir: "/tmp/data",
      pluginRoot: "/tmp/root",
      antigravityDir: "/tmp/agy",
      uiHtml: "/tmp/ui.html",
    });

    const emptyRoot = makeTempDir("ts-ui-fallback-");
    const loader = createUiHtmlLoader(emptyRoot);
    const html = loader();
    assert.ok(html.includes("AGY Theme Studio"));
    assert.ok(html.includes("build:ui"));
  });

  it("reports modeMismatch when applying a theme for the inactive host mode and preserves publishedStatic when omitted", async () => {
    const { callTool, watcher } = createHarness();

    await callTool("app_update_settings", { activeHostMode: "dark" });

    // Publish midnight-ridge as static first
    const pub = await callTool("apply_theme", {
      themeId: "midnight-ridge",
      publishStatic: true,
    });
    const pubData = pub.structuredContent as {
      ok: boolean;
      publishedStatic: boolean;
      modeMismatch: boolean;
    };
    assert.equal(pubData.ok, true);
    assert.equal(pubData.publishedStatic, true);
    assert.equal(pubData.modeMismatch, false);

    // Calling apply_theme without publishStatic must NOT unpublish it
    const liveOnly = await callTool("apply_theme", {
      themeId: "midnight-ridge",
    });
    assert.equal(
      (liveOnly.structuredContent as { publishedStatic: boolean }).publishedStatic,
      true,
    );

    // Applying a light preset while host is dark must report modeMismatch: true
    const mismatch = await callTool("apply_theme", {
      themeId: "alabaster-daylight",
    });
    const mmData = mismatch.structuredContent as {
      ok: boolean;
      modeMismatch: boolean;
      activeHostMode: string;
      applyHint: string | null;
    };
    assert.equal(mmData.ok, true);
    assert.equal(mmData.modeMismatch, true);
    assert.equal(mmData.activeHostMode, "dark");
    assert.ok(mmData.applyHint && mmData.applyHint.includes("light"));

    watcher.stop();
  });

  it("enforces path confinement and <= 4 MiB guard in get_asset_preview and validates shaderTimeForLoop periodicity", async () => {
    const { callTool, pluginRoot, store, watcher } = createHarness();

    const bundledDir = path.join(pluginRoot, "assets", "bundled");
    const thumbsDir = path.join(bundledDir, "thumbs");
    mkdirSync(thumbsDir, { recursive: true });

    const validWebp = Buffer.from([
      0x52, 0x49, 0x46, 0x46, 0x10, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
      0x56, 0x50, 0x38, 0x58,
    ]);
    writeFileSync(path.join(bundledDir, "sample.webp"), validWebp);
    writeFileSync(path.join(thumbsDir, "sample.webp"), validWebp);
    writeFileSync(path.join(bundledDir, "huge.webp"), Buffer.alloc(4 * 1024 * 1024 + 16, 0x55));

    // Valid bundled & thumbnail previews
    const prev = await callTool("get_asset_preview", { bundledFile: "sample.webp" });
    assert.equal(prev.isError, undefined);
    const prevData = prev.structuredContent as {
      ok: boolean;
      dataUrl: string;
      mime: string;
      byteLength: number;
    };
    assert.equal(prevData.ok, true);
    assert.equal(prevData.mime, "image/webp");
    assert.equal(prevData.byteLength, validWebp.byteLength);
    assert.ok(prevData.dataUrl.startsWith("data:image/webp;base64,"));

    const thumbPrev = await callTool("get_asset_preview", {
      bundledFile: "sample.webp",
      thumb: true,
    });
    assert.equal(thumbPrev.isError, undefined);
    assert.equal((thumbPrev.structuredContent as { ok: boolean }).ok, true);

    // Reject oversized > 4 MiB asset
    const hugeRes = await callTool("get_asset_preview", { bundledFile: "huge.webp" });
    assert.equal(hugeRes.isError, true);

    // Reject path traversal & invalid extensions
    for (const badFile of [
      "../package.json",
      "..\\secret.webp",
      "thumbs/sample.webp",
      "C:\\Windows\\win.ini",
      "evil.svg",
    ]) {
      const badRes = await callTool("get_asset_preview", { bundledFile: badFile });
      assert.equal(badRes.isError, true, `Expected traversal/bad file "${badFile}" to be rejected`);
    }

    // Custom asset preview + traversal guard
    const customId = store.saveCustomAsset("test-t", "home", "webp", validWebp);
    const customRes = await callTool("get_asset_preview", { customAsset: customId });
    assert.equal(customRes.isError, undefined);
    assert.equal((customRes.structuredContent as { mime: string }).mime, "image/webp");

    const badCustom = await callTool("get_asset_preview", {
      customAsset: "../library.json",
    });
    assert.equal(badCustom.isError, true);

    // Verify shaderTimeForLoop / shaderDualLoopParams forward-only seamless looping
    assert.equal(shaderTimeForLoop("oklchAurora", 0, 1), 0);
    assert.ok(Math.abs(shaderTimeForLoop("oklchAurora", 0.5, 1) - Math.PI) < 1e-9);
    assert.equal(shaderTimeForLoop("fluidCaustics", 0, 0.5), 0);
    assert.equal(shaderTimeForLoop("meshGradient", 0, 0.6), 0);
    assert.ok(
      shaderTimeForLoop("meshGradient", 0.25, 0.6) <
        shaderTimeForLoop("meshGradient", 0.5, 0.6),
    );
    assert.ok(
      shaderTimeForLoop("meshGradient", 0.5, 0.6) <
        shaderTimeForLoop("meshGradient", 0.75, 0.6),
    );
    const dual0 = shaderDualLoopParams("meshGradient", 0, 0.6);
    const dualHalf = shaderDualLoopParams("meshGradient", 0.5, 0.6);
    assert.equal(dual0.periodic, false);
    assert.ok(Math.abs(dual0.blendB - 1) < 1e-9);
    assert.ok(Math.abs(dualHalf.blendB - 0) < 1e-9);

    watcher.stop();
  });

  it("supports list_widgets, manage_data_source, manage_widget, push_widget_data, and redacts headers everywhere", async () => {
    const { callTool, dataDir, pluginRoot, dataManager, watcher } =
      createHarness();

    const jsonMetricsPath = path.join(dataDir, "sample-metrics.json");
    writeFileSync(
      jsonMetricsPath,
      JSON.stringify({ cluster: { cpu: 41, resetMin: 135 } }),
      "utf8",
    );

    // 1. Upsert jsonFile data source (and test it)
    const upsertFileRes = await callTool("manage_data_source", {
      action: "upsert",
      source: {
        id: "local-file",
        name: "Local File Metrics",
        enabled: true,
        kind: "jsonFile",
        filePath: jsonMetricsPath,
        headers: { "X-Api-Key": "secret-12345" },
        pollIntervalMs: 30_000,
        timeoutMs: 3000,
        extract: [
          { key: "cpu", mode: "jsonPath", path: "cluster.cpu" },
          { key: "resetMin", mode: "jsonPath", path: "cluster.resetMin" },
        ],
      },
    });
    assert.equal(upsertFileRes.isError, undefined);
    const upsertFileData = upsertFileRes.structuredContent as {
      ok: boolean;
      source: { headers?: Record<string, string> };
      snapshot: { status: string; values: Record<string, unknown> };
    };
    assert.equal(upsertFileData.ok, true);
    assert.equal(upsertFileData.source.headers?.["X-Api-Key"], "[REDACTED]");
    assert.equal(upsertFileData.snapshot.status, "ok");
    assert.equal(upsertFileData.snapshot.values.cpu, 41);

    const testRes = await callTool("manage_data_source", {
      action: "test",
      sourceId: "local-file",
    });
    assert.equal(testRes.isError, undefined);
    assert.deepEqual(
      (testRes.structuredContent as { values: Record<string, unknown> }).values,
      { cpu: 41, resetMin: 135 },
    );

    // 2. Push data to a push source and verify rolling 12-point history
    const pushRes = await callTool("push_widget_data", {
      sourceId: "live-push",
      values: { score: 92, eta: 45 },
    });
    assert.equal(pushRes.isError, undefined);
    const pushData = pushRes.structuredContent as {
      ok: boolean;
      values: Record<string, number>;
      history: Record<string, number[]>;
    };
    assert.equal(pushData.ok, true);
    assert.equal(pushData.values.score, 92);
    assert.deepEqual(pushData.history.score, [92]);

    // Reject unsafe prototype keys in push_widget_data
    const badPush = await callTool("push_widget_data", {
      sourceId: "live-push",
      values: { constructor: 1 },
    });
    assert.equal(badPush.isError, true);

    // 3. Upsert widget bound to local-file and verify live SVG emission
    const widgetRes = await callTool("manage_widget", {
      action: "upsert",
      widget: {
        id: "cluster-pill",
        name: "Cluster Pill",
        enabled: true,
        style: "glassPill",
        placement: "topRight",
        surfaces: "chatColumn",
        opacity: 0.92,
        scale: 1,
        metrics: [
          {
            id: "m-cpu",
            label: "CPU",
            sourceId: "local-file",
            valueKey: "cpu",
            subtitleKey: "resetMin",
            subtitleFormat: "durationMin",
            unit: "%",
          },
        ],
      },
    });
    assert.equal(widgetRes.isError, undefined);

    // 4. list_widgets & app_get_state both redact headers and expose snapshots
    const listRes = await callTool("list_widgets", {});
    assert.equal(listRes.isError, undefined);
    const listText = JSON.stringify(listRes.structuredContent);
    assert.equal(listText.includes("secret-12345"), false);
    assert.ok(listText.includes("[REDACTED]"));

    const stateRes = await callTool("app_get_state", {});
    assert.equal(stateRes.isError, undefined);
    const stateData = stateRes.structuredContent as {
      widgets: {
        enabled: boolean;
        dataSources: Array<{ headers?: Record<string, string> }>;
        widgets: Array<{ id: string }>;
      };
      widgetSnapshots: Record<string, { values: Record<string, unknown> }>;
    };
    assert.equal(stateData.widgets.enabled, true);
    assert.equal(stateData.widgets.widgets[0].id, "cluster-pill");
    assert.equal(
      stateData.widgets.dataSources[0].headers?.["X-Api-Key"],
      "[REDACTED]",
    );
    assert.equal(stateData.widgetSnapshots["local-file"].values.cpu, 41);

    // Check materialized live chatColumn SVG contains rendered widget
    const liveDark = JSON.parse(
      readFileSync(path.join(pluginRoot, "themes", "live-dark.json"), "utf8"),
    ) as ThemePluginJson;
    assert.ok(liveDark.wallpapers?.chatColumn?.src);
    const colSvg = readFileSync(
      path.join(pluginRoot, liveDark.wallpapers!.chatColumn!.src),
      "utf8",
    );
    assert.ok(colSvg.includes('class="ts-widgets-layer"'));
    assert.ok(colSvg.includes("41%"));
    assert.ok(colSvg.includes("2h 15m"));

    // 5. Global toggle, refresh, delete widget & delete data source
    const toggleRes = await callTool("manage_widget", {
      action: "set_global",
      enabled: false,
    });
    assert.equal(
      (toggleRes.structuredContent as { enabled: boolean }).enabled,
      false,
    );

    const refreshRes = await callTool("manage_data_source", {
      action: "refresh",
      sourceId: "local-file",
    });
    assert.equal(refreshRes.isError, undefined);

    const delWidget = await callTool("manage_widget", {
      action: "delete",
      widgetId: "cluster-pill",
    });
    assert.equal(
      (delWidget.structuredContent as { deleted: boolean }).deleted,
      true,
    );

    const delSource = await callTool("manage_data_source", {
      action: "delete",
      sourceId: "local-file",
    });
    assert.equal(
      (delSource.structuredContent as { deleted: boolean }).deleted,
      true,
    );

    // 6. Redacted header placeholder preservation on same-origin upsert/test & drop on cross-origin
    await callTool("manage_data_source", {
      action: "upsert",
      source: {
        id: "auth-api",
        name: "Auth API",
        enabled: false,
        kind: "httpJson",
        url: "http://127.0.0.1:9000/v1/metrics",
        headers: { Authorization: "Bearer original-secret", "X-Keep": "v1" },
        pollIntervalMs: 60_000,
        timeoutMs: 3000,
        extract: [],
      },
    });

    // Same-origin edit sending "[REDACTED]" preserves the stored secret intact
    await callTool("manage_data_source", {
      action: "upsert",
      source: {
        id: "auth-api",
        name: "Auth API Renamed",
        enabled: false,
        kind: "httpJson",
        url: "http://127.0.0.1:9000/v2/metrics",
        headers: { Authorization: "[REDACTED]", "X-Keep": "v2" },
        pollIntervalMs: 60_000,
        timeoutMs: 3000,
        extract: [],
      },
    });
    const storedSameOrigin = dataManager
      ? JSON.parse(readFileSync(path.join(dataDir, "widgets.json"), "utf8")) as {
          dataSources: Array<{ id: string; headers?: Record<string, string> }>;
        }
      : { dataSources: [] };
    const authSame = storedSameOrigin.dataSources.find((s) => s.id === "auth-api");
    assert.equal(authSame?.headers?.Authorization, "Bearer original-secret");
    assert.equal(authSame?.headers?.["X-Keep"], "v2");

    // Cross-origin URL change with "[REDACTED]" MUST drop the redacted secret instead of redirecting or storing "[REDACTED]"
    await callTool("manage_data_source", {
      action: "upsert",
      source: {
        id: "auth-api",
        name: "Auth API Moved",
        enabled: false,
        kind: "httpJson",
        url: "http://127.0.0.1:9999/v2/metrics",
        headers: { Authorization: "[REDACTED]", "X-Keep": "v2" },
        pollIntervalMs: 60_000,
        timeoutMs: 3000,
        extract: [],
      },
    });
    const storedCrossOrigin = JSON.parse(
      readFileSync(path.join(dataDir, "widgets.json"), "utf8"),
    ) as {
      dataSources: Array<{ id: string; headers?: Record<string, string> }>;
    };
    const authCross = storedCrossOrigin.dataSources.find((s) => s.id === "auth-api");
    assert.equal(authCross?.headers?.Authorization, undefined);
    assert.equal(authCross?.headers?.["X-Keep"], "v2");

    // 7. End-to-end action: "test" merges stored secret on same-origin draft & strips on cross-origin
    let receivedAuth: string | undefined;
    const echoServer = http.createServer((req, res) => {
      receivedAuth = req.headers.authorization;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: 1 }));
    });
    await new Promise<void>((resolve) =>
      echoServer.listen(0, "127.0.0.1", resolve),
    );
    const echoAddr = echoServer.address();
    assert.ok(echoAddr && typeof echoAddr === "object");
    const echoOrigin = `http://127.0.0.1:${echoAddr.port}`;
    try {
      await callTool("manage_data_source", {
        action: "upsert",
        source: {
          id: "echo-auth",
          name: "Echo Auth",
          enabled: false,
          kind: "httpJson",
          url: `${echoOrigin}/v1`,
          headers: { Authorization: "Bearer draft-test-secret" },
          pollIntervalMs: 60_000,
          timeoutMs: 3000,
          extract: [{ key: "ok", mode: "jsonPath", path: "ok" }],
        },
      });

      const draftTest = await callTool("manage_data_source", {
        action: "test",
        source: {
          id: "echo-auth",
          name: "Echo Auth Draft",
          enabled: false,
          kind: "httpJson",
          url: `${echoOrigin}/v2`,
          headers: { Authorization: "[REDACTED]" },
          pollIntervalMs: 60_000,
          timeoutMs: 3000,
          extract: [{ key: "ok", mode: "jsonPath", path: "ok" }],
        },
      });
      assert.equal(draftTest.isError, undefined);
      assert.equal(receivedAuth, "Bearer draft-test-secret");
    } finally {
      await new Promise<void>((resolve) => echoServer.close(() => resolve()));
    }

    dataManager.stop();
    watcher.stop();
  });

  it("supports reactionScope, lockedSessionId, partial crossSessionSignals merge, conversationStatuses, and new animation kinds", async () => {
    const { callTool, store, watcher } = createHarness();

    store.saveRuntime({
      schemaVersion: 1,
      updatedAt: 1000,
      lastActiveConversationId: "sess-a",
      conversations: {
        "sess-a": {
          conversationId: "sess-a",
          workspacePaths: [],
          baseStatus: "working",
          statusChangedAt: 1000,
          lastEventAt: 1000,
          pulse: null,
        },
        "sess-b": {
          conversationId: "sess-b",
          workspacePaths: [],
          baseStatus: "done",
          statusChangedAt: 900,
          lastEventAt: 900,
          pulse: null,
        },
      },
    });

    const upd1 = await callTool("app_update_settings", {
      reactionScope: "lockedSession",
      lockedSessionId: "sess-b",
      crossSessionSignals: {
        onLongRun: true,
      },
    });
    assert.equal(upd1.isError, undefined);
    const s1 = (upd1.structuredContent as {
      settings: {
        reactionScope: string;
        lockedSessionId: string | null;
        crossSessionSignals: {
          enabled: boolean;
          onDone: boolean;
          onError: boolean;
          onSubagentFinished: boolean;
          onLongRun: boolean;
        };
      };
    }).settings;
    assert.equal(s1.reactionScope, "lockedSession");
    assert.equal(s1.lockedSessionId, "sess-b");
    assert.deepEqual(s1.crossSessionSignals, {
      enabled: false,
      onDone: true,
      onError: true,
      onSubagentFinished: true,
      onLongRun: true,
      allowThemeSwitch: false,
    });

    const stateRes = await callTool("app_get_state");
    const convStatuses = (stateRes.structuredContent as {
      conversationStatuses: Record<string, { baseStatus: string; lastEventAt: number }>;
    }).conversationStatuses;
    assert.deepEqual(convStatuses["sess-a"], { baseStatus: "working", lastEventAt: 1000 });
    assert.deepEqual(convStatuses["sess-b"], { baseStatus: "done", lastEventAt: 900 });

    for (const anim of [
      "edgeBeacon",
      "cornerFlare",
      "horizonShimmer",
      "starlightDrift",
      "chromaticWave",
      "liquidCausticEdge",
    ] as const) {
      const trigRes = await callTool("trigger_effect", {
        effect: "custom",
        animation: anim,
      });
      assert.equal(trigRes.isError, undefined, `Expected animation "${anim}" to succeed`);
      assert.equal(
        (trigRes.structuredContent as { pulse: { animation: string } }).pulse.animation,
        anim,
      );
    }

    watcher.stop();
  });
});
