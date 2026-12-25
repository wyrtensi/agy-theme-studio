import { existsSync, realpathSync } from "node:fs";
import os from "node:os";
import path from "node:path";

export const RESERVED_THEME_LABELS: ReadonlySet<string> = new Set([
  "Default",
  "Default Dark",
  "Default Light",
  "Legacy Dark",
  "Legacy Light",
  "Catppuccin",
  "Everforest",
  "Gruvbox Material",
  "Dracula",
  "Monokai",
  "Nord",
  "One Dark Pro",
  "One Light",
  "Solarized Dark",
  "Solarized Light",
  "Tokyo Night",
  "Vesper",
]);

const SAFE_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/;
const WINDOWS_RESERVED_DEVICE_RE = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;
const WINDOWS_DRIVE_PREFIX_RE = /^[a-zA-Z]:/;
const FORBIDDEN_PROTOTYPE_KEYS: ReadonlySet<string> = new Set([
  "__proto__",
  "constructor",
  "prototype",
  "toString",
  "valueOf",
  "hasOwnProperty",
  "isPrototypeOf",
  "propertyIsEnumerable",
  "toLocaleString",
  "__defineGetter__",
  "__defineSetter__",
  "__lookupGetter__",
  "__lookupSetter__",
]);

export function resolveAntigravityRoot(opts?: {
  env?: NodeJS.ProcessEnv;
  homeDir?: string;
}): string {
  const env = opts?.env ?? process.env;
  const direct = env.ANTIGRAVITY_DIR?.trim() || env.ANTIGRAVITY_HOME?.trim();
  if (direct) {
    return path.resolve(direct);
  }
  const geminiHome = env.GEMINI_HOME?.trim();
  if (geminiHome) {
    return path.resolve(geminiHome, "antigravity");
  }
  const homeDir = opts?.homeDir ?? os.homedir();
  return path.resolve(homeDir, ".gemini", "antigravity");
}

export function resolvePluginDataDir(opts?: {
  cliDataDir?: string;
  env?: NodeJS.ProcessEnv;
  homeDir?: string;
}): string {
  const cli = opts?.cliDataDir?.trim();
  if (cli) {
    return path.resolve(cli);
  }
  const env = opts?.env ?? process.env;
  const envData = env.PLUGIN_DATA?.trim();
  if (envData) {
    return path.resolve(envData);
  }
  return path.resolve(
    resolveAntigravityRoot(opts),
    "plugin_data",
    "agy-theme-studio",
  );
}

export function isSafeId(id: string): boolean {
  if (typeof id !== "string" || id.length === 0 || id.length > 128) {
    return false;
  }
  if (id.includes("\0") || id.includes("..")) {
    return false;
  }
  if (!SAFE_ID_RE.test(id)) {
    return false;
  }
  if (WINDOWS_RESERVED_DEVICE_RE.test(id)) {
    return false;
  }
  if (FORBIDDEN_PROTOTYPE_KEYS.has(id)) {
    return false;
  }
  return true;
}

export function normalizeWorkspacePath(raw: string): string {
  if (typeof raw !== "string") {
    return "";
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return "";
  }

  let normalized = trimmed.replace(/\\/g, "/");
  // Preserve UNC leading // if present, collapse repeated slashes elsewhere.
  if (normalized.startsWith("//")) {
    normalized = "//" + normalized.slice(2).replace(/\/+/g, "/");
  } else {
    normalized = normalized.replace(/\/+/g, "/");
  }

  // Bare Windows drive like "C:" -> "c:/"
  if (/^[a-zA-Z]:$/.test(normalized)) {
    return normalized.toLowerCase() + "/";
  }

  const isWindowsDrive = WINDOWS_DRIVE_PREFIX_RE.test(normalized);
  if (isWindowsDrive) {
    normalized = normalized.toLowerCase();
  }

  // Strip trailing slashes except root "/" or Windows drive root "c:/"
  while (
    normalized.length > 1 &&
    normalized.endsWith("/") &&
    !(isWindowsDrive && normalized.length === 3)
  ) {
    normalized = normalized.slice(0, -1);
  }

  return normalized;
}

function isWithinRoot(rootPath: string, candidatePath: string): boolean {
  const caseInsensitive = process.platform === "win32";
  const normRoot = caseInsensitive ? rootPath.toLowerCase() : rootPath;
  const normCandidate = caseInsensitive
    ? candidatePath.toLowerCase()
    : candidatePath;

  if (normCandidate === normRoot) {
    return true;
  }
  const prefix = normRoot.endsWith(path.sep) ? normRoot : normRoot + path.sep;
  return normCandidate.startsWith(prefix);
}

function findNearestExistingAncestor(targetPath: string): string | null {
  let current = targetPath;
  while (true) {
    if (existsSync(current)) {
      return current;
    }
    const parent = path.dirname(current);
    if (parent === current) {
      return null;
    }
    current = parent;
  }
}

export function resolveSafeSubpath(
  rootDir: string,
  relPath: string,
): string | null {
  if (typeof rootDir !== "string" || typeof relPath !== "string") {
    return null;
  }
  if (!rootDir.trim() || !relPath.trim()) {
    return null;
  }
  if (rootDir.includes("\0") || relPath.includes("\0")) {
    return null;
  }
  if (
    path.isAbsolute(relPath) ||
    relPath.startsWith("/") ||
    relPath.startsWith("\\") ||
    WINDOWS_DRIVE_PREFIX_RE.test(relPath)
  ) {
    return null;
  }

  const segments = relPath.split(/[\\/]+/);
  for (const seg of segments) {
    if (seg === "..") {
      return null;
    }
  }

  const resolvedRoot = path.resolve(rootDir);
  const candidate = path.resolve(resolvedRoot, relPath);

  if (!isWithinRoot(resolvedRoot, candidate)) {
    return null;
  }

  // Guard against symlinks or junctions inside rootDir escaping outside rootDir.
  if (existsSync(resolvedRoot)) {
    let realRoot: string;
    try {
      realRoot = realpathSync(resolvedRoot);
    } catch {
      return null;
    }

    const existingAncestor = findNearestExistingAncestor(candidate);
    if (existingAncestor) {
      let realAncestor: string;
      try {
        realAncestor = realpathSync(existingAncestor);
      } catch {
        return null;
      }
      if (!isWithinRoot(realRoot, realAncestor)) {
        return null;
      }
    }
  }

  return candidate;
}
