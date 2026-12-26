import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

import { MAX_SVG_BYTES, validateSvgXml } from "../src/engine/sanitizer.ts";
import { MAX_THEME_JSON_BYTES } from "../src/engine/materializer.ts";
import type {
  PinsStore,
  RuntimeStore,
  ThemePluginJson,
  ThemeRecipe,
} from "../src/shared/types.ts";

const projectRoot = fileURLToPath(new URL("..", import.meta.url));
const serverBundle = path.join(projectRoot, "dist", "server.mjs");
const hookBundle = path.join(projectRoot, "dist", "hook.mjs");
const uiBundle = path.join(projectRoot, "dist", "ui", "index.html");
const installScript = path.join(projectRoot, "scripts", "install-local.mjs");
const packageScript = path.join(projectRoot, "scripts", "package-zip.mjs");

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function getStructured(result: {
  isError?: boolean;
  structuredContent?: Record<string, unknown>;
}): Record<string, unknown> {
  assert.notEqual(result.isError, true, "Expected MCP tool call to succeed");
  assert.ok(
    result.structuredContent && typeof result.structuredContent === "object",
    "Expected structuredContent object on tool result",
  );
  return result.structuredContent;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("AGY Theme Studio E2E over real MCP stdio, hook CLI, and packaging", () => {
  it("runs full MCP stdio lifecycle against bundled dist/server.mjs and real single-file UI", async () => {
    assert.ok(existsSync(serverBundle), "dist/server.mjs must be built before E2E tests");
    assert.ok(existsSync(uiBundle), "dist/ui/index.html must be built before E2E tests");

    const sandbox = makeTempDir("ts-e2e-");
    const dataDir = path.join(sandbox, "data");
    const pluginRoot = path.join(sandbox, "plugin-root");
    const agyRoot = path.join(sandbox, "antigravity");

    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [
        serverBundle,
        `--data-dir=${dataDir}`,
        `--plugin-root=${pluginRoot}`,
        `--antigravity-dir=${agyRoot}`,
        `--ui-html=${uiBundle}`,
      ],
      stderr: "pipe",
    });

    const client = new Client(
      { name: "agy-theme-studio-e2e-client", version: "1.0.0" },
      { capabilities: {} },
    );

    try {
      await client.connect(transport);

      // 1. Verify all 23 tools are listed
      const toolsResult = await client.listTools();
      const toolNames = toolsResult.tools.map((t) => t.name).sort();
      const expectedTools = [
        "app_check_contrast",
        "app_get_state",
        "app_preview_svg",
        "app_update_settings",
        "app_upload_asset",
        "apply_theme",
        "bake_shader_wallpaper",
        "delete_theme",
        "export_theme",
        "get_asset_preview",
        "get_theme",
        "import_local_plugins",
        "import_theme",
        "list_themes",
        "list_widgets",
        "manage_data_source",
        "manage_widget",
        "open_studio",
        "pin_theme",
        "push_widget_data",
        "save_theme",
        "trigger_effect",
        "unpin_theme",
      ];
      assert.deepEqual(toolNames, expectedTools);

      // Verify ONLY open_studio attaches MCP App resourceUri (headless tools must not spawn inline iframes)
      for (const tool of toolsResult.tools) {
        const meta = tool._meta as Record<string, unknown> | undefined;
        const uiMeta = meta?.ui as Record<string, unknown> | undefined;
        const hasUri =
          typeof uiMeta?.resourceUri === "string" ||
          typeof meta?.["ui/resourceUri"] === "string";
        if (tool.name === "open_studio") {
          assert.equal(uiMeta?.resourceUri, "ui://agy-theme-studio/app.html");
        } else {
          assert.equal(
            hasUri,
            false,
            `Tool "${tool.name}" must NOT carry _meta.ui.resourceUri`,
          );
        }
      }

      // 2. Verify UI resource listing and single-file HTML bundle
      const resourcesResult = await client.listResources();
      assert.ok(
        resourcesResult.resources.some((r) => r.uri === "ui://agy-theme-studio/app.html"),
      );

      const uiRes = await client.readResource({ uri: "ui://agy-theme-studio/app.html" });
      assert.equal(uiRes.contents.length, 1);
      const firstContent = uiRes.contents[0];
      assert.equal(firstContent.mimeType, "text/html;profile=mcp-app");
      assert.ok("text" in firstContent && typeof firstContent.text === "string");
      const uiHtml = firstContent.text;
      assert.ok(Buffer.byteLength(uiHtml, "utf8") < 1024 * 1024, "UI bundle must be < 1 MiB");
      assert.ok(!/<script[^>]+src=["']https?:/i.test(uiHtml), "UI must have zero external script URLs");
      assert.ok(!/<link[^>]+href=["']https?:/i.test(uiHtml), "UI must have zero external link URLs");
      assert.ok(uiHtml.includes("studio-tabs"));

      // 3. list_themes
      const listRes = getStructured(
        (await client.callTool({ name: "list_themes", arguments: {} })) as {
          isError?: boolean;
          structuredContent?: Record<string, unknown>;
        },
      );
      const listedThemes = listRes.themes as Array<{ id: string }>;
      assert.ok(listedThemes.length >= 10);
      assert.ok(listedThemes.some((t) => t.id === "midnight-ridge"));

      // 4. save_theme: create custom layered SVG theme patched from deep-indigo
      const saveRes = getStructured(
        (await client.callTool({
          name: "save_theme",
          arguments: {
            baseThemeId: "deep-indigo",
            patch: {
              id: "e2e-scenic-ridge",
              name: "E2E Scenic Ridge",
              description: "Custom scenic mountain ridge created in E2E stdio test",
              seeds: {
                primary: "#7aa2f7",
              },
              surfaces: {
                home: { mode: "layered" },
                chat: { mode: "layered" },
              },
            },
          },
        })) as {
          isError?: boolean;
          structuredContent?: Record<string, unknown>;
        },
      );
      const savedRecipe = saveRes.recipe as ThemeRecipe;
      assert.equal(savedRecipe.id, "e2e-scenic-ridge");
      assert.equal(savedRecipe.seeds.primary, "#7aa2f7");

      // 5. apply_theme -> verify materialized live-dark.json + valid SVGs within Antigravity limits
      const applyRes = getStructured(
        (await client.callTool({
          name: "apply_theme",
          arguments: { themeId: "e2e-scenic-ridge", publishStatic: true },
        })) as {
          isError?: boolean;
          structuredContent?: Record<string, unknown>;
        },
      );
      assert.equal(applyRes.liveApplied, true);
      assert.equal(applyRes.seedsChanged, true);
      assert.equal(applyRes.publishedStatic, true);

      const liveDarkJsonPath = path.join(pluginRoot, "themes", "live-dark.json");
      assert.ok(existsSync(liveDarkJsonPath));
      const liveDarkRaw = readFileSync(liveDarkJsonPath, "utf8");
      assert.ok(Buffer.byteLength(liveDarkRaw, "utf8") <= MAX_THEME_JSON_BYTES);

      const liveDarkBefore = JSON.parse(liveDarkRaw) as ThemePluginJson;
      assert.equal(liveDarkBefore.label, "AGY Theme Studio");
      assert.ok(liveDarkBefore.wallpapers?.home?.src);
      assert.ok(liveDarkBefore.wallpapers?.chat?.src);

      for (const surface of ["home", "chat"] as const) {
        const entry = liveDarkBefore.wallpapers?.[surface];
        assert.ok(entry);
        const rel: string = entry.src;
        const svgText = readFileSync(path.join(pluginRoot, rel), "utf8");
        const check = validateSvgXml(svgText);
        assert.equal(check.ok, true, `${rel} failed validateSvgXml: ${check.errors.join("; ")}`);
        assert.ok(check.byteLength <= MAX_SVG_BYTES);
      }

      // 6. pin_theme (project scope)
      const pinRes = getStructured(
        (await client.callTool({
          name: "pin_theme",
          arguments: {
            scope: "project",
            targetId: "D:\\Projects\\ThemeStudioE2E",
            presetId: "e2e-scenic-ridge",
          },
        })) as {
          isError?: boolean;
          structuredContent?: Record<string, unknown>;
        },
      );
      assert.equal(pinRes.ok, true);
      const persistedPins = JSON.parse(
        readFileSync(path.join(dataDir, "pins.json"), "utf8"),
      ) as PinsStore;
      assert.equal(
        persistedPins.projects["d:/projects/themestudioe2e"]?.dark,
        "e2e-scenic-ridge",
      );

      // 7. trigger_effect (waterRippleUp) -> A/B slot rotates + organic cubic Bezier <path>, NO radar circles
      const liveDarkPreEffect = JSON.parse(
        readFileSync(liveDarkJsonPath, "utf8"),
      ) as ThemePluginJson;
      const chatSrcBefore = liveDarkPreEffect.wallpapers!.chat!.src;
      const effRes = getStructured(
        (await client.callTool({
          name: "trigger_effect",
          arguments: {
            effect: "waterRippleUp",
            color: "#7aa2f7",
            durationMs: 2600,
          },
        })) as {
          isError?: boolean;
          structuredContent?: Record<string, unknown>;
        },
      );
      assert.equal(effRes.ok, true);

      const liveDarkAfter = JSON.parse(
        readFileSync(liveDarkJsonPath, "utf8"),
      ) as ThemePluginJson;
      const chatSrcAfter = liveDarkAfter.wallpapers!.chat!.src;
      assert.notEqual(
        chatSrcAfter,
        chatSrcBefore,
        "trigger_effect must rotate A/B SVG slot",
      );

      const rippleSvg = readFileSync(path.join(pluginRoot, chatSrcAfter), "utf8");
      assert.equal(validateSvgXml(rippleSvg).ok, true);
      const rippleGroupMatch =
        /<g[^>]*data-effect-animation="waterRippleUp"[\s\S]*?<\/svg><\/g>/.exec(
          rippleSvg,
        );
      assert.ok(rippleGroupMatch, "Expected waterRippleUp effect group in compiled SVG");
      assert.ok(rippleGroupMatch[0].includes("<path"), "waterRippleUp must render organic Bezier paths");
      assert.ok(
        !/<circle\b|<ellipse\b/i.test(rippleGroupMatch[0]),
        "waterRippleUp must NOT contain circular/elliptical radar rings",
      );

      // 8. export_theme -> delete_theme -> import_theme round-trip
      const exportRes = getStructured(
        (await client.callTool({
          name: "export_theme",
          arguments: { themeId: "e2e-scenic-ridge" },
        })) as {
          isError?: boolean;
          structuredContent?: Record<string, unknown>;
        },
      );
      assert.equal(exportRes.inline, true);
      assert.ok(typeof exportRes.json === "string");

      await client.callTool({
        name: "delete_theme",
        arguments: { themeId: "e2e-scenic-ridge" },
      });

      const importRes = getStructured(
        (await client.callTool({
          name: "import_theme",
          arguments: { json: exportRes.json },
        })) as {
          isError?: boolean;
          structuredContent?: Record<string, unknown>;
        },
      );
      assert.equal((importRes.recipe as ThemeRecipe).id, "e2e-scenic-ridge");

      // 9. Verify exact UI app-only contract round-trips (app_get_state, app_preview_svg, app_check_contrast, app_upload_asset)
      const stateRes = getStructured(
        (await client.callTool({ name: "app_get_state", arguments: {} })) as {
          isError?: boolean;
          structuredContent?: Record<string, unknown>;
        },
      );
      assert.equal(typeof stateRes.revision, "string");
      assert.ok(Array.isArray(stateRes.themes));

      const previewRes = getStructured(
        (await client.callTool({
          name: "app_preview_svg",
          arguments: {
            recipe: savedRecipe,
            surface: "chat",
            baseStatus: "working",
            pulse: null,
          },
        })) as {
          isError?: boolean;
          structuredContent?: Record<string, unknown>;
        },
      );
      assert.equal(typeof previewRes.svg, "string");
      assert.equal(validateSvgXml(previewRes.svg as string).ok, true);

      const contrastRes = getStructured(
        (await client.callTool({
          name: "app_check_contrast",
          arguments: { recipe: savedRecipe },
        })) as {
          isError?: boolean;
          structuredContent?: Record<string, unknown>;
        },
      );
      assert.equal((contrastRes.contrast as { pass: boolean }).pass, true);

      const miniPng = Buffer.from([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
      ]);
      const uploadRes = getStructured(
        (await client.callTool({
          name: "app_upload_asset",
          arguments: {
            themeId: "e2e-scenic-ridge",
            surface: "chat",
            filename: "e2e-bg.png",
            dataBase64: miniPng.toString("base64"),
          },
        })) as {
          isError?: boolean;
          structuredContent?: Record<string, unknown>;
        },
      );
      assert.equal((uploadRes.asset as { mime: string }).mime, "image/png");
    } finally {
      await client.close();
    }
  });

  it("spawns bundled dist/hook.mjs enforcing cooldown on PreInvocation(0) and mapping Stop(NO_TOOL_CALL)", () => {
    assert.ok(existsSync(hookBundle), "dist/hook.mjs must be built before E2E tests");
    const dataDir = makeTempDir("ts-e2e-hook-");

    const runHook = (payload: Record<string, unknown>) => {
      const res = spawnSync(
        process.execPath,
        [hookBundle, `--data-dir=${dataDir}`],
        {
          input: JSON.stringify(payload),
          encoding: "utf8",
        },
      );
      assert.equal(res.status, 0);
      assert.equal(res.stdout.trim(), "{}");
    };

    // 1. First PreInvocation(0) -> working + messageSent pulse
    runHook({
      event: "PreInvocation",
      conversationId: "e2e-conv-1",
      invocationNum: 0,
      workspacePaths: ["d:/projects/demo"],
    });

    const rt1 = JSON.parse(
      readFileSync(path.join(dataDir, "runtime.json"), "utf8"),
    ) as RuntimeStore;
    const conv1 = rt1.conversations["e2e-conv-1"];
    assert.equal(conv1.baseStatus, "working");
    assert.equal(conv1.pulse?.trigger, "messageSent");
    assert.equal(conv1.pulse?.animation, "waterRippleUp");
    const firstNonce = conv1.pulse?.nonce;
    assert.ok(firstNonce);

    // 2. Second PreInvocation(0) immediately inside cooldown -> NO duplicate pulse!
    runHook({
      event: "PreInvocation",
      conversationId: "e2e-conv-1",
      invocationNum: 0,
      workspacePaths: ["d:/projects/demo"],
    });

    const rt2 = JSON.parse(
      readFileSync(path.join(dataDir, "runtime.json"), "utf8"),
    ) as RuntimeStore;
    assert.equal(rt2.conversations["e2e-conv-1"].pulse?.nonce, firstNonce);

    // 3. Stop(NO_TOOL_CALL) -> baseStatus: "done"
    runHook({
      event: "Stop",
      conversationId: "e2e-conv-1",
      terminationReason: "NO_TOOL_CALL",
    });

    const rt3 = JSON.parse(
      readFileSync(path.join(dataDir, "runtime.json"), "utf8"),
    ) as RuntimeStore;
    assert.equal(rt3.conversations["e2e-conv-1"].baseStatus, "done");
  });

  it("installs a clean distributable plugin folder via install-local.mjs and builds release zip via package-zip.mjs", () => {
    const installTarget = path.join(makeTempDir("ts-e2e-install-"), "agy-theme-studio");
    const installRes = spawnSync(
      process.execPath,
      [installScript, "--no-build", `--target=${installTarget}`],
      { cwd: projectRoot, encoding: "utf8" },
    );
    assert.equal(installRes.status, 0, installRes.stderr);

    assert.ok(existsSync(path.join(installTarget, "plugin.json")));
    assert.ok(existsSync(path.join(installTarget, "mcp_config.json")));
    assert.ok(existsSync(path.join(installTarget, "hooks.json")));
    assert.ok(existsSync(path.join(installTarget, "assets", "logo.svg")));
    assert.ok(existsSync(path.join(installTarget, "assets", "bundled", "deep-indigo-home.webp")));
    assert.ok(existsSync(path.join(installTarget, "assets", "bundled", "deep-indigo-chat.webp")));
    assert.ok(
      existsSync(path.join(installTarget, "assets", "bundled", "thumbs", "deep-indigo-home.webp")),
    );
    assert.ok(existsSync(path.join(installTarget, "dist", "server.mjs")));
    assert.ok(existsSync(path.join(installTarget, "dist", "hook.mjs")));
    assert.ok(existsSync(path.join(installTarget, "dist", "ui", "index.html")));
    assert.ok(existsSync(path.join(installTarget, "skills", "agy-theme-studio", "SKILL.md")));

    assert.equal(existsSync(path.join(installTarget, "node_modules")), false);
    assert.equal(existsSync(path.join(installTarget, ".git")), false);
    assert.equal(existsSync(path.join(installTarget, "src")), false);

    // Verify package-zip.mjs produces a clean non-empty release archive
    const outZip = path.join(makeTempDir("ts-e2e-zip-"), "agy-theme-studio-e2e.zip");
    const pkgRes = spawnSync(
      process.execPath,
      [packageScript, "--no-build", `--out=${outZip}`],
      { cwd: projectRoot, encoding: "utf8" },
    );
    assert.equal(pkgRes.status, 0, pkgRes.stderr);
    assert.ok(existsSync(outZip));
    assert.ok(statSync(outZip).size > 50 * 1024, "Release zip must contain built bundles");
  });

  it("hooks.json uses grouped matcher+hooks wrappers for PreToolUse/PostToolUse and bundled server.mjs answers MCP initialize cleanly", async () => {
    const hooksJson = JSON.parse(
      readFileSync(path.join(projectRoot, "hooks.json"), "utf8"),
    ) as Record<string, Record<string, unknown[]>>;
    const lifecycle = hooksJson["agy-theme-studio-lifecycle"];
    assert.ok(lifecycle, "hooks.json must define agy-theme-studio-lifecycle");
    for (const toolEvent of ["PreToolUse", "PostToolUse"] as const) {
      const groups = lifecycle[toolEvent];
      assert.ok(Array.isArray(groups) && groups.length > 0, `${toolEvent} must be a non-empty array`);
      for (const group of groups) {
        const g = group as Record<string, unknown>;
        assert.equal(typeof g.matcher, "string", `${toolEvent} group must have string matcher`);
        assert.ok(Array.isArray(g.hooks) && g.hooks.length > 0, `${toolEvent} group must wrap handlers in hooks[]`);
      }
    }

    const dataDir = makeTempDir("ts-e2e-stdio-data-");
    const pluginRoot = makeTempDir("ts-e2e-stdio-root-");
    const initReq =
      JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2024-11-05",
          capabilities: {},
          clientInfo: { name: "stdio-smoke", version: "1.0.0" },
        },
      }) + "\n";

    const res = spawnSync(
      process.execPath,
      [
        path.join(projectRoot, "dist", "server.mjs"),
        `--data-dir=${dataDir}`,
        `--plugin-root=${pluginRoot}`,
      ],
      {
        cwd: projectRoot,
        input: initReq,
        encoding: "utf8",
        timeout: 8000,
      },
    );

    const firstLine = (res.stdout || "")
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => l.length > 0);
    assert.ok(firstLine, `Expected JSON-RPC response on stdout; stderr=${res.stderr}`);
    const parsed = JSON.parse(firstLine) as { jsonrpc?: string; id?: number; result?: { serverInfo?: { name?: string } } };
    assert.equal(parsed.jsonrpc, "2.0", `First stdout line must be MCP JSON-RPC, got: ${firstLine}`);
    assert.equal(parsed.id, 1);
    assert.equal(parsed.result?.serverInfo?.name, "agy-theme-studio");
  });
});
