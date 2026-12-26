import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { compileEffectOverlaySvg, compileSurfaceSvg } from "./compiler.ts";
import { renderWidgetsOverlay } from "./widgets.ts";
import {
  buildSnapshotsFromPushedData,
  computeWidgetsFingerprint,
} from "../server/datasources.ts";
import { resolvePinnedPreset } from "../server/pins.ts";
import {
  atomicWriteFile,
  MAX_STATIC_PUBLISHED_PRESETS,
  PluginStore,
} from "../server/store.ts";
import { isSafeId, resolveSafeSubpath } from "../shared/paths.ts";
import {
  antigravityThemeSchema,
  isReservedLabel,
  isSafeBundledAssetFile,
} from "../shared/schema.ts";
import type {
  BaseStatus,
  BundledAssetRef,
  CustomAssetRef,
  EffectPulse,
  SurfaceKey,
  SurfaceRecipe,
  ThemeMode,
  ThemePluginJson,
  ThemeRecipe,
  ThemeWallpaperEntry,
  WidgetRuntimeDatum,
  WidgetsStore,
} from "../shared/types.ts";

export const LIVE_THEME_LABEL = "AGY Theme Studio";
export const MAX_TOTAL_THEME_FILES = 32;
export const MAX_THEME_JSON_BYTES = 64 * 1024;

export interface ReconcileResult {
  ok: boolean;
  readOnly?: boolean;
  error?: string;
  liveDarkUpdated: boolean;
  liveLightUpdated: boolean;
  publishedCount: number;
  removedStaticCount: number;
  warnings: string[];
}

export interface LiveSlotUpdateInput {
  recipe: ThemeRecipe;
  baseStatus: BaseStatus;
  pulse: EffectPulse | null;
  forceSwap?: boolean;
  nowMs?: number;
  widgetsStore?: WidgetsStore;
  widgetSnapshots?: Record<string, WidgetRuntimeDatum>;
  widgetsFingerprint?: string;
}

export interface LiveSlotUpdateResult {
  ok: boolean;
  updated: boolean;
  slot: "a" | "b";
  mode: ThemeMode;
  recipeId: string;
  seedsChanged: boolean;
  deferredForMs?: number;
  readOnly?: boolean;
  error?: string;
}

export interface LiveSlotSnapshot {
  mode: ThemeMode;
  slot: "a" | "b";
  recipeId: string | null;
  recipeUpdatedAt: string | null;
  baseStatus: BaseStatus;
  pulseNonce: string | null;
  lastSwapAt: number;
  seedsHash: string | null;
}

interface InternalSlotState extends LiveSlotSnapshot {
  dedupKey: string | null;
}

export interface ThemeMaterializerOptions {
  minSwapGapMs?: number;
  now?: () => number;
  bundledSourceDir?: string;
  getWidgetsState?: () => {
    store: WidgetsStore;
    snapshots: Record<string, WidgetRuntimeDatum>;
    fingerprint: string;
  };
}

function isReadOnlyFsError(err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException | undefined)?.code;
  return (
    code === "EACCES" ||
    code === "EPERM" ||
    code === "EROFS" ||
    code === "ENOTDIR" ||
    code === "EEXIST"
  );
}

function computeSeedsHash(
  seeds: ThemePluginJson["seeds"],
  syntax: ThemePluginJson["syntax"],
): string {
  const canonical = JSON.stringify({ seeds, syntax });
  return createHash("sha256").update(canonical).digest("hex");
}

function buildSeedsForJson(recipe: ThemeRecipe): ThemePluginJson["seeds"] {
  const s = recipe.seeds;
  return {
    background: s.background,
    foreground: s.foreground,
    primary: s.primary,
    primaryForeground: s.primaryForeground,
    codeForeground: s.codeForeground,
    sidebar: s.sidebar,
    card: s.card,
    homeGlow: s.homeGlow,
    border: s.border,
    cardBorder: s.cardBorder,
    link: s.link,
    success: s.success,
    warning: s.warning,
    error: s.error,
    ...(s.sidebarStrong !== undefined ? { sidebarStrong: s.sidebarStrong } : {}),
    ...(s.cardStrong !== undefined ? { cardStrong: s.cardStrong } : {}),
    ...(s.borderStrong !== undefined ? { borderStrong: s.borderStrong } : {}),
    ...(s.cardBorderStrong !== undefined
      ? { cardBorderStrong: s.cardBorderStrong }
      : {}),
  };
}

function detectSlotFromWallpapers(
  wallpapers?: ThemePluginJson["wallpapers"],
): "a" | "b" {
  const candidates = [
    wallpapers?.chatColumn?.src,
    wallpapers?.chat?.src,
    wallpapers?.home?.src,
  ];
  for (const src of candidates) {
    if (typeof src === "string") {
      if (/-b\.(?:svg|webp|png|jpg)$/i.test(src)) return "b";
      if (/-a\.(?:svg|webp|png|jpg)$/i.test(src)) return "a";
    }
  }
  return "a";
}

function defaultBundledSourceDir(): string {
  const moduleDir = path.dirname(fileURLToPath(import.meta.url));
  if (path.basename(moduleDir) === "dist") {
    return path.resolve(moduleDir, "..", "assets", "bundled");
  }
  if (path.basename(moduleDir) === "engine") {
    return path.resolve(moduleDir, "..", "..", "assets", "bundled");
  }
  return path.resolve(moduleDir, "..", "assets", "bundled");
}

function makeStaticPresetLabel(recipe: ThemeRecipe): string {
  const trimmed = recipe.name.trim();
  if (
    trimmed.toLowerCase() === LIVE_THEME_LABEL.toLowerCase() ||
    isReservedLabel(trimmed)
  ) {
    return `${trimmed} (Preset)`.slice(0, 80);
  }
  return trimmed.slice(0, 80);
}

function makeStaticPresetId(recipeId: string): string {
  const raw = `preset-${recipeId}`;
  return raw.slice(0, 128);
}

export class ThemeMaterializer {
  readonly store: PluginStore;
  readonly pluginRoot: string;
  readonly themesDir: string;
  readonly assetsDir: string;
  readonly customAssetsOutDir: string;
  readonly bundledAssetsOutDir: string;
  readonly bundledSourceDir: string;

  private readonly minSwapGapOverride?: number;
  private readonly nowFn: () => number;
  private readonly getWidgetsState?: ThemeMaterializerOptions["getWidgetsState"];
  private readonly slotState: Record<ThemeMode, InternalSlotState>;
  private lastReadOnlyError: string | null = null;

  constructor(
    store: PluginStore,
    pluginRoot: string,
    opts?: ThemeMaterializerOptions,
  ) {
    this.store = store;
    this.pluginRoot = path.resolve(pluginRoot);
    this.themesDir = path.join(this.pluginRoot, "themes");
    this.assetsDir = path.join(this.pluginRoot, "assets");
    this.customAssetsOutDir = path.join(this.assetsDir, "custom");
    this.bundledAssetsOutDir = path.join(this.assetsDir, "bundled");
    this.bundledSourceDir = path.resolve(
      opts?.bundledSourceDir ?? defaultBundledSourceDir(),
    );
    this.minSwapGapOverride = opts?.minSwapGapMs;
    this.nowFn = opts?.now ?? (() => Date.now());
    this.getWidgetsState = opts?.getWidgetsState;

    this.slotState = {
      dark: this.inspectExistingLiveSlot("dark"),
      light: this.inspectExistingLiveSlot("light"),
    };
  }

  getSlotSnapshot(mode: ThemeMode): LiveSlotSnapshot {
    const s = this.slotState[mode];
    return {
      mode: s.mode,
      slot: s.slot,
      recipeId: s.recipeId,
      recipeUpdatedAt: s.recipeUpdatedAt,
      baseStatus: s.baseStatus,
      pulseNonce: s.pulseNonce,
      lastSwapAt: s.lastSwapAt,
      seedsHash: s.seedsHash,
    };
  }

  getReadOnlyError(): string | null {
    return this.lastReadOnlyError;
  }

  private inspectExistingLiveSlot(mode: ThemeMode): InternalSlotState {
    const filePath = path.join(this.themesDir, `live-${mode}.json`);
    const base: InternalSlotState = {
      mode,
      slot: "a",
      recipeId: null,
      recipeUpdatedAt: null,
      baseStatus: "idle",
      pulseNonce: null,
      lastSwapAt: 0,
      seedsHash: null,
      dedupKey: null,
    };

    if (!existsSync(filePath)) {
      return base;
    }

    try {
      const raw = readFileSync(filePath, "utf8");
      const parsed = JSON.parse(raw) as Partial<ThemePluginJson>;
      if (parsed && typeof parsed === "object" && parsed.seeds && parsed.syntax) {
        base.slot = detectSlotFromWallpapers(parsed.wallpapers);
        base.seedsHash = computeSeedsHash(parsed.seeds, parsed.syntax);
      }
    } catch {
      // Ignore corrupt or unreadable existing live file; reconciliation will rebuild it.
    }

    return base;
  }

  private ensurePluginDirs(): void {
    mkdirSync(this.themesDir, { recursive: true });
    mkdirSync(this.assetsDir, { recursive: true });
  }

  private copyCustomAssetToPluginRoot(
    ref: CustomAssetRef,
  ): { relativeSrc: string } | null {
    const bytes = this.store.readCustomAsset(ref.assetId, ref.ext);
    if (!bytes) {
      return null;
    }

    const fileName = ref.assetId.endsWith(`.${ref.ext}`)
      ? ref.assetId
      : `${ref.assetId}.${ref.ext}`;
    if (!isSafeId(fileName)) {
      throw new Error(`Unsafe custom asset file name: "${fileName}"`);
    }

    const destPath = resolveSafeSubpath(this.customAssetsOutDir, fileName);
    if (!destPath) {
      throw new Error(`Custom asset path escapes plugin root: "${fileName}"`);
    }

    mkdirSync(this.customAssetsOutDir, { recursive: true });
    atomicWriteFile(destPath, bytes);
    return { relativeSrc: `assets/custom/${fileName}` };
  }

  private resolveBundledAssetToPluginRoot(
    ref: BundledAssetRef,
  ): { relativeSrc: string } | null {
    if (!isSafeBundledAssetFile(ref.file)) {
      throw new Error(`Unsafe bundled asset file name: "${ref.file}"`);
    }

    const destPath = resolveSafeSubpath(this.bundledAssetsOutDir, ref.file);
    if (!destPath) {
      throw new Error(`Bundled asset path escapes plugin root: "${ref.file}"`);
    }

    if (existsSync(destPath)) {
      return { relativeSrc: `assets/bundled/${ref.file}` };
    }

    const srcPath = resolveSafeSubpath(this.bundledSourceDir, ref.file);
    if (!srcPath || !existsSync(srcPath)) {
      return null;
    }

    const bytes = readFileSync(srcPath);
    mkdirSync(this.bundledAssetsOutDir, { recursive: true });
    atomicWriteFile(destPath, bytes);
    return { relativeSrc: `assets/bundled/${ref.file}` };
  }

  /**
   * Resolves non-SVG surface assets with strict precedence:
   * - `customAsset`: `customAsset`
   * - `bundledAsset`: `bundledAsset`
   * - `shader`: `customAsset` > `bundledAsset` > null (graceful SVG fallback)
   */
  private resolveSurfaceRasterOrCustomAsset(
    surface: SurfaceRecipe,
  ): { relativeSrc: string } | null {
    if (surface.mode === "customAsset") {
      return surface.customAsset
        ? this.copyCustomAssetToPluginRoot(surface.customAsset)
        : null;
    }
    if (surface.mode === "bundledAsset") {
      return surface.bundledAsset
        ? this.resolveBundledAssetToPluginRoot(surface.bundledAsset)
        : null;
    }
    if (surface.mode === "shader") {
      if (surface.customAsset) {
        const copied = this.copyCustomAssetToPluginRoot(surface.customAsset);
        if (copied) return copied;
      }
      if (surface.bundledAsset) {
        const bundled = this.resolveBundledAssetToPluginRoot(
          surface.bundledAsset,
        );
        if (bundled) return bundled;
      }
      return null;
    }
    return null;
  }

  private serializeAndValidateThemeJson(jsonObj: ThemePluginJson): string {
    const validated = antigravityThemeSchema.parse(jsonObj);
    const serialized = JSON.stringify(validated, null, 2) + "\n";
    const byteLength = Buffer.byteLength(serialized, "utf8");
    if (byteLength > MAX_THEME_JSON_BYTES) {
      throw new Error(
        `Serialized theme JSON "${jsonObj.id}" exceeds 64 KiB limit (${byteLength} bytes)`,
      );
    }
    return serialized;
  }

  updateLiveSlot(
    mode: ThemeMode,
    input: LiveSlotUpdateInput,
  ): LiveSlotUpdateResult {
    const { recipe, baseStatus, pulse, forceSwap } = input;
    const nowMs = input.nowMs ?? this.nowFn();
    const state = this.slotState[mode];

    const providerWidgets = this.getWidgetsState?.();
    const widgetsStore =
      input.widgetsStore ?? providerWidgets?.store ?? this.store.loadWidgets();
    const widgetSnapshots =
      input.widgetSnapshots ??
      providerWidgets?.snapshots ??
      buildSnapshotsFromPushedData(widgetsStore);
    const widgetsFingerprint =
      input.widgetsFingerprint ??
      providerWidgets?.fingerprint ??
      computeWidgetsFingerprint(widgetsStore, widgetSnapshots);

    const currentSettings = this.store.loadSettings();
    const chatStage = {
      mode: currentSettings.chatStageMode ?? "matte",
      backdropOpacity: currentSettings.chatBackdropOpacity ?? 0.96,
      scrimOpacity: currentSettings.chatScrimOpacity ?? 0.56,
      scrimWidthPct: currentSettings.chatScrimWidthPct ?? 72,
      scrimFeatherPct: currentSettings.chatScrimFeatherPct ?? 12,
      effectBoost: currentSettings.chatEffectBoost ?? 1.45,
    };

    const pulseNonce = pulse?.nonce ?? null;
    const nextDedupKey = [
      recipe.id,
      String(recipe.revision),
      recipe.updatedAt,
      baseStatus,
      pulseNonce ?? "none",
      widgetsFingerprint,
      chatStage.mode,
      String(chatStage.backdropOpacity),
      String(chatStage.scrimOpacity),
      String(chatStage.scrimWidthPct),
      String(chatStage.scrimFeatherPct),
      String(chatStage.effectBoost),
    ].join("|");

    const nextSeeds = buildSeedsForJson(recipe);
    const nextSeedsHash = computeSeedsHash(nextSeeds, recipe.syntax);
    const seedsChanged =
      state.seedsHash !== null && state.seedsHash !== nextSeedsHash;

    const liveJsonPath = path.join(this.themesDir, `live-${mode}.json`);
    const targetMissing = !existsSync(liveJsonPath);

    if (!forceSwap && !targetMissing && state.dedupKey === nextDedupKey) {
      return {
        ok: true,
        updated: false,
        slot: state.slot,
        mode,
        recipeId: recipe.id,
        seedsChanged: false,
      };
    }

    const minSwapGapMs =
      this.minSwapGapOverride ?? currentSettings.minSwapGapMs;

    if (
      !forceSwap &&
      !targetMissing &&
      state.lastSwapAt > 0 &&
      minSwapGapMs > 0 &&
      nowMs - state.lastSwapAt < minSwapGapMs
    ) {
      const remainingMs = Math.max(1, minSwapGapMs - (nowMs - state.lastSwapAt));
      return {
        ok: true,
        updated: false,
        slot: state.slot,
        mode,
        recipeId: recipe.id,
        seedsChanged: false,
        deferredForMs: remainingMs,
      };
    }

    const nextSlot: "a" | "b" =
      state.dedupKey === null && targetMissing
        ? "a"
        : state.slot === "a"
          ? "b"
          : "a";

    try {
      this.ensurePluginDirs();

      const wallpapers: Partial<Record<SurfaceKey, ThemeWallpaperEntry>> = {};

      const hasHomeWidgets =
        widgetsStore.enabled &&
        widgetsStore.widgets.some(
          (w) =>
            w.enabled &&
            w.metrics.length > 0 &&
            (w.surfaces === "home" || w.surfaces === "both"),
        );
      const hasChatColumnWidgets =
        widgetsStore.enabled &&
        widgetsStore.widgets.some(
          (w) =>
            w.enabled &&
            w.metrics.length > 0 &&
            (w.surfaces === "chatColumn" || w.surfaces === "both"),
        );

      const homeWidgetOverlay = hasHomeWidgets
        ? renderWidgetsOverlay({
            recipe,
            surface: "home",
            widgets: widgetsStore.widgets,
            snapshots: widgetSnapshots,
            runtime: { baseStatus, pulse },
            globalEnabled: widgetsStore.enabled,
          })
        : null;

      const chatColumnWidgetOverlay = hasChatColumnWidgets
        ? renderWidgetsOverlay({
            recipe,
            surface: "chatColumn",
            widgets: widgetsStore.widgets,
            snapshots: widgetSnapshots,
            runtime: { baseStatus, pulse },
            globalEnabled: widgetsStore.enabled,
          })
        : null;

      // 1. Home surface
      // Platform constraint: Antigravity's `wallpapers.home` slot accepts only a single
      // image file (unlike `chat` + `chatColumn`). Therefore, when `home` resolves to a
      // baked/bundled WebP or raster asset, we intentionally preserve that wallpaper intact;
      // live `home` widgets render on `layered` SVG Home surfaces, while `chatColumn` hosts
      // live widgets across all themes (including WebP shader presets).
      const homeSurface = recipe.surfaces.home;
      if (homeSurface.enabled) {
        const resolvedHomeAsset =
          this.resolveSurfaceRasterOrCustomAsset(homeSurface);
        if (resolvedHomeAsset) {
          wallpapers.home = {
            src: resolvedHomeAsset.relativeSrc,
            rendering: homeSurface.rendering,
            opacity: homeSurface.opacity,
          };
        } else if (homeSurface.mode !== "customAsset") {
          const compiled = compileSurfaceSvg(
            recipe,
            "home",
            {
              baseStatus,
              pulse,
            },
            homeWidgetOverlay,
          );
          const relPath = `assets/live-${mode}-home-${nextSlot}.svg`;
          const fullPath = resolveSafeSubpath(this.pluginRoot, relPath);
          if (!fullPath) {
            throw new Error(`Unsafe live asset path: ${relPath}`);
          }
          atomicWriteFile(fullPath, compiled.svg);
          wallpapers.home = {
            src: relPath,
            rendering: homeSurface.rendering,
            opacity: hasHomeWidgets ? 1 : homeSurface.opacity,
          };
        }
      }

      // 2. Chat surface (always kept clean of widgets; animated WebP stays untouched)
      // In `vividScrim` chat stage mode, promote the richer `home` wallpaper (WebP,
      // bundled scene, custom asset, layered SVG, or customSvg) onto `chat` while
      // `chatColumn` renders a customizable feathered reading scrim behind prose.
      const chatSurface = recipe.surfaces.chat;
      const isVividChat = chatStage.mode === "vividScrim";
      const activeChatSource = isVividChat && homeSurface.enabled ? homeSurface : chatSurface;
      const activeChatCompileKey: SurfaceKey =
        isVividChat && homeSurface.enabled ? "home" : "chat";
      let chatUsesRasterOrAsset = false;
      if (activeChatSource.enabled) {
        const resolvedChatAsset =
          this.resolveSurfaceRasterOrCustomAsset(activeChatSource);
        if (resolvedChatAsset) {
          chatUsesRasterOrAsset = true;
          wallpapers.chat = {
            src: resolvedChatAsset.relativeSrc,
            rendering: activeChatSource.rendering,
            opacity: isVividChat
              ? chatStage.backdropOpacity
              : chatSurface.opacity,
          };
        } else if (activeChatSource.mode !== "customAsset") {
          const compiled = compileSurfaceSvg(recipe, activeChatCompileKey, {
            baseStatus,
            pulse,
            chatStage,
          });
          const relPath = `assets/live-${mode}-chat-${nextSlot}.svg`;
          const fullPath = resolveSafeSubpath(this.pluginRoot, relPath);
          if (!fullPath) {
            throw new Error(`Unsafe live asset path: ${relPath}`);
          }
          atomicWriteFile(fullPath, compiled.svg);
          wallpapers.chat = {
            src: relPath,
            rendering: activeChatSource.rendering,
            opacity: isVividChat
              ? chatStage.backdropOpacity
              : chatSurface.opacity,
          };
        }
      }

      // 3. ChatColumn surface (hosts live status/pulse SVGs whenever `chat`
      // resolves to a raster/WebP asset, hosts the feathered reading scrim in `vividScrim`
      // mode, forwards enabled `readingVeil` / `weatherAtmosphere` overlays from raster
      // `chat` surfaces so bundled scenic controls actually take effect, and hosts adaptive
      // live widgets whenever enabled widgets target `chatColumn` or `both`.)
      const colSurface = recipe.surfaces.chatColumn;
      if (chatUsesRasterOrAsset) {
        const vividScrimHandlesVeil =
          isVividChat && chatStage.scrimOpacity > 0.005;
        const forwardedOverlays = chatSurface.layers.filter(
          (l) =>
            l.enabled &&
            (l.type === "weatherAtmosphere" ||
              (l.type === "readingVeil" && !vividScrimHandlesVeil)),
        );
        const colBaseLayers =
          colSurface.enabled && colSurface.mode === "layered"
            ? vividScrimHandlesVeil
              ? colSurface.layers.filter((l) => l.type !== "readingVeil")
              : colSurface.layers
            : [];
        const mergedColLayers = [...colBaseLayers, ...forwardedOverlays];

        let colSvg: string;
        if (mergedColLayers.length > 0) {
          const colRecipe: ThemeRecipe = {
            ...recipe,
            surfaces: {
              ...recipe.surfaces,
              chatColumn: {
                ...colSurface,
                enabled: true,
                mode: "layered",
                opacity: 1,
                layers: mergedColLayers,
              },
            },
          };
          colSvg = compileSurfaceSvg(
            colRecipe,
            "chatColumn",
            { baseStatus, pulse, chatStage },
            chatColumnWidgetOverlay,
          ).svg;
        } else {
          colSvg = compileEffectOverlaySvg(
            recipe,
            { baseStatus, pulse, chatStage },
            chatColumnWidgetOverlay,
          );
        }
        const relPath = `assets/live-${mode}-chatColumn-${nextSlot}.svg`;
        const fullPath = resolveSafeSubpath(this.pluginRoot, relPath);
        if (!fullPath) {
          throw new Error(`Unsafe live asset path: ${relPath}`);
        }
        atomicWriteFile(fullPath, colSvg);
        wallpapers.chatColumn = {
          src: relPath,
          rendering: colSurface.enabled ? colSurface.rendering : "auto",
          opacity:
            hasChatColumnWidgets || isVividChat || forwardedOverlays.length > 0
              ? 1
              : colSurface.enabled
                ? colSurface.opacity
                : 1,
        };
      } else if (colSurface.enabled || hasChatColumnWidgets || isVividChat) {
        const resolvedColAsset =
          colSurface.enabled && !hasChatColumnWidgets && !isVividChat
            ? this.resolveSurfaceRasterOrCustomAsset(colSurface)
            : null;
        if (resolvedColAsset) {
          wallpapers.chatColumn = {
            src: resolvedColAsset.relativeSrc,
            rendering: colSurface.rendering,
            opacity: colSurface.opacity,
          };
        } else if (colSurface.mode !== "customAsset" || hasChatColumnWidgets || isVividChat) {
          const compiled =
            colSurface.enabled && colSurface.mode === "layered"
              ? compileSurfaceSvg(
                  recipe,
                  "chatColumn",
                  isVividChat ? { baseStatus: "idle", pulse: null, chatStage } : undefined,
                  chatColumnWidgetOverlay,
                )
              : {
                  svg: compileEffectOverlaySvg(
                    recipe,
                    { baseStatus: "idle", pulse: null, chatStage },
                    chatColumnWidgetOverlay,
                  ),
                };
          const relPath = `assets/live-${mode}-chatColumn-${nextSlot}.svg`;
          const fullPath = resolveSafeSubpath(this.pluginRoot, relPath);
          if (!fullPath) {
            throw new Error(`Unsafe live asset path: ${relPath}`);
          }
          atomicWriteFile(fullPath, compiled.svg);
          wallpapers.chatColumn = {
            src: relPath,
            rendering: colSurface.enabled ? colSurface.rendering : "auto",
            opacity:
              hasChatColumnWidgets || isVividChat
                ? 1
                : colSurface.opacity,
          };
        }
      }

      // 4. Write live-<mode>.json atomically AFTER all assets are on disk.
      const themeJson: ThemePluginJson = {
        id: `live-${mode}`,
        label: LIVE_THEME_LABEL,
        mode,
        seeds: nextSeeds,
        syntax: { ...recipe.syntax },
        ...(Object.keys(wallpapers).length > 0 ? { wallpapers } : {}),
      };

      const serialized = this.serializeAndValidateThemeJson(themeJson);
      atomicWriteFile(liveJsonPath, serialized);

      this.lastReadOnlyError = null;
      state.slot = nextSlot;
      state.recipeId = recipe.id;
      state.recipeUpdatedAt = recipe.updatedAt;
      state.baseStatus = baseStatus;
      state.pulseNonce = pulseNonce;
      state.lastSwapAt = input.nowMs ?? this.nowFn();
      state.seedsHash = nextSeedsHash;
      state.dedupKey = nextDedupKey;

      return {
        ok: true,
        updated: true,
        slot: nextSlot,
        mode,
        recipeId: recipe.id,
        seedsChanged,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (isReadOnlyFsError(err)) {
        this.lastReadOnlyError = message;
        return {
          ok: false,
          updated: false,
          slot: state.slot,
          mode,
          recipeId: recipe.id,
          seedsChanged: false,
          readOnly: true,
          error: `Plugin root is read-only or unwritable: ${message}`,
        };
      }
      return {
        ok: false,
        updated: false,
        slot: state.slot,
        mode,
        recipeId: recipe.id,
        seedsChanged: false,
        error: message,
      };
    }
  }

  private materializeStaticPreset(recipe: ThemeRecipe): string {
    const presetId = makeStaticPresetId(recipe.id);
    const wallpapers: Partial<Record<SurfaceKey, ThemeWallpaperEntry>> = {};

    for (const surface of ["home", "chat", "chatColumn"] as const) {
      const sRecipe = recipe.surfaces[surface];
      if (!sRecipe.enabled) continue;

      const resolvedAsset = this.resolveSurfaceRasterOrCustomAsset(sRecipe);
      if (resolvedAsset) {
        wallpapers[surface] = {
          src: resolvedAsset.relativeSrc,
          rendering: sRecipe.rendering,
          opacity: sRecipe.opacity,
        };
      } else if (sRecipe.mode !== "customAsset") {
        const compiled = compileSurfaceSvg(recipe, surface);
        const relPath = `assets/${presetId}-${surface}.svg`;
        const fullPath = resolveSafeSubpath(this.pluginRoot, relPath);
        if (!fullPath) {
          throw new Error(`Unsafe static asset path: ${relPath}`);
        }
        atomicWriteFile(fullPath, compiled.svg);
        wallpapers[surface] = {
          src: relPath,
          rendering: sRecipe.rendering,
          opacity: sRecipe.opacity,
        };
      }
    }

    const themeJson: ThemePluginJson = {
      id: presetId,
      label: makeStaticPresetLabel(recipe),
      mode: recipe.mode,
      seeds: buildSeedsForJson(recipe),
      syntax: { ...recipe.syntax },
      ...(Object.keys(wallpapers).length > 0 ? { wallpapers } : {}),
    };

    const serialized = this.serializeAndValidateThemeJson(themeJson);
    const jsonFileName = `${presetId}.json`;
    const targetPath = resolveSafeSubpath(this.themesDir, jsonFileName);
    if (!targetPath) {
      throw new Error(`Unsafe static preset JSON path: ${jsonFileName}`);
    }
    atomicWriteFile(targetPath, serialized);
    return jsonFileName;
  }

  reconcileAll(): ReconcileResult {
    const warnings: string[] = [];

    try {
      this.ensurePluginDirs();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (isReadOnlyFsError(err)) {
        this.lastReadOnlyError = message;
        return {
          ok: false,
          readOnly: true,
          error: `Plugin root is read-only or unwritable: ${message}`,
          liveDarkUpdated: false,
          liveLightUpdated: false,
          publishedCount: 0,
          removedStaticCount: 0,
          warnings,
        };
      }
      return {
        ok: false,
        error: message,
        liveDarkUpdated: false,
        liveLightUpdated: false,
        publishedCount: 0,
        removedStaticCount: 0,
        warnings,
      };
    }

    const library = this.store.loadLibrary();
    const pins = this.store.loadPins();
    const availableIds = new Set(library.themeMap.keys());

    const darkResolved = resolvePinnedPreset(pins, {}, "dark", availableIds);
    const lightResolved = resolvePinnedPreset(pins, {}, "light", availableIds);

    const darkRecipe =
      library.themeMap.get(darkResolved.presetId) ??
      library.themes.find((t) => t.mode === "dark") ??
      library.themes[0];
    const lightRecipe =
      library.themeMap.get(lightResolved.presetId) ??
      library.themes.find((t) => t.mode === "light") ??
      library.themes[0];

    const darkRes = darkRecipe
      ? this.updateLiveSlot("dark", {
          recipe: darkRecipe,
          baseStatus: "idle",
          pulse: null,
          forceSwap: !existsSync(path.join(this.themesDir, "live-dark.json")),
        })
      : { ok: false, updated: false, readOnly: false, error: "No dark recipe" };

    if (!darkRes.ok && darkRes.readOnly) {
      return {
        ok: false,
        readOnly: true,
        error: darkRes.error,
        liveDarkUpdated: false,
        liveLightUpdated: false,
        publishedCount: 0,
        removedStaticCount: 0,
        warnings,
      };
    }

    const lightRes = lightRecipe
      ? this.updateLiveSlot("light", {
          recipe: lightRecipe,
          baseStatus: "idle",
          pulse: null,
          forceSwap: !existsSync(path.join(this.themesDir, "live-light.json")),
        })
      : { ok: false, updated: false, readOnly: false, error: "No light recipe" };

    if (!lightRes.ok && lightRes.readOnly) {
      return {
        ok: false,
        readOnly: true,
        error: lightRes.error,
        liveDarkUpdated: darkRes.updated,
        liveLightUpdated: false,
        publishedCount: 0,
        removedStaticCount: 0,
        warnings,
      };
    }

    // Materialize up to MAX_STATIC_PUBLISHED_PRESETS (30) static presets -> <= 32 total files.
    const maxStatic = Math.min(
      MAX_STATIC_PUBLISHED_PRESETS,
      MAX_TOTAL_THEME_FILES - 2,
    );
    const desiredIds = library.publishedStaticIds.slice(0, maxStatic);
    if (library.publishedStaticIds.length > maxStatic) {
      warnings.push(
        `Truncated published static presets to ${maxStatic} (Antigravity 32-theme plugin cap).`,
      );
    }

    const keepStaticJsonNames = new Set<string>();
    const keepStaticAssetPrefixes = new Set<string>();
    let publishedCount = 0;

    try {
      for (const themeId of desiredIds) {
        const recipe = library.themeMap.get(themeId);
        if (!recipe) continue;
        const jsonName = this.materializeStaticPreset(recipe);
        keepStaticJsonNames.add(jsonName);
        keepStaticAssetPrefixes.add(`${makeStaticPresetId(recipe.id)}-`);
        publishedCount += 1;
      }

      // Clean stale preset-*.json files in themes/
      let removedStaticCount = 0;
      const themeEntries = readdirSync(this.themesDir, { withFileTypes: true });
      for (const entry of themeEntries) {
        if (!entry.isFile()) continue;
        if (
          entry.name.startsWith("preset-") &&
          entry.name.endsWith(".json") &&
          !keepStaticJsonNames.has(entry.name)
        ) {
          rmSync(path.join(this.themesDir, entry.name), { force: true });
          removedStaticCount += 1;
        }
      }

      // Clean stale preset-*.svg files in assets/
      if (existsSync(this.assetsDir)) {
        const assetEntries = readdirSync(this.assetsDir, {
          withFileTypes: true,
        });
        for (const entry of assetEntries) {
          if (!entry.isFile()) continue;
          if (
            entry.name.startsWith("preset-") &&
            entry.name.endsWith(".svg")
          ) {
            const kept = Array.from(keepStaticAssetPrefixes).some((prefix) =>
              entry.name.startsWith(prefix),
            );
            if (!kept) {
              rmSync(path.join(this.assetsDir, entry.name), { force: true });
            }
          }
        }
      }

      this.lastReadOnlyError = null;
      return {
        ok: darkRes.ok && lightRes.ok,
        liveDarkUpdated: darkRes.updated,
        liveLightUpdated: lightRes.updated,
        publishedCount,
        removedStaticCount,
        warnings,
        ...(!darkRes.ok
          ? { error: darkRes.error }
          : !lightRes.ok
            ? { error: lightRes.error }
            : {}),
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (isReadOnlyFsError(err)) {
        this.lastReadOnlyError = message;
        return {
          ok: false,
          readOnly: true,
          error: `Plugin root is read-only or unwritable: ${message}`,
          liveDarkUpdated: darkRes.updated,
          liveLightUpdated: lightRes.updated,
          publishedCount,
          removedStaticCount: 0,
          warnings,
        };
      }
      return {
        ok: false,
        error: message,
        liveDarkUpdated: darkRes.updated,
        liveLightUpdated: lightRes.updated,
        publishedCount,
        removedStaticCount: 0,
        warnings,
      };
    }
  }
}
