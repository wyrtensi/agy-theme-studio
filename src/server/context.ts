import { existsSync, statSync } from "node:fs";
import { access, open, readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";

import { parseAnnotationPbtxt } from "./pbtxt.ts";
import {
  isSafeId,
  normalizeWorkspacePath,
  resolveAntigravityRoot,
} from "../shared/paths.ts";
import type {
  RuntimeConversationState,
  RuntimeStore,
} from "../shared/types.ts";

export type ActiveContextSource = "annotations" | "runtime";

export interface ActiveContext {
  conversationId: string;
  title: string | null;
  sessionRootId: string | null;
  workspacePath: string | null;
  lastUserViewMs: number | null;
  source: ActiveContextSource;
  status?: string | null;
  modelName?: string | null;
  childCount?: number;
  isRunning?: boolean;
}

export interface ConversationSummary {
  conversationId: string;
  title: string | null;
  lastUserViewMs: number | null;
  sessionRootId: string | null;
  workspacePath: string | null;
  status?: string | null;
  modelName?: string | null;
  childCount?: number;
  isRunning?: boolean;
}

interface SqliteStatementLike {
  get(...params: unknown[]): Record<string, unknown> | undefined;
  all(...params: unknown[]): Record<string, unknown>[];
}

interface SqliteDatabaseLike {
  prepare(sql: string): SqliteStatementLike;
  close(): void;
}

export interface SqliteModuleLike {
  DatabaseSync: new (
    location: string,
    options?: { readOnly?: boolean },
  ) => SqliteDatabaseLike;
}

export interface ContextResolverOptions {
  antigravityRoot?: string;
  /** Optional loader override (primarily for tests simulating missing node:sqlite). */
  loadSqlite?: () => Promise<SqliteModuleLike | null>;
}

interface ScannedAnnotation {
  conversationId: string;
  title: string | null;
  lastUserViewMs: number | null;
  mtimeMs: number;
}

interface AnnotationCacheEntry {
  mtimeMs: number;
  size: number;
  title: string | null;
  lastUserViewMs: number | null;
}

interface SqliteConversationMeta {
  conversationId: string;
  title: string | null;
  status: string | null;
  parentConversationId: string | null;
  nestingDepth: number;
  agentName: string | null;
  modelName: string | null;
  workspacePath: string | null;
  lastUserInputMs: number | null;
  lastModifiedMs: number | null;
}

interface SqliteConversationIndex {
  summaries: Map<string, SqliteConversationMeta>;
  parentMap: Map<string, string>;
  childCounts: Map<string, number>;
}

interface SqliteIndexCacheEntry {
  sig: string;
  index: SqliteConversationIndex;
}

const WORKSPACE_MARKERS = [".git", "package.json", "AGENTS.md"] as const;
const MAX_WORKSPACE_WALK_LEVELS = 6;
const MAX_PARENT_CHAIN_DEPTH = 16;
const MAX_ANNOTATION_BYTES = 256 * 1024;
const MAX_TRANSCRIPT_SCAN_BYTES = 512 * 1024;
const MAX_JSON_WALK_NODES = 4000;
const ANNOTATION_TIE_WINDOW_MS = 2000;
const MAX_DATE_MS = 8_640_000_000_000_000;
const NODE_SQLITE_SPECIFIER = "node:sqlite";

const EXPLICIT_WORKSPACE_KEYS = new Set([
  "workspacePaths",
  "workspace_paths",
  "workspacePath",
  "workspace_path",
  "projectRoot",
  "project_root",
  "rootDir",
  "root_dir",
  "workingDirectory",
  "working_directory",
  "cwd",
  "Cwd",
]);

const FILE_PATH_KEYS = new Set([
  "Path",
  "path",
  "filePath",
  "file_path",
  "TargetFile",
  "targetFile",
  "AbsolutePath",
  "absolutePath",
  "SearchPath",
  "searchPath",
  "DirectoryPath",
  "directoryPath",
  "File",
  "file",
]);

const INLINE_ABS_PATH_RE =
  /(?:[a-zA-Z]:[\\/][^\s"'`<>|*?]+|\/(?:Users|home|workspace|srv|opt|var|tmp|mnt|Volumes|Projects|repos)\/[^\s"'`<>|*?]+)/g;

function compareIds(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

function isSafeSqlIdent(name: string): boolean {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(name);
}

/**
 * Safely parses a `file:///` URI (including percent-encoded Windows drive
 * letters such as `file:///d%3A/projects/workspace`) or plain filesystem path
 * into a normalized workspace path.
 */
export function parseWorkspaceUri(raw: string): string | null {
  if (typeof raw !== "string") {
    return null;
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }

  if (/^file:/i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      let decodedPathname = parsed.pathname;
      try {
        decodedPathname = decodeURIComponent(parsed.pathname);
      } catch {
        // Keep raw pathname if percent-encoding is malformed.
      }

      if (
        parsed.hostname &&
        parsed.hostname.toLowerCase() !== "localhost"
      ) {
        const unc = `//${parsed.hostname}${decodedPathname}`;
        return normalizeWorkspacePath(unc) || null;
      }

      const stripped = /^\/[a-zA-Z]:(?:\/|$)/.test(decodedPathname)
        ? decodedPathname.slice(1)
        : decodedPathname;
      return normalizeWorkspacePath(stripped) || null;
    } catch {
      const withoutScheme = trimmed.replace(/^file:\/+/i, "");
      let decoded = withoutScheme;
      try {
        decoded = decodeURIComponent(withoutScheme);
      } catch {
        // Keep undecoded fallback.
      }
      const candidate = /^[a-zA-Z]:/.test(decoded) ? decoded : `/${decoded}`;
      return normalizeWorkspacePath(candidate) || null;
    }
  }

  return normalizeWorkspacePath(trimmed) || null;
}

/**
 * Extracts the first valid normalized workspace path from SQLite `workspace_uris`
 * column values (JSON array string, string array, or single/delimited URI string).
 */
export function parseWorkspaceUrisField(raw: unknown): string | null {
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item === "string") {
        const parsed = parseWorkspaceUri(item);
        if (parsed) return parsed;
      }
    }
    return null;
  }

  if (typeof raw !== "string") {
    return null;
  }

  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }

  if (trimmed.startsWith("[")) {
    try {
      const arr: unknown = JSON.parse(trimmed);
      if (Array.isArray(arr)) {
        for (const item of arr) {
          if (typeof item === "string") {
            const parsed = parseWorkspaceUri(item);
            if (parsed) return parsed;
          }
        }
        return null;
      }
    } catch {
      // Fall through to plain-string parsing.
    }
  }

  const parts = trimmed.split(/[\r\n,]+/);
  for (const part of parts) {
    const cleaned = part.trim().replace(/^["']|["']$/g, "");
    if (!cleaned) continue;
    const parsed = parseWorkspaceUri(cleaned);
    if (parsed) return parsed;
  }

  return null;
}

function parseFlexibleTimestampMs(raw: unknown): number | null {
  if (raw === null || raw === undefined) {
    return null;
  }
  if (typeof raw === "bigint") {
    const num = Number(raw);
    return parseFlexibleTimestampMs(num);
  }
  if (typeof raw === "number") {
    if (!Number.isFinite(raw) || raw < 0) {
      return null;
    }
    const ms =
      raw >= 1e9 && raw < 1e11 ? Math.floor(raw * 1000) : Math.floor(raw);
    return ms <= MAX_DATE_MS ? ms : null;
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
      return parseFlexibleTimestampMs(Number(trimmed));
    }
    const parsedIso = Date.parse(trimmed);
    if (Number.isFinite(parsedIso) && parsedIso >= 0 && parsedIso <= MAX_DATE_MS) {
      return parsedIso;
    }
  }
  return null;
}

function isRunningStatus(
  status: string | null | undefined,
  runtimeConv?: RuntimeConversationState,
): boolean {
  if (runtimeConv?.baseStatus === "working") {
    return true;
  }
  if (typeof status === "string") {
    const upper = status.trim().toUpperCase();
    if (
      upper === "CASCADE_RUN_STATUS_RUNNING" ||
      upper === "RUNNING" ||
      upper === "IN_PROGRESS"
    ) {
      return true;
    }
  }
  return false;
}

async function defaultLoadSqlite(): Promise<SqliteModuleLike | null> {
  try {
    const mod = (await import(NODE_SQLITE_SPECIFIER)) as Partial<SqliteModuleLike>;
    if (mod && typeof mod.DatabaseSync === "function") {
      return mod as SqliteModuleLike;
    }
    return null;
  } catch {
    return null;
  }
}

function isPathInsideRoot(candidateNorm: string, rootNorm: string): boolean {
  if (!candidateNorm || !rootNorm) {
    return false;
  }
  if (candidateNorm === rootNorm) {
    return true;
  }
  const prefix = rootNorm.endsWith("/") ? rootNorm : rootNorm + "/";
  return candidateNorm.startsWith(prefix);
}

function findWorkspaceRootByMarkers(
  rawPath: string,
  antigravityRootNorm: string,
): string | null {
  const cleaned = rawPath.trim().replace(/[),.;:]+$/, "");
  if (!cleaned) {
    return null;
  }
  if (!path.isAbsolute(cleaned) && !/^[a-zA-Z]:[\\/]/.test(cleaned)) {
    return null;
  }

  const resolved = path.resolve(cleaned);
  const resolvedNorm = normalizeWorkspacePath(resolved);
  if (isPathInsideRoot(resolvedNorm, antigravityRootNorm)) {
    return null;
  }

  let currentDir = resolved;
  try {
    if (existsSync(resolved)) {
      const info = statSync(resolved);
      if (!info.isDirectory()) {
        currentDir = path.dirname(resolved);
      }
    } else {
      currentDir = path.dirname(resolved);
    }
  } catch {
    currentDir = path.dirname(resolved);
  }

  for (let level = 0; level <= MAX_WORKSPACE_WALK_LEVELS; level += 1) {
    const dirNorm = normalizeWorkspacePath(currentDir);
    if (isPathInsideRoot(dirNorm, antigravityRootNorm)) {
      return null;
    }

    for (const marker of WORKSPACE_MARKERS) {
      try {
        if (existsSync(path.join(currentDir, marker))) {
          return dirNorm;
        }
      } catch {
        // ignore unreadable path segment
      }
    }

    const parent = path.dirname(currentDir);
    if (parent === currentDir) {
      break;
    }
    currentDir = parent;
  }

  return null;
}

export class ContextResolver {
  private readonly antigravityRoot: string;
  private readonly antigravityRootNorm: string;
  private readonly loadSqliteFn: () => Promise<SqliteModuleLike | null>;
  private readonly annotationCache = new Map<string, AnnotationCacheEntry>();
  private sqliteModulePromise: Promise<SqliteModuleLike | null> | null = null;
  private sqliteIndexCache: SqliteIndexCacheEntry | null = null;

  constructor(options?: ContextResolverOptions) {
    this.antigravityRoot = path.resolve(
      options?.antigravityRoot ?? resolveAntigravityRoot(),
    );
    this.antigravityRootNorm = normalizeWorkspacePath(this.antigravityRoot);
    this.loadSqliteFn = options?.loadSqlite ?? defaultLoadSqlite;
  }

  /**
   * Walks up parent links to determine the root session conversation ID.
   * Checks `runtime.conversations[id].parentConversationId`, read-only
   * `conversation_summaries.db` (`conversation_summaries` & `conversation_parents`),
   * and falls back to `brain/<parent>/.system_generated/subagents/<child>.json`.
   */
  async resolveSessionRootId(
    conversationId: string,
    runtime?: RuntimeStore,
    preloadedIndex?: SqliteConversationIndex | null,
  ): Promise<string> {
    if (!isSafeId(conversationId)) {
      return conversationId;
    }

    const sqliteIndex =
      preloadedIndex !== undefined
        ? preloadedIndex
        : await this.loadSqliteIndex();

    const sqliteRoot = this.resolveRootFromMaps(
      conversationId,
      sqliteIndex,
      runtime,
    );
    if (sqliteRoot !== conversationId) {
      return sqliteRoot;
    }

    const manifestRoot = await this.resolveSessionRootFromSubagentManifests(
      conversationId,
    );
    return manifestRoot ?? sqliteRoot;
  }

  private resolveRootFromMaps(
    conversationId: string,
    sqliteIndex: SqliteConversationIndex | null,
    runtime?: RuntimeStore,
  ): string {
    let current = conversationId;
    const visited = new Set<string>([current]);

    for (let depth = 0; depth < MAX_PARENT_CHAIN_DEPTH; depth += 1) {
      const parentFromSqlite = sqliteIndex?.parentMap.get(current);
      const parentFromRuntime = runtime?.conversations?.[current]?.parentConversationId;
      const nextParent =
        parentFromSqlite && isSafeId(parentFromSqlite)
          ? parentFromSqlite
          : parentFromRuntime && isSafeId(parentFromRuntime)
            ? parentFromRuntime
            : null;

      if (!nextParent || visited.has(nextParent)) {
        break;
      }
      current = nextParent;
      visited.add(current);
    }

    return current;
  }

  private isKnownSubagent(
    conversationId: string,
    sqliteIndex: SqliteConversationIndex | null,
    runtime?: RuntimeStore,
  ): boolean {
    if (sqliteIndex) {
      const meta = sqliteIndex.summaries.get(conversationId);
      if (meta) {
        if (meta.parentConversationId && meta.parentConversationId.length > 0) {
          return true;
        }
        if (meta.nestingDepth > 0) {
          return true;
        }
      }
      if (sqliteIndex.parentMap.has(conversationId)) {
        return true;
      }
    }

    const rtConv = runtime?.conversations?.[conversationId];
    if (rtConv) {
      if (rtConv.isSubagent === true) {
        return true;
      }
      if (
        typeof rtConv.parentConversationId === "string" &&
        rtConv.parentConversationId.trim().length > 0
      ) {
        return true;
      }
    }

    return false;
  }

  /**
   * Discovers the currently active top-level user-viewed conversation by
   * combining `annotations/*.pbtxt`, `conversation_summaries.db`, and `runtime.json`.
   * Never selects a subagent (`parent_conversation_id !== ""` or `nesting_depth > 0`)
   * as the active top-level conversation.
   */
  async discoverActiveConversation(
    runtime: RuntimeStore,
    opts?: { allowRuntimeFallback?: boolean },
  ): Promise<ActiveContext | null> {
    try {
      const [scanned, sqliteIndex] = await Promise.all([
        this.scanAnnotations(),
        this.loadSqliteIndex(),
      ]);

      const topLevelScanned: ScannedAnnotation[] = [];
      const subagentScanned: ScannedAnnotation[] = [];

      for (const entry of scanned) {
        if (this.isKnownSubagent(entry.conversationId, sqliteIndex, runtime)) {
          subagentScanned.push(entry);
        } else {
          topLevelScanned.push(entry);
        }
      }

      // When SQLite is absent, also guard against subagent annotations that only
      // appear in `brain/<parent>/.system_generated/subagents/<child>.json`.
      if (topLevelScanned.length > 0) {
        const top = await this.pickBestActiveCandidate(
          topLevelScanned,
          sqliteIndex,
          runtime,
        );

        const resolvedRoot = await this.resolveSessionRootId(
          top.conversationId,
          runtime,
          sqliteIndex,
        );
        // Never select a manifest-only subagent as the active top-level conversation.
        const effectiveId =
          resolvedRoot && resolvedRoot !== top.conversationId
            ? resolvedRoot
            : top.conversationId;

        return await this.buildActiveContext(
          effectiveId,
          effectiveId === top.conversationId ? top.title : null,
          effectiveId === top.conversationId ? top.lastUserViewMs : top.lastUserViewMs,
          top.source,
          runtime,
          sqliteIndex,
          resolvedRoot || effectiveId,
        );
      }

      // Only subagent annotations existed -> promote the newest subagent to its root session.
      if (subagentScanned.length > 0) {
        const newestSub = subagentScanned[0]!;
        const rootId = await this.resolveSessionRootId(
          newestSub.conversationId,
          runtime,
          sqliteIndex,
        );
        const effectiveId = rootId || newestSub.conversationId;
        const meta = sqliteIndex?.summaries.get(effectiveId);
        return await this.buildActiveContext(
          effectiveId,
          meta?.title ?? newestSub.title,
          newestSub.lastUserViewMs,
          "annotations",
          runtime,
          sqliteIndex,
          effectiveId,
        );
      }

      if (opts?.allowRuntimeFallback) {
        const fallbackId = runtime?.lastActiveConversationId;
        if (fallbackId && isSafeId(fallbackId)) {
          const conv = runtime.conversations?.[fallbackId];
          if (conv) {
            const rootId = await this.resolveSessionRootId(
              fallbackId,
              runtime,
              sqliteIndex,
            );
            const effectiveId =
              this.isKnownSubagent(fallbackId, sqliteIndex, runtime) &&
              rootId !== fallbackId
                ? rootId
                : fallbackId;
            return await this.buildActiveContext(
              effectiveId,
              null,
              null,
              "runtime",
              runtime,
              sqliteIndex,
              rootId || effectiveId,
            );
          }
        }
      }

      return null;
    } catch {
      return null;
    }
  }

  private async pickBestActiveCandidate(
    topLevelScanned: readonly ScannedAnnotation[],
    sqliteIndex: SqliteConversationIndex | null,
    runtime: RuntimeStore,
  ): Promise<{
    conversationId: string;
    title: string | null;
    lastUserViewMs: number | null;
    source: ActiveContextSource;
  }> {
    const first = topLevelScanned[0]!;
    const topViewMs = first.lastUserViewMs;

    type Candidate = {
      conversationId: string;
      title: string | null;
      lastUserViewMs: number | null;
      mtimeMs: number;
      source: ActiveContextSource;
    };

    const candidateMap = new Map<string, Candidate>();
    for (const entry of topLevelScanned) {
      if (topViewMs === null) {
        candidateMap.set(entry.conversationId, { ...entry, source: "annotations" });
      } else if (
        entry.lastUserViewMs !== null &&
        topViewMs - entry.lastUserViewMs <= ANNOTATION_TIE_WINDOW_MS
      ) {
        candidateMap.set(entry.conversationId, { ...entry, source: "annotations" });
      } else {
        break;
      }
    }

    const scannedById = new Map<string, ScannedAnnotation>();
    for (const entry of topLevelScanned) {
      scannedById.set(entry.conversationId, entry);
    }

    // Fresh non-subagent runtime override: ONLY when the user themselves just
    // sent a prompt (`lastMessagePulseAt`) in `rtActiveId` newer than the
    // newest flushed `annotations/*.pbtxt` `last_user_view_time`.
    // Background agent tool calls or Stop events in other tabs must NEVER
    // steal active chat focus from the conversation the user is viewing.
    const rtActiveId = runtime?.lastActiveConversationId;
    if (rtActiveId && isSafeId(rtActiveId)) {
      const rtConv = runtime.conversations?.[rtActiveId];
      const isSub = this.isKnownSubagent(rtActiveId, sqliteIndex, runtime);
      const isConfirmedTopLevel =
        !isSub &&
        (scannedById.has(rtActiveId) ||
          (sqliteIndex !== null && sqliteIndex.summaries.has(rtActiveId)));

      if (rtConv && isConfirmedTopLevel) {
        const rtMeta = sqliteIndex?.summaries.get(rtActiveId);
        const rtUserMsgFresher =
          rtConv.lastMessagePulseAt !== undefined &&
          (topViewMs === null || rtConv.lastMessagePulseAt > topViewMs);

        if (rtUserMsgFresher) {
          const ann = scannedById.get(rtActiveId);
          candidateMap.set(rtActiveId, {
            conversationId: rtActiveId,
            title: ann?.title ?? rtMeta?.title ?? null,
            lastUserViewMs: ann?.lastUserViewMs ?? null,
            mtimeMs: ann?.mtimeMs ?? rtConv.lastMessagePulseAt ?? rtConv.lastEventAt,
            source: ann ? "annotations" : "runtime",
          });
        }
      }
    }

    const candidates = Array.from(candidateMap.values());
    if (candidates.length === 1) {
      return candidates[0]!;
    }

    candidates.sort((left, right) => {
      const lRt = runtime?.conversations?.[left.conversationId];
      const rRt = runtime?.conversations?.[right.conversationId];
      const lMeta = sqliteIndex?.summaries.get(left.conversationId);
      const rMeta = sqliteIndex?.summaries.get(right.conversationId);

      // 1. Primary signal: explicit user focus (view time or user prompt input).
      // Only treat timestamps within 1000ms as tied (e.g. multi-tab restart stamps).
      const lUserFocus = Math.max(
        left.lastUserViewMs ?? -1,
        lRt?.lastMessagePulseAt ?? -1,
        lMeta?.lastUserInputMs ?? -1,
      );
      const rUserFocus = Math.max(
        right.lastUserViewMs ?? -1,
        rRt?.lastMessagePulseAt ?? -1,
        rMeta?.lastUserInputMs ?? -1,
      );
      if (Math.abs(lUserFocus - rUserFocus) > 1000) {
        return rUserFocus - lUserFocus;
      }

      // 2. Tie-breakers when user-focus timestamps are equal / restart-tied:
      const lActivity = Math.max(
        lRt?.lastEventAt ?? 0,
        lMeta?.lastUserInputMs ?? 0,
      );
      const rActivity = Math.max(
        rRt?.lastEventAt ?? 0,
        rMeta?.lastUserInputMs ?? 0,
      );
      if (lActivity !== rActivity) {
        return rActivity - lActivity;
      }

      const lRunning = isRunningStatus(lMeta?.status, lRt) ? 1 : 0;
      const rRunning = isRunningStatus(rMeta?.status, rRt) ? 1 : 0;
      if (lRunning !== rRunning) {
        return rRunning - lRunning;
      }

      const lMod = lMeta?.lastModifiedMs ?? 0;
      const rMod = rMeta?.lastModifiedMs ?? 0;
      if (lMod !== rMod) {
        return rMod - lMod;
      }

      const lView = left.lastUserViewMs ?? -1;
      const rView = right.lastUserViewMs ?? -1;
      if (lView !== rView) {
        return rView - lView;
      }

      if (left.mtimeMs !== right.mtimeMs) {
        return right.mtimeMs - left.mtimeMs;
      }

      return compareIds(left.conversationId, right.conversationId);
    });

    return candidates[0]!;
  }

  private async buildActiveContext(
    conversationId: string,
    annotationTitle: string | null,
    lastUserViewMs: number | null,
    source: ActiveContextSource,
    runtime: RuntimeStore,
    sqliteIndex: SqliteConversationIndex | null,
    resolvedSessionRootId: string,
  ): Promise<ActiveContext> {
    const meta = sqliteIndex?.summaries.get(conversationId);
    const rtConv = runtime?.conversations?.[conversationId];
    const workspacePath = await this.resolveWorkspacePath(
      conversationId,
      runtime,
      sqliteIndex,
    );
    const title = annotationTitle ?? meta?.title ?? null;
    const status = meta?.status ?? rtConv?.baseStatus ?? null;
    const modelName = rtConv?.modelName ?? meta?.modelName ?? null;
    const childCount = sqliteIndex?.childCounts.get(conversationId) ?? 0;
    const isRunning = isRunningStatus(meta?.status, rtConv);

    return {
      conversationId,
      title,
      sessionRootId: resolvedSessionRootId,
      workspacePath,
      lastUserViewMs,
      source,
      status,
      modelName,
      childCount,
      isRunning,
    };
  }

  /**
   * Lists recently viewed annotated top-level conversations sorted newest-first,
   * enriched with SQLite status/model/childCount/workspace metadata.
   */
  async listRecentConversations(
    limit = 20,
    runtime?: RuntimeStore,
  ): Promise<ConversationSummary[]> {
    if (!Number.isFinite(limit) || limit <= 0) {
      return [];
    }

    try {
      const [scanned, sqliteIndex] = await Promise.all([
        this.scanAnnotations(),
        this.loadSqliteIndex(),
      ]);

      const topLevel = scanned.filter(
        (entry) => !this.isKnownSubagent(entry.conversationId, sqliteIndex, runtime),
      );
      const slice = topLevel.slice(0, Math.floor(limit));

      return await Promise.all(
        slice.map(async (entry): Promise<ConversationSummary> => {
          const [sessionRootId, workspacePath] = await Promise.all([
            this.resolveSessionRootId(entry.conversationId, runtime, sqliteIndex),
            this.resolveWorkspacePath(entry.conversationId, runtime, sqliteIndex),
          ]);
          const meta = sqliteIndex?.summaries.get(entry.conversationId);
          const rtConv = runtime?.conversations?.[entry.conversationId];
          return {
            conversationId: entry.conversationId,
            title: entry.title ?? meta?.title ?? null,
            lastUserViewMs: entry.lastUserViewMs,
            sessionRootId,
            workspacePath,
            status: meta?.status ?? rtConv?.baseStatus ?? null,
            modelName: rtConv?.modelName ?? meta?.modelName ?? null,
            childCount: sqliteIndex?.childCounts.get(entry.conversationId) ?? 0,
            isRunning: isRunningStatus(meta?.status, rtConv),
          };
        }),
      );
    } catch {
      return [];
    }
  }

  private async scanAnnotations(): Promise<ScannedAnnotation[]> {
    const annotationsDir = path.join(this.antigravityRoot, "annotations");
    let dirents;
    try {
      dirents = await readdir(annotationsDir, { withFileTypes: true });
    } catch {
      return [];
    }

    const entries: ScannedAnnotation[] = [];
    const seenPaths = new Set<string>();

    for (const dirent of dirents) {
      if (!dirent.isFile() || !dirent.name.endsWith(".pbtxt")) {
        continue;
      }

      const conversationId = dirent.name.slice(0, -".pbtxt".length);
      if (!isSafeId(conversationId)) {
        continue;
      }

      const fullPath = path.join(annotationsDir, dirent.name);
      seenPaths.add(fullPath);
      const parsed = await this.readAnnotationCached(fullPath);
      if (!parsed) {
        continue;
      }

      entries.push({
        conversationId,
        title: parsed.title,
        lastUserViewMs: parsed.lastUserViewMs,
        mtimeMs: parsed.mtimeMs,
      });
    }

    // Evict deleted annotation files from in-memory cache.
    for (const cachedPath of this.annotationCache.keys()) {
      if (!seenPaths.has(cachedPath)) {
        this.annotationCache.delete(cachedPath);
      }
    }

    entries.sort((left, right) => {
      if (left.lastUserViewMs !== null && right.lastUserViewMs !== null) {
        if (right.lastUserViewMs !== left.lastUserViewMs) {
          return right.lastUserViewMs - left.lastUserViewMs;
        }
      } else if (left.lastUserViewMs !== null) {
        return -1;
      } else if (right.lastUserViewMs !== null) {
        return 1;
      } else if (right.mtimeMs !== left.mtimeMs) {
        return right.mtimeMs - left.mtimeMs;
      }
      return compareIds(left.conversationId, right.conversationId);
    });

    return entries;
  }

  private async readAnnotationCached(
    filePath: string,
  ): Promise<{ title: string | null; lastUserViewMs: number | null; mtimeMs: number } | null> {
    let stats;
    try {
      stats = await stat(filePath);
    } catch {
      this.annotationCache.delete(filePath);
      return null;
    }

    if (!stats.isFile()) {
      this.annotationCache.delete(filePath);
      return null;
    }

    const cached = this.annotationCache.get(filePath);
    if (cached && cached.mtimeMs === stats.mtimeMs && cached.size === stats.size) {
      return {
        title: cached.title,
        lastUserViewMs: cached.lastUserViewMs,
        mtimeMs: cached.mtimeMs,
      };
    }

    let content: string;
    try {
      if (stats.size > MAX_ANNOTATION_BYTES) {
        let handle;
        try {
          handle = await open(filePath, "r");
          const buf = Buffer.alloc(MAX_ANNOTATION_BYTES);
          const { bytesRead } = await handle.read(
            buf,
            0,
            MAX_ANNOTATION_BYTES,
            0,
          );
          content = buf.subarray(0, bytesRead).toString("utf8");
        } finally {
          try {
            await handle?.close();
          } catch {
            // ignore close errors
          }
        }
      } else {
        content = await readFile(filePath, "utf8");
      }
    } catch {
      this.annotationCache.delete(filePath);
      return null;
    }

    const parsed = parseAnnotationPbtxt(content);
    this.annotationCache.set(filePath, {
      mtimeMs: stats.mtimeMs,
      size: stats.size,
      title: parsed.title,
      lastUserViewMs: parsed.lastUserViewMs,
    });

    return {
      title: parsed.title,
      lastUserViewMs: parsed.lastUserViewMs,
      mtimeMs: stats.mtimeMs,
    };
  }

  private async getSqliteModule(): Promise<SqliteModuleLike | null> {
    if (!this.sqliteModulePromise) {
      this.sqliteModulePromise = this.loadSqliteFn().catch(() => null);
    }
    return this.sqliteModulePromise;
  }

  private async loadSqliteIndex(): Promise<SqliteConversationIndex | null> {
    const dbPath = path.join(this.antigravityRoot, "conversation_summaries.db");
    if (!existsSync(dbPath)) {
      this.sqliteIndexCache = null;
      return null;
    }

    let sig = "";
    try {
      const dbSt = await stat(dbPath);
      if (!dbSt.isFile()) {
        this.sqliteIndexCache = null;
        return null;
      }
      let walSig = "0:0";
      try {
        const walSt = await stat(`${dbPath}-wal`);
        walSig = `${walSt.mtimeMs}:${walSt.size}`;
      } catch {
        // WAL file absent
      }
      sig = `${dbSt.mtimeMs}:${dbSt.size}|${walSig}`;
      if (this.sqliteIndexCache && this.sqliteIndexCache.sig === sig) {
        return this.sqliteIndexCache.index;
      }
    } catch {
      this.sqliteIndexCache = null;
      return null;
    }

    const sqlite = await this.getSqliteModule();
    if (!sqlite) {
      return null;
    }

    let db: SqliteDatabaseLike | null = null;
    try {
      db = new sqlite.DatabaseSync(dbPath, { readOnly: true });

      const tables = db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all();

      const tableNames = tables
        .map((row) => (typeof row.name === "string" ? row.name : ""))
        .filter((name) => isSafeSqlIdent(name));

      const preferredTables = [
        "conversation_summaries",
        "conversations",
        "summaries",
      ];
      const orderedTables = [
        ...preferredTables.filter((t) => tableNames.includes(t)),
        ...tableNames.filter(
          (t) => !preferredTables.includes(t) && t !== "conversation_parents",
        ),
      ];

      let targetTable: string | null = null;
      let idColumn: string | null = null;
      let targetColSet = new Set<string>();

      for (const table of orderedTables) {
        if (!isSafeSqlIdent(table)) continue;
        const cols = db.prepare(`PRAGMA table_info(${table})`).all();
        const colNames = cols
          .map((row) => (typeof row.name === "string" ? row.name : ""))
          .filter((name) => isSafeSqlIdent(name));

        const candidateIdCol = ["conversation_id", "id", "cascade_id"].find((c) =>
          colNames.includes(c),
        );
        if (
          candidateIdCol &&
          (table === "conversation_summaries" ||
            colNames.includes("parent_conversation_id") ||
            colNames.includes("workspace_uris") ||
            colNames.includes("last_user_input_time"))
        ) {
          targetTable = table;
          idColumn = candidateIdCol;
          targetColSet = new Set(colNames);
          break;
        }
      }

      const summaries = new Map<string, SqliteConversationMeta>();
      const parentMap = new Map<string, string>();

      if (targetTable && idColumn && isSafeSqlIdent(targetTable) && isSafeSqlIdent(idColumn)) {
        const optionalColumns = [
          "title",
          "status",
          "parent_conversation_id",
          "nesting_depth",
          "agent_name",
          "workspace_uris",
          "last_user_input_time",
          "last_modified_time",
          "model_name",
          "model",
        ] as const;

        const selectCols: string[] = [idColumn];
        for (const col of optionalColumns) {
          if (targetColSet.has(col) && isSafeSqlIdent(col) && !selectCols.includes(col)) {
            selectCols.push(col);
          }
        }

        const rows = db
          .prepare(`SELECT ${selectCols.join(", ")} FROM ${targetTable}`)
          .all();

        for (const row of rows) {
          const rawId = row[idColumn];
          if (typeof rawId !== "string") continue;
          const convId = rawId.trim();
          if (!isSafeId(convId)) continue;

          const rawParent = row.parent_conversation_id;
          const parentId =
            typeof rawParent === "string" &&
            rawParent.trim().length > 0 &&
            isSafeId(rawParent.trim())
              ? rawParent.trim()
              : null;

          const rawDepth = row.nesting_depth;
          const nestingDepth =
            typeof rawDepth === "number" && Number.isFinite(rawDepth)
              ? Math.max(0, Math.trunc(rawDepth))
              : typeof rawDepth === "string" && /^\d+$/.test(rawDepth.trim())
                ? Number.parseInt(rawDepth.trim(), 10)
                : 0;

          const title =
            typeof row.title === "string" && row.title.trim().length > 0
              ? row.title.trim()
              : null;
          const status =
            typeof row.status === "string" && row.status.trim().length > 0
              ? row.status.trim()
              : null;
          const agentName =
            typeof row.agent_name === "string" && row.agent_name.trim().length > 0
              ? row.agent_name.trim()
              : null;
          const rawModel =
            typeof row.model_name === "string" && row.model_name.trim().length > 0
              ? row.model_name.trim()
              : typeof row.model === "string" && row.model.trim().length > 0
                ? row.model.trim()
                : null;
          const workspacePath = parseWorkspaceUrisField(row.workspace_uris);
          const lastUserInputMs = parseFlexibleTimestampMs(
            row.last_user_input_time,
          );
          const lastModifiedMs = parseFlexibleTimestampMs(row.last_modified_time);

          summaries.set(convId, {
            conversationId: convId,
            title,
            status,
            parentConversationId: parentId,
            nestingDepth,
            agentName,
            modelName: rawModel,
            workspacePath,
            lastUserInputMs,
            lastModifiedMs,
          });

          if (parentId && parentId !== convId) {
            parentMap.set(convId, parentId);
          }
        }
      }

      // Also read `conversation_parents` table when present.
      if (tableNames.includes("conversation_parents")) {
        const pCols = db.prepare("PRAGMA table_info(conversation_parents)").all();
        const pColNames = pCols
          .map((row) => (typeof row.name === "string" ? row.name : ""))
          .filter((name) => isSafeSqlIdent(name));

        const childCol = [
          "conversation_id",
          "child_conversation_id",
          "child_id",
          "id",
        ].find((c) => pColNames.includes(c));
        const parentCol = [
          "parent_conversation_id",
          "parent_id",
          "root_conversation_id",
        ].find((c) => pColNames.includes(c));

        if (
          childCol &&
          parentCol &&
          isSafeSqlIdent(childCol) &&
          isSafeSqlIdent(parentCol)
        ) {
          const pRows = db
            .prepare(`SELECT ${childCol}, ${parentCol} FROM conversation_parents`)
            .all();
          for (const row of pRows) {
            const rawChild = row[childCol];
            const rawParent = row[parentCol];
            if (typeof rawChild !== "string" || typeof rawParent !== "string") {
              continue;
            }
            const childId = rawChild.trim();
            const parentId = rawParent.trim();
            if (
              !isSafeId(childId) ||
              !isSafeId(parentId) ||
              childId === parentId
            ) {
              continue;
            }
            if (!parentMap.has(childId)) {
              parentMap.set(childId, parentId);
            }
          }
        }
      }

      const childCounts = new Map<string, number>();
      for (const [, parentId] of parentMap) {
        childCounts.set(parentId, (childCounts.get(parentId) ?? 0) + 1);
      }

      const index: SqliteConversationIndex = {
        summaries,
        parentMap,
        childCounts,
      };
      this.sqliteIndexCache = { sig, index };
      return index;
    } catch {
      this.sqliteIndexCache = null;
      return null;
    } finally {
      try {
        db?.close();
      } catch {
        // ignore close errors
      }
    }
  }

  private async resolveSessionRootFromSubagentManifests(
    conversationId: string,
  ): Promise<string | null> {
    if (!isSafeId(conversationId)) {
      return null;
    }
    const brainDir = path.join(this.antigravityRoot, "brain");
    let dirents;
    try {
      dirents = await readdir(brainDir, { withFileTypes: true });
    } catch {
      return null;
    }

    const parentCandidates = dirents
      .filter((d) => d.isDirectory() && isSafeId(d.name))
      .map((d) => d.name);

    let current = conversationId;
    const visited = new Set<string>([current]);

    for (let depth = 0; depth < MAX_PARENT_CHAIN_DEPTH; depth += 1) {
      let foundParent: string | null = null;

      for (const candidateParent of parentCandidates) {
        if (candidateParent === current || visited.has(candidateParent)) {
          continue;
        }
        const manifestPath = path.join(
          brainDir,
          candidateParent,
          ".system_generated",
          "subagents",
          `${current}.json`,
        );
        try {
          await access(manifestPath);
          foundParent = candidateParent;
          break;
        } catch {
          // not a child of this candidate
        }
      }

      if (!foundParent) {
        break;
      }

      current = foundParent;
      visited.add(current);
    }

    return current;
  }

  /**
   * Resolves workspace path from:
   * 1. `runtime.conversations[id].workspacePaths[0]` (or `.cwd`)
   * 2. SQLite `conversation_summaries.workspace_uris` (instant, avoids 512 KiB transcript scan)
   * 3. Fallback `transcript.jsonl` workspace-marker inference.
   */
  private async resolveWorkspacePath(
    conversationId: string,
    runtime?: RuntimeStore,
    sqliteIndex?: SqliteConversationIndex | null,
  ): Promise<string | null> {
    const runtimeConv = runtime?.conversations?.[conversationId];
    if (runtimeConv) {
      const fromArray = runtimeConv.workspacePaths?.find(
        (entry) => typeof entry === "string" && entry.trim().length > 0,
      );
      if (fromArray) {
        const normalized = parseWorkspaceUri(fromArray);
        if (normalized) {
          return normalized;
        }
      }
      if (typeof runtimeConv.cwd === "string" && runtimeConv.cwd.trim().length > 0) {
        const normalized = parseWorkspaceUri(runtimeConv.cwd);
        if (normalized) {
          return normalized;
        }
      }
    }

    const fromSqlite = sqliteIndex?.summaries.get(conversationId)?.workspacePath;
    if (fromSqlite) {
      return fromSqlite;
    }

    return this.inferWorkspaceFromTranscript(conversationId);
  }

  private async inferWorkspaceFromTranscript(
    conversationId: string,
  ): Promise<string | null> {
    const transcriptPath = path.join(
      this.antigravityRoot,
      "brain",
      conversationId,
      ".system_generated",
      "logs",
      "transcript.jsonl",
    );

    const chunk = await this.readTranscriptHead(transcriptPath);
    if (!chunk) {
      return null;
    }

    const explicitCandidates: string[] = [];
    const fileCandidates: string[] = [];
    let walkedNodes = 0;

    const visitValue = (value: unknown, keyName?: string): void => {
      if (walkedNodes >= MAX_JSON_WALK_NODES || value === null || value === undefined) {
        return;
      }
      walkedNodes += 1;

      if (typeof value === "string") {
        if (keyName && EXPLICIT_WORKSPACE_KEYS.has(keyName)) {
          explicitCandidates.push(value);
          return;
        }
        if (keyName && FILE_PATH_KEYS.has(keyName)) {
          fileCandidates.push(value);
          return;
        }
        // Scan inline paths in text values only when they look like paths
        if (value.includes("/") || value.includes("\\")) {
          INLINE_ABS_PATH_RE.lastIndex = 0;
          let match: RegExpExecArray | null;
          let hits = 0;
          while ((match = INLINE_ABS_PATH_RE.exec(value)) !== null && hits < 8) {
            fileCandidates.push(match[0]);
            hits += 1;
          }
        }
        return;
      }

      if (Array.isArray(value)) {
        for (const item of value) {
          if (walkedNodes >= MAX_JSON_WALK_NODES) {
            break;
          }
          visitValue(item, keyName);
        }
        return;
      }

      if (typeof value === "object") {
        for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
          if (walkedNodes >= MAX_JSON_WALK_NODES) {
            break;
          }
          visitValue(v, k);
        }
      }
    };

    const lines = chunk.split(/\r?\n/);
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) {
        continue;
      }
      try {
        const parsed: unknown = JSON.parse(trimmed);
        visitValue(parsed);
      } catch {
        // Ignore corrupt or truncated trailing JSONL line
      }
      if (walkedNodes >= MAX_JSON_WALK_NODES) {
        break;
      }
    }

    // 1. Prefer explicit workspace/cwd fields when present
    for (const raw of explicitCandidates) {
      const root = findWorkspaceRootByMarkers(raw, this.antigravityRootNorm);
      if (root) {
        return root;
      }
    }

    // 2. Vote across inferred roots from referenced file paths
    const votes = new Map<string, number>();
    for (const raw of fileCandidates) {
      const root = findWorkspaceRootByMarkers(raw, this.antigravityRootNorm);
      if (root) {
        votes.set(root, (votes.get(root) ?? 0) + 1);
      }
    }

    let bestRoot: string | null = null;
    let bestCount = 0;
    for (const [root, count] of votes) {
      if (
        count > bestCount ||
        (count === bestCount && bestRoot !== null && root.length > bestRoot.length)
      ) {
        bestRoot = root;
        bestCount = count;
      }
    }

    return bestRoot;
  }

  private async readTranscriptHead(transcriptPath: string): Promise<string | null> {
    let handle;
    try {
      handle = await open(transcriptPath, "r");
      const info = await handle.stat();
      if (!info.isFile() || info.size === 0) {
        return null;
      }
      const bytesToRead = Math.min(info.size, MAX_TRANSCRIPT_SCAN_BYTES);
      const buffer = Buffer.alloc(bytesToRead);
      const { bytesRead } = await handle.read(buffer, 0, bytesToRead, 0);
      return buffer.subarray(0, bytesRead).toString("utf8");
    } catch {
      return null;
    } finally {
      try {
        await handle?.close();
      } catch {
        // ignore close errors
      }
    }
  }
}
