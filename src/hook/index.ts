import { randomBytes } from "node:crypto";
import {
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  isSafeId,
  normalizeWorkspacePath,
  resolvePluginDataDir,
} from "../shared/paths.ts";
import type {
  BaseStatus,
  EffectPulse,
  RuntimeConversationState,
  RuntimeStore,
} from "../shared/types.ts";

export interface HookPayload {
  event?: string;
  hookEventName?: string;
  hook_event_name?: string;
  type?: string;
  conversationId?: string;
  conversation_id?: string;
  sessionId?: string;
  session_id?: string;
  workspacePaths?: string[];
  workspace_paths?: string[];
  cwd?: string;
  modelName?: string;
  model_name?: string;
  invocationNum?: number;
  invocation_num?: number;
  terminationReason?: string;
  termination_reason?: string;
  parentConversationId?: string;
  parent_conversation_id?: string;
  isSubagent?: boolean;
  is_subagent?: boolean;
  source?: string;
  triggerSource?: string;
  trigger_source?: string;
  error?: unknown;
}

const DEFAULT_COOLDOWN_MS = 4000;
const MESSAGE_PULSE_DURATION_MS = 2800;
const MAX_STORED_CONVERSATIONS = 50;
const STDIN_TIMEOUT_MS = 2000;

function extractEventName(payload: HookPayload): string | null {
  const raw =
    payload.event ??
    payload.hookEventName ??
    payload.hook_event_name ??
    payload.type;
  return typeof raw === "string" && raw.trim().length > 0 ? raw.trim() : null;
}

function extractConversationId(payload: HookPayload): string | null {
  const raw =
    payload.conversationId ??
    payload.conversation_id ??
    payload.sessionId ??
    payload.session_id;
  if (typeof raw !== "string") {
    return null;
  }
  const trimmed = raw.trim();
  return isSafeId(trimmed) ? trimmed : null;
}

function extractWorkspacePaths(payload: HookPayload): string[] | undefined {
  const raw = payload.workspacePaths ?? payload.workspace_paths;
  if (!Array.isArray(raw)) {
    return undefined;
  }
  const cleaned = raw
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
  return cleaned;
}

function extractInvocationNum(payload: HookPayload): number | undefined {
  const raw = payload.invocationNum ?? payload.invocation_num;
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return raw;
  }
  return undefined;
}

function extractTerminationReason(payload: HookPayload): string | undefined {
  const raw = payload.terminationReason ?? payload.termination_reason;
  return typeof raw === "string" && raw.trim().length > 0
    ? raw.trim().toUpperCase()
    : undefined;
}

function extractModelName(payload: HookPayload): string | undefined {
  const raw = payload.modelName ?? payload.model_name;
  return typeof raw === "string" && raw.trim().length > 0 ? raw.trim() : undefined;
}

function extractCwd(payload: HookPayload): string | undefined {
  return typeof payload.cwd === "string" && payload.cwd.trim().length > 0
    ? payload.cwd.trim()
    : undefined;
}

function isSubagentPayload(payload: HookPayload): boolean {
  if (payload.isSubagent === true || payload.is_subagent === true) {
    return true;
  }
  const parent = payload.parentConversationId ?? payload.parent_conversation_id;
  if (typeof parent === "string" && parent.trim().length > 0) {
    return true;
  }
  const rawSrc = (payload.triggerSource ?? payload.trigger_source ?? payload.source ?? "")
    .trim()
    .toLowerCase();
  return rawSrc === "subagent";
}

function isNonUserTriggerSource(payload: HookPayload): boolean {
  const rawSrc = (payload.triggerSource ?? payload.trigger_source ?? payload.source ?? "")
    .trim()
    .toLowerCase();
  return (
    rawSrc === "system" ||
    rawSrc === "subagent" ||
    rawSrc === "background" ||
    rawSrc === "timer" ||
    rawSrc === "cron" ||
    rawSrc === "notification"
  );
}

function sameWorkspaceList(left: readonly string[], right: readonly string[]): boolean {
  if (left.length !== right.length) {
    return false;
  }
  for (let i = 0; i < left.length; i += 1) {
    if (normalizeWorkspacePath(left[i] ?? "") !== normalizeWorkspacePath(right[i] ?? "")) {
      return false;
    }
  }
  return true;
}

function sameOptionalPath(left: string | undefined, right: string | undefined): boolean {
  if (left === right) {
    return true;
  }
  if (!left || !right) {
    return false;
  }
  return normalizeWorkspacePath(left) === normalizeWorkspacePath(right);
}

function mapStopTerminationToStatus(reason: string | undefined): BaseStatus {
  switch (reason) {
    case "NO_TOOL_CALL":
      return "done";
    case "ERROR":
      return "error";
    case "USER_CANCELED":
      return "canceled";
    default:
      return "idle";
  }
}

function createMessageSentPulse(nowMs: number): EffectPulse {
  const nonce = `msg-${nowMs}-${randomBytes(4).toString("hex")}`;
  return {
    nonce,
    trigger: "messageSent",
    animation: "waterRippleUp",
    durationMs: MESSAGE_PULSE_DURATION_MS,
    createdAt: nowMs,
    expiresAt: nowMs + MESSAGE_PULSE_DURATION_MS,
  };
}

function pruneConversations(
  conversations: Record<string, RuntimeConversationState>,
  keepId: string,
): Record<string, RuntimeConversationState> {
  const entries = Object.entries(conversations);
  if (entries.length <= MAX_STORED_CONVERSATIONS) {
    return conversations;
  }

  entries.sort((a, b) => {
    if (a[0] === keepId) return -1;
    if (b[0] === keepId) return 1;
    return b[1].lastEventAt - a[1].lastEventAt;
  });

  const kept: Record<string, RuntimeConversationState> = {};
  for (const [id, state] of entries.slice(0, MAX_STORED_CONVERSATIONS)) {
    kept[id] = state;
  }
  return kept;
}

/**
 * Pure hook state transition processor.
 * Returns `{ next, changed }` where `changed === false` signals the CLI
 * to skip writing `runtime.json` to disk.
 */
export function processHookEvent(
  payload: HookPayload,
  runtime: RuntimeStore,
  nowMs: number,
  cooldownMs: number = DEFAULT_COOLDOWN_MS,
): { next: RuntimeStore; changed: boolean } {
  if (!payload || typeof payload !== "object") {
    return { next: runtime, changed: false };
  }

  const eventName = extractEventName(payload);
  const conversationId = extractConversationId(payload);
  if (!eventName || !conversationId) {
    return { next: runtime, changed: false };
  }

  const ts = Number.isFinite(nowMs) && nowMs >= 0 ? Math.trunc(nowMs) : 0;
  const effectiveCooldown =
    Number.isFinite(cooldownMs) && cooldownMs >= 0
      ? cooldownMs
      : DEFAULT_COOLDOWN_MS;

  const existing = runtime.conversations[conversationId];
  const incomingWorkspaces = extractWorkspacePaths(payload);
  const incomingCwd = extractCwd(payload);
  const incomingModel = extractModelName(payload);

  const nextWorkspacePaths =
    incomingWorkspaces && incomingWorkspaces.length > 0
      ? incomingWorkspaces
      : existing?.workspacePaths ?? [];
  const nextCwd = incomingCwd ?? existing?.cwd;
  const nextModel = incomingModel ?? existing?.modelName;

  const workspaceChanged =
    !existing ||
    !sameWorkspaceList(existing.workspacePaths, nextWorkspacePaths) ||
    !sameOptionalPath(existing.cwd, nextCwd) ||
    existing.modelName !== nextModel;

  if (eventName === "SessionStart") {
    const subagent = isSubagentPayload(payload);
    const nextActiveId = subagent
      ? runtime.lastActiveConversationId
      : conversationId;
    const effectiveActiveChanged =
      runtime.lastActiveConversationId !== nextActiveId;
    const statusChanged = !existing || existing.baseStatus !== "idle";
    const sessionStartChanged =
      !existing || existing.lastSessionStartAt !== ts;

    if (
      !statusChanged &&
      !workspaceChanged &&
      !effectiveActiveChanged &&
      !sessionStartChanged
    ) {
      return { next: runtime, changed: false };
    }

    const updatedConv: RuntimeConversationState = {
      conversationId,
      workspacePaths: nextWorkspacePaths,
      ...(nextCwd !== undefined ? { cwd: nextCwd } : {}),
      ...(nextModel !== undefined ? { modelName: nextModel } : {}),
      baseStatus: "idle",
      statusChangedAt: statusChanged ? ts : existing.statusChangedAt,
      lastEventAt: ts,
      ...(existing?.lastMessagePulseAt !== undefined
        ? { lastMessagePulseAt: existing.lastMessagePulseAt }
        : {}),
      lastSessionStartAt: ts,
      pulse: existing?.pulse && existing.pulse.expiresAt > ts ? existing.pulse : null,
    };

    return {
      changed: true,
      next: {
        schemaVersion: 1,
        updatedAt: ts,
        ...(nextActiveId !== undefined
          ? { lastActiveConversationId: nextActiveId }
          : {}),
        conversations: pruneConversations(
          {
            ...runtime.conversations,
            [conversationId]: updatedConv,
          },
          conversationId,
        ),
      },
    };
  }

  if (eventName === "PreInvocation") {
    const invocationNum = extractInvocationNum(payload);
    const subagent = isSubagentPayload(payload);
    const nonUserSource = isNonUserTriggerSource(payload);
    const statusChanged = !existing || existing.baseStatus !== "working";
    const isInitialTurn = invocationNum === 0;
    const lastPulseAt = existing?.lastMessagePulseAt ?? 0;
    const activePulse =
      existing?.pulse && existing.pulse.expiresAt > ts ? existing.pulse : null;
    const shouldEmitMessagePulse =
      isInitialTurn &&
      !subagent &&
      !nonUserSource &&
      activePulse === null &&
      ts - lastPulseAt >= effectiveCooldown;

    const nextActiveId = subagent
      ? runtime.lastActiveConversationId
      : conversationId;
    const effectiveActiveChanged = runtime.lastActiveConversationId !== nextActiveId;

    if (
      !shouldEmitMessagePulse &&
      !statusChanged &&
      !workspaceChanged &&
      !effectiveActiveChanged
    ) {
      return { next: runtime, changed: false };
    }

    const nextPulse = shouldEmitMessagePulse
      ? createMessageSentPulse(ts)
      : activePulse;

    const updatedConv: RuntimeConversationState = {
      conversationId,
      workspacePaths: nextWorkspacePaths,
      ...(nextCwd !== undefined ? { cwd: nextCwd } : {}),
      ...(nextModel !== undefined ? { modelName: nextModel } : {}),
      baseStatus: "working",
      statusChangedAt: statusChanged ? ts : existing.statusChangedAt,
      lastEventAt: ts,
      ...(shouldEmitMessagePulse
        ? { lastMessagePulseAt: ts }
        : existing?.lastMessagePulseAt !== undefined
          ? { lastMessagePulseAt: existing.lastMessagePulseAt }
          : {}),
      ...(existing?.lastSessionStartAt !== undefined
        ? { lastSessionStartAt: existing.lastSessionStartAt }
        : {}),
      pulse: nextPulse,
    };

    return {
      changed: true,
      next: {
        schemaVersion: 1,
        updatedAt: ts,
        ...(nextActiveId !== undefined
          ? { lastActiveConversationId: nextActiveId }
          : {}),
        conversations: pruneConversations(
          {
            ...runtime.conversations,
            [conversationId]: updatedConv,
          },
          conversationId,
        ),
      },
    };
  }

  if (eventName === "Stop") {
    const subagent = isSubagentPayload(payload);
    const nextActiveId = subagent
      ? runtime.lastActiveConversationId
      : conversationId;
    const effectiveActiveChanged =
      runtime.lastActiveConversationId !== nextActiveId;
    const reason = extractTerminationReason(payload);
    const nextStatus = mapStopTerminationToStatus(reason);
    const statusChanged = !existing || existing.baseStatus !== nextStatus;

    if (!statusChanged && !workspaceChanged && !effectiveActiveChanged) {
      return { next: runtime, changed: false };
    }

    const activePulse =
      existing?.pulse && existing.pulse.expiresAt > ts ? existing.pulse : null;

    const updatedConv: RuntimeConversationState = {
      conversationId,
      workspacePaths: nextWorkspacePaths,
      ...(nextCwd !== undefined ? { cwd: nextCwd } : {}),
      ...(nextModel !== undefined ? { modelName: nextModel } : {}),
      baseStatus: nextStatus,
      statusChangedAt: ts,
      lastEventAt: ts,
      ...(existing?.lastMessagePulseAt !== undefined
        ? { lastMessagePulseAt: existing.lastMessagePulseAt }
        : {}),
      ...(existing?.lastSessionStartAt !== undefined
        ? { lastSessionStartAt: existing.lastSessionStartAt }
        : {}),
      pulse: activePulse,
    };

    return {
      changed: true,
      next: {
        schemaVersion: 1,
        updatedAt: ts,
        ...(nextActiveId !== undefined
          ? { lastActiveConversationId: nextActiveId }
          : {}),
        conversations: pruneConversations(
          {
            ...runtime.conversations,
            [conversationId]: updatedConv,
          },
          conversationId,
        ),
      },
    };
  }

  return { next: runtime, changed: false };
}

function emptyRuntimeStore(): RuntimeStore {
  return {
    schemaVersion: 1,
    updatedAt: 0,
    conversations: {},
  };
}

function readRuntimeStoreSafe(runtimePath: string): RuntimeStore {
  try {
    const raw = readFileSync(runtimePath, "utf8");
    const parsed: unknown = JSON.parse(raw);
    if (
      parsed &&
      typeof parsed === "object" &&
      (parsed as Record<string, unknown>).schemaVersion === 1 &&
      typeof (parsed as Record<string, unknown>).conversations === "object" &&
      (parsed as Record<string, unknown>).conversations !== null
    ) {
      return parsed as RuntimeStore;
    }
  } catch {
    // Missing or corrupt runtime.json -> fail open with clean store
  }
  return emptyRuntimeStore();
}

function readCooldownMsSafe(dataDir: string): number {
  try {
    const raw = readFileSync(path.join(dataDir, "settings.json"), "utf8");
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (
      parsed &&
      typeof parsed.cooldownMs === "number" &&
      Number.isFinite(parsed.cooldownMs) &&
      parsed.cooldownMs >= 0 &&
      parsed.cooldownMs <= 60_000
    ) {
      return parsed.cooldownMs;
    }
  } catch {
    // Ignore missing/corrupt settings.json
  }
  return DEFAULT_COOLDOWN_MS;
}

function writeJsonAtomic(filePath: string, data: unknown): void {
  const dir = path.dirname(filePath);
  mkdirSync(dir, { recursive: true });
  const tmpPath = path.join(
    dir,
    `.${path.basename(filePath)}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`,
  );
  const serialized = JSON.stringify(data, null, 2) + "\n";

  try {
    writeFileSync(tmpPath, serialized, "utf8");
    let renamed = false;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        renameSync(tmpPath, filePath);
        renamed = true;
        break;
      } catch (err) {
        const code = (err as NodeJS.ErrnoException)?.code;
        if (attempt < 2 && (code === "EPERM" || code === "EBUSY" || code === "EACCES")) {
          continue;
        }
        throw err;
      }
    }
    if (!renamed) {
      rmSync(tmpPath, { force: true });
    }
  } catch {
    try {
      rmSync(tmpPath, { force: true });
    } catch {
      // ignore cleanup error
    }
  }
}

function parseCliDataDir(argv: readonly string[]): string | undefined {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--data-dir" && typeof argv[i + 1] === "string") {
      return argv[i + 1];
    }
    if (typeof arg === "string" && arg.startsWith("--data-dir=")) {
      return arg.slice("--data-dir=".length);
    }
  }
  return undefined;
}

function readStdinSafe(timeoutMs: number): Promise<string> {
  return new Promise((resolve) => {
    let settled = false;
    const chunks: Buffer[] = [];

    const finish = (value: string): void => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      process.stdin.removeListener("data", onData);
      process.stdin.removeListener("end", onEnd);
      process.stdin.removeListener("error", onError);
      try {
        process.stdin.pause();
      } catch {
        // ignore
      }
      resolve(value);
    };

    const onData = (chunk: Buffer | string): void => {
      chunks.push(typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk);
    };
    const onEnd = (): void => {
      finish(Buffer.concat(chunks).toString("utf8"));
    };
    const onError = (): void => {
      finish("");
    };

    const timer = setTimeout(() => {
      finish(Buffer.concat(chunks).toString("utf8"));
    }, timeoutMs);
    timer.unref();

    process.stdin.on("data", onData);
    process.stdin.on("end", onEnd);
    process.stdin.on("error", onError);
    process.stdin.resume();
  });
}

async function runHookCli(): Promise<void> {
  try {
    const rawInput = (await readStdinSafe(STDIN_TIMEOUT_MS)).trim();
    if (rawInput.length > 0) {
      let payload: HookPayload | null = null;
      try {
        const parsed: unknown = JSON.parse(rawInput);
        if (parsed && typeof parsed === "object") {
          payload = parsed as HookPayload;
        }
      } catch {
        payload = null;
      }

      if (payload) {
        const cliDataDir = parseCliDataDir(process.argv.slice(2));
        const dataDir = resolvePluginDataDir({ cliDataDir });
        const runtimePath = path.join(dataDir, "runtime.json");
        const currentRuntime = readRuntimeStoreSafe(runtimePath);
        const cooldownMs = readCooldownMsSafe(dataDir);
        const { next, changed } = processHookEvent(
          payload,
          currentRuntime,
          Date.now(),
          cooldownMs,
        );
        if (changed) {
          writeJsonAtomic(runtimePath, next);
        }
      }
    }
  } catch {
    // Always fail open so hooks never block the agent loop.
  } finally {
    process.stdout.write("{}\n");
    process.exitCode = 0;
  }
}

function isDirectCliExecution(): boolean {
  const entryArg = process.argv[1];
  if (!entryArg) {
    return false;
  }
  try {
    const selfPath = path.resolve(fileURLToPath(import.meta.url));
    const entryPath = path.resolve(entryArg);
    const same = (a: string, b: string): boolean =>
      process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b;

    if (same(selfPath, entryPath)) {
      return true;
    }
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
  void runHookCli();
}
