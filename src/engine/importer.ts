import {
  existsSync,
  lstatSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
} from "node:fs";
import path from "node:path";
import { z } from "zod";

import { getBuiltInPreset } from "./presets.ts";
import {
  checkReadabilityGuard,
  validateRasterAsset,
  validateSvgFragment,
  validateSvgXml,
} from "./sanitizer.ts";
import { atomicWriteFile, mimeForAssetExt, PluginStore } from "../server/store.ts";
import { evaluateThemeContrast } from "../shared/contrast.ts";
import { isSafeId, resolveSafeSubpath } from "../shared/paths.ts";
import {
  antigravityThemeSchema,
  safeIdSchema,
  surfaceKeySchema,
  themeRecipeSchema,
} from "../shared/schema.ts";
import type {
  ContrastReport,
  CustomAssetRef,
  ReadabilityGuardResult,
  SurfaceKey,
  SurfaceRecipe,
  ThemeMode,
  ThemeRecipe,
  ThemeSeeds,
} from "../shared/types.ts";

export const MAX_INLINE_BUNDLE_BYTES = 700 * 1024;
export const MAX_INLINE_ASSET_BYTES = 512 * 1024;
export const MAX_PLUGIN_THEME_JSON_BYTES = 64 * 1024;
export const BUNDLE_FORMAT = "agy-theme-studio-bundle" as const;
export const LEGACY_BUNDLE_FORMAT = "theme-studio-bundle" as const;

export interface ThemeBundleAsset {
  assetId: string;
  surface: SurfaceKey;
  mime: CustomAssetRef["mime"];
  ext: CustomAssetRef["ext"];
  byteLength: number;
  originalName?: string;
  dataBase64: string;
}

export interface ThemeBundle {
  format: typeof BUNDLE_FORMAT;
  schemaVersion: 1;
  exportedAt: string;
  recipe: ThemeRecipe;
  assets?: ThemeBundleAsset[];
  omittedAssets?: Array<{
    surface: SurfaceKey;
    assetId: string;
    byteLength: number;
    reason: string;
  }>;
}

export interface ExportResult {
  ok: boolean;
  inline: boolean;
  json?: string;
  filePath?: string;
  byteLength: number;
  omittedLargeAssets: string[];
  warnings: string[];
  error?: string;
}

export interface ImportResult {
  ok: boolean;
  recipe?: ThemeRecipe;
  contrast?: ContrastReport;
  readability?: ReadabilityGuardResult;
  warnings: string[];
  errors: string[];
}

export interface ImportedPluginTheme {
  pluginName: string;
  sourceFile: string;
  themeId: string;
  name: string;
  mode: ThemeMode;
  importedAssets: string[];
  skippedAssets: string[];
  warnings: string[];
  contrast: ContrastReport;
}

const bundleAssetSchema = z.object({
  assetId: safeIdSchema,
  surface: surfaceKeySchema,
  mime: z.enum(["image/svg+xml", "image/png", "image/webp", "image/jpeg"]),
  ext: z.enum(["svg", "png", "webp", "jpg"]),
  byteLength: z.number().int().positive().max(4 * 1024 * 1024),
  originalName: z.string().max(255).optional(),
  dataBase64: z.string().min(1),
});

const themeBundleSchema = z.object({
  format: z.union([z.literal(BUNDLE_FORMAT), z.literal(LEGACY_BUNDLE_FORMAT)]),
  schemaVersion: z.literal(1),
  exportedAt: z.string().min(1),
  recipe: themeRecipeSchema,
  assets: z.array(bundleAssetSchema).optional(),
  omittedAssets: z
    .array(
      z.object({
        surface: surfaceKeySchema,
        assetId: safeIdSchema,
        byteLength: z.number().int().nonnegative(),
        reason: z.string(),
      }),
    )
    .optional(),
});

function validateRecipeSvgContent(recipe: ThemeRecipe): string[] {
  const errors: string[] = [];

  for (const surfaceKey of ["home", "chat", "chatColumn"] as const) {
    const surface = recipe.surfaces[surfaceKey];
    if (surface.mode === "customSvg" && surface.customSvg) {
      const check = validateSvgXml(surface.customSvg);
      if (!check.ok) {
        errors.push(
          ...check.errors.map((e) => `surfaces.${surfaceKey}.customSvg: ${e}`),
        );
      }
    }

    for (const layer of surface.layers) {
      if (layer.type === "svgFragment") {
        const check = validateSvgFragment(layer.fragment);
        if (!check.ok) {
          errors.push(
            ...check.errors.map(
              (e) => `surfaces.${surfaceKey}.layers[${layer.id}]: ${e}`,
            ),
          );
        }
      }
    }
  }

  for (const [trigKey, cfg] of Object.entries(recipe.triggers)) {
    if (cfg?.customSvgFragment) {
      const check = validateSvgFragment(cfg.customSvgFragment);
      if (!check.ok) {
        errors.push(
          ...check.errors.map(
            (e) => `triggers.${trigKey}.customSvgFragment: ${e}`,
          ),
        );
      }
    }
  }

  return errors;
}

export function exportThemeBundle(
  store: PluginStore,
  themeId: string,
  opts?: { outputPath?: string; excludeLargeAssets?: boolean },
): ExportResult {
  const recipe = store.getTheme(themeId);
  if (!recipe) {
    return {
      ok: false,
      inline: false,
      byteLength: 0,
      omittedLargeAssets: [],
      warnings: [],
      error: `Theme "${themeId}" not found`,
    };
  }

  const exportRecipe: ThemeRecipe = structuredClone(recipe);
  const assets: ThemeBundleAsset[] = [];
  const omittedAssets: NonNullable<ThemeBundle["omittedAssets"]> = [];
  const omittedLargeAssets: string[] = [];
  const warnings: string[] = [];
  let hasLargeIncludedAsset = false;

  for (const surfaceKey of ["home", "chat", "chatColumn"] as const) {
    const surface = exportRecipe.surfaces[surfaceKey];
    if (surface.mode !== "customAsset" || !surface.customAsset) {
      continue;
    }

    const ref = surface.customAsset;
    const bytes = store.readCustomAsset(ref.assetId, ref.ext);
    if (!bytes) {
      warnings.push(
        `Missing custom asset "${ref.assetId}" for surface "${surfaceKey}"`,
      );
      continue;
    }

    if (bytes.byteLength > MAX_INLINE_ASSET_BYTES) {
      if (opts?.excludeLargeAssets) {
        omittedLargeAssets.push(`${surfaceKey}:${ref.assetId}`);
        omittedAssets.push({
          surface: surfaceKey,
          assetId: ref.assetId,
          byteLength: bytes.byteLength,
          reason: "exceeds_512_kib_excluded",
        });
        surface.mode = "layered";
        delete surface.customAsset;
        warnings.push(
          `Excluded large custom asset "${ref.assetId}" (${bytes.byteLength} bytes > 512 KiB) on "${surfaceKey}".`,
        );
        continue;
      }
      hasLargeIncludedAsset = true;
    }

    assets.push({
      assetId: ref.assetId,
      surface: surfaceKey,
      mime: ref.mime,
      ext: ref.ext,
      byteLength: bytes.byteLength,
      ...(ref.originalName ? { originalName: ref.originalName } : {}),
      dataBase64: bytes.toString("base64"),
    });
  }

  const bundle: ThemeBundle = {
    format: BUNDLE_FORMAT,
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    recipe: exportRecipe,
    ...(assets.length > 0 ? { assets } : {}),
    ...(omittedAssets.length > 0 ? { omittedAssets } : {}),
  };

  const serialized = JSON.stringify(bundle, null, 2) + "\n";
  const byteLength = Buffer.byteLength(serialized, "utf8");

  const mustWriteToDisk =
    Boolean(opts?.outputPath) ||
    hasLargeIncludedAsset ||
    byteLength > MAX_INLINE_BUNDLE_BYTES;

  if (!mustWriteToDisk) {
    return {
      ok: true,
      inline: true,
      json: serialized,
      byteLength,
      omittedLargeAssets,
      warnings,
    };
  }

  if (opts?.outputPath !== undefined) {
    const trimmedOut = opts.outputPath.trim();
    if (!trimmedOut.toLowerCase().endsWith(".json")) {
      return {
        ok: false,
        inline: false,
        byteLength,
        omittedLargeAssets,
        warnings,
        error: 'Export outputPath must end with ".json".',
      };
    }
  }

  const targetPath = opts?.outputPath
    ? path.resolve(opts.outputPath)
    : path.join(store.dataDir, "exports", `${exportRecipe.id}.agy-theme-studio.json`);

  try {
    atomicWriteFile(targetPath, serialized);
  } catch (err) {
    return {
      ok: false,
      inline: false,
      byteLength,
      omittedLargeAssets,
      warnings,
      error: `Failed to write export bundle: ${(err as Error).message}`,
    };
  }

  if (hasLargeIncludedAsset || byteLength > MAX_INLINE_BUNDLE_BYTES) {
    warnings.push(
      `Bundle (${byteLength} bytes) written to disk at ${targetPath} because inline transport limit is 700 KiB (assets <= 512 KiB).`,
    );
  }

  return {
    ok: true,
    inline: false,
    filePath: targetPath,
    byteLength,
    omittedLargeAssets,
    warnings,
  };
}

export function importThemeBundle(
  store: PluginStore,
  input: { json?: string; filePath?: string; overwriteId?: string },
): ImportResult {
  const warnings: string[] = [];
  const errors: string[] = [];

  let rawJson: string;
  if (typeof input.json === "string" && input.json.trim().length > 0) {
    rawJson = input.json;
  } else if (
    typeof input.filePath === "string" &&
    input.filePath.trim().length > 0
  ) {
    const resolved = path.resolve(input.filePath);
    if (!existsSync(resolved)) {
      return {
        ok: false,
        warnings,
        errors: [`Import file not found: ${resolved}`],
      };
    }
    try {
      rawJson = readFileSync(resolved, "utf8");
    } catch (err) {
      return {
        ok: false,
        warnings,
        errors: [`Could not read import file: ${(err as Error).message}`],
      };
    }
  } else {
    return {
      ok: false,
      warnings,
      errors: ["Either json or filePath must be provided to importThemeBundle"],
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch (err) {
    return {
      ok: false,
      warnings,
      errors: [`Invalid JSON in theme bundle: ${(err as Error).message}`],
    };
  }

  let recipe: ThemeRecipe;
  let bundledAssets: ThemeBundleAsset[] = [];

  if (
    parsed &&
    typeof parsed === "object" &&
    ((parsed as Record<string, unknown>).format === BUNDLE_FORMAT ||
      (parsed as Record<string, unknown>).format === LEGACY_BUNDLE_FORMAT)
  ) {
    const bundleResult = themeBundleSchema.safeParse(parsed);
    if (!bundleResult.success) {
      return {
        ok: false,
        warnings,
        errors: bundleResult.error.issues.map(
          (i) => `${i.path.join(".") || "bundle"}: ${i.message}`,
        ),
      };
    }
    recipe = structuredClone(bundleResult.data.recipe);
    bundledAssets = bundleResult.data.assets ?? [];
  } else {
    const recipeResult = themeRecipeSchema.safeParse(parsed);
    if (!recipeResult.success) {
      return {
        ok: false,
        warnings,
        errors: recipeResult.error.issues.map(
          (i) => `${i.path.join(".") || "recipe"}: ${i.message}`,
        ),
      };
    }
    recipe = structuredClone(recipeResult.data);
  }

  if (input.overwriteId) {
    if (!isSafeId(input.overwriteId)) {
      return {
        ok: false,
        warnings,
        errors: [`Invalid overwriteId "${input.overwriteId}"`],
      };
    }
    recipe.id = input.overwriteId;
  }

  // Validate embedded SVG / fragments on recipe.
  const svgErrors = validateRecipeSvgContent(recipe);
  if (svgErrors.length > 0) {
    return { ok: false, warnings, errors: svgErrors };
  }

  // Validate all bundled assets before mutating disk state.
  const validatedAssets: Array<{
    asset: ThemeBundleAsset;
    bytes: Buffer;
    mime: CustomAssetRef["mime"];
  }> = [];

  for (const asset of bundledAssets) {
    if (!isSafeId(asset.assetId)) {
      errors.push(`Unsafe assetId "${asset.assetId}"`);
      continue;
    }

    const bytes = Buffer.from(asset.dataBase64, "base64");
    if (bytes.byteLength === 0) {
      errors.push(`Bundled asset "${asset.assetId}" decoded to 0 bytes`);
      continue;
    }

    if (asset.ext === "svg") {
      const check = validateSvgXml(bytes.toString("utf8"));
      if (!check.ok) {
        errors.push(
          ...check.errors.map((e) => `asset ${asset.assetId}: ${e}`),
        );
        continue;
      }
      validatedAssets.push({ asset, bytes, mime: "image/svg+xml" });
    } else {
      const check = validateRasterAsset(bytes, asset.ext);
      if (!check.ok || !check.mime) {
        errors.push(
          ...check.errors.map((e) => `asset ${asset.assetId}: ${e}`),
        );
        continue;
      }
      validatedAssets.push({ asset, bytes, mime: check.mime });
    }
  }

  if (errors.length > 0) {
    return { ok: false, warnings, errors };
  }

  // Persist validated custom assets and link them to recipe surfaces.
  for (const item of validatedAssets) {
    const savedAssetId = store.saveCustomAsset(
      recipe.id,
      item.asset.surface,
      item.asset.ext,
      item.bytes,
    );
    const surface = recipe.surfaces[item.asset.surface];
    surface.mode = "customAsset";
    surface.customAsset = {
      assetId: savedAssetId,
      mime: item.mime,
      ext: item.asset.ext,
      byteLength: item.bytes.byteLength,
      ...(item.asset.originalName
        ? { originalName: item.asset.originalName }
        : {}),
    };
  }

  recipe.revision = Math.max(1, recipe.revision) + 1;
  recipe.updatedAt = new Date().toISOString();

  const saved = store.saveTheme(recipe);
  const contrast = evaluateThemeContrast(saved);
  const readability = checkReadabilityGuard(saved);
  warnings.push(...contrast.warnings, ...readability.warnings);

  return {
    ok: true,
    recipe: saved,
    contrast,
    readability,
    warnings,
    errors: [],
  };
}

/**
 * Strips `//` and `/* ... *\/` comments from JSONC while preserving string literals.
 */
function stripJsonComments(input: string): string {
  let out = "";
  let inString = false;
  let escape = false;
  let i = 0;

  while (i < input.length) {
    const ch = input[i];
    const next = input[i + 1];

    if (inString) {
      out += ch;
      if (escape) {
        escape = false;
      } else if (ch === "\\") {
        escape = true;
      } else if (ch === '"') {
        inString = false;
      }
      i += 1;
      continue;
    }

    if (ch === '"') {
      inString = true;
      out += ch;
      i += 1;
      continue;
    }

    if (ch === "/" && next === "/") {
      i += 2;
      while (i < input.length && input[i] !== "\n") {
        i += 1;
      }
      continue;
    }

    if (ch === "/" && next === "*") {
      i += 2;
      while (i < input.length && !(input[i] === "*" && input[i + 1] === "/")) {
        i += 1;
      }
      i += 2;
      continue;
    }

    out += ch;
    i += 1;
  }

  return out;
}

function isInsideDir(rootReal: string, candidateReal: string): boolean {
  const normRoot =
    process.platform === "win32" ? rootReal.toLowerCase() : rootReal;
  const normCand =
    process.platform === "win32" ? candidateReal.toLowerCase() : candidateReal;
  if (normCand === normRoot) return true;
  const prefix = normRoot.endsWith(path.sep) ? normRoot : normRoot + path.sep;
  return normCand.startsWith(prefix);
}

function defaultSeedsForMode(mode: ThemeMode): ThemeSeeds {
  const fallback = getBuiltInPreset(
    mode === "light" ? "alabaster-daylight" : "deep-indigo",
  );
  if (fallback) {
    return structuredClone(fallback.seeds);
  }
  return mode === "light"
    ? {
        background: "#f3f6fb",
        foreground: "#171c28",
        primary: "#2f5bea",
        primaryForeground: "#ffffff",
        codeForeground: "#1e293b",
        sidebar: "#e9eff8",
        card: "#ffffff",
        homeGlow: "#4c6ef522",
        border: "#cbd5e188",
        cardBorder: "#cbd5e1bb",
        link: "#2563eb",
        success: "#15803d",
        warning: "#b45309",
        error: "#b91c1c",
      }
    : {
        background: "#0c0e16",
        foreground: "#eaedf7",
        primary: "#6c8cff",
        primaryForeground: "#080b14",
        codeForeground: "#dde6ff",
        sidebar: "#090b12",
        card: "#141826",
        homeGlow: "#4c6ef528",
        border: "#2a314888",
        cardBorder: "#323b56aa",
        link: "#84a6ff",
        success: "#4ade80",
        warning: "#fbbf24",
        error: "#f87171",
      };
}

function emptySurface(): SurfaceRecipe {
  return {
    enabled: false,
    opacity: 1,
    rendering: "auto",
    mode: "layered",
    layers: [],
  };
}

function makeImportedThemeId(pluginName: string, themeId: string): string {
  const raw = `imported-${pluginName}-${themeId}`
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/\.{2,}/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 120);
  if (isSafeId(raw)) {
    return raw;
  }
  return `imported-${Date.now()}`;
}

export function importInstalledPluginThemes(
  pluginsRoot: string,
  store: PluginStore,
): ImportedPluginTheme[] {
  const resolvedPluginsRoot = path.resolve(pluginsRoot);
  if (!existsSync(resolvedPluginsRoot)) {
    return [];
  }

  let pluginEntries;
  try {
    pluginEntries = readdirSync(resolvedPluginsRoot, { withFileTypes: true });
  } catch {
    return [];
  }

  const imported: ImportedPluginTheme[] = [];

  for (const entry of pluginEntries) {
    if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
    if (
      entry.name === "agy-theme-studio" ||
      entry.name === "theme-studio" ||
      entry.name.startsWith(".")
    ) {
      continue;
    }

    const pluginDir = path.join(resolvedPluginsRoot, entry.name);
    let realPluginDir: string;
    try {
      const stat = statSync(pluginDir);
      if (!stat.isDirectory()) continue;
      realPluginDir = realpathSync(pluginDir);
    } catch {
      continue;
    }

    const themesDir = path.join(realPluginDir, "themes");
    if (!existsSync(themesDir)) continue;

    try {
      const realThemesDir = realpathSync(themesDir);
      if (!isInsideDir(realPluginDir, realThemesDir)) {
        continue;
      }
    } catch {
      continue;
    }

    let themeFiles;
    try {
      themeFiles = readdirSync(themesDir, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const fileEntry of themeFiles) {
      if (!fileEntry.name.endsWith(".json")) continue;

      const themeFilePath = path.join(themesDir, fileEntry.name);
      try {
        const lstat = lstatSync(themeFilePath);
        if (lstat.isSymbolicLink()) {
          const realFile = realpathSync(themeFilePath);
          if (!isInsideDir(realPluginDir, realFile)) {
            continue;
          }
        }
        const fstat = statSync(themeFilePath);
        if (!fstat.isFile() || fstat.size > MAX_PLUGIN_THEME_JSON_BYTES) {
          continue;
        }
      } catch {
        continue;
      }

      let rawJson: string;
      let parsed: unknown;
      try {
        rawJson = readFileSync(themeFilePath, "utf8");
        parsed = JSON.parse(stripJsonComments(rawJson));
      } catch {
        continue;
      }

      const validated = antigravityThemeSchema.safeParse(parsed);
      if (!validated.success) {
        continue;
      }

      const themeJson = validated.data;
      const targetThemeId = makeImportedThemeId(entry.name, themeJson.id);
      const baseSeeds = defaultSeedsForMode(themeJson.mode);
      const mergedSeeds: ThemeSeeds = {
        ...baseSeeds,
        ...themeJson.seeds,
      };

      const surfaces: Record<SurfaceKey, SurfaceRecipe> = {
        home: emptySurface(),
        chat: emptySurface(),
        chatColumn: emptySurface(),
      };

      const importedAssets: string[] = [];
      const skippedAssets: string[] = [];
      const warnings: string[] = [];

      for (const surfaceKey of ["home", "chat", "chatColumn"] as const) {
        const wp = themeJson.wallpapers?.[surfaceKey];
        if (!wp) continue;

        const safeAssetPath = resolveSafeSubpath(realPluginDir, wp.src);
        if (!safeAssetPath || !existsSync(safeAssetPath)) {
          skippedAssets.push(`${surfaceKey}:${wp.src}`);
          warnings.push(
            `Skipped unsafe or missing asset "${wp.src}" on "${surfaceKey}" in plugin "${entry.name}".`,
          );
          continue;
        }

        // Explicitly block symlinks pointing outside the sibling plugin root.
        try {
          const realAssetPath = realpathSync(safeAssetPath);
          if (!isInsideDir(realPluginDir, realAssetPath)) {
            skippedAssets.push(`${surfaceKey}:${wp.src}`);
            warnings.push(
              `Blocked symlink asset escaping plugin root: "${wp.src}" in "${entry.name}".`,
            );
            continue;
          }
        } catch {
          skippedAssets.push(`${surfaceKey}:${wp.src}`);
          continue;
        }

        let bytes: Buffer;
        try {
          bytes = readFileSync(safeAssetPath);
        } catch {
          skippedAssets.push(`${surfaceKey}:${wp.src}`);
          continue;
        }

        const extRaw = path.extname(wp.src).replace(/^\./, "").toLowerCase();
        const normExt = extRaw === "jpeg" ? "jpg" : extRaw;

        if (normExt === "svg") {
          const check = validateSvgXml(bytes.toString("utf8"));
          if (!check.ok) {
            skippedAssets.push(`${surfaceKey}:${wp.src}`);
            warnings.push(
              `Rejected unsafe SVG asset "${wp.src}" in "${entry.name}": ${check.errors[0] ?? "invalid"}`,
            );
            continue;
          }
          const savedAssetId = store.saveCustomAsset(
            targetThemeId,
            surfaceKey,
            "svg",
            bytes,
          );
          importedAssets.push(savedAssetId);
          surfaces[surfaceKey] = {
            enabled: true,
            opacity: wp.opacity ?? 1,
            rendering: wp.rendering ?? "auto",
            mode: "customAsset",
            layers: [],
            customAsset: {
              assetId: savedAssetId,
              mime: mimeForAssetExt("svg"),
              ext: "svg",
              byteLength: bytes.byteLength,
              originalName: path.basename(wp.src),
            },
          };
        } else if (
          normExt === "png" ||
          normExt === "webp" ||
          normExt === "jpg"
        ) {
          const check = validateRasterAsset(bytes, normExt);
          if (!check.ok || !check.mime) {
            skippedAssets.push(`${surfaceKey}:${wp.src}`);
            warnings.push(
              `Rejected invalid raster asset "${wp.src}" in "${entry.name}": ${check.errors[0] ?? "invalid"}`,
            );
            continue;
          }
          const savedAssetId = store.saveCustomAsset(
            targetThemeId,
            surfaceKey,
            normExt,
            bytes,
          );
          importedAssets.push(savedAssetId);
          surfaces[surfaceKey] = {
            enabled: true,
            opacity: wp.opacity ?? 1,
            rendering: wp.rendering ?? "auto",
            mode: "customAsset",
            layers: [],
            customAsset: {
              assetId: savedAssetId,
              mime: check.mime,
              ext: normExt,
              byteLength: bytes.byteLength,
              originalName: path.basename(wp.src),
            },
          };
        } else {
          skippedAssets.push(`${surfaceKey}:${wp.src}`);
          warnings.push(
            `Skipped unsupported asset extension "${wp.src}" in "${entry.name}".`,
          );
        }
      }

      const nowIso = new Date().toISOString();
      const basePreset = getBuiltInPreset(
        themeJson.mode === "light" ? "alabaster-daylight" : "deep-indigo",
      );

      const recipe: ThemeRecipe = {
        schemaVersion: 1,
        id: targetThemeId,
        name: themeJson.label,
        mode: themeJson.mode,
        description: `Imported from installed plugin "${entry.name}" (${fileEntry.name}).`,
        tags: ["imported", entry.name.slice(0, 36)],
        builtIn: false,
        revision: 1,
        createdAt: nowIso,
        updatedAt: nowIso,
        seeds: mergedSeeds,
        syntax: { ...themeJson.syntax },
        surfaces,
        triggers: basePreset ? structuredClone(basePreset.triggers) : {},
      };

      const saved = store.saveTheme(recipe);
      const contrast = evaluateThemeContrast(saved);
      warnings.push(...contrast.warnings);

      imported.push({
        pluginName: entry.name,
        sourceFile: fileEntry.name,
        themeId: saved.id,
        name: saved.name,
        mode: saved.mode,
        importedAssets,
        skippedAssets,
        warnings,
        contrast,
      });
    }
  }

  return imported;
}
