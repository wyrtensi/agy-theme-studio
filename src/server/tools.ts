import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import { z } from "zod";

import { compileSurfaceSvg } from "../engine/compiler.ts";
import {
  exportThemeBundle,
  importInstalledPluginThemes,
  importThemeBundle,
} from "../engine/importer.ts";
import { ThemeMaterializer } from "../engine/materializer.ts";
import {
  checkReadabilityGuard,
  MAX_RASTER_BYTES,
  validateRasterAsset,
  validateSvgFragment,
  validateSvgXml,
} from "../engine/sanitizer.ts";
import { bakeShaderWallpaper, detectBakeCapabilities } from "./baker.ts";
import {
  ContextResolver,
  type ActiveContext,
  type ConversationSummary,
} from "./context.ts";
import { ExternalDataManager, redactWidgetsStore } from "./datasources.ts";
import { removePin, resolvePinnedPreset, setPin } from "./pins.ts";
import {
  mergeRedactedDataSourceHeaders,
  mimeForAssetExt,
  PluginStore,
} from "./store.ts";
import { LiveThemeWatcher, type LiveRuntimeSnapshot } from "./watcher.ts";
import {
  autoFixThemeContrast,
  evaluateThemeContrast,
} from "../shared/contrast.ts";
import { isSafeId, resolveSafeSubpath } from "../shared/paths.ts";
import {
  alphaHexSchema,
  animationKindSchema,
  baseStatusSchema,
  chatStageModeSchema,
  crossSessionSignalsConfigSchema,
  effectPlacementSchema,
  effectPulseSchema,
  externalDataSourceConfigSchema,
  isSafeBundledAssetFile,
  isSafeMetricKey,
  metricPrimitiveValueSchema,
  modePairPinSchema,
  reactionScopeSchema,
  safeIdSchema,
  surfaceKeySchema,
  themeModeSchema,
  themePatchSchema,
  themeRecipeSchema,
  widgetConfigSchema,
} from "../shared/schema.ts";
import type {
  AnimationKind,
  BaseStatus,
  CrossSessionSignalsConfig,
  CustomAssetRef,
  EffectPulse,
  ModePairPin,
  PinScope,
  PinsStore,
  SettingsStore,
  SurfaceKey,
  ThemePatch,
  ThemeRecipe,
  TriggerConfig,
  TriggerKey,
  WidgetRuntimeDatum,
  WidgetsStore,
} from "../shared/types.ts";

export const APP_RESOURCE_URI = "ui://agy-theme-studio/app.html";
export const APP_RESOURCE_MIME_TYPE = "text/html;profile=mcp-app";

export const STUDIO_ENTRYPOINTS = [
  { type: "aux_pane", title: "AGY Theme Studio", hideFloatingComposer: true },
  { type: "global", title: "AGY Theme Studio" },
] as const;

export interface StudioDiagnostics {
  pluginRoot: string;
  dataDir: string;
  readOnly: boolean;
  lastError: string | null;
  recoveryWarnings: string[];
}

export interface StudioStateSnapshot {
  revision: string;
  themes: ThemeRecipe[];
  publishedStaticIds: string[];
  pins: PinsStore;
  settings: SettingsStore;
  widgets: WidgetsStore;
  widgetSnapshots: Record<string, WidgetRuntimeDatum>;
  activeContext: ActiveContext | null;
  recentConversations: ConversationSummary[];
  conversationStatuses: Record<string, { baseStatus: BaseStatus; lastEventAt: number }>;
  liveState: LiveRuntimeSnapshot;
  diagnostics: StudioDiagnostics;
}

export interface ServerDeps {
  store: PluginStore;
  contextResolver: ContextResolver;
  materializer: ThemeMaterializer;
  watcher: LiveThemeWatcher;
  dataManager?: ExternalDataManager;
  pluginRoot: string;
}

export interface ToolResponse {
  isError?: boolean;
  content: Array<{ type: "text"; text: string }>;
  structuredContent?: Record<string, unknown>;
}

export interface RegisteredToolMeta {
  name: string;
  visibility: ReadonlyArray<"model" | "app">;
  resourceUri?: string;
  entrypoints?: ReadonlyArray<Record<string, unknown>>;
  schema: z.ZodObject<z.ZodRawShape>;
  handler: (args: Record<string, unknown>) => Promise<ToolResponse>;
}

function okResult(
  text: string,
  structured: Record<string, unknown>,
): ToolResponse {
  return {
    content: [{ type: "text", text }],
    structuredContent: structured,
  };
}

function errorResult(
  message: string,
  extra?: Record<string, unknown>,
): ToolResponse {
  return {
    isError: true,
    content: [{ type: "text", text: message }],
    structuredContent: { ok: false, error: message, ...(extra ?? {}) },
  };
}

function validateRecipeSvgs(recipe: ThemeRecipe): string[] {
  const errors: string[] = [];

  for (const surface of ["home", "chat", "chatColumn"] as const) {
    const s = recipe.surfaces[surface];
    if (s.mode === "customSvg" && s.customSvg) {
      const res = validateSvgXml(s.customSvg);
      if (!res.ok) {
        errors.push(...res.errors.map((e) => `surfaces.${surface}.customSvg: ${e}`));
      }
    }
    for (const layer of s.layers) {
      if (layer.type === "svgFragment") {
        const res = validateSvgFragment(layer.fragment);
        if (!res.ok) {
          errors.push(
            ...res.errors.map(
              (e) => `surfaces.${surface}.layers[${layer.id}]: ${e}`,
            ),
          );
        }
      }
    }
  }

  for (const [trigKey, cfg] of Object.entries(recipe.triggers)) {
    if (cfg?.customSvgFragment) {
      const res = validateSvgFragment(cfg.customSvgFragment);
      if (!res.ok) {
        errors.push(
          ...res.errors.map(
            (e) => `triggers.${trigKey}.customSvgFragment: ${e}`,
          ),
        );
      }
    }
  }

  return errors;
}

function applyThemePatch(base: ThemeRecipe, patch: ThemePatch): ThemeRecipe {
  const next: ThemeRecipe = structuredClone(base);
  const nowIso = new Date().toISOString();

  if (patch.id !== undefined) next.id = patch.id;
  if (patch.name !== undefined) next.name = patch.name;
  if (patch.mode !== undefined) next.mode = patch.mode;
  if (patch.description !== undefined) next.description = patch.description;
  if (patch.tags !== undefined) next.tags = [...patch.tags];
  if (patch.publishedStatic !== undefined) {
    next.publishedStatic = patch.publishedStatic;
  }

  if (patch.seeds) {
    next.seeds = {
      ...next.seeds,
      ...patch.seeds,
    };
  }

  if (patch.syntax) {
    next.syntax = {
      ...next.syntax,
      ...patch.syntax,
    };
  }

  if (patch.surfaces) {
    for (const surfaceKey of ["home", "chat", "chatColumn"] as const) {
      const surfacePatch = patch.surfaces[surfaceKey];
      if (!surfacePatch) continue;
      next.surfaces[surfaceKey] = {
        ...next.surfaces[surfaceKey],
        ...surfacePatch,
        ...(surfacePatch.layers !== undefined
          ? { layers: structuredClone(surfacePatch.layers) }
          : {}),
      };
    }
  }

  if (patch.triggers) {
    const mergedTriggers: Partial<Record<TriggerKey, TriggerConfig>> = {
      ...next.triggers,
    };
    for (const [rawKey, trigPatch] of Object.entries(patch.triggers)) {
      if (!trigPatch) continue;
      const key = rawKey as TriggerKey;
      const existing = mergedTriggers[key];
      mergedTriggers[key] = {
        enabled: trigPatch.enabled ?? existing?.enabled ?? true,
        animation: trigPatch.animation ?? existing?.animation ?? "halo",
        intensity: trigPatch.intensity ?? existing?.intensity ?? 0.35,
        durationMs: trigPatch.durationMs ?? existing?.durationMs ?? 2600,
        ...(trigPatch.accentColor !== undefined
          ? { accentColor: trigPatch.accentColor }
          : existing?.accentColor !== undefined
            ? { accentColor: existing.accentColor }
            : {}),
        ...(trigPatch.autoReturnMs !== undefined
          ? { autoReturnMs: trigPatch.autoReturnMs }
          : existing?.autoReturnMs !== undefined
            ? { autoReturnMs: existing.autoReturnMs }
            : {}),
        ...(trigPatch.cooldownMs !== undefined
          ? { cooldownMs: trigPatch.cooldownMs }
          : existing?.cooldownMs !== undefined
            ? { cooldownMs: existing.cooldownMs }
            : {}),
        ...(trigPatch.customSvgFragment !== undefined
          ? { customSvgFragment: trigPatch.customSvgFragment }
          : existing?.customSvgFragment !== undefined
            ? { customSvgFragment: existing.customSvgFragment }
            : {}),
        ...(trigPatch.placement !== undefined
          ? { placement: trigPatch.placement }
          : existing?.placement !== undefined
            ? { placement: existing.placement }
            : {}),
        ...(trigPatch.zoneMode !== undefined
          ? { zoneMode: trigPatch.zoneMode }
          : existing?.zoneMode !== undefined
            ? { zoneMode: existing.zoneMode }
            : {}),
        ...(trigPatch.variants !== undefined
          ? { variants: [...trigPatch.variants] }
          : existing?.variants !== undefined
            ? { variants: [...existing.variants] }
            : {}),
        ...(trigPatch.variationMode !== undefined
          ? { variationMode: trigPatch.variationMode }
          : existing?.variationMode !== undefined
            ? { variationMode: existing.variationMode }
            : {}),
        ...(trigPatch.hueJitterDeg !== undefined
          ? { hueJitterDeg: trigPatch.hueJitterDeg }
          : existing?.hueJitterDeg !== undefined
            ? { hueJitterDeg: existing.hueJitterDeg }
            : {}),
      };
    }
    next.triggers = mergedTriggers;
  }

  next.revision = Math.max(1, base.revision) + 1;
  next.updatedAt = nowIso;
  if (patch.id !== undefined && patch.id !== base.id) {
    next.builtIn = false;
    next.createdAt = nowIso;
  }

  return next;
}

const EFFECT_PRESET_NAMES = [
  "working",
  "done",
  "error",
  "warning",
  "celebrate",
  "focus",
  "waterRippleUp",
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
  "custom",
] as const;

type EffectPresetName = (typeof EFFECT_PRESET_NAMES)[number];

const EFFECT_PRESETS: Record<
  EffectPresetName,
  { trigger: TriggerKey; animation: AnimationKind; durationMs: number; intensity: number }
> = {
  working: {
    trigger: "thinkingTurn",
    animation: "breathe",
    durationMs: 4200,
    intensity: 0.34,
  },
  done: {
    trigger: "turnDone",
    animation: "sweep",
    durationMs: 2600,
    intensity: 0.38,
  },
  error: {
    trigger: "turnError",
    animation: "halo",
    durationMs: 3200,
    intensity: 0.44,
  },
  warning: {
    trigger: "toolError",
    animation: "dualPulse",
    durationMs: 2600,
    intensity: 0.4,
  },
  celebrate: {
    trigger: "agentCustom",
    animation: "sweep",
    durationMs: 2800,
    intensity: 0.45,
  },
  focus: {
    trigger: "agentCustom",
    animation: "crossfade",
    durationMs: 2400,
    intensity: 0.32,
  },
  waterRippleUp: {
    trigger: "messageSent",
    animation: "waterRippleUp",
    durationMs: 2800,
    intensity: 0.4,
  },
  prismRefraction: {
    trigger: "agentCustom",
    animation: "prismRefraction",
    durationMs: 2800,
    intensity: 0.42,
  },
  emberRise: {
    trigger: "agentCustom",
    animation: "emberRise",
    durationMs: 3000,
    intensity: 0.42,
  },
  auroraCurtain: {
    trigger: "agentCustom",
    animation: "auroraCurtain",
    durationMs: 3200,
    intensity: 0.4,
  },
  sonarPing: {
    trigger: "agentCustom",
    animation: "sonarPing",
    durationMs: 2400,
    intensity: 0.4,
  },
  petalDrift: {
    trigger: "agentCustom",
    animation: "petalDrift",
    durationMs: 3200,
    intensity: 0.38,
  },
  edgeBeacon: {
    trigger: "otherSessionDone",
    animation: "edgeBeacon",
    durationMs: 2400,
    intensity: 0.36,
  },
  cornerFlare: {
    trigger: "otherSessionError",
    animation: "cornerFlare",
    durationMs: 2400,
    intensity: 0.38,
  },
  horizonShimmer: {
    trigger: "otherSessionSignal",
    animation: "horizonShimmer",
    durationMs: 2400,
    intensity: 0.34,
  },
  starlightDrift: {
    trigger: "agentCustom",
    animation: "starlightDrift",
    durationMs: 2800,
    intensity: 0.38,
  },
  chromaticWave: {
    trigger: "agentCustom",
    animation: "chromaticWave",
    durationMs: 2600,
    intensity: 0.4,
  },
  liquidCausticEdge: {
    trigger: "agentCustom",
    animation: "liquidCausticEdge",
    durationMs: 2800,
    intensity: 0.38,
  },
  cometTrace: {
    trigger: "toolCall:git",
    animation: "cometTrace",
    durationMs: 2400,
    intensity: 0.38,
  },
  rippleRings: {
    trigger: "toolCall:test",
    animation: "rippleRings",
    durationMs: 2400,
    intensity: 0.38,
  },
  silkVeil: {
    trigger: "planReady",
    animation: "silkVeil",
    durationMs: 2800,
    intensity: 0.36,
  },
  latticePulse: {
    trigger: "swarmActivity",
    animation: "latticePulse",
    durationMs: 2400,
    intensity: 0.38,
  },
  prismSpark: {
    trigger: "testPassed",
    animation: "prismSpark",
    durationMs: 2400,
    intensity: 0.4,
  },
  custom: {
    trigger: "agentCustom",
    animation: "halo",
    durationMs: 2600,
    intensity: 0.38,
  },
};

async function buildStudioStateSnapshot(
  deps: ServerDeps,
  dataManager: ExternalDataManager,
): Promise<StudioStateSnapshot> {
  const library = deps.store.loadLibrary();
  const pins = deps.store.loadPins();
  const settings = deps.store.loadSettings();
  const runtime = deps.store.loadRuntime();
  const liveState = deps.watcher.getSnapshot();
  const widgets = dataManager.getStoreRedacted();
  const widgetSnapshots = dataManager.getSnapshots();
  const widgetsFingerprint = dataManager.getWidgetsFingerprint();

  const activeContext =
    liveState.activeContext ??
    (await deps.contextResolver.discoverActiveConversation(runtime, {
      allowRuntimeFallback: !liveState.annotationsAvailable,
    }));
  const recentConversations = await deps.contextResolver.listRecentConversations(
    20,
    runtime,
  );
  const conversationStatuses: Record<
    string,
    { baseStatus: BaseStatus; lastEventAt: number }
  > = {};
  for (const [convId, conv] of Object.entries(runtime.conversations)) {
    conversationStatuses[convId] = {
      baseStatus: conv.baseStatus,
      lastEventAt: conv.lastEventAt,
    };
  }

  const readOnlyError = deps.materializer.getReadOnlyError();
  const diagnostics: StudioDiagnostics = {
    pluginRoot: deps.pluginRoot,
    dataDir: deps.store.dataDir,
    readOnly: readOnlyError !== null,
    lastError: readOnlyError ?? liveState.lastError,
    recoveryWarnings: deps.store.getRecoveryWarnings(),
  };

  const revisionSource = JSON.stringify({
    themes: library.themes.map((t) => `${t.id}:${t.revision}:${t.updatedAt}`),
    publishedStaticIds: library.publishedStaticIds,
    pins,
    settings,
    widgetsFingerprint,
    activeId: activeContext?.conversationId ?? null,
    activeWorkspace: activeContext?.workspacePath ?? null,
    activeStatus: liveState.activeStatus,
    activePulseNonce: liveState.activePulse?.nonce ?? null,
    conversationStatuses,
    slots: liveState.slots,
    readOnly: diagnostics.readOnly,
  });
  const revision = createHash("sha256")
    .update(revisionSource)
    .digest("hex")
    .slice(0, 16);

  return {
    revision,
    themes: library.themes,
    publishedStaticIds: library.publishedStaticIds,
    pins,
    settings,
    widgets,
    widgetSnapshots,
    activeContext,
    recentConversations,
    conversationStatuses,
    liveState,
    diagnostics,
  };
}

async function resolveScopeTarget(
  deps: ServerDeps,
  scope: PinScope,
  explicitTargetId?: string,
): Promise<{ ok: true; targetId: string } | { ok: false; error: string }> {
  if (scope === "global") {
    return { ok: true, targetId: "global" };
  }
  if (explicitTargetId && explicitTargetId.trim().length > 0) {
    return { ok: true, targetId: explicitTargetId.trim() };
  }

  const runtime = deps.store.loadRuntime();
  const liveSnap = deps.watcher.getSnapshot();
  const activeCtx =
    liveSnap.activeContext ??
    (await deps.contextResolver.discoverActiveConversation(runtime, {
      allowRuntimeFallback: true,
    }));

  if (!activeCtx) {
    return {
      ok: false,
      error: `Could not auto-detect active ${scope}; pass targetId explicitly.`,
    };
  }

  if (scope === "project") {
    if (!activeCtx.workspacePath) {
      return {
        ok: false,
        error:
          "Active conversation has no detected workspacePath; pass targetId explicitly.",
      };
    }
    return { ok: true, targetId: activeCtx.workspacePath };
  }

  if (scope === "session") {
    const sessionId = activeCtx.sessionRootId ?? activeCtx.conversationId;
    return { ok: true, targetId: sessionId };
  }

  return { ok: true, targetId: activeCtx.conversationId };
}

export function registerThemeStudioTools(
  server: McpServer,
  deps: ServerDeps,
): Map<string, RegisteredToolMeta> {
  const registry = new Map<string, RegisteredToolMeta>();
  const dataManager =
    deps.dataManager ??
    new ExternalDataManager({
      store: deps.store,
      onChange: () => {
        deps.watcher.scheduleWidgetsReconcile();
      },
    });

  function registerTool<TShape extends z.ZodRawShape>(
    name: string,
    config: {
      title: string;
      description: string;
      inputSchema: TShape;
      visibility: ReadonlyArray<"model" | "app">;
      includeResourceUri?: boolean;
      entrypoints?: ReadonlyArray<Record<string, unknown>>;
    },
    handler: (args: z.infer<z.ZodObject<TShape>>) => Promise<ToolResponse>,
  ): void {
    const resourceUri = config.includeResourceUri ? APP_RESOURCE_URI : undefined;
    const _meta: Record<string, unknown> = {
      ui: {
        ...(resourceUri ? { resourceUri } : {}),
        visibility: [...config.visibility],
      },
      ...(config.entrypoints
        ? {
            "com.google.antigravity/ui": {
              entrypoints: config.entrypoints.map((e) => ({ ...e })),
            },
          }
        : {}),
    };

    const zodObj = z.object(config.inputSchema);
    registry.set(name, {
      name,
      visibility: config.visibility,
      ...(resourceUri ? { resourceUri } : {}),
      entrypoints: config.entrypoints,
      schema: zodObj,
      handler: handler as RegisteredToolMeta["handler"],
    });

    if (resourceUri) {
      (
        registerAppTool as (
          s: McpServer,
          n: string,
          c: unknown,
          h: unknown,
        ) => void
      )(
        server,
        name,
        {
          title: config.title,
          description: config.description,
          inputSchema: config.inputSchema,
          _meta,
        },
        handler,
      );
    } else {
      (
        server.registerTool as unknown as (
          n: string,
          c: unknown,
          h: unknown,
        ) => void
      )(
        name,
        {
          title: config.title,
          description: config.description,
          inputSchema: config.inputSchema,
          _meta,
        },
        handler,
      );
    }
  }

  /* ------------------------------------------------------------------------ */
  /* Public tools (visibility: ["model", "app"])                              */
  /* ------------------------------------------------------------------------ */

  registerTool(
    "open_studio",
    {
      title: "AGY Theme Studio",
      description:
        "Open the interactive AGY Theme Studio UI (presets, palette & WCAG contrast, 16-layer wallpaper builder, live widgets, reactions, and pins).",
      inputSchema: {
        tab: z
          .enum(["presets", "palette", "wallpapers", "reactions", "pins", "widgets"])
          .optional(),
      },
      visibility: ["model", "app"],
      includeResourceUri: true,
      entrypoints: STUDIO_ENTRYPOINTS,
    },
    async ({ tab }) => {
      const state = await buildStudioStateSnapshot(deps, dataManager);
      const requestedTab = tab ?? "presets";
      return okResult(
        `Opened AGY Theme Studio (${requestedTab} tab, ${state.themes.length} themes).`,
        {
          ...state,
          tab: requestedTab,
          requestedTab,
        },
      );
    },
  );

  registerTool(
    "list_themes",
    {
      title: "List Themes",
      description:
        "List all built-in and custom AGY Theme Studio presets along with active live slots, detected chat/project context, pins, and watcher state.",
      inputSchema: {
        mode: themeModeSchema.optional(),
        includeBuiltIn: z.boolean().optional(),
        tag: z.string().optional(),
      },
      visibility: ["model", "app"],
    },
    async ({ mode, includeBuiltIn, tag }) => {
      const state = await buildStudioStateSnapshot(deps, dataManager);
      const filtered = state.themes.filter((t) => {
        if (mode && t.mode !== mode) return false;
        if (includeBuiltIn === false && t.builtIn) return false;
        if (tag && !t.tags.includes(tag)) return false;
        return true;
      });

      const summaries = filtered.map((t) => ({
        id: t.id,
        name: t.name,
        mode: t.mode,
        description: t.description,
        tags: t.tags,
        builtIn: t.builtIn,
        publishedStatic: Boolean(t.publishedStatic),
        revision: t.revision,
        updatedAt: t.updatedAt,
      }));

      return okResult(
        `AGY Theme Studio: ${summaries.length} theme(s). Active live dark="${state.liveState.slots.dark.presetId}", light="${state.liveState.slots.light.presetId}".`,
        {
          themes: summaries,
          publishedStaticIds: state.publishedStaticIds,
          activeContext: state.activeContext,
          liveState: state.liveState,
          pins: state.pins,
          watcher: {
            running: state.liveState.running,
            paused: state.settings.paused,
            watcherEnabled: state.settings.watcherEnabled,
          },
        },
      );
    },
  );

  registerTool(
    "get_theme",
    {
      title: "Get Theme",
      description:
        "Return a theme's full declarative recipe together with its WCAG AA contrast report and chat readability guard report.",
      inputSchema: {
        themeId: safeIdSchema,
      },
      visibility: ["model", "app"],
    },
    async ({ themeId }) => {
      const recipe = deps.store.getTheme(themeId);
      if (!recipe) {
        return errorResult(`Theme "${themeId}" not found.`);
      }

      const contrast = evaluateThemeContrast(recipe);
      const readability = checkReadabilityGuard(recipe);

      return okResult(
        `Theme "${recipe.name}" (${recipe.id}, ${recipe.mode}): WCAG ${contrast.pass ? "PASS" : `WARN (${contrast.warnings.length})`}.`,
        {
          ok: true,
          recipe,
          contrast,
          readability,
          publishedStatic: Boolean(recipe.publishedStatic),
        },
      );
    },
  );

  registerTool(
    "save_theme",
    {
      title: "Save Theme",
      description:
        "Create or update a theme using either a full recipe or baseThemeId + partial patch. Validates SVG safety and computes WCAG AA contrast (with optional autoFixContrast).",
      inputSchema: {
        recipe: themeRecipeSchema.optional(),
        baseThemeId: safeIdSchema.optional(),
        patch: themePatchSchema.optional(),
        autoFixContrast: z.boolean().optional(),
        allowCenterChatLayers: z.boolean().optional(),
      },
      visibility: ["model", "app"],
    },
    async ({
      recipe: fullRecipe,
      baseThemeId,
      patch,
      autoFixContrast,
      allowCenterChatLayers,
    }) => {
      let candidate: ThemeRecipe;

      if (fullRecipe) {
        candidate = structuredClone(fullRecipe);
        if (patch) {
          candidate = applyThemePatch(candidate, patch);
        } else {
          candidate.updatedAt = new Date().toISOString();
          candidate.revision = Math.max(1, candidate.revision);
        }
      } else if (baseThemeId) {
        const base = deps.store.getTheme(baseThemeId);
        if (!base) {
          return errorResult(`Base theme "${baseThemeId}" not found.`);
        }
        candidate = applyThemePatch(base, patch ?? {});
      } else {
        return errorResult(
          "Provide either a full `recipe` or `baseThemeId` with `patch`.",
        );
      }

      if (allowCenterChatLayers !== undefined) {
        candidate.surfaces.chat.allowCenterChatLayers = allowCenterChatLayers;
      }

      const schemaCheck = themeRecipeSchema.safeParse(candidate);
      if (!schemaCheck.success) {
        const errors = schemaCheck.error.issues.map(
          (i) => `${i.path.join(".") || "recipe"}: ${i.message}`,
        );
        return errorResult(`Invalid theme recipe: ${errors[0]}`, { errors });
      }
      candidate = schemaCheck.data;

      const svgErrors = validateRecipeSvgs(candidate);
      if (svgErrors.length > 0) {
        return errorResult(`Unsafe or invalid SVG in theme: ${svgErrors[0]}`, {
          errors: svgErrors,
        });
      }

      let autoFixAdjustments: string[] = [];
      if (autoFixContrast) {
        const fixed = autoFixThemeContrast(candidate);
        candidate = fixed.recipe;
        autoFixAdjustments = fixed.adjustments;
      }

      const saved = deps.store.saveTheme(candidate);
      const contrast = evaluateThemeContrast(saved);
      const readability = checkReadabilityGuard(saved);
      const warnings = [...contrast.warnings, ...readability.warnings];

      // Refresh materialized static preset or active live slot if affected.
      const liveSnap = deps.watcher.getSnapshot();
      if (
        saved.publishedStatic ||
        liveSnap.slots[saved.mode].presetId === saved.id
      ) {
        deps.materializer.reconcileAll();
        await deps.watcher.reconcileNow({ forceSwap: true });
      }

      const warnNote =
        warnings.length > 0
          ? ` (${warnings.length} warning${warnings.length === 1 ? "" : "s"})`
          : " (WCAG AA pass)";

      return okResult(`Saved theme "${saved.name}" (${saved.id})${warnNote}.`, {
        ok: true,
        recipe: saved,
        contrast,
        readability,
        autoFixAdjustments,
        warnings,
      });
    },
  );

  registerTool(
    "delete_theme",
    {
      title: "Delete Theme",
      description:
        "Delete a custom theme or reset a customized built-in preset back to its built-in default.",
      inputSchema: {
        themeId: safeIdSchema,
      },
      visibility: ["model", "app"],
    },
    async ({ themeId }) => {
      const result = deps.store.deleteTheme(themeId);
      deps.materializer.reconcileAll();
      await deps.watcher.reconcileNow({ forceSwap: true });

      const message = result.deleted
        ? `Deleted custom theme "${themeId}".`
        : result.resetBuiltIn
          ? `Reset built-in theme "${themeId}" to defaults.`
          : `Theme "${themeId}" was not a custom theme or had no overrides.`;

      return okResult(message, {
        ok: true,
        themeId,
        deleted: result.deleted,
        resetBuiltIn: result.resetBuiltIn,
        message,
      });
    },
  );

  registerTool(
    "apply_theme",
    {
      title: "Apply Theme",
      description:
        "Load a theme into its mode's live slot (wallpapers update immediately; returns seedsChanged and Apply guidance when base palette changed). Optionally publishes a static Appearance preset.",
      inputSchema: {
        themeId: safeIdSchema,
        publishStatic: z.boolean().optional(),
        setGlobalPin: z.boolean().optional(),
      },
      visibility: ["model", "app"],
    },
    async ({ themeId, publishStatic, setGlobalPin }) => {
      const recipe = deps.store.getTheme(themeId);
      if (!recipe) {
        return errorResult(`Theme "${themeId}" not found.`);
      }

      let publishedStatic = Boolean(recipe.publishedStatic);
      let capped = false;
      if (publishStatic !== undefined) {
        const pubRes = deps.store.setPublishedStatic(themeId, publishStatic);
        publishedStatic = pubRes.isPublished;
        capped = pubRes.capped;
      }

      const liveSnap = deps.watcher.getSnapshot();

      if (setGlobalPin !== false) {
        let updatedPins = setPin(deps.store.loadPins(), "global", "global", {
          [recipe.mode]: recipe.id,
        });
        // If the active chat/session/project has a narrower pin overriding global for this mode,
        // update that pin too so clicking Apply never immediately reverts to the old pinned theme.
        const activeCtx = liveSnap.activeContext;
        if (activeCtx) {
          const lib = deps.store.loadLibrary();
          const availableIds = new Set(lib.themeMap.keys());
          const resolved = resolvePinnedPreset(
            updatedPins,
            {
              conversationId: activeCtx.conversationId,
              sessionRootId: activeCtx.sessionRootId,
              workspacePath: activeCtx.workspacePath,
            },
            recipe.mode,
            availableIds,
          );
          if (resolved.matchedScope !== "global" && resolved.matchedKey) {
            updatedPins = setPin(
              updatedPins,
              resolved.matchedScope,
              resolved.matchedKey,
              { [recipe.mode]: recipe.id },
            );
          }
        }
        deps.store.savePins(updatedPins);
      }

      const slotRes = deps.materializer.updateLiveSlot(recipe.mode, {
        recipe,
        baseStatus: liveSnap.activeStatus,
        pulse: liveSnap.activePulse,
        forceSwap: true,
      });

      if (publishStatic !== undefined) {
        deps.materializer.reconcileAll();
      }

      const hostMode = deps.store.loadSettings().activeHostMode;
      const modeMismatch = hostMode !== null && hostMode !== recipe.mode;

      await deps.watcher.reconcileNow({
        activeHostMode: hostMode ?? recipe.mode,
        forceSwap: false,
      });

      const hostPresetHint =
        'Ensure Antigravity Appearance Preset is set to "AGY Theme Studio" once (Settings > Appearance > Preset > AGY Theme Studio, or click Apply on the plugin card) so live wallpaper and reaction updates appear.';

      const applyHint = modeMismatch
        ? `Loaded "${recipe.name}" into the ${recipe.mode} live slot, but Antigravity is currently in ${hostMode} mode. Switch Appearance mode to ${recipe.mode} (and apply "AGY Theme Studio" in ${recipe.mode} mode) to see it.`
        : slotRes.seedsChanged
          ? `Wallpapers and backdrop updated live for ${recipe.mode} mode. To also apply updated sidebar/card/accent UI colors and syntax tokens, click Apply on "AGY Theme Studio" in Settings > Appearance > Preset.`
          : null;

      if (!slotRes.ok) {
        return errorResult(
          slotRes.error ?? `Failed to apply theme "${themeId}".`,
          {
            themeId,
            liveApplied: false,
            mode: recipe.mode,
            activeHostMode: hostMode,
            modeMismatch,
            seedsChanged: false,
            publishedStatic,
            applyHint,
            hostPresetHint,
            readOnly: Boolean(slotRes.readOnly),
          },
        );
      }

      const summaryParts = [
        `Applied "${recipe.name}" (${recipe.id}) to live-${recipe.mode} slot ${slotRes.slot}.`,
      ];
      if (applyHint) summaryParts.push(applyHint);
      else summaryParts.push(hostPresetHint);
      if (publishStatic === true) {
        summaryParts.push(
          capped
            ? "Could not publish static preset: 30 static preset cap reached."
            : "Published as static Appearance preset.",
        );
      }

      return okResult(summaryParts.join(" "), {
        ok: true,
        themeId: recipe.id,
        liveApplied: slotRes.updated,
        mode: recipe.mode,
        activeHostMode: hostMode,
        modeMismatch,
        slot: slotRes.slot,
        seedsChanged: slotRes.seedsChanged,
        publishedStatic,
        capped,
        applyHint,
        hostPresetHint,
      });
    },
  );

  registerTool(
    "pin_theme",
    {
      title: "Pin Theme",
      description:
        "Pin a preset or { dark?, light? } pair to global, project, session, or chat scope (omitting targetId auto-resolves the active context).",
      inputSchema: {
        scope: z.enum(["global", "project", "session", "chat"]),
        targetId: z.string().optional(),
        presetId: safeIdSchema.optional(),
        pair: modePairPinSchema.optional(),
      },
      visibility: ["model", "app"],
    },
    async ({ scope, targetId, presetId, pair }) => {
      const targetRes = await resolveScopeTarget(deps, scope, targetId);
      if (!targetRes.ok) {
        return errorResult(targetRes.error);
      }

      const library = deps.store.loadLibrary();
      const modePatch: ModePairPin = {};

      if (pair) {
        if (pair.dark) {
          if (!library.themeMap.has(pair.dark)) {
            return errorResult(`Dark preset "${pair.dark}" not found.`);
          }
          modePatch.dark = pair.dark;
        }
        if (pair.light) {
          if (!library.themeMap.has(pair.light)) {
            return errorResult(`Light preset "${pair.light}" not found.`);
          }
          modePatch.light = pair.light;
        }
      }

      if (presetId) {
        const preset = library.themeMap.get(presetId);
        if (!preset) {
          return errorResult(`Preset "${presetId}" not found.`);
        }
        modePatch[preset.mode] = preset.id;
      }

      if (!modePatch.dark && !modePatch.light) {
        return errorResult(
          "Provide `presetId` or `pair` ({ dark?, light? }) to pin.",
        );
      }

      let updatedPins: PinsStore;
      try {
        updatedPins = setPin(
          deps.store.loadPins(),
          scope,
          targetRes.targetId,
          modePatch,
        );
      } catch (err) {
        return errorResult((err as Error).message);
      }

      deps.store.savePins(updatedPins);
      const liveState = await deps.watcher.reconcileNow({ forceSwap: true });

      return okResult(
        `Pinned ${JSON.stringify(modePatch)} for ${scope} (${targetRes.targetId}).`,
        {
          ok: true,
          scope,
          targetId: targetRes.targetId,
          pin: modePatch,
          pins: updatedPins,
          liveState,
        },
      );
    },
  );

  registerTool(
    "unpin_theme",
    {
      title: "Unpin Theme",
      description:
        "Remove a theme pin (or a single dark/light mode entry) for global, project, session, or chat scope.",
      inputSchema: {
        scope: z.enum(["global", "project", "session", "chat"]),
        targetId: z.string().optional(),
        mode: themeModeSchema.optional(),
      },
      visibility: ["model", "app"],
    },
    async ({ scope, targetId, mode }) => {
      const targetRes = await resolveScopeTarget(deps, scope, targetId);
      if (!targetRes.ok) {
        return errorResult(targetRes.error);
      }

      const updatedPins = removePin(
        deps.store.loadPins(),
        scope,
        targetRes.targetId,
        mode,
      );
      deps.store.savePins(updatedPins);
      const liveState = await deps.watcher.reconcileNow({ forceSwap: true });

      return okResult(
        `Unpinned ${mode ?? "both modes"} for ${scope} (${targetRes.targetId}).`,
        {
          ok: true,
          scope,
          targetId: targetRes.targetId,
          mode: mode ?? null,
          pins: updatedPins,
          liveState,
        },
      );
    },
  );

  registerTool(
    "trigger_effect",
    {
      title: "Trigger Visual Effect",
      description:
        "Fire a one-shot 60 FPS visual pulse on the live wallpaper slots (e.g. waterRippleUp, prismRefraction, emberRise, auroraCurtain, sonarPing, petalDrift, done, celebrate, warning, error, focus, working, custom).",
      inputSchema: {
        effect: z.enum(EFFECT_PRESET_NAMES),
        color: alphaHexSchema.optional(),
        animation: animationKindSchema.optional(),
        placement: effectPlacementSchema.optional(),
        durationMs: z.number().int().min(100).max(60000).optional(),
        autoReturnMs: z.number().int().min(0).max(600000).optional(),
        intensity: z.number().min(0.1).max(1).optional(),
        customSvgFragment: z.string().max(128 * 1024).optional(),
      },
      visibility: ["model", "app"],
    },
    async ({
      effect,
      color,
      animation,
      placement,
      durationMs,
      autoReturnMs,
      intensity,
      customSvgFragment,
    }) => {
      if (customSvgFragment !== undefined) {
        const check = validateSvgFragment(customSvgFragment);
        if (!check.ok) {
          return errorResult(
            `Invalid customSvgFragment: ${check.errors.join("; ")}`,
            { errors: check.errors },
          );
        }
      }

      const preset = EFFECT_PRESETS[effect];
      const resolvedAnim: AnimationKind =
        animation ??
        (customSvgFragment ? "customSvgEffect" : preset.animation);
      const resolvedDuration = durationMs ?? preset.durationMs;
      const ttl =
        autoReturnMs !== undefined && autoReturnMs > 0
          ? autoReturnMs
          : resolvedDuration;
      const nowMs = Date.now();

      const pulse: EffectPulse = {
        nonce: `effect-${effect}-${nowMs}-${randomBytes(4).toString("hex")}`,
        trigger: preset.trigger,
        ...(color ? { color } : {}),
        animation: resolvedAnim,
        ...(placement ? { placement } : {}),
        intensity: intensity ?? preset.intensity,
        durationMs: resolvedDuration,
        createdAt: nowMs,
        expiresAt: nowMs + ttl,
        ...(customSvgFragment ? { customSvgFragment } : {}),
      };

      const liveState = await deps.watcher.reconcileNow({
        triggerPulse: pulse,
        forceSwap: true,
        ignorePaused: true,
      });

      return okResult(
        `Triggered "${effect}" (${resolvedAnim}, ${resolvedDuration}ms) on live slots.`,
        {
          ok: true,
          effect,
          pulse,
          liveState,
        },
      );
    },
  );

  registerTool(
    "export_theme",
    {
      title: "Export Theme",
      description:
        "Export a theme as a portable JSON bundle (inline if <= 700 KiB and assets <= 512 KiB; otherwise writes a .agy-theme-studio.json bundle to disk).",
      inputSchema: {
        themeId: safeIdSchema,
        outputPath: z.string().optional(),
        excludeLargeAssets: z.boolean().optional(),
      },
      visibility: ["model", "app"],
    },
    async ({ themeId, outputPath, excludeLargeAssets }) => {
      const res = exportThemeBundle(deps.store, themeId, {
        outputPath,
        excludeLargeAssets,
      });
      if (!res.ok) {
        return errorResult(res.error ?? `Failed to export "${themeId}".`, {
          warnings: res.warnings,
        });
      }

      const summary = res.inline
        ? `Exported "${themeId}" inline (${res.byteLength} bytes).`
        : `Exported "${themeId}" to ${res.filePath} (${res.byteLength} bytes).`;

      return okResult(summary, {
        ok: true,
        inline: res.inline,
        ...(res.json !== undefined ? { json: res.json } : {}),
        ...(res.filePath !== undefined ? { filePath: res.filePath } : {}),
        byteLength: res.byteLength,
        omittedLargeAssets: res.omittedLargeAssets,
        warnings: res.warnings,
      });
    },
  );

  registerTool(
    "import_theme",
    {
      title: "Import Theme",
      description:
        "Import and sanitize a portable AGY Theme Studio JSON bundle (inline JSON or local file path), validating SVG/raster safety and WCAG contrast.",
      inputSchema: {
        json: z.string().optional(),
        filePath: z.string().optional(),
        overwriteId: safeIdSchema.optional(),
      },
      visibility: ["model", "app"],
    },
    async ({ json, filePath, overwriteId }) => {
      const res = importThemeBundle(deps.store, {
        json,
        filePath,
        overwriteId,
      });
      if (!res.ok || !res.recipe) {
        return errorResult(
          `Theme import failed: ${res.errors[0] ?? "unknown error"}`,
          { errors: res.errors, warnings: res.warnings },
        );
      }

      return okResult(
        `Imported theme "${res.recipe.name}" (${res.recipe.id}).`,
        {
          ok: true,
          recipe: res.recipe,
          contrast: res.contrast,
          readability: res.readability,
          warnings: res.warnings,
        },
      );
    },
  );

  registerTool(
    "import_local_plugins",
    {
      title: "Import Local Theme Plugins",
      description:
        "Discover installed sibling Antigravity theme plugins and import their validated themes and assets into AGY Theme Studio.",
      inputSchema: {
        pluginsRoot: z.string().optional(),
      },
      visibility: ["model", "app"],
    },
    async ({ pluginsRoot }) => {
      const resolvedRoot = pluginsRoot
        ? path.resolve(pluginsRoot)
        : path.resolve(deps.pluginRoot, "..");
      const imported = importInstalledPluginThemes(resolvedRoot, deps.store);

      return okResult(
        `Imported ${imported.length} theme(s) from local plugins in ${resolvedRoot}.`,
        {
          ok: true,
          pluginsRoot: resolvedRoot,
          importedCount: imported.length,
          imported,
        },
      );
    },
  );

  registerTool(
    "list_widgets",
    {
      title: "List Live Widgets",
      description:
        "List configured external data sources (with header values redacted), adaptive live widgets, global enabled state, and current metric snapshots.",
      inputSchema: {
        includeSnapshots: z.boolean().optional(),
      },
      visibility: ["model", "app"],
    },
    async ({ includeSnapshots }) => {
      const redacted = dataManager.getStoreRedacted();
      const snapshots =
        includeSnapshots === false ? {} : dataManager.getSnapshots();
      const fingerprint = dataManager.getWidgetsFingerprint();

      return okResult(
        `Widgets (${redacted.enabled ? "enabled" : "disabled"}): ${redacted.widgets.length} widget(s), ${redacted.dataSources.length} data source(s).`,
        {
          ok: true,
          enabled: redacted.enabled,
          dataSources: redacted.dataSources,
          widgets: redacted.widgets,
          snapshots,
          fingerprint,
        },
      );
    },
  );

  registerTool(
    "manage_data_source",
    {
      title: "Manage Data Source",
      description:
        "Create, update, delete, test, or manually refresh an external data source (httpJson, jsonFile, or push) for live widgets. Header values are redacted in all responses.",
      inputSchema: {
        action: z.enum(["upsert", "delete", "test", "refresh"]),
        source: externalDataSourceConfigSchema.optional(),
        sourceId: safeIdSchema.optional(),
      },
      visibility: ["model", "app"],
    },
    async ({ action, source, sourceId }) => {
      if (action === "upsert") {
        if (!source) {
          return errorResult(
            'Action "upsert" requires a `source` configuration object.',
          );
        }
        const savedStore = deps.store.upsertDataSource(source);
        dataManager.syncWithStore();
        let snapshot: WidgetRuntimeDatum | null = null;
        if (source.enabled && source.kind !== "push") {
          snapshot = await dataManager.refreshSource(source.id);
        }
        await deps.watcher.reconcileNow({ source: "widgets" });
        const redacted = redactWidgetsStore(savedStore);
        const redactedSource = redacted.dataSources.find(
          (s) => s.id === source.id,
        );

        return okResult(
          `Saved data source "${source.name}" (${source.id}, ${source.kind}).`,
          {
            ok: true,
            action,
            source: redactedSource,
            dataSources: redacted.dataSources,
            snapshot,
            fingerprint: dataManager.getWidgetsFingerprint(),
          },
        );
      }

      if (action === "delete") {
        const targetId = sourceId ?? source?.id;
        if (!targetId) {
          return errorResult('Action "delete" requires `sourceId`.');
        }
        const { store: updated, deleted } =
          deps.store.deleteDataSource(targetId);
        dataManager.syncWithStore();
        await deps.watcher.reconcileNow({ source: "widgets", forceSwap: deleted });
        const redacted = redactWidgetsStore(updated);

        return okResult(
          deleted
            ? `Deleted data source "${targetId}".`
            : `Data source "${targetId}" was not found.`,
          {
            ok: true,
            action,
            sourceId: targetId,
            deleted,
            dataSources: redacted.dataSources,
          },
        );
      }

      if (action === "test") {
        const storedSources = deps.store.loadWidgets().dataSources;
        let candidate = source;
        if (candidate) {
          const existing = storedSources.find((s) => s.id === candidate!.id);
          candidate = mergeRedactedDataSourceHeaders(candidate, existing);
        } else if (sourceId) {
          candidate = storedSources.find((s) => s.id === sourceId);
        }
        if (!candidate) {
          return errorResult(
            'Action "test" requires either `source` or an existing `sourceId`.',
          );
        }
        const result = await dataManager.testSource(candidate);
        if (!result.ok) {
          return errorResult(
            `Data source test failed for "${candidate.id}": ${result.error ?? "unknown error"}`,
            {
              action,
              sourceId: candidate.id,
              status: result.status,
              values: result.values,
              durationMs: result.durationMs,
            },
          );
        }
        return okResult(
          `Data source "${candidate.id}" test succeeded (${Object.keys(result.values).length} metric(s), ${result.durationMs}ms).`,
          {
            ok: true,
            action,
            sourceId: candidate.id,
            status: result.status,
            values: result.values,
            durationMs: result.durationMs,
            ...(result.byteLength !== undefined
              ? { byteLength: result.byteLength }
              : {}),
          },
        );
      }

      // action === "refresh"
      if (sourceId) {
        const snap = await dataManager.refreshSource(sourceId);
        if (!snap) {
          return errorResult(`Data source "${sourceId}" not found.`);
        }
        await deps.watcher.reconcileNow({ source: "widgets" });
        return okResult(
          `Refreshed data source "${sourceId}" (status: ${snap.status}).`,
          {
            ok: true,
            action,
            sourceId,
            snapshot: snap,
            fingerprint: dataManager.getWidgetsFingerprint(),
          },
        );
      }

      const snapshots = await dataManager.refreshAll();
      await deps.watcher.reconcileNow({ source: "widgets" });
      return okResult(
        `Refreshed ${Object.keys(snapshots).length} data source(s).`,
        {
          ok: true,
          action,
          snapshots,
          fingerprint: dataManager.getWidgetsFingerprint(),
        },
      );
    },
  );

  registerTool(
    "manage_widget",
    {
      title: "Manage Live Widget",
      description:
        "Create, update, or delete an adaptive live widget, or toggle the global widgets enabled switch.",
      inputSchema: {
        action: z.enum(["upsert", "delete", "set_global"]),
        widget: widgetConfigSchema.optional(),
        widgetId: safeIdSchema.optional(),
        enabled: z.boolean().optional(),
      },
      visibility: ["model", "app"],
    },
    async ({ action, widget, widgetId, enabled }) => {
      if (action === "upsert") {
        if (!widget) {
          return errorResult('Action "upsert" requires a `widget` object.');
        }
        const saved = deps.store.upsertWidget(widget);
        dataManager.syncWithStore();
        await deps.watcher.reconcileNow({ source: "widgets", forceSwap: true });
        return okResult(
          `Saved widget "${widget.name}" (${widget.id}, ${widget.style} @ ${widget.placement}).`,
          {
            ok: true,
            action,
            widget: saved.widgets.find((w) => w.id === widget.id),
            widgets: saved.widgets,
            enabled: saved.enabled,
            fingerprint: dataManager.getWidgetsFingerprint(),
          },
        );
      }

      if (action === "delete") {
        const targetId = widgetId ?? widget?.id;
        if (!targetId) {
          return errorResult('Action "delete" requires `widgetId`.');
        }
        const { store: updated, deleted } = deps.store.deleteWidget(targetId);
        dataManager.syncWithStore();
        await deps.watcher.reconcileNow({ source: "widgets", forceSwap: deleted });
        return okResult(
          deleted
            ? `Deleted widget "${targetId}".`
            : `Widget "${targetId}" was not found.`,
          {
            ok: true,
            action,
            widgetId: targetId,
            deleted,
            widgets: updated.widgets,
            enabled: updated.enabled,
            fingerprint: dataManager.getWidgetsFingerprint(),
          },
        );
      }

      // action === "set_global"
      if (typeof enabled !== "boolean") {
        return errorResult('Action "set_global" requires boolean `enabled`.');
      }
      const current = deps.store.loadWidgets();
      current.enabled = enabled;
      const saved = deps.store.saveWidgets(current);
      dataManager.syncWithStore();
      await deps.watcher.reconcileNow({ source: "widgets", forceSwap: true });
      return okResult(
        `Live widgets globally ${saved.enabled ? "enabled" : "disabled"}.`,
        {
          ok: true,
          action,
          enabled: saved.enabled,
          widgets: saved.widgets,
          fingerprint: dataManager.getWidgetsFingerprint(),
        },
      );
    },
  );

  registerTool(
    "push_widget_data",
    {
      title: "Push Widget Data",
      description:
        "Push live metric values into a data source (maintaining a rolling 12-point numeric history) and update active live widgets.",
      inputSchema: {
        sourceId: safeIdSchema,
        values: z.record(z.string().min(1).max(64), metricPrimitiveValueSchema),
      },
      visibility: ["model", "app"],
    },
    async ({ sourceId, values }) => {
      for (const key of Object.keys(values)) {
        if (!isSafeMetricKey(key)) {
          return errorResult(
            `Invalid or unsafe metric key "${key}": prototype keys and special characters are forbidden.`,
          );
        }
      }

      const { record } = deps.store.pushWidgetData(sourceId, values);
      const fingerprint = dataManager.syncWithStore();
      await deps.watcher.reconcileNow({ source: "widgets" });

      return okResult(
        `Pushed ${Object.keys(values).length} metric(s) to "${sourceId}".`,
        {
          ok: true,
          sourceId,
          updatedAt: record.updatedAt,
          values: record.values,
          history: record.history ?? {},
          fingerprint,
        },
      );
    },
  );

  /* ------------------------------------------------------------------------ */
  /* App-only tools (visibility: ["app"])                                     */
  /* ------------------------------------------------------------------------ */

  registerTool(
    "app_get_state",
    {
      title: "Get Studio State",
      description:
        "Return the lightweight AGY Theme Studio UI state snapshot including revision, themes, pins, settings, redacted widgets, live widget snapshots, active context, recent conversations, live slot state, and diagnostics.",
      inputSchema: {},
      visibility: ["app"],
    },
    async () => {
      const state = await buildStudioStateSnapshot(deps, dataManager);
      return okResult(`AGY Theme Studio state rev ${state.revision}.`, {
        ...state,
      });
    },
  );

  registerTool(
    "app_update_settings",
    {
      title: "Update Studio Settings",
      description:
        "Persist AGY Theme Studio settings (watcherEnabled, paused, language, activeHostMode, timers, passive transcript triggers) and synchronize the live watcher.",
      inputSchema: {
        watcherEnabled: z.boolean().optional(),
        paused: z.boolean().optional(),
        language: z.enum(["en", "ru"]).optional(),
        activeHostMode: themeModeSchema.nullable().optional(),
        cooldownMs: z.number().int().min(0).max(60000).optional(),
        minSwapGapMs: z.number().int().min(0).max(30000).optional(),
        doneAutoReturnMs: z.number().int().min(0).max(600000).optional(),
        workingTimeoutMs: z.number().int().min(10000).max(3600000).optional(),
        passiveTranscriptTriggers: z.boolean().optional(),
        includeChildSessions: z.boolean().optional(),
        longRunMilestonesMs: z.array(z.number().int().positive()).optional(),
        contextHighThreshold: z.number().min(0.1).max(0.99).optional(),
        reactionScope: reactionScopeSchema.optional(),
        lockedSessionId: safeIdSchema.nullable().optional(),
        crossSessionSignals: crossSessionSignalsConfigSchema.partial().optional(),
        chatStageMode: chatStageModeSchema.optional(),
        chatBackdropOpacity: z.number().min(0.35).max(1).optional(),
        chatScrimOpacity: z.number().min(0).max(0.9).optional(),
        chatScrimWidthPct: z.number().int().min(40).max(100).optional(),
        chatScrimFeatherPct: z.number().int().min(2).max(30).optional(),
        chatEffectBoost: z.number().min(1).max(2.2).optional(),
      },
      visibility: ["app"],
    },
    async (args) => {
      const patch: Omit<Partial<SettingsStore>, "crossSessionSignals"> & {
        crossSessionSignals?: Partial<CrossSessionSignalsConfig>;
      } = {};
      if (args.watcherEnabled !== undefined) {
        patch.watcherEnabled = args.watcherEnabled;
      }
      if (args.paused !== undefined) patch.paused = args.paused;
      if (args.language !== undefined) patch.language = args.language;
      if (args.activeHostMode !== undefined) {
        patch.activeHostMode = args.activeHostMode;
      }
      if (args.cooldownMs !== undefined) patch.cooldownMs = args.cooldownMs;
      if (args.minSwapGapMs !== undefined) {
        patch.minSwapGapMs = args.minSwapGapMs;
      }
      if (args.doneAutoReturnMs !== undefined) {
        patch.doneAutoReturnMs = args.doneAutoReturnMs;
      }
      if (args.workingTimeoutMs !== undefined) {
        patch.workingTimeoutMs = args.workingTimeoutMs;
      }
      if (args.passiveTranscriptTriggers !== undefined) {
        patch.passiveTranscriptTriggers = args.passiveTranscriptTriggers;
      }
      if (args.includeChildSessions !== undefined) {
        patch.includeChildSessions = args.includeChildSessions;
      }
      if (args.longRunMilestonesMs !== undefined) {
        patch.longRunMilestonesMs = args.longRunMilestonesMs;
      }
      if (args.contextHighThreshold !== undefined) {
        patch.contextHighThreshold = args.contextHighThreshold;
      }
      if (args.reactionScope !== undefined) {
        patch.reactionScope = args.reactionScope;
      }
      if (args.lockedSessionId !== undefined) {
        patch.lockedSessionId = args.lockedSessionId;
      }
      if (args.crossSessionSignals !== undefined) {
        patch.crossSessionSignals = args.crossSessionSignals;
      }
      if (args.chatStageMode !== undefined) {
        patch.chatStageMode = args.chatStageMode;
      }
      if (args.chatBackdropOpacity !== undefined) {
        patch.chatBackdropOpacity = args.chatBackdropOpacity;
      }
      if (args.chatScrimOpacity !== undefined) {
        patch.chatScrimOpacity = args.chatScrimOpacity;
      }
      if (args.chatScrimWidthPct !== undefined) {
        patch.chatScrimWidthPct = args.chatScrimWidthPct;
      }
      if (args.chatScrimFeatherPct !== undefined) {
        patch.chatScrimFeatherPct = args.chatScrimFeatherPct;
      }
      if (args.chatEffectBoost !== undefined) {
        patch.chatEffectBoost = args.chatEffectBoost;
      }

      const settings = deps.store.updateSettings(patch);
      deps.watcher.syncSettings();

      const chatStageChanged =
        patch.chatStageMode !== undefined ||
        patch.chatBackdropOpacity !== undefined ||
        patch.chatScrimOpacity !== undefined ||
        patch.chatScrimWidthPct !== undefined ||
        patch.chatScrimFeatherPct !== undefined ||
        patch.chatEffectBoost !== undefined;

      if (
        chatStageChanged ||
        patch.paused === false ||
        patch.activeHostMode !== undefined ||
        patch.reactionScope !== undefined ||
        patch.lockedSessionId !== undefined ||
        patch.includeChildSessions !== undefined ||
        patch.crossSessionSignals !== undefined
      ) {
        await deps.watcher.reconcileNow({
          activeHostMode: settings.activeHostMode,
          forceSwap: chatStageChanged,
        });
      }

      const state = await buildStudioStateSnapshot(deps, dataManager);
      return okResult("Updated AGY Theme Studio settings.", {
        ok: true,
        settings,
        state,
      });
    },
  );

  registerTool(
    "app_preview_svg",
    {
      title: "Preview Surface SVG",
      description:
        "Compile an unsaved theme recipe surface to SVG in memory for instant Studio preview without touching disk.",
      inputSchema: {
        recipe: themeRecipeSchema,
        surface: surfaceKeySchema,
        baseStatus: baseStatusSchema.optional(),
        pulse: effectPulseSchema.nullable().optional(),
      },
      visibility: ["app"],
    },
    async ({ recipe, surface, baseStatus, pulse }) => {
      try {
        const compiled = compileSurfaceSvg(recipe, surface, {
          baseStatus: baseStatus ?? "idle",
          pulse: pulse ?? null,
        });
        return okResult(
          `Compiled ${surface} preview (${compiled.byteLength} bytes).`,
          {
            ok: true,
            surface,
            svg: compiled.svg,
            byteLength: compiled.byteLength,
          },
        );
      } catch (err) {
        return errorResult(
          `Failed to compile ${surface} preview: ${(err as Error).message}`,
        );
      }
    },
  );

  registerTool(
    "app_check_contrast",
    {
      title: "Check Theme Contrast",
      description:
        "Evaluate WCAG AA contrast pairs (including chat glow peak) and chat readability guard for a draft theme recipe, with optional auto-fix.",
      inputSchema: {
        recipe: themeRecipeSchema,
        autoFix: z.boolean().optional(),
      },
      visibility: ["app"],
    },
    async ({ recipe, autoFix }) => {
      const contrast = evaluateThemeContrast(recipe);
      const readability = checkReadabilityGuard(recipe);

      if (autoFix) {
        const fixed = autoFixThemeContrast(recipe);
        const fixedContrast = evaluateThemeContrast(fixed.recipe);
        const fixedReadability = checkReadabilityGuard(fixed.recipe);
        return okResult(
          `Auto-fixed contrast (${fixed.adjustments.length} adjustment(s)): ${fixedContrast.pass ? "PASS" : "WARN"}.`,
          {
            ok: true,
            contrast: fixedContrast,
            readability: fixedReadability,
            originalContrast: contrast,
            fixedRecipe: fixed.recipe,
            adjustments: fixed.adjustments,
          },
        );
      }

      return okResult(
        `WCAG contrast: ${contrast.pass ? "PASS" : `FAIL (${contrast.warnings.length} issue(s))`}.`,
        {
          ok: true,
          contrast,
          readability,
        },
      );
    },
  );

  registerTool(
    "app_upload_asset",
    {
      title: "Upload Custom Wallpaper Asset",
      description:
        "Validate and store an uploaded base64 SVG/PNG/WebP/JPG custom wallpaper asset in PLUGIN_DATA/custom-assets.",
      inputSchema: {
        themeId: safeIdSchema,
        surface: surfaceKeySchema,
        filename: z.string().min(1).max(255),
        dataBase64: z.string().min(1),
      },
      visibility: ["app"],
    },
    async ({ themeId, surface, filename, dataBase64 }) => {
      const extRaw = path.extname(filename).replace(/^\./, "").toLowerCase();
      const normExt = extRaw === "jpeg" ? "jpg" : extRaw;

      if (
        normExt !== "svg" &&
        normExt !== "png" &&
        normExt !== "webp" &&
        normExt !== "jpg"
      ) {
        return errorResult(
          `Unsupported asset extension ".${extRaw}". Allowed: svg, png, webp, jpg.`,
        );
      }

      const maxBytes = normExt === "svg" ? 512 * 1024 : MAX_RASTER_BYTES;
      const compactBase64 = dataBase64.replace(/\s+/g, "");
      const maxBase64Len = Math.ceil((maxBytes * 4) / 3) + 64;
      if (compactBase64.length > maxBase64Len) {
        return errorResult(
          `Uploaded asset exceeds maximum size limit (${maxBytes} bytes).`,
        );
      }

      const bytes = Buffer.from(compactBase64, "base64");
      if (bytes.byteLength === 0) {
        return errorResult("Uploaded asset decoded to 0 bytes.");
      }

      let mime: CustomAssetRef["mime"];
      if (normExt === "svg") {
        const check = validateSvgXml(bytes.toString("utf8"));
        if (!check.ok) {
          return errorResult(`Unsafe SVG asset: ${check.errors.join("; ")}`, {
            errors: check.errors,
          });
        }
        mime = mimeForAssetExt("svg");
      } else {
        const check = validateRasterAsset(bytes, normExt);
        if (!check.ok || !check.mime) {
          return errorResult(
            `Invalid raster asset: ${check.errors.join("; ")}`,
            { errors: check.errors },
          );
        }
        mime = check.mime;
      }

      const assetId = deps.store.saveCustomAsset(
        themeId,
        surface as SurfaceKey,
        normExt,
        bytes,
      );

      const asset: CustomAssetRef = {
        assetId,
        mime,
        ext: normExt,
        byteLength: bytes.byteLength,
        originalName: path.basename(filename),
      };

      return okResult(
        `Uploaded custom ${normExt.toUpperCase()} asset "${assetId}" (${bytes.byteLength} bytes).`,
        {
          ok: true,
          asset,
        },
      );
    },
  );

  registerTool(
    "get_asset_preview",
    {
      title: "Get Asset Preview Data URL",
      description:
        "Read a bundled wallpaper (or its thumbnail) or uploaded custom asset within strict path confinement (<= 4 MiB) and return a base64 data URL for Studio preview.",
      inputSchema: {
        bundledFile: z.string().min(1).max(260).optional(),
        thumb: z.boolean().optional(),
        customAsset: z
          .union([
            z.string().min(1).max(260),
            z.object({
              assetId: z.string().min(1).max(260),
              ext: z.enum(["svg", "png", "webp", "jpg"]).optional(),
            }),
          ])
          .optional(),
      },
      visibility: ["app"],
    },
    async ({ bundledFile, thumb, customAsset }) => {
      if (!bundledFile && !customAsset) {
        return errorResult("Provide either `bundledFile` or `customAsset`.");
      }

      const mimeFromExt = (ext: string): string | null => {
        switch (ext.toLowerCase().replace(/^\./, "")) {
          case "webp":
            return "image/webp";
          case "png":
            return "image/png";
          case "jpg":
          case "jpeg":
            return "image/jpeg";
          case "svg":
            return "image/svg+xml";
          default:
            return null;
        }
      };

      if (bundledFile) {
        if (!isSafeBundledAssetFile(bundledFile)) {
          return errorResult(
            `Unsafe bundledFile name "${bundledFile}": must be a plain basename ending in .webp, .png, or .jpg without path traversal.`,
          );
        }

        const relTarget = thumb ? `thumbs/${bundledFile}` : bundledFile;
        const roots = [
          path.join(deps.pluginRoot, "assets", "bundled"),
          deps.materializer.bundledSourceDir,
        ];

        let resolvedFile: string | null = null;
        for (const rootDir of roots) {
          const candidate = resolveSafeSubpath(rootDir, relTarget);
          if (candidate && existsSync(candidate)) {
            resolvedFile = candidate;
            break;
          }
        }

        if (!resolvedFile) {
          return errorResult(
            `Bundled asset "${relTarget}" not found in assets/bundled/.`,
          );
        }

        const st = statSync(resolvedFile);
        if (!st.isFile()) {
          return errorResult(
            `Bundled asset "${relTarget}" is not a regular file.`,
          );
        }
        if (st.size === 0 || st.size > MAX_RASTER_BYTES) {
          return errorResult(
            `Bundled asset "${relTarget}" exceeds 4 MiB guard (${st.size} bytes).`,
          );
        }

        const bytes = readFileSync(resolvedFile);
        if (bytes.byteLength === 0 || bytes.byteLength > MAX_RASTER_BYTES) {
          return errorResult(
            `Bundled asset "${relTarget}" exceeds 4 MiB guard (${bytes.byteLength} bytes).`,
          );
        }

        const mime = mimeFromExt(path.extname(bundledFile));
        if (!mime) {
          return errorResult(`Unsupported MIME type for "${bundledFile}".`);
        }

        const dataUrl = `data:${mime};base64,${bytes.toString("base64")}`;
        return okResult(
          `Loaded bundled preview "${relTarget}" (${bytes.byteLength} bytes).`,
          {
            ok: true,
            dataUrl,
            mime,
            byteLength: bytes.byteLength,
          },
        );
      }

      // Custom asset path
      const assetId =
        typeof customAsset === "string" ? customAsset : customAsset!.assetId;
      const extHint =
        typeof customAsset === "string" ? undefined : customAsset!.ext;

      if (!isSafeId(assetId)) {
        return errorResult(
          `Unsafe customAsset identifier "${assetId}": path traversal is forbidden.`,
        );
      }

      const filePath = deps.store.getCustomAssetPath(assetId, extHint);
      if (!filePath || !existsSync(filePath)) {
        return errorResult(`Custom asset "${assetId}" not found.`);
      }

      const st = statSync(filePath);
      if (!st.isFile()) {
        return errorResult(`Custom asset "${assetId}" is not a regular file.`);
      }
      if (st.size === 0 || st.size > MAX_RASTER_BYTES) {
        return errorResult(
          `Custom asset "${assetId}" exceeds 4 MiB guard (${st.size} bytes).`,
        );
      }

      const bytes = readFileSync(filePath);
      if (bytes.byteLength === 0 || bytes.byteLength > MAX_RASTER_BYTES) {
        return errorResult(
          `Custom asset "${assetId}" exceeds 4 MiB guard (${bytes.byteLength} bytes).`,
        );
      }

      const ext = extHint ?? path.extname(filePath).replace(/^\./, "");
      const mime = mimeFromExt(ext);
      if (!mime) {
        return errorResult(`Unsupported custom asset extension "${ext}".`);
      }

      const dataUrl = `data:${mime};base64,${bytes.toString("base64")}`;
      return okResult(
        `Loaded custom asset preview "${assetId}" (${bytes.byteLength} bytes).`,
        {
          ok: true,
          dataUrl,
          mime,
          byteLength: bytes.byteLength,
        },
      );
    },
  );

  registerTool(
    "bake_shader_wallpaper",
    {
      title: "Bake Shader Wallpaper",
      description:
        "Bake a theme surface's live WebGL2 shader configuration into an animated or static WebP wallpaper stored in PLUGIN_DATA custom-assets.",
      inputSchema: {
        themeId: safeIdSchema,
        surface: surfaceKeySchema,
        animated: z.boolean().optional(),
        width: z.number().int().min(128).max(2560).optional(),
        height: z.number().int().min(128).max(1600).optional(),
      },
      visibility: ["app"],
    },
    async ({ themeId, surface, animated, width, height }) => {
      const recipe = deps.store.getTheme(themeId);
      if (!recipe) {
        return errorResult(`Theme "${themeId}" not found.`);
      }

      const surf = recipe.surfaces[surface];
      if (!surf.shader) {
        return errorResult(
          `Surface "${surface}" on theme "${themeId}" has no shader configuration.`,
        );
      }

      const caps = await detectBakeCapabilities(deps.pluginRoot);
      if (!caps.ok) {
        return errorResult(
          caps.reason ??
            "Shader baking unavailable: Chrome headless, ffmpeg (libwebp_anim), and local esbuild are required.",
          { capabilityMissing: true, capabilities: caps },
        );
      }

      const tmpDir = mkdtempSync(path.join(os.tmpdir(), "ts-bake-tool-"));
      const tmpOut = path.join(tmpDir, `${themeId}-${surface}.webp`);

      try {
        const bakeRes = await bakeShaderWallpaper({
          config: surf.shader,
          outPath: tmpOut,
          animated: animated !== false,
          width: width ?? surf.bundledAsset?.width ?? 1280,
          height: height ?? surf.bundledAsset?.height ?? 800,
          projectRoot: deps.pluginRoot,
        });

        if (!bakeRes.ok || !bakeRes.outPath || !existsSync(bakeRes.outPath)) {
          return errorResult(
            bakeRes.error ?? `Failed to bake shader for "${themeId}/${surface}".`,
          );
        }

        const bytes = readFileSync(bakeRes.outPath);
        const check = validateRasterAsset(bytes, "webp");
        if (!check.ok || !check.mime) {
          return errorResult(
            `Baked WebP failed validation: ${check.errors.join("; ")}`,
          );
        }

        const assetId = deps.store.saveCustomAsset(
          themeId,
          surface as SurfaceKey,
          "webp",
          bytes,
        );

        const asset: CustomAssetRef = {
          assetId,
          mime: "image/webp",
          ext: "webp",
          byteLength: bytes.byteLength,
          originalName: `${themeId}-${surface}.webp`,
        };

        const updated: ThemeRecipe = structuredClone(recipe);
        updated.surfaces[surface] = {
          ...updated.surfaces[surface],
          mode: "shader",
          customAsset: asset,
        };
        updated.revision = Math.max(1, updated.revision) + 1;
        updated.updatedAt = new Date().toISOString();

        const saved = deps.store.saveTheme(updated);
        const liveSnap = deps.watcher.getSnapshot();
        if (
          saved.publishedStatic ||
          liveSnap.slots[saved.mode].presetId === saved.id
        ) {
          deps.materializer.reconcileAll();
          await deps.watcher.reconcileNow({ forceSwap: true });
        }

        return okResult(
          `Baked ${animated === false ? "static" : "animated"} WebP shader for "${themeId}/${surface}" (${(bytes.byteLength / 1024).toFixed(1)} KiB).`,
          {
            ok: true,
            themeId,
            surface,
            asset,
            byteLength: bytes.byteLength,
            backend: bakeRes.backend,
            frames: bakeRes.frames,
            fps: bakeRes.fps,
            recipe: saved,
          },
        );
      } finally {
        rmSync(tmpDir, { recursive: true, force: true });
      }
    },
  );

  return registry;
}
