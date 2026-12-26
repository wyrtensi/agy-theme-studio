import { createHash, randomBytes } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { z } from "zod";

import { BUILT_IN_PRESETS, getBuiltInPreset } from "../engine/presets.ts";
import { isSafeId, resolveSafeSubpath } from "../shared/paths.ts";
import {
  REDACTED_HEADER_VALUE,
  externalDataSourceConfigSchema,
  isSafeMetricKey,
  metricPrimitiveValueSchema,
  pinsStoreSchema,
  runtimeStoreSchema,
  safeIdSchema,
  settingsStoreSchema,
  themeRecipeSchema,
  widgetConfigSchema,
  widgetsStoreSchema,
} from "../shared/schema.ts";
import type {
  CrossSessionSignalsConfig,
  CustomAssetRef,
  ExternalDataSourceConfig,
  PinsStore,
  PushedWidgetRecord,
  RuntimeStore,
  SettingsStore,
  SurfaceKey,
  ThemeRecipe,
  WidgetConfig,
  WidgetsStore,
} from "../shared/types.ts";

export const MAX_STATIC_PUBLISHED_PRESETS = 30;
export const MAX_WIDGET_HISTORY_POINTS = 12;

export const DEFAULT_WIDGETS: WidgetsStore = Object.freeze({
  schemaVersion: 1,
  enabled: true,
  dataSources: [],
  widgets: [],
  pushedData: {},
});

export const DEFAULT_SETTINGS: SettingsStore = Object.freeze({
  schemaVersion: 1,
  watcherEnabled: true,
  paused: false,
  language: "en",
  activeHostMode: null,
  cooldownMs: 1500,
  minSwapGapMs: 250,
  doneAutoReturnMs: 8000,
  workingTimeoutMs: 600_000,
  passiveTranscriptTriggers: true,
  includeChildSessions: true,
  longRunMilestonesMs: [60_000, 180_000],
  contextHighThreshold: 0.85,
  reactionScope: "active",
  lockedSessionId: null,
  crossSessionSignals: Object.freeze({
    enabled: false,
    onDone: true,
    onError: true,
    onSubagentFinished: true,
    onLongRun: false,
    allowThemeSwitch: false,
  }),
  chatStageMode: "matte",
  chatBackdropOpacity: 0.96,
  chatScrimOpacity: 0.56,
  chatScrimWidthPct: 72,
  chatScrimFeatherPct: 12,
  chatEffectBoost: 1.45,
});

export const DEFAULT_PINS: PinsStore = Object.freeze({
  schemaVersion: 1,
  global: {
    dark: "deep-indigo",
    light: "alabaster-daylight",
  },
  projects: {},
  sessions: {},
  chats: {},
});

export const DEFAULT_RUNTIME: RuntimeStore = Object.freeze({
  schemaVersion: 1,
  updatedAt: 0,
  conversations: {},
});

const libraryFileSchema = z.object({
  schemaVersion: z.literal(1),
  themes: z.record(safeIdSchema, themeRecipeSchema),
  publishedStaticIds: z.array(safeIdSchema).default([]),
});

interface LibraryFileData {
  schemaVersion: 1;
  themes: Record<string, ThemeRecipe>;
  publishedStaticIds: string[];
}

export interface LibraryState {
  themes: ThemeRecipe[];
  themeMap: Map<string, ThemeRecipe>;
  publishedStaticIds: string[];
  customIds: Set<string>;
  overriddenBuiltInIds: Set<string>;
}

const BUILT_IN_ID_SET: ReadonlySet<string> = new Set(
  BUILT_IN_PRESETS.map((preset) => preset.id),
);

function createDefaultLibraryFile(): LibraryFileData {
  return {
    schemaVersion: 1,
    themes: {},
    publishedStaticIds: [],
  };
}

function createDefaultSettings(): SettingsStore {
  return {
    ...DEFAULT_SETTINGS,
    longRunMilestonesMs: [...DEFAULT_SETTINGS.longRunMilestonesMs],
    crossSessionSignals: { ...DEFAULT_SETTINGS.crossSessionSignals },
  };
}

function createDefaultPins(): PinsStore {
  return {
    schemaVersion: 1,
    global: { ...DEFAULT_PINS.global },
    projects: {},
    sessions: {},
    chats: {},
  };
}

function createDefaultRuntime(): RuntimeStore {
  return {
    schemaVersion: 1,
    updatedAt: 0,
    conversations: {},
  };
}

function createDefaultWidgets(): WidgetsStore {
  return {
    schemaVersion: 1,
    enabled: true,
    dataSources: [],
    widgets: [],
    pushedData: {},
  };
}

function isRetryableRenameError(err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException | undefined)?.code;
  return code === "EPERM" || code === "EBUSY" || code === "EACCES";
}

function sleepSyncMs(ms: number): void {
  try {
    const arr = new Int32Array(new SharedArrayBuffer(4));
    Atomics.wait(arr, 0, 0, ms);
  } catch {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      // Fallback brief spin if SharedArrayBuffer is unavailable.
    }
  }
}

/**
 * Atomically writes `data` to `filePath` via sibling temp file + `renameSync`,
 * with a Windows `EPERM`/`EBUSY` retry fallback.
 */
export function atomicWriteFile(filePath: string, data: string | Buffer): void {
  const resolvedPath = path.resolve(filePath);
  const dir = path.dirname(resolvedPath);
  mkdirSync(dir, { recursive: true });

  const tmpName = `.${path.basename(resolvedPath)}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  const tmpPath = path.join(dir, tmpName);

  try {
    if (typeof data === "string") {
      writeFileSync(tmpPath, data, "utf8");
    } else {
      writeFileSync(tmpPath, data);
    }

    let lastErr: unknown = null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        renameSync(tmpPath, resolvedPath);
        return;
      } catch (err) {
        lastErr = err;
        if (attempt === 0 && isRetryableRenameError(err)) {
          sleepSyncMs(15);
          continue;
        }
        break;
      }
    }

    throw lastErr;
  } catch (err) {
    try {
      rmSync(tmpPath, { force: true });
    } catch {
      // Ignore temp cleanup failure.
    }
    throw err;
  }
}

function atomicWriteJson(filePath: string, value: unknown): void {
  atomicWriteFile(filePath, JSON.stringify(value, null, 2) + "\n");
}

function normalizeAssetExt(ext: string): "svg" | "png" | "webp" | "jpg" {
  const cleaned = ext.trim().replace(/^\./, "").toLowerCase();
  if (cleaned === "jpeg") return "jpg";
  if (
    cleaned === "svg" ||
    cleaned === "png" ||
    cleaned === "webp" ||
    cleaned === "jpg"
  ) {
    return cleaned;
  }
  throw new Error(`Unsupported custom asset extension: "${ext}"`);
}

export function mimeForAssetExt(
  ext: "svg" | "png" | "webp" | "jpg",
): CustomAssetRef["mime"] {
  switch (ext) {
    case "svg":
      return "image/svg+xml";
    case "png":
      return "image/png";
    case "webp":
      return "image/webp";
    case "jpg":
      return "image/jpeg";
  }
}

function sanitizeIdFragment(raw: string, maxLen: number): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "");
  const nonEmpty = cleaned.length > 0 ? cleaned : "asset";
  const safePrefix = /^[a-zA-Z0-9]/.test(nonEmpty) ? nonEmpty : `a-${nonEmpty}`;
  return safePrefix.slice(0, maxLen).replace(/\.{2,}/g, "-");
}

function haveSameHttpOrigin(urlA?: string, urlB?: string): boolean {
  if (!urlA || !urlB) return false;
  try {
    const a = new URL(urlA);
    const b = new URL(urlB);
    return (
      (a.protocol === "http:" || a.protocol === "https:") &&
      (b.protocol === "http:" || b.protocol === "https:") &&
      a.origin === b.origin
    );
  } catch {
    return false;
  }
}

/**
 * Resolves `"[REDACTED]"` placeholder header values against a previously stored data source.
 * Stored secrets are preserved ONLY when the target URL origin matches the previous URL origin
 * (preventing cross-origin credential redirection). Unmatched placeholders are dropped rather
 * than stored literally.
 */
export function mergeRedactedDataSourceHeaders(
  next: ExternalDataSourceConfig,
  existing?: ExternalDataSourceConfig,
): ExternalDataSourceConfig {
  if (!next.headers) {
    return next;
  }

  const canCarrySecrets =
    existing !== undefined &&
    existing.kind === next.kind &&
    (next.kind !== "httpJson" || haveSameHttpOrigin(next.url, existing.url));

  const merged: Record<string, string> = {};
  for (const [key, value] of Object.entries(next.headers)) {
    if (value === REDACTED_HEADER_VALUE) {
      if (
        canCarrySecrets &&
        existing.headers &&
        Object.prototype.hasOwnProperty.call(existing.headers, key) &&
        existing.headers[key] !== REDACTED_HEADER_VALUE
      ) {
        merged[key] = existing.headers[key];
      }
      // Drop unmatched/cross-origin "[REDACTED]" placeholders rather than persisting them literally.
      continue;
    }
    merged[key] = value;
  }

  const out: ExternalDataSourceConfig = { ...next };
  if (Object.keys(merged).length > 0) {
    out.headers = merged;
  } else {
    delete out.headers;
  }
  return out;
}

export class PluginStore {
  readonly dataDir: string;
  readonly customAssetsDir: string;
  readonly libraryPath: string;
  readonly pinsPath: string;
  readonly settingsPath: string;
  readonly runtimePath: string;
  readonly widgetsPath: string;

  private readonly recoveryWarnings: string[] = [];

  constructor(dataDir: string) {
    this.dataDir = path.resolve(dataDir);
    this.customAssetsDir = path.join(this.dataDir, "custom-assets");
    this.libraryPath = path.join(this.dataDir, "library.json");
    this.pinsPath = path.join(this.dataDir, "pins.json");
    this.settingsPath = path.join(this.dataDir, "settings.json");
    this.runtimePath = path.join(this.dataDir, "runtime.json");
    this.widgetsPath = path.join(this.dataDir, "widgets.json");
  }

  getRecoveryWarnings(): string[] {
    return [...this.recoveryWarnings];
  }

  clearRecoveryWarnings(): void {
    this.recoveryWarnings.length = 0;
  }

  private backupCorruptFile(filePath: string, reason: string): void {
    const base = path.basename(filePath);
    const stamp = `${Date.now()}-${randomBytes(2).toString("hex")}`;
    const backupPath = `${filePath}.corrupt.${stamp}`;
    try {
      renameSync(filePath, backupPath);
      this.recoveryWarnings.push(
        `Recovered corrupt ${base} (${reason}); backed up to ${path.basename(backupPath)}.`,
      );
    } catch {
      try {
        copyFileSync(filePath, backupPath);
        this.recoveryWarnings.push(
          `Recovered corrupt ${base} (${reason}); copied backup to ${path.basename(backupPath)}.`,
        );
      } catch {
        this.recoveryWarnings.push(
          `Recovered corrupt ${base} (${reason}); backup could not be created.`,
        );
      }
    }
  }

  private readJsonWithRecovery<T>(
    filePath: string,
    schema: z.ZodType<T>,
    fallbackFactory: () => T,
  ): T {
    if (!existsSync(filePath)) {
      return fallbackFactory();
    }

    let raw: string;
    try {
      raw = readFileSync(filePath, "utf8");
    } catch (err) {
      this.recoveryWarnings.push(
        `Could not read ${path.basename(filePath)}: ${(err as Error).message}`,
      );
      return fallbackFactory();
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (err) {
      this.backupCorruptFile(filePath, `invalid JSON: ${(err as Error).message}`);
      return fallbackFactory();
    }

    const result = schema.safeParse(parsed);
    if (!result.success) {
      const firstIssue = result.error.issues[0]?.message ?? "schema mismatch";
      this.backupCorruptFile(filePath, firstIssue);
      return fallbackFactory();
    }

    return result.data;
  }

  private readLibraryFile(): LibraryFileData {
    return this.readJsonWithRecovery(
      this.libraryPath,
      libraryFileSchema,
      createDefaultLibraryFile,
    );
  }

  private writeLibraryFile(data: LibraryFileData): void {
    atomicWriteJson(this.libraryPath, data);
  }

  loadLibrary(): LibraryState {
    const fileData = this.readLibraryFile();
    const themeMap = new Map<string, ThemeRecipe>();
    const customIds = new Set<string>();
    const overriddenBuiltInIds = new Set<string>();

    // 1. Seed with built-in presets, overlaying user overrides when present.
    for (const builtIn of BUILT_IN_PRESETS) {
      const override = fileData.themes[builtIn.id];
      if (override) {
        const merged: ThemeRecipe = structuredClone(override);
        merged.builtIn = true;
        themeMap.set(builtIn.id, merged);
        overriddenBuiltInIds.add(builtIn.id);
      } else {
        themeMap.set(builtIn.id, structuredClone(builtIn));
      }
    }

    // 2. Add custom user themes sorted stably by id.
    const customEntries = Object.entries(fileData.themes)
      .filter(([id]) => !BUILT_IN_ID_SET.has(id))
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));

    for (const [id, recipe] of customEntries) {
      const copy: ThemeRecipe = structuredClone(recipe);
      copy.builtIn = false;
      themeMap.set(id, copy);
      customIds.add(id);
    }

    // 3. Deduplicate & validate publishedStaticIds against existing themes.
    const publishedSet = new Set<string>();
    const publishedStaticIds: string[] = [];
    for (const id of fileData.publishedStaticIds) {
      if (themeMap.has(id) && !publishedSet.has(id)) {
        publishedSet.add(id);
        publishedStaticIds.push(id);
      }
    }
    for (const [id, recipe] of themeMap) {
      if (recipe.publishedStatic && !publishedSet.has(id)) {
        publishedSet.add(id);
        publishedStaticIds.push(id);
      }
    }

    // Sync publishedStatic flag on returned recipes.
    const themes: ThemeRecipe[] = [];
    for (const [id, recipe] of themeMap) {
      recipe.publishedStatic = publishedSet.has(id);
      themes.push(recipe);
    }

    return {
      themes,
      themeMap,
      publishedStaticIds,
      customIds,
      overriddenBuiltInIds,
    };
  }

  getTheme(id: string): ThemeRecipe | undefined {
    if (!isSafeId(id)) {
      return undefined;
    }
    const lib = this.loadLibrary();
    const found = lib.themeMap.get(id);
    return found ? structuredClone(found) : undefined;
  }

  saveTheme(recipe: ThemeRecipe): ThemeRecipe {
    const validated = themeRecipeSchema.parse(recipe);
    const fileData = this.readLibraryFile();

    const isBuiltIn = BUILT_IN_ID_SET.has(validated.id);
    const toStore: ThemeRecipe = structuredClone(validated);
    toStore.builtIn = isBuiltIn;

    fileData.themes[toStore.id] = toStore;

    if (toStore.publishedStatic === true) {
      if (!fileData.publishedStaticIds.includes(toStore.id)) {
        if (fileData.publishedStaticIds.length < MAX_STATIC_PUBLISHED_PRESETS) {
          fileData.publishedStaticIds.push(toStore.id);
        } else {
          toStore.publishedStatic = false;
        }
      }
    } else if (toStore.publishedStatic === false) {
      fileData.publishedStaticIds = fileData.publishedStaticIds.filter(
        (id) => id !== toStore.id,
      );
    }

    this.writeLibraryFile(fileData);

    const saved = structuredClone(toStore);
    saved.publishedStatic = fileData.publishedStaticIds.includes(saved.id);
    return saved;
  }

  setPublishedStatic(
    id: string,
    published: boolean,
  ): { publishedStaticIds: string[]; isPublished: boolean; capped: boolean } {
    if (!isSafeId(id)) {
      throw new Error(`Invalid theme id: "${id}"`);
    }
    const lib = this.loadLibrary();
    if (!lib.themeMap.has(id)) {
      throw new Error(`Theme "${id}" not found`);
    }

    const fileData = this.readLibraryFile();
    const filtered = fileData.publishedStaticIds.filter((entry) => entry !== id);
    let capped = false;
    let isPublished = false;

    if (published) {
      if (filtered.length >= MAX_STATIC_PUBLISHED_PRESETS) {
        capped = true;
      } else {
        filtered.push(id);
        isPublished = true;
      }
    }

    fileData.publishedStaticIds = filtered;
    if (fileData.themes[id]) {
      fileData.themes[id] = {
        ...fileData.themes[id],
        publishedStatic: isPublished,
      };
    }

    this.writeLibraryFile(fileData);
    return {
      publishedStaticIds: [...filtered],
      isPublished,
      capped,
    };
  }

  deleteTheme(id: string): { deleted: boolean; resetBuiltIn: boolean } {
    if (!isSafeId(id)) {
      return { deleted: false, resetBuiltIn: false };
    }

    const fileData = this.readLibraryFile();
    const existedInFile = Object.prototype.hasOwnProperty.call(
      fileData.themes,
      id,
    );

    if (BUILT_IN_ID_SET.has(id)) {
      if (!existedInFile) {
        return { deleted: false, resetBuiltIn: false };
      }
      delete fileData.themes[id];
      this.writeLibraryFile(fileData);
      return { deleted: false, resetBuiltIn: true };
    }

    if (!existedInFile) {
      return { deleted: false, resetBuiltIn: false };
    }

    delete fileData.themes[id];
    fileData.publishedStaticIds = fileData.publishedStaticIds.filter(
      (entry) => entry !== id,
    );
    this.writeLibraryFile(fileData);
    return { deleted: true, resetBuiltIn: false };
  }

  getBuiltInDefault(id: string): ThemeRecipe | undefined {
    return getBuiltInPreset(id);
  }

  loadPins(): PinsStore {
    return this.readJsonWithRecovery(
      this.pinsPath,
      pinsStoreSchema,
      createDefaultPins,
    );
  }

  savePins(pins: PinsStore): void {
    const validated = pinsStoreSchema.parse(pins);
    atomicWriteJson(this.pinsPath, validated);
  }

  loadSettings(): SettingsStore {
    return this.readJsonWithRecovery(
      this.settingsPath,
      settingsStoreSchema,
      createDefaultSettings,
    );
  }

  saveSettings(settings: SettingsStore): SettingsStore {
    const validated = settingsStoreSchema.parse(settings);
    atomicWriteJson(this.settingsPath, validated);
    return validated;
  }

  updateSettings(
    patch: Omit<Partial<SettingsStore>, "crossSessionSignals"> & {
      crossSessionSignals?: Partial<CrossSessionSignalsConfig>;
    },
  ): SettingsStore {
    const current = this.loadSettings();
    const merged: SettingsStore = {
      ...current,
      ...patch,
      crossSessionSignals: patch.crossSessionSignals
        ? {
            ...current.crossSessionSignals,
            ...patch.crossSessionSignals,
          }
        : { ...current.crossSessionSignals },
      schemaVersion: 1,
    };
    return this.saveSettings(merged);
  }

  loadRuntime(): RuntimeStore {
    return this.readJsonWithRecovery(
      this.runtimePath,
      runtimeStoreSchema,
      createDefaultRuntime,
    );
  }

  saveRuntime(runtime: RuntimeStore): void {
    const validated = runtimeStoreSchema.parse(runtime);
    atomicWriteJson(this.runtimePath, validated);
  }

  loadWidgets(): WidgetsStore {
    return this.readJsonWithRecovery(
      this.widgetsPath,
      widgetsStoreSchema,
      createDefaultWidgets,
    );
  }

  saveWidgets(widgets: WidgetsStore): WidgetsStore {
    const validated = widgetsStoreSchema.parse(widgets);
    atomicWriteJson(this.widgetsPath, validated);
    return structuredClone(validated);
  }

  upsertDataSource(config: ExternalDataSourceConfig): WidgetsStore {
    const validated = externalDataSourceConfigSchema.parse(config);
    const current = this.loadWidgets();
    const idx = current.dataSources.findIndex((s) => s.id === validated.id);
    const existing = idx >= 0 ? current.dataSources[idx] : undefined;
    const resolved = mergeRedactedDataSourceHeaders(validated, existing);
    if (idx >= 0) {
      current.dataSources[idx] = resolved;
    } else {
      current.dataSources.push(resolved);
    }
    return this.saveWidgets(current);
  }

  deleteDataSource(sourceId: string): { store: WidgetsStore; deleted: boolean } {
    if (!isSafeId(sourceId)) {
      return { store: this.loadWidgets(), deleted: false };
    }
    const current = this.loadWidgets();
    const before = current.dataSources.length;
    current.dataSources = current.dataSources.filter((s) => s.id !== sourceId);
    const hadPushed = Object.prototype.hasOwnProperty.call(
      current.pushedData,
      sourceId,
    );
    if (hadPushed) {
      delete current.pushedData[sourceId];
    }
    const deleted = current.dataSources.length < before || hadPushed;
    if (!deleted) {
      return { store: current, deleted: false };
    }
    return { store: this.saveWidgets(current), deleted: true };
  }

  upsertWidget(widget: WidgetConfig): WidgetsStore {
    const validated = widgetConfigSchema.parse(widget);
    const current = this.loadWidgets();
    const idx = current.widgets.findIndex((w) => w.id === validated.id);
    if (idx >= 0) {
      current.widgets[idx] = validated;
    } else {
      current.widgets.push(validated);
    }
    return this.saveWidgets(current);
  }

  deleteWidget(widgetId: string): { store: WidgetsStore; deleted: boolean } {
    if (!isSafeId(widgetId)) {
      return { store: this.loadWidgets(), deleted: false };
    }
    const current = this.loadWidgets();
    const before = current.widgets.length;
    current.widgets = current.widgets.filter((w) => w.id !== widgetId);
    const deleted = current.widgets.length < before;
    if (!deleted) {
      return { store: current, deleted: false };
    }
    return { store: this.saveWidgets(current), deleted: true };
  }

  pushWidgetData(
    sourceId: string,
    values: Record<string, string | number | null>,
    nowMs = Date.now(),
  ): { store: WidgetsStore; record: PushedWidgetRecord } {
    if (!isSafeId(sourceId)) {
      throw new Error(`Invalid data source id: "${sourceId}"`);
    }

    const current = this.loadWidgets();
    const prev = current.pushedData[sourceId];
    const nextValues: Record<string, string | number | null> = {
      ...(prev?.values ?? {}),
    };
    const nextHistory: Record<string, number[]> = {};
    if (prev?.history) {
      for (const [k, pts] of Object.entries(prev.history)) {
        if (isSafeMetricKey(k) && Array.isArray(pts)) {
          nextHistory[k] = pts
            .filter((n): n is number => typeof n === "number" && Number.isFinite(n))
            .slice(-MAX_WIDGET_HISTORY_POINTS);
        }
      }
    }

    for (const [rawKey, rawVal] of Object.entries(values)) {
      if (!isSafeMetricKey(rawKey)) {
        throw new Error(`Unsafe metric key: "${rawKey}"`);
      }
      const parsedVal = metricPrimitiveValueSchema.parse(rawVal);
      nextValues[rawKey] = parsedVal;
      if (typeof parsedVal === "number" && Number.isFinite(parsedVal)) {
        const series = nextHistory[rawKey] ?? [];
        series.push(parsedVal);
        nextHistory[rawKey] = series.slice(-MAX_WIDGET_HISTORY_POINTS);
      }
    }

    const record: PushedWidgetRecord = {
      updatedAt: Math.max(0, Math.floor(nowMs)),
      values: nextValues,
      history: nextHistory,
    };
    current.pushedData[sourceId] = record;

    const saved = this.saveWidgets(current);
    return { store: saved, record: structuredClone(record) };
  }

  /**
   * Stores a validated custom asset in `${PLUGIN_DATA}/custom-assets/<assetId>`
   * and returns the safe `assetId` (which includes the normalized extension).
   */
  saveCustomAsset(
    themeId: string,
    surface: SurfaceKey,
    ext: string,
    data: Buffer,
  ): string {
    if (!Buffer.isBuffer(data) || data.byteLength === 0) {
      throw new Error("Custom asset buffer cannot be empty");
    }

    const normExt = normalizeAssetExt(ext);
    const hash = createHash("sha256").update(data).digest("hex").slice(0, 12);
    const themeFrag = sanitizeIdFragment(themeId, 48);
    const assetId = `${themeFrag}-${surface}-${hash}.${normExt}`;

    if (!isSafeId(assetId)) {
      throw new Error(`Generated unsafe assetId: "${assetId}"`);
    }

    const targetPath = resolveSafeSubpath(this.customAssetsDir, assetId);
    if (!targetPath) {
      throw new Error(`Resolved unsafe custom asset path for "${assetId}"`);
    }

    atomicWriteFile(targetPath, data);
    return assetId;
  }

  getCustomAssetPath(assetId: string, ext?: string): string | null {
    if (!isSafeId(assetId)) {
      return null;
    }

    const direct = resolveSafeSubpath(this.customAssetsDir, assetId);
    if (direct && existsSync(direct)) {
      return direct;
    }

    if (ext) {
      try {
        const normExt = normalizeAssetExt(ext);
        const withExt = assetId.endsWith(`.${normExt}`)
          ? assetId
          : `${assetId}.${normExt}`;
        if (isSafeId(withExt)) {
          const candidate = resolveSafeSubpath(this.customAssetsDir, withExt);
          if (candidate && existsSync(candidate)) {
            return candidate;
          }
        }
      } catch {
        return null;
      }
    }

    return direct;
  }

  readCustomAsset(assetId: string, ext?: string): Buffer | null {
    const filePath = this.getCustomAssetPath(assetId, ext);
    if (!filePath || !existsSync(filePath)) {
      return null;
    }
    try {
      return readFileSync(filePath);
    } catch {
      return null;
    }
  }
}
