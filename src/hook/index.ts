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
  AnimationKind,
  BaseStatus,
  EffectPulse,
  RuntimeConversationState,
  RuntimeStore,
  TriggerKey,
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
  fullyIdle?: boolean;
  fully_idle?: boolean;
  continuationActive?: boolean;
  continuation_active?: boolean;
  parentConversationId?: string;
  parent_conversation_id?: string;
  isSubagent?: boolean;
  is_subagent?: boolean;
  source?: string;
  triggerSource?: string;
  trigger_source?: string;
  toolName?: string;
  tool_name?: string;
  tool?: string;
  name?: string;
  toolInput?: unknown;
  tool_input?: unknown;
  args?: unknown;
  arguments?: unknown;
  input?: unknown;
  toolCall?: { name?: string; args?: unknown; arguments?: unknown };
  tool_call?: { name?: string; args?: unknown; arguments?: unknown };
  toolResponse?: unknown;
  tool_response?: unknown;
  response?: unknown;
  result?: unknown;
  output?: unknown;
  exitCode?: number;
  exit_code?: number;
  isError?: boolean;
  is_error?: boolean;
  status?: string;
  error?: unknown;
}

const DEFAULT_COOLDOWN_MS = 1500;
const MESSAGE_PULSE_DURATION_MS = 2800;
const TOOL_PULSE_DURATION_MS = 2200;
const MAX_STORED_CONVERSATIONS = 50;
const STDIN_TIMEOUT_MS = 2000;
const MAX_STDIN_BYTES = 512 * 1024;

const COMMAND_TOOLS = new Set([
  "run_command",
  "command_status",
  "send_command_input",
  "bash",
  "shell",
  "shell_exec",
  "terminal",
  "powershell",
  "exec_command",
]);

const EDIT_TOOLS = new Set([
  "edit_file",
  "write_file",
  "write_to_file",
  "replace_file_content",
  "multi_replace_file_content",
  "apply_patch",
  "patch_file",
  "str_replace_editor",
]);

const BROWSER_TOOLS = new Set([
  "browser",
  "browser_subagent",
  "chrome-devtools",
  "chrome_devtools",
  "navigate_page",
  "click",
  "take_screenshot",
  "take_snapshot",
  "fill",
  "hover",
  "evaluate_script",
]);

const SUBAGENT_TOOLS = new Set([
  "invoke_subagent",
  "run_workflow",
  "spawn_agent",
]);

const SEARCH_TOOLS = new Set([
  "search_web",
  "grep_search",
  "find_by_name",
  "read_url_content",
  "batch_search",
  "ripgrep",
]);

const MCP_TOOLS = new Set([
  "call_mcp_tool",
  "read_resource",
  "list_resources",
]);

const SPECIFIC_TEST_RUNNER_RE =
  /\b(pytest|vitest|jest|cargo\s+test|go\s+test|npm(?:\.cmd)?\s+test)\b|--test\b/i;
const GENERIC_TEST_RE =
  /\b(test|pytest|vitest|jest|cargo\s+test|go\s+test|npm(?:\.cmd)?\s+test)\b/i;
const GIT_CMD_RE = /\bgit\b/i;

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

function extractParentConversationId(payload: HookPayload): string | undefined {
  const raw = payload.parentConversationId ?? payload.parent_conversation_id;
  if (typeof raw !== "string") {
    return undefined;
  }
  const trimmed = raw.trim();
  return isSafeId(trimmed) ? trimmed : undefined;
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

function extractToolName(payload: HookPayload): string | null {
  const raw =
    payload.toolName ??
    payload.tool_name ??
    payload.tool ??
    payload.toolCall?.name ??
    payload.tool_call?.name ??
    payload.name;
  return typeof raw === "string" && raw.trim().length > 0 ? raw.trim() : null;
}

function extractToolInput(payload: HookPayload): unknown {
  return (
    payload.toolInput ??
    payload.tool_input ??
    payload.args ??
    payload.arguments ??
    payload.input ??
    payload.toolCall?.args ??
    payload.toolCall?.arguments ??
    payload.tool_call?.args ??
    payload.tool_call?.arguments
  );
}

function extractCommandString(toolInput: unknown): string {
  if (typeof toolInput === "string") {
    return toolInput;
  }
  if (toolInput && typeof toolInput === "object" && !Array.isArray(toolInput)) {
    const obj = toolInput as Record<string, unknown>;
    for (const key of [
      "CommandLine",
      "commandLine",
      "command_line",
      "command",
      "cmd",
      "script",
    ] as const) {
      const val = obj[key];
      if (typeof val === "string" && val.trim().length > 0) {
        return val;
      }
    }
  }
  return "";
}

function isTruthyErrorValue(val: unknown): boolean {
  if (val === true) return true;
  if (typeof val === "string" && val.trim().length > 0) return true;
  if (val && typeof val === "object") return true;
  return false;
}

function extractToolIsError(payload: HookPayload): boolean {
  if (payload.isError === true || payload.is_error === true) {
    return true;
  }
  if (isTruthyErrorValue(payload.error)) {
    return true;
  }
  if (
    typeof payload.exitCode === "number" &&
    Number.isFinite(payload.exitCode) &&
    payload.exitCode !== 0
  ) {
    return true;
  }
  if (
    typeof payload.exit_code === "number" &&
    Number.isFinite(payload.exit_code) &&
    payload.exit_code !== 0
  ) {
    return true;
  }
  if (typeof payload.status === "string") {
    const st = payload.status.trim().toLowerCase();
    if (st === "error" || st === "failed" || st === "failure") {
      return true;
    }
  }

  const responseCandidates = [
    payload.toolResponse,
    payload.tool_response,
    payload.response,
    payload.result,
    payload.output,
  ];
  for (const cand of responseCandidates) {
    if (!cand || typeof cand !== "object" || Array.isArray(cand)) {
      continue;
    }
    const obj = cand as Record<string, unknown>;
    if (
      obj.isError === true ||
      obj.is_error === true ||
      obj.ok === false ||
      isTruthyErrorValue(obj.error)
    ) {
      return true;
    }
    if (
      typeof obj.exitCode === "number" &&
      Number.isFinite(obj.exitCode) &&
      obj.exitCode !== 0
    ) {
      return true;
    }
    if (
      typeof obj.exit_code === "number" &&
      Number.isFinite(obj.exit_code) &&
      obj.exit_code !== 0
    ) {
      return true;
    }
    if (typeof obj.status === "string") {
      const st = obj.status.trim().toLowerCase();
      if (st === "error" || st === "failed" || st === "failure") {
        return true;
      }
    }
  }

  return false;
}

/**
 * Classifies a tool invocation into a specific `TriggerKey` using tool name
 * and (for shell commands) command arguments (`git`, `test` runners).
 */
export function classifyHookToolTrigger(
  rawName: string,
  toolInput?: unknown,
): TriggerKey | null {
  const lower = rawName.trim().toLowerCase();
  if (!lower) return null;

  const lastSegment = lower.split(/[:/]/).pop() ?? lower;

  if (lower === "exit_plan_mode" || lastSegment === "exit_plan_mode") {
    return "planReady";
  }

  if (
    lower === "swarm" ||
    lastSegment === "swarm" ||
    lower === "post_message" ||
    lastSegment === "post_message" ||
    lower.startsWith("swarm:") ||
    lower.startsWith("swarm_")
  ) {
    return "swarmActivity";
  }

  // Browser checked BEFORE subagent so "browser_subagent" maps to toolCall:browser.
  if (
    BROWSER_TOOLS.has(lower) ||
    BROWSER_TOOLS.has(lastSegment) ||
    lower.includes("chrome-devtools") ||
    lower.includes("chrome_devtools") ||
    lower.includes("browser_subagent") ||
    lower.startsWith("browser_") ||
    lower.startsWith("browser.") ||
    lower.startsWith("browser:") ||
    lower.startsWith("chrome_") ||
    lower.startsWith("chrome.") ||
    lower.startsWith("chrome:")
  ) {
    return "toolCall:browser";
  }

  if (
    COMMAND_TOOLS.has(lower) ||
    COMMAND_TOOLS.has(lastSegment) ||
    lower.includes("run_command") ||
    lower.endsWith("_bash") ||
    lower.endsWith("_shell") ||
    lower.endsWith("_terminal")
  ) {
    const cmdStr = extractCommandString(toolInput);
    if (cmdStr) {
      if (SPECIFIC_TEST_RUNNER_RE.test(cmdStr)) {
        return "toolCall:test";
      }
      if (GIT_CMD_RE.test(cmdStr)) {
        return "toolCall:git";
      }
      if (GENERIC_TEST_RE.test(cmdStr)) {
        return "toolCall:test";
      }
    }
    return "toolCall:command";
  }

  if (
    EDIT_TOOLS.has(lower) ||
    EDIT_TOOLS.has(lastSegment) ||
    lower.includes("replace_file_content") ||
    lower.includes("edit_file") ||
    lower.includes("write_file")
  ) {
    return "toolCall:edit";
  }

  if (
    SUBAGENT_TOOLS.has(lower) ||
    SUBAGENT_TOOLS.has(lastSegment) ||
    lower.includes("invoke_subagent") ||
    lower.includes("run_workflow")
  ) {
    return "toolCall:subagent";
  }

  if (
    SEARCH_TOOLS.has(lower) ||
    SEARCH_TOOLS.has(lastSegment) ||
    lower.includes("search_web") ||
    lower.includes("grep_search") ||
    lower.includes("find_by_name")
  ) {
    return "toolCall:search";
  }

  if (
    MCP_TOOLS.has(lower) ||
    MCP_TOOLS.has(lastSegment) ||
    lower.startsWith("mcp_") ||
    lower.startsWith("mcp:") ||
    lower.includes("call_mcp_tool")
  ) {
    return "toolCall:mcp";
  }

  return null;
}

function defaultAnimationForTrigger(trigger: TriggerKey): AnimationKind {
  switch (trigger) {
    case "messageSent":
      return "waterRippleUp";
    case "toolCall:command":
      return "sonarPing";
    case "toolCall:edit":
      return "prismRefraction";
    case "toolCall:browser":
      return "sweep";
    case "toolCall:subagent":
      return "dualPulse";
    case "toolCall:search":
      return "prismSpark";
    case "toolCall:mcp":
      return "sonarPing";
    case "toolCall:git":
      return "cometTrace";
    case "toolCall:test":
      return "rippleRings";
    case "testPassed":
      return "prismSpark";
    case "testFailed":
    case "toolError":
      return "dualPulse";
    case "planReady":
      return "silkVeil";
    case "swarmActivity":
      return "latticePulse";
    case "subagentFinished":
      return "auroraCurtain";
    case "contextHigh":
    case "checkpointCompacted":
      return "halo";
    default:
      return "halo";
  }
}

function createTriggerPulse(
  trigger: TriggerKey,
  nowMs: number,
  durationMs: number = TOOL_PULSE_DURATION_MS,
): EffectPulse {
  const prefix = trigger.replace(/[^a-zA-Z0-9_-]/g, "-");
  const nonce = `${prefix}-${nowMs}-${randomBytes(4).toString("hex")}`;
  return {
    nonce,
    trigger,
    animation: defaultAnimationForTrigger(trigger),
    durationMs,
    createdAt: nowMs,
    expiresAt: nowMs + durationMs,
  };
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

function mapStopTerminationToStatus(
  reason: string | undefined,
  fullyIdle: boolean | undefined,
  prevStatus: BaseStatus | undefined,
): BaseStatus {
  switch (reason) {
    case "NO_TOOL_CALL":
      return "done";
    case "ERROR":
    case "MAX_TOKEN_BUDGET_EXCEEDED":
      return "error";
    case "USER_CANCELED":
    case "MAX_INVOCATIONS":
      return "canceled";
    default:
      if (fullyIdle === true && prevStatus === "working") {
        return "done";
      }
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
 * Pure hook state transition processor supporting all 6 native Antigravity hooks:
 * `SessionStart`, `PreInvocation`, `PreToolUse`, `PostToolUse`, `PostInvocation`, `Stop`.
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
  const incomingParent = extractParentConversationId(payload);
  const subagent = isSubagentPayload(payload);

  const nextWorkspacePaths =
    incomingWorkspaces && incomingWorkspaces.length > 0
      ? incomingWorkspaces
      : existing?.workspacePaths ?? [];
  const nextCwd = incomingCwd ?? existing?.cwd;
  const nextModel = incomingModel ?? existing?.modelName;
  const nextParent = incomingParent ?? existing?.parentConversationId;
  const nextIsSubagent = subagent || existing?.isSubagent === true;

  const workspaceChanged =
    !existing ||
    !sameWorkspaceList(existing.workspacePaths, nextWorkspacePaths) ||
    !sameOptionalPath(existing.cwd, nextCwd) ||
    existing.modelName !== nextModel ||
    existing.parentConversationId !== nextParent ||
    Boolean(existing.isSubagent) !== nextIsSubagent;

  const nextActiveId = nextIsSubagent
    ? runtime.lastActiveConversationId
    : conversationId;
  const effectiveActiveChanged =
    runtime.lastActiveConversationId !== nextActiveId;

  const buildConv = (overrides: {
    baseStatus: BaseStatus;
    statusChangedAt: number;
    lastEventAt: number;
    lastMessagePulseAt?: number;
    lastSessionStartAt?: number;
    pulse: EffectPulse | null;
  }): RuntimeConversationState => ({
    conversationId,
    ...(nextParent !== undefined ? { parentConversationId: nextParent } : {}),
    ...(nextIsSubagent ? { isSubagent: true } : {}),
    workspacePaths: nextWorkspacePaths,
    ...(nextCwd !== undefined ? { cwd: nextCwd } : {}),
    ...(nextModel !== undefined ? { modelName: nextModel } : {}),
    baseStatus: overrides.baseStatus,
    statusChangedAt: overrides.statusChangedAt,
    lastEventAt: overrides.lastEventAt,
    ...(overrides.lastMessagePulseAt !== undefined
      ? { lastMessagePulseAt: overrides.lastMessagePulseAt }
      : {}),
    ...(overrides.lastSessionStartAt !== undefined
      ? { lastSessionStartAt: overrides.lastSessionStartAt }
      : {}),
    pulse: overrides.pulse,
  });

  if (eventName === "SessionStart") {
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

    const updatedConv = buildConv({
      baseStatus: "idle",
      statusChangedAt: statusChanged ? ts : existing.statusChangedAt,
      lastEventAt: ts,
      lastMessagePulseAt: existing?.lastMessagePulseAt,
      lastSessionStartAt: ts,
      pulse: existing?.pulse && existing.pulse.expiresAt > ts ? existing.pulse : null,
    });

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
    const nonUserSource = isNonUserTriggerSource(payload);
    const statusChanged = !existing || existing.baseStatus !== "working";
    const isInitialTurn = invocationNum === 0;
    const lastPulseAt = existing?.lastMessagePulseAt ?? 0;
    const activePulse =
      existing?.pulse && existing.pulse.expiresAt > ts ? existing.pulse : null;
    const shouldEmitMessagePulse =
      isInitialTurn &&
      !nextIsSubagent &&
      !nonUserSource &&
      activePulse === null &&
      ts - lastPulseAt >= effectiveCooldown;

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

    const updatedConv = buildConv({
      baseStatus: "working",
      statusChangedAt: statusChanged ? ts : existing.statusChangedAt,
      lastEventAt: ts,
      lastMessagePulseAt: shouldEmitMessagePulse
        ? ts
        : existing?.lastMessagePulseAt,
      lastSessionStartAt: existing?.lastSessionStartAt,
      pulse: nextPulse,
    });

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

  if (eventName === "PreToolUse") {
    const toolName = extractToolName(payload);
    const toolInput = extractToolInput(payload);
    const classified = toolName
      ? classifyHookToolTrigger(toolName, toolInput)
      : null;

    const statusChanged = !existing || existing.baseStatus !== "working";
    const activePulse =
      existing?.pulse && existing.pulse.expiresAt > ts ? existing.pulse : null;

    // Preserve a fresh messageSent pulse if it was just emitted, otherwise emit tool pulse.
    const keepFreshMessagePulse =
      activePulse !== null &&
      activePulse.trigger === "messageSent" &&
      ts - activePulse.createdAt < 400;

    const shouldEmitToolPulse =
      classified !== null && !keepFreshMessagePulse;

    if (
      !shouldEmitToolPulse &&
      !statusChanged &&
      !workspaceChanged &&
      !effectiveActiveChanged
    ) {
      return { next: runtime, changed: false };
    }

    const nextPulse = shouldEmitToolPulse
      ? createTriggerPulse(classified, ts, TOOL_PULSE_DURATION_MS)
      : activePulse;

    const updatedConv = buildConv({
      baseStatus: "working",
      statusChangedAt: statusChanged ? ts : existing.statusChangedAt,
      lastEventAt: ts,
      lastMessagePulseAt: existing?.lastMessagePulseAt,
      lastSessionStartAt: existing?.lastSessionStartAt,
      pulse: nextPulse,
    });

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

  if (eventName === "PostToolUse") {
    const toolName = extractToolName(payload);
    const toolInput = extractToolInput(payload);
    const classified = toolName
      ? classifyHookToolTrigger(toolName, toolInput)
      : null;
    const isError = extractToolIsError(payload);

    let postTrigger: TriggerKey | null = null;
    if (classified === "toolCall:test") {
      postTrigger = isError ? "testFailed" : "testPassed";
    } else if (isError) {
      postTrigger = "toolError";
    } else if (classified === "toolCall:subagent") {
      postTrigger = "subagentFinished";
    }

    const activePulse =
      existing?.pulse && existing.pulse.expiresAt > ts ? existing.pulse : null;

    if (
      postTrigger === null &&
      !workspaceChanged &&
      !effectiveActiveChanged &&
      existing !== undefined
    ) {
      return { next: runtime, changed: false };
    }

    const nextPulse =
      postTrigger !== null
        ? createTriggerPulse(postTrigger, ts, TOOL_PULSE_DURATION_MS)
        : activePulse;

    const updatedConv = buildConv({
      baseStatus: existing?.baseStatus ?? "working",
      statusChangedAt: existing?.statusChangedAt ?? ts,
      lastEventAt: ts,
      lastMessagePulseAt: existing?.lastMessagePulseAt,
      lastSessionStartAt: existing?.lastSessionStartAt,
      pulse: nextPulse,
    });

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

  if (eventName === "PostInvocation") {
    const reason = extractTerminationReason(payload);
    const fullyIdle = payload.fullyIdle ?? payload.fully_idle;
    const continuationActive =
      payload.continuationActive ?? payload.continuation_active;
    const hasError = extractToolIsError(payload);

    let nextStatus: BaseStatus = existing?.baseStatus ?? "working";
    let postPulse: EffectPulse | null =
      existing?.pulse && existing.pulse.expiresAt > ts ? existing.pulse : null;
    let pulseChanged = false;

    if (hasError || reason === "ERROR") {
      nextStatus = "error";
    } else if (reason === "MAX_TOKEN_BUDGET_EXCEEDED") {
      nextStatus = "error";
      postPulse = createTriggerPulse("contextHigh", ts, 2600);
      pulseChanged = true;
    } else if (reason === "MAX_INVOCATIONS" || reason === "USER_CANCELED") {
      nextStatus = "canceled";
    } else if (continuationActive === true && fullyIdle !== true) {
      nextStatus = "working";
    } else if (fullyIdle === true || reason === "NO_TOOL_CALL") {
      nextStatus = "done";
    }

    const statusChanged = !existing || existing.baseStatus !== nextStatus;
    if (
      !statusChanged &&
      !pulseChanged &&
      !workspaceChanged &&
      !effectiveActiveChanged
    ) {
      return { next: runtime, changed: false };
    }

    const updatedConv = buildConv({
      baseStatus: nextStatus,
      statusChangedAt: statusChanged ? ts : existing.statusChangedAt,
      lastEventAt: ts,
      lastMessagePulseAt: existing?.lastMessagePulseAt,
      lastSessionStartAt: existing?.lastSessionStartAt,
      pulse: postPulse,
    });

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
    const reason = extractTerminationReason(payload);
    const fullyIdle = payload.fullyIdle ?? payload.fully_idle;
    const continuationActive =
      payload.continuationActive ?? payload.continuation_active;

    const nextStatus: BaseStatus =
      continuationActive === true && fullyIdle !== true
        ? "working"
        : mapStopTerminationToStatus(reason, fullyIdle, existing?.baseStatus);

    const statusChanged = !existing || existing.baseStatus !== nextStatus;
    const activePulse =
      existing?.pulse && existing.pulse.expiresAt > ts ? existing.pulse : null;
    const emitContextPulse = reason === "MAX_TOKEN_BUDGET_EXCEEDED";

    if (
      !statusChanged &&
      !emitContextPulse &&
      !workspaceChanged &&
      !effectiveActiveChanged
    ) {
      return { next: runtime, changed: false };
    }

    const nextPulse = emitContextPulse
      ? createTriggerPulse("contextHigh", ts, 2600)
      : activePulse;

    const updatedConv = buildConv({
      baseStatus: nextStatus,
      statusChangedAt: statusChanged ? ts : existing.statusChangedAt,
      lastEventAt: ts,
      lastMessagePulseAt: existing?.lastMessagePulseAt,
      lastSessionStartAt: existing?.lastSessionStartAt,
      pulse: nextPulse,
    });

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
    let totalBytes = 0;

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
      const buf = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk;
      const remaining = MAX_STDIN_BYTES - totalBytes;
      if (remaining <= 0) {
        finish("");
        return;
      }
      if (buf.byteLength > remaining) {
        chunks.push(buf.subarray(0, remaining));
        totalBytes += remaining;
        finish("");
        return;
      }
      chunks.push(buf);
      totalBytes += buf.byteLength;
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
