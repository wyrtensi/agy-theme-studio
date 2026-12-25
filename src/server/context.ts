import { existsSync, statSync } from "node:fs";
import { access, open, readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";

import { parseAnnotationPbtxt } from "./pbtxt.ts";
import {
  isSafeId,
  normalizeWorkspacePath,
  resolveAntigravityRoot,
} from "../shared/paths.ts";
import type { RuntimeStore } from "../shared/types.ts";

export type ActiveContextSource = "annotations" | "runtime";

export interface ActiveContext {
  conversationId: string;
  title: string | null;
  sessionRootId: string | null;
  workspacePath: string | null;
  lastUserViewMs: number | null;
  source: ActiveContextSource;
}

export interface ConversationSummary {
  conversationId: string;
  title: string | null;
  lastUserViewMs: number | null;
  sessionRootId: string | null;
  workspacePath: string | null;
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

const WORKSPACE_MARKERS = [".git", "package.json", "AGENTS.md"] as const;
const MAX_WORKSPACE_WALK_LEVELS = 6;
const MAX_PARENT_CHAIN_DEPTH = 16;
const MAX_TRANSCRIPT_SCAN_BYTES = 512 * 1024;
const MAX_JSON_WALK_NODES = 4000;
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

  constructor(options?: ContextResolverOptions) {
    this.antigravityRoot = path.resolve(
      options?.antigravityRoot ?? resolveAntigravityRoot(),
    );
    this.antigravityRootNorm = normalizeWorkspacePath(this.antigravityRoot);
    this.loadSqliteFn = options?.loadSqlite ?? defaultLoadSqlite;
  }

  /**
   * Discovers the currently active user-viewed conversation by scanning
   * `annotations/*.pbtxt` for the newest `last_user_view_time`.
   * Never throws when `annotations/`, `node:sqlite`, or `transcript.jsonl` is absent.
   */
  async discoverActiveConversation(
    runtime: RuntimeStore,
    opts?: { allowRuntimeFallback?: boolean },
  ): Promise<ActiveContext | null> {
    try {
      const scanned = await this.scanAnnotations();
      const top = scanned[0];

      if (top) {
        const [sessionRootId, workspacePath] = await Promise.all([
          this.resolveSessionRootId(top.conversationId),
          this.resolveWorkspacePath(top.conversationId, runtime),
        ]);

        return {
          conversationId: top.conversationId,
          title: top.title,
          sessionRootId,
          workspacePath,
          lastUserViewMs: top.lastUserViewMs,
          source: "annotations",
        };
      }

      if (opts?.allowRuntimeFallback) {
        const fallbackId = runtime?.lastActiveConversationId;
        if (fallbackId && isSafeId(fallbackId)) {
          const conv = runtime.conversations?.[fallbackId];
          if (conv) {
            const [sessionRootId, workspacePath] = await Promise.all([
              this.resolveSessionRootId(fallbackId),
              this.resolveWorkspacePath(fallbackId, runtime),
            ]);
            return {
              conversationId: fallbackId,
              title: null,
              sessionRootId,
              workspacePath,
              lastUserViewMs: null,
              source: "runtime",
            };
          }
        }
      }

      return null;
    } catch {
      return null;
    }
  }

  /**
   * Lists recently viewed annotated conversations sorted newest-first.
   */
  async listRecentConversations(
    limit = 20,
    runtime?: RuntimeStore,
  ): Promise<ConversationSummary[]> {
    if (!Number.isFinite(limit) || limit <= 0) {
      return [];
    }

    try {
      const scanned = await this.scanAnnotations();
      const slice = scanned.slice(0, Math.floor(limit));

      return await Promise.all(
        slice.map(async (entry): Promise<ConversationSummary> => {
          const [sessionRootId, workspacePath] = await Promise.all([
            this.resolveSessionRootId(entry.conversationId),
            this.resolveWorkspacePath(entry.conversationId, runtime),
          ]);
          return {
            conversationId: entry.conversationId,
            title: entry.title,
            lastUserViewMs: entry.lastUserViewMs,
            sessionRootId,
            workspacePath,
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

    for (const dirent of dirents) {
      if (!dirent.isFile() || !dirent.name.endsWith(".pbtxt")) {
        continue;
      }

      const conversationId = dirent.name.slice(0, -".pbtxt".length);
      if (!isSafeId(conversationId)) {
        continue;
      }

      const fullPath = path.join(annotationsDir, dirent.name);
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
      content = await readFile(filePath, "utf8");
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

  /**
   * Walks up parent links to determine the root session conversation ID.
   * Uses read-only `node:sqlite` on `conversation_summaries.db` first,
   * falling back to `brain/<parent>/.system_generated/subagents/<child>.json`.
   */
  private async resolveSessionRootId(conversationId: string): Promise<string> {
    const sqliteRoot = await this.resolveSessionRootFromSqlite(conversationId);
    if (sqliteRoot && sqliteRoot !== conversationId) {
      return sqliteRoot;
    }

    const manifestRoot = await this.resolveSessionRootFromSubagentManifests(
      conversationId,
    );
    return manifestRoot ?? sqliteRoot ?? conversationId;
  }

  private async resolveSessionRootFromSqlite(
    conversationId: string,
  ): Promise<string | null> {
    const dbPath = path.join(this.antigravityRoot, "conversation_summaries.db");
    if (!existsSync(dbPath)) {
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

      let targetTable: string | null = null;
      let idColumn: string | null = null;

      const preferredTables = [
        "conversation_summaries",
        "conversations",
        "summaries",
      ];
      const tableNames = tables
        .map((row) => (typeof row.name === "string" ? row.name : ""))
        .filter((name) => isSafeSqlIdent(name));

      const orderedTables = [
        ...preferredTables.filter((t) => tableNames.includes(t)),
        ...tableNames.filter((t) => !preferredTables.includes(t)),
      ];

      for (const table of orderedTables) {
        const cols = db.prepare(`PRAGMA table_info(${table})`).all();
        const colNames = cols
          .map((row) => (typeof row.name === "string" ? row.name : ""))
          .filter((name) => isSafeSqlIdent(name));

        if (!colNames.includes("parent_conversation_id")) {
          continue;
        }
        const candidateIdCol = ["conversation_id", "id", "cascade_id"].find((c) =>
          colNames.includes(c),
        );
        if (candidateIdCol) {
          targetTable = table;
          idColumn = candidateIdCol;
          break;
        }
      }

      if (!targetTable || !idColumn) {
        return null;
      }

      const stmt = db.prepare(
        `SELECT parent_conversation_id FROM ${targetTable} WHERE ${idColumn} = ? LIMIT 1`,
      );

      let current = conversationId;
      let foundAnyRow = false;
      const visited = new Set<string>([current]);

      for (let depth = 0; depth < MAX_PARENT_CHAIN_DEPTH; depth += 1) {
        const row = stmt.get(current);
        if (!row) {
          break;
        }
        foundAnyRow = true;
        const parent = row.parent_conversation_id;
        if (
          typeof parent !== "string" ||
          !parent.trim() ||
          !isSafeId(parent.trim()) ||
          visited.has(parent.trim())
        ) {
          break;
        }
        current = parent.trim();
        visited.add(current);
      }

      return foundAnyRow ? current : null;
    } catch {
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
   * Resolves workspace path from `runtime.conversations[id].workspacePaths[0]`
   * (or `.cwd`), falling back to `transcript.jsonl` workspace-marker inference.
   */
  private async resolveWorkspacePath(
    conversationId: string,
    runtime?: RuntimeStore,
  ): Promise<string | null> {
    const runtimeConv = runtime?.conversations?.[conversationId];
    if (runtimeConv) {
      const fromArray = runtimeConv.workspacePaths?.find(
        (entry) => typeof entry === "string" && entry.trim().length > 0,
      );
      if (fromArray) {
        const normalized = normalizeWorkspacePath(fromArray);
        if (normalized) {
          return normalized;
        }
      }
      if (typeof runtimeConv.cwd === "string" && runtimeConv.cwd.trim().length > 0) {
        const normalized = normalizeWorkspacePath(runtimeConv.cwd);
        if (normalized) {
          return normalized;
        }
      }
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
