import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { registerAppResource } from "@modelcontextprotocol/ext-apps/server";

import { ThemeMaterializer } from "../engine/materializer.ts";
import { ContextResolver } from "./context.ts";
import { ExternalDataManager } from "./datasources.ts";
import { PluginStore } from "./store.ts";
import {
  APP_RESOURCE_MIME_TYPE,
  APP_RESOURCE_URI,
  registerThemeStudioTools,
  type ServerDeps,
} from "./tools.ts";
import { LiveThemeWatcher } from "./watcher.ts";
import {
  resolveAntigravityRoot,
  resolvePluginDataDir,
} from "../shared/paths.ts";

export const SERVER_NAME = "agy-theme-studio";
export const SERVER_VERSION = "1.1.0";

export interface ServerCliArgs {
  dataDir?: string;
  pluginRoot?: string;
  antigravityDir?: string;
  uiHtml?: string;
}

export function parseServerCliArgs(argv: readonly string[]): ServerCliArgs {
  const parsed: ServerCliArgs = {};

  const readOpt = (flag: string, i: number): { value: string; nextIndex: number } | null => {
    const arg = argv[i] ?? "";
    if (arg === flag && typeof argv[i + 1] === "string") {
      return { value: argv[i + 1].trim(), nextIndex: i + 1 };
    }
    const prefix = `${flag}=`;
    if (arg.startsWith(prefix)) {
      return { value: arg.slice(prefix.length).trim(), nextIndex: i };
    }
    return null;
  };

  for (let i = 0; i < argv.length; i += 1) {
    const dataMatch = readOpt("--data-dir", i);
    if (dataMatch) {
      if (dataMatch.value) parsed.dataDir = dataMatch.value;
      i = dataMatch.nextIndex;
      continue;
    }
    const rootMatch = readOpt("--plugin-root", i);
    if (rootMatch) {
      if (rootMatch.value) parsed.pluginRoot = rootMatch.value;
      i = rootMatch.nextIndex;
      continue;
    }
    const agyMatch = readOpt("--antigravity-dir", i);
    if (agyMatch) {
      if (agyMatch.value) parsed.antigravityDir = agyMatch.value;
      i = agyMatch.nextIndex;
      continue;
    }
    const uiMatch = readOpt("--ui-html", i);
    if (uiMatch) {
      if (uiMatch.value) parsed.uiHtml = uiMatch.value;
      i = uiMatch.nextIndex;
      continue;
    }
  }

  return parsed;
}

interface CachedHtml {
  path: string;
  mtimeMs: number;
  size: number;
  html: string;
}

const FALLBACK_UI_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>AGY Theme Studio</title>
<style>
  body {
    margin: 0;
    padding: 24px;
    font-family: var(--font-sans, system-ui, -apple-system, sans-serif);
    background: var(--color-background-primary, #0c0e16);
    color: var(--color-text-primary, #eaedf7);
  }
  .card {
    max-width: 520px;
    margin: 24px auto;
    padding: 20px;
    border-radius: 10px;
    background: var(--color-background-secondary, #141826);
    border: 1px solid var(--color-border-primary, #2a3148);
  }
  h1 { margin: 0 0 8px; font-size: 16px; }
  p { margin: 0; font-size: 13px; color: var(--color-text-secondary, #9aa4c2); line-height: 1.5; }
  code { font-family: monospace; }
</style>
</head>
<body>
  <div class="card">
    <h1>AGY Theme Studio UI bundle not built yet</h1>
    <p>Run <code>npm run build:ui</code> inside the AGY Theme Studio plugin directory to build <code>dist/ui/index.html</code>.</p>
  </div>
</body>
</html>`;

export function createUiHtmlLoader(pluginRoot: string, explicitUiHtml?: string): () => string {
  let cached: CachedHtml | null = null;

  return (): string => {
    const candidates = [
      ...(explicitUiHtml ? [path.resolve(explicitUiHtml)] : []),
      ...(process.env.THEME_STUDIO_UI_HTML
        ? [path.resolve(process.env.THEME_STUDIO_UI_HTML)]
        : []),
      path.resolve(pluginRoot, "dist", "ui", "index.html"),
    ];

    for (const candidate of candidates) {
      if (!existsSync(candidate)) continue;
      try {
        const st = statSync(candidate);
        if (!st.isFile()) continue;
        if (
          cached &&
          cached.path === candidate &&
          cached.mtimeMs === st.mtimeMs &&
          cached.size === st.size
        ) {
          return cached.html;
        }
        const html = readFileSync(candidate, "utf8");
        cached = { path: candidate, mtimeMs: st.mtimeMs, size: st.size, html };
        return html;
      } catch {
        // Try next candidate or fallback.
      }
    }

    cached = null;
    return FALLBACK_UI_HTML;
  };
}

function defaultPluginRoot(): string {
  const envRoot = process.env.PLUGIN_ROOT?.trim();
  if (envRoot) {
    return path.resolve(envRoot);
  }
  const moduleDir = path.dirname(fileURLToPath(import.meta.url));
  // Handles both bundled `dist/server.mjs` (1 level up) and dev `src/server/index.ts` (2 levels up).
  if (path.basename(moduleDir) === "dist") {
    return path.resolve(moduleDir, "..");
  }
  if (path.basename(moduleDir) === "server") {
    return path.resolve(moduleDir, "..", "..");
  }
  return path.resolve(moduleDir, "..");
}

function logStderr(message: string): void {
  process.stderr.write(`[agy-theme-studio] ${message}\n`);
}

export function createThemeStudioServer(cliArgs: ServerCliArgs): {
  server: McpServer;
  deps: ServerDeps;
  reconcileResult: ReturnType<ThemeMaterializer["reconcileAll"]>;
} {
  const pluginRoot = path.resolve(cliArgs.pluginRoot ?? defaultPluginRoot());
  const antigravityRoot = cliArgs.antigravityDir
    ? path.resolve(cliArgs.antigravityDir)
    : resolveAntigravityRoot();
  const dataDir = resolvePluginDataDir({ cliDataDir: cliArgs.dataDir });

  const store = new PluginStore(dataDir);
  const contextResolver = new ContextResolver({ antigravityRoot });
  let watcherRef: LiveThemeWatcher | null = null;
  const dataManager = new ExternalDataManager({
    store,
    onChange: () => {
      watcherRef?.scheduleWidgetsReconcile();
    },
  });
  const materializer = new ThemeMaterializer(store, pluginRoot, {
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
    antigravityRoot,
  });
  watcherRef = watcher;

  const reconcileResult = materializer.reconcileAll();
  if (!reconcileResult.ok) {
    logStderr(
      `Startup reconcile warning: ${reconcileResult.error ?? "unknown error"}`,
    );
  }

  const server = new McpServer({
    name: SERVER_NAME,
    version: SERVER_VERSION,
  });

  const loadUiHtml = createUiHtmlLoader(pluginRoot, cliArgs.uiHtml);

  registerAppResource(
    server,
    "AGY Theme Studio UI",
    APP_RESOURCE_URI,
    {
      description:
        "Interactive AGY Theme Studio MCP App for managing themes, WCAG palettes, WebGL2 shaders, 16-layer animated SVG wallpapers, live HUD widgets, reactions, and pins.",
      mimeType: APP_RESOURCE_MIME_TYPE,
      _meta: {
        ui: {
          prefersBorder: false,
          csp: {
            connectDomains: [],
            resourceDomains: [],
            frameDomains: [],
          },
        },
      },
    },
    async () => ({
      contents: [
        {
          uri: APP_RESOURCE_URI,
          mimeType: APP_RESOURCE_MIME_TYPE,
          text: loadUiHtml(),
        },
      ],
    }),
  );

  const deps: ServerDeps = {
    store,
    contextResolver,
    materializer,
    watcher,
    dataManager,
    pluginRoot,
  };

  registerThemeStudioTools(server, deps);

  return { server, deps, reconcileResult };
}

async function runStdioServer(): Promise<void> {
  const cliArgs = parseServerCliArgs(process.argv.slice(2));
  const { server, deps } = createThemeStudioServer(cliArgs);

  deps.dataManager?.start();
  deps.watcher.start();

  let shuttingDown = false;
  const shutdown = async (): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    deps.dataManager?.stop();
    deps.watcher.stop();
    try {
      await server.close();
    } catch {
      // Transport may already be closed.
    }
    process.exit(0);
  };

  process.on("SIGINT", () => {
    void shutdown();
  });
  process.on("SIGTERM", () => {
    void shutdown();
  });

  const transport = new StdioServerTransport();
  await server.connect(transport);
}

function isDirectCliExecution(): boolean {
  const entryArg = process.argv[1];
  if (!entryArg) return false;
  try {
    const selfPath = path.resolve(fileURLToPath(import.meta.url));
    const entryPath = path.resolve(entryArg);
    const same = (a: string, b: string): boolean =>
      process.platform === "win32"
        ? a.toLowerCase() === b.toLowerCase()
        : a === b;
    if (same(selfPath, entryPath)) return true;
    try {
      return same(realpathSync(selfPath), realpathSync(entryPath));
    } catch {
      return false;
    }
  } catch {
    return false;
  }
}

if (isDirectCliExecution()) {
  runStdioServer().catch((err) => {
    logStderr(`Fatal startup error: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
