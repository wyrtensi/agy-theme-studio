import { isSafeId, normalizeWorkspacePath } from "../shared/paths.ts";
import type {
  ModePairPin,
  PinScope,
  PinsStore,
  ThemeMode,
} from "../shared/types.ts";

export const DEFAULT_MODE_PRESET_IDS: Readonly<Record<ThemeMode, string>> = {
  dark: "deep-indigo",
  light: "alabaster-daylight",
};

export interface PinContext {
  conversationId?: string | null;
  sessionRootId?: string | null;
  workspacePath?: string | null;
}

export interface ResolvedPin {
  presetId: string;
  matchedScope: PinScope;
  matchedKey: string | null;
}

function isWorkspacePrefix(prefixNorm: string, targetNorm: string): boolean {
  if (!prefixNorm || !targetNorm) {
    return false;
  }
  if (targetNorm === prefixNorm) {
    return true;
  }
  if (prefixNorm.endsWith("/")) {
    return targetNorm.startsWith(prefixNorm);
  }
  return targetNorm.startsWith(prefixNorm + "/");
}

function pickValidPresetId(
  pair: ModePairPin | undefined,
  mode: ThemeMode,
  availableIds: ReadonlySet<string>,
): string | null {
  const candidate = pair?.[mode];
  if (typeof candidate === "string" && candidate.length > 0 && availableIds.has(candidate)) {
    return candidate;
  }
  return null;
}

function resolveDefaultPresetId(
  mode: ThemeMode,
  availableIds: ReadonlySet<string>,
  fallbackId?: string,
): string {
  if (fallbackId && availableIds.has(fallbackId)) {
    return fallbackId;
  }
  const builtInDefault = DEFAULT_MODE_PRESET_IDS[mode];
  if (availableIds.has(builtInDefault)) {
    return builtInDefault;
  }
  for (const id of availableIds) {
    return id;
  }
  return fallbackId ?? builtInDefault;
}

/**
 * Resolves the effective preset ID for a single theme mode (`dark` or `light`)
 * using strict precedence:
 *   `chat[mode]` > `session[mode]` > longest normalized prefix in `project[mode]` > `global[mode]` > default mode preset.
 *
 * Stale or deleted preset IDs (not present in `availableIds`) are silently skipped
 * so resolution falls back cleanly down the chain.
 */
export function resolvePinnedPreset(
  pins: PinsStore,
  ctx: PinContext,
  mode: ThemeMode,
  availableIds: ReadonlySet<string>,
  fallbackId?: string,
): ResolvedPin {
  // 1. Chat scope
  const conversationId = ctx.conversationId?.trim();
  if (conversationId) {
    const chatHit = pickValidPresetId(pins.chats[conversationId], mode, availableIds);
    if (chatHit) {
      return {
        presetId: chatHit,
        matchedScope: "chat",
        matchedKey: conversationId,
      };
    }
  }

  // 2. Session scope
  const sessionRootId = ctx.sessionRootId?.trim();
  if (sessionRootId) {
    const sessionHit = pickValidPresetId(
      pins.sessions[sessionRootId],
      mode,
      availableIds,
    );
    if (sessionHit) {
      return {
        presetId: sessionHit,
        matchedScope: "session",
        matchedKey: sessionRootId,
      };
    }
  }

  // 3. Project scope (longest normalized path-segment prefix match)
  const rawWorkspace = ctx.workspacePath?.trim();
  if (rawWorkspace) {
    const targetNorm = normalizeWorkspacePath(rawWorkspace);
    if (targetNorm) {
      let best: { presetId: string; normKey: string } | null = null;

      for (const [rawKey, pair] of Object.entries(pins.projects)) {
        const candidateId = pickValidPresetId(pair, mode, availableIds);
        if (!candidateId) {
          continue;
        }
        const normKey = normalizeWorkspacePath(rawKey);
        if (!normKey || !isWorkspacePrefix(normKey, targetNorm)) {
          continue;
        }
        if (
          best === null ||
          normKey.length > best.normKey.length ||
          (normKey.length === best.normKey.length && normKey < best.normKey)
        ) {
          best = { presetId: candidateId, normKey };
        }
      }

      if (best) {
        return {
          presetId: best.presetId,
          matchedScope: "project",
          matchedKey: best.normKey,
        };
      }
    }
  }

  // 4. Global scope
  const globalHit = pickValidPresetId(pins.global, mode, availableIds);
  if (globalHit) {
    return {
      presetId: globalHit,
      matchedScope: "global",
      matchedKey: null,
    };
  }

  // 5. Fallback / mode default
  return {
    presetId: resolveDefaultPresetId(mode, availableIds, fallbackId),
    matchedScope: "global",
    matchedKey: null,
  };
}

function mergeModePair(existing: ModePairPin | undefined, patch: ModePairPin): ModePairPin {
  const merged: ModePairPin = {};
  const nextDark = patch.dark !== undefined ? patch.dark : existing?.dark;
  const nextLight = patch.light !== undefined ? patch.light : existing?.light;
  if (typeof nextDark === "string" && nextDark.length > 0) {
    merged.dark = nextDark;
  }
  if (typeof nextLight === "string" && nextLight.length > 0) {
    merged.light = nextLight;
  }
  return merged;
}

/**
 * Immutably sets or merges a `{ dark?, light? }` pin at the requested scope.
 */
export function setPin(
  pins: PinsStore,
  scope: PinScope,
  key: string,
  patch: ModePairPin,
): PinsStore {
  if (scope === "global") {
    return {
      ...pins,
      global: mergeModePair(pins.global, patch),
    };
  }

  if (scope === "project") {
    const normKey = normalizeWorkspacePath(key);
    if (!normKey) {
      throw new Error("Project pin key must be a non-empty workspace path");
    }

    const nextProjects: Record<string, ModePairPin> = {};
    let existing: ModePairPin | undefined;

    for (const [rawKey, pair] of Object.entries(pins.projects)) {
      if (normalizeWorkspacePath(rawKey) === normKey) {
        existing = mergeModePair(existing, pair);
      } else {
        nextProjects[rawKey] = { ...pair };
      }
    }

    const merged = mergeModePair(existing, patch);
    if (merged.dark !== undefined || merged.light !== undefined) {
      nextProjects[normKey] = merged;
    }

    return {
      ...pins,
      projects: nextProjects,
    };
  }

  const trimmedKey = key.trim();
  if (!isSafeId(trimmedKey)) {
    throw new Error(`Invalid ${scope} pin key: "${key}"`);
  }

  if (scope === "session") {
    const merged = mergeModePair(pins.sessions[trimmedKey], patch);
    const nextSessions = { ...pins.sessions };
    if (merged.dark !== undefined || merged.light !== undefined) {
      nextSessions[trimmedKey] = merged;
    }
    return {
      ...pins,
      sessions: nextSessions,
    };
  }

  const merged = mergeModePair(pins.chats[trimmedKey], patch);
  const nextChats = { ...pins.chats };
  if (merged.dark !== undefined || merged.light !== undefined) {
    nextChats[trimmedKey] = merged;
  }
  return {
    ...pins,
    chats: nextChats,
  };
}

function omitMode(pair: ModePairPin | undefined, mode: ThemeMode): ModePairPin {
  if (!pair) {
    return {};
  }
  const next: ModePairPin = {};
  if (mode !== "dark" && pair.dark !== undefined) {
    next.dark = pair.dark;
  }
  if (mode !== "light" && pair.light !== undefined) {
    next.light = pair.light;
  }
  return next;
}

/**
 * Immutably removes either one mode (`dark` | `light`) or the entire pin entry
 * for the given scope and key.
 */
export function removePin(
  pins: PinsStore,
  scope: PinScope,
  key: string,
  mode?: ThemeMode,
): PinsStore {
  if (scope === "global") {
    return {
      ...pins,
      global: mode ? omitMode(pins.global, mode) : {},
    };
  }

  if (scope === "project") {
    const normKey = normalizeWorkspacePath(key);
    if (!normKey) {
      return pins;
    }

    const nextProjects: Record<string, ModePairPin> = {};
    for (const [rawKey, pair] of Object.entries(pins.projects)) {
      if (normalizeWorkspacePath(rawKey) !== normKey) {
        nextProjects[rawKey] = { ...pair };
        continue;
      }
      if (mode) {
        const remaining = omitMode(pair, mode);
        if (remaining.dark !== undefined || remaining.light !== undefined) {
          nextProjects[normKey] = remaining;
        }
      }
    }

    return {
      ...pins,
      projects: nextProjects,
    };
  }

  const trimmedKey = key.trim();
  if (!trimmedKey) {
    return pins;
  }

  if (scope === "session") {
    if (!(trimmedKey in pins.sessions)) {
      return pins;
    }
    const nextSessions = { ...pins.sessions };
    if (mode) {
      const remaining = omitMode(nextSessions[trimmedKey], mode);
      if (remaining.dark !== undefined || remaining.light !== undefined) {
        nextSessions[trimmedKey] = remaining;
      } else {
        delete nextSessions[trimmedKey];
      }
    } else {
      delete nextSessions[trimmedKey];
    }
    return {
      ...pins,
      sessions: nextSessions,
    };
  }

  if (!(trimmedKey in pins.chats)) {
    return pins;
  }
  const nextChats = { ...pins.chats };
  if (mode) {
    const remaining = omitMode(nextChats[trimmedKey], mode);
    if (remaining.dark !== undefined || remaining.light !== undefined) {
      nextChats[trimmedKey] = remaining;
    } else {
      delete nextChats[trimmedKey];
    }
  } else {
    delete nextChats[trimmedKey];
  }
  return {
    ...pins,
    chats: nextChats,
  };
}
