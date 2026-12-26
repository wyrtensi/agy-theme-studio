import { randomBytes } from "node:crypto";
import {
  existsSync,
  openSync,
  readSync,
  closeSync,
  statSync,
  watch,
  type FSWatcher,
} from "node:fs";
import path from "node:path";

import { fallbackColorForTrigger, shiftHexHue } from "../engine/effects.ts";
import { ThemeMaterializer } from "../engine/materializer.ts";
import { classifyHookToolTrigger } from "../shared/tool-classify.ts";
import { ContextResolver, type ActiveContext } from "./context.ts";
import { ExternalDataManager } from "./datasources.ts";
import { resolvePinnedPreset } from "./pins.ts";
import { PluginStore } from "./store.ts";
import { resolveAntigravityRoot } from "../shared/paths.ts";
import type {
  AnimationKind,
  BaseStatus,
  EffectPlacement,
  EffectPulse,
  PinScope,
  RuntimeConversationState,
  SettingsStore,
  ThemeMode,
  ThemeRecipe,
  TriggerConfig,
  TriggerKey,
} from "../shared/types.ts";

export interface LiveSlotRuntimeInfo {
  presetId: string;
  matchedScope: PinScope;
  matchedKey: string | null;
  slot: "a" | "b";
  baseStatus: BaseStatus;
  pulseNonce: string | null;
  lastSwapAt: number;
}

export interface LiveRuntimeSnapshot {
  running: boolean;
  paused: boolean;
  watcherEnabled: boolean;
  annotationsAvailable: boolean;
  activeContext: ActiveContext | null;
  activeStatus: BaseStatus;
  activePulse: EffectPulse | null;
  slots: Record<ThemeMode, LiveSlotRuntimeInfo>;
  lastReconcileAt: number | null;
  lastError: string | null;
}

export interface LiveThemeWatcherOptions {
  store: PluginStore;
  contextResolver: ContextResolver;
  materializer: ThemeMaterializer;
  dataManager?: ExternalDataManager;
  antigravityRoot?: string;
  annotationsDebounceMs?: number;
  runtimeDebounceMs?: number;
  now?: () => number;
}

export interface ReconcileNowOptions {
  triggerPulse?: EffectPulse | null;
  activeHostMode?: ThemeMode | null;
  forceSwap?: boolean;
  ignorePaused?: boolean;
  source?: "annotations" | "runtime" | "manual" | "widgets";
}

const DEFAULT_ANNOTATIONS_DEBOUNCE_MS = 40;
const DEFAULT_RUNTIME_DEBOUNCE_MS = 8;
const ANNOTATIONS_CACHE_TTL_MS = 1_500;
const MAX_TRACKED_PULSE_NONCES = 64;
const MAX_TRACKED_UPGRADED_PULSES = 16;
const MAX_TRACKED_CONVERSATIONS = 100;
const PASSIVE_TRANSCRIPT_POLL_MS = 1500;
const RUNTIME_STAT_POLL_MS = 350;
const TRANSCRIPT_WATCH_DEBOUNCE_MS = 60;
const MAX_TRANSCRIPT_TAIL_BYTES = 128 * 1024;
const SESSION_START_FRESHNESS_MS = 10_000;
const CROSS_SESSION_FRESHNESS_MS = 15_000;
const BURST_WINDOW_MS = 20_000;
const BURST_MIN_EVENTS = 4;
const DEFAULT_BURST_COOLDOWN_MS = 30_000;
const ESCALATE_BURST_WINDOW_MS = 15_000;
const DEFAULT_CONTEXT_WINDOW_TOKENS = 200_000;

const PASSIVE_URGENT_TRIGGERS: ReadonlySet<TriggerKey> = new Set<TriggerKey>([
  "messageSent",
  "firstPromptOfDay",
  "sessionStart",
  "chatSwitched",
  "longRunMilestone",
  "toolError",
  "contextHigh",
  "subagentFinished",
  "toolCall:command",
  "toolCall:edit",
  "toolCall:browser",
  "toolCall:subagent",
  "toolCall:search",
  "toolCall:mcp",
  "toolCall:git",
  "toolCall:test",
  "testPassed",
  "testFailed",
  "planReady",
  "swarmActivity",
  "checkpointCompacted",
  "burstActivity",
  "otherSessionDone",
  "otherSessionError",
  "otherSessionSignal",
]);

function setBoundedMap<K, V>(
  map: Map<K, V>,
  key: K,
  value: V,
  maxSize = MAX_TRACKED_CONVERSATIONS,
): void {
  if (map.has(key)) {
    map.delete(key);
  }
  map.set(key, value);
  while (map.size > maxSize) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

function addBoundedSet<V>(
  set: Set<V>,
  value: V,
  maxSize = MAX_TRACKED_CONVERSATIONS,
): void {
  if (set.has(value)) {
    set.delete(value);
  }
  set.add(value);
  while (set.size > maxSize) {
    const oldest = set.values().next().value;
    if (oldest === undefined) break;
    set.delete(oldest);
  }
}

function mergeReconcileOptions(
  prev: ReconcileNowOptions | null,
  next: ReconcileNowOptions | undefined,
): ReconcileNowOptions {
  const a = prev ?? {};
  const b = next ?? {};
  const source =
    a.source === "annotations" || b.source === "annotations"
      ? "annotations"
      : b.source ?? a.source;
  return {
    ...(b.triggerPulse !== undefined
      ? { triggerPulse: b.triggerPulse }
      : a.triggerPulse !== undefined
        ? { triggerPulse: a.triggerPulse }
        : {}),
    ...(b.activeHostMode !== undefined
      ? { activeHostMode: b.activeHostMode }
      : a.activeHostMode !== undefined
        ? { activeHostMode: a.activeHostMode }
        : {}),
    forceSwap: Boolean(a.forceSwap || b.forceSwap),
    ignorePaused: Boolean(a.ignorePaused || b.ignorePaused),
    ...(source !== undefined ? { source } : {}),
  };
}

const SUBAGENT_COMPLETE_TYPES = new Set([
  "subagent_completed",
  "subagent_complete",
  "subagent_result",
  "subagent_finished",
  "subagent_done",
]);

const TOOL_CALL_OBJECT_KEYS = [
  "toolCall",
  "tool_call",
  "functionCall",
  "function_call",
] as const;

const TOOL_CALL_ARRAY_KEYS = ["toolCalls", "tool_calls"] as const;

const RESPONSE_OBJECT_KEYS = [
  "functionResponse",
  "function_response",
] as const;

const GENERAL_OBJECT_KEYS = [
  "message",
  "data",
  "payload",
  "result",
  "event",
  "usage",
  "metadata",
] as const;

const GENERAL_ARRAY_KEYS = ["parts", "content", "calls", "events"] as const;

const TOOL_CALL_ITEM_TYPES = new Set([
  "tool_call",
  "tool_use",
  "function_call",
]);

const TOOL_RESPONSE_ITEM_TYPES = new Set([
  "tool_result",
  "function_response",
  "generic",
]);

const USER_PROMPT_TYPES = new Set([
  "user",
  "user_input",
  "user_prompt",
  "user_message",
  "human",
]);

function fnv1a32(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function deterministicHueShiftDeg(nonce: string, maxJitterDeg: number): number {
  const clamped = Math.min(45, Math.max(0, maxJitterDeg));
  if (clamped <= 0) return 0;
  const h = fnv1a32(nonce);
  const unit = (h % 10001) / 5000 - 1; // [-1, 1]
  return unit * clamped;
}

function zonePoolForPlacement(
  basePlacement: EffectPlacement | undefined,
): readonly EffectPlacement[] {
  switch (basePlacement) {
    case "leftRail":
    case "rightRail":
    case "bothRails":
      return ["leftRail", "rightRail"];
    case "corners":
    case "topCorners":
    case "bottomCorners":
      return ["topCorners", "bottomCorners", "corners"];
    case "composerBottom":
    case "topEdge":
      return ["composerBottom", "topEdge"];
    default:
      return ["composerBottom", "topEdge", "leftRail", "rightRail", "corners"];
  }
}

function parseMaybeJsonArgs(raw: unknown): unknown {
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (trimmed.startsWith("{")) {
      try {
        return JSON.parse(trimmed);
      } catch {
        return raw;
      }
    }
    return raw;
  }
  return raw;
}

function localDayKey(nowMs: number): string {
  const d = new Date(nowMs);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function classifyToolName(rawName: string, toolInput?: unknown): TriggerKey | null {
  return classifyHookToolTrigger(rawName, parseMaybeJsonArgs(toolInput));
}

interface TraversedTranscriptNode {
  obj: Record<string, unknown>;
  inToolCallContainer: boolean;
  inToolResponseContainer: boolean;
}

function collectTranscriptNodes(
  root: Record<string, unknown>,
  maxDepth = 3,
): TraversedTranscriptNode[] {
  const out: TraversedTranscriptNode[] = [];
  const queue: Array<TraversedTranscriptNode & { depth: number }> = [
    {
      obj: root,
      inToolCallContainer: false,
      inToolResponseContainer: false,
      depth: 0,
    },
  ];

  while (queue.length > 0 && out.length < 48) {
    const current = queue.shift()!;
    const typeLower =
      typeof current.obj.type === "string"
        ? current.obj.type.trim().toLowerCase()
        : "";
    const inToolCall =
      current.inToolCallContainer || TOOL_CALL_ITEM_TYPES.has(typeLower);
    const inToolResponse =
      current.inToolResponseContainer ||
      TOOL_RESPONSE_ITEM_TYPES.has(typeLower);

    out.push({
      obj: current.obj,
      inToolCallContainer: inToolCall && !inToolResponse,
      inToolResponseContainer: inToolResponse,
    });
    if (current.depth >= maxDepth) continue;

    for (const key of TOOL_CALL_OBJECT_KEYS) {
      const child = current.obj[key];
      if (child && typeof child === "object" && !Array.isArray(child)) {
        queue.push({
          obj: child as Record<string, unknown>,
          inToolCallContainer: true,
          inToolResponseContainer: false,
          depth: current.depth + 1,
        });
      }
    }

    for (const key of TOOL_CALL_ARRAY_KEYS) {
      const arr = current.obj[key];
      if (Array.isArray(arr)) {
        for (const item of arr) {
          if (item && typeof item === "object" && !Array.isArray(item)) {
            const itemObj = item as Record<string, unknown>;
            queue.push({
              obj: itemObj,
              inToolCallContainer: true,
              inToolResponseContainer: false,
              depth: current.depth + 1,
            });
            // Support generic function-call style { type: "function", function: { name: "..." } }
            const fnChild = itemObj.function;
            if (
              fnChild &&
              typeof fnChild === "object" &&
              !Array.isArray(fnChild)
            ) {
              queue.push({
                obj: fnChild as Record<string, unknown>,
                inToolCallContainer: true,
                inToolResponseContainer: false,
                depth: current.depth + 1,
              });
            }
          }
        }
      }
    }

    for (const key of RESPONSE_OBJECT_KEYS) {
      const child = current.obj[key];
      if (child && typeof child === "object" && !Array.isArray(child)) {
        queue.push({
          obj: child as Record<string, unknown>,
          inToolCallContainer: false,
          inToolResponseContainer: true,
          depth: current.depth + 1,
        });
      }
    }

    for (const key of GENERAL_OBJECT_KEYS) {
      const child = current.obj[key];
      if (child && typeof child === "object" && !Array.isArray(child)) {
        queue.push({
          obj: child as Record<string, unknown>,
          inToolCallContainer: false,
          inToolResponseContainer: inToolResponse,
          depth: current.depth + 1,
        });
      }
    }

    for (const key of GENERAL_ARRAY_KEYS) {
      const arr = current.obj[key];
      if (Array.isArray(arr)) {
        for (const item of arr) {
          if (item && typeof item === "object" && !Array.isArray(item)) {
            queue.push({
              obj: item as Record<string, unknown>,
              inToolCallContainer: false,
              inToolResponseContainer: inToolResponse,
              depth: current.depth + 1,
            });
          }
        }
      }
    }
  }

  return out;
}

function isUserPromptTranscriptLine(parsed: Record<string, unknown>): boolean {
  const typeLower =
    typeof parsed.type === "string" ? parsed.type.trim().toLowerCase() : "";
  if (USER_PROMPT_TYPES.has(typeLower)) {
    return true;
  }
  const roleLower =
    typeof parsed.role === "string" ? parsed.role.trim().toLowerCase() : "";
  if (
    roleLower === "user" &&
    !TOOL_RESPONSE_ITEM_TYPES.has(typeLower) &&
    parsed.tool === undefined &&
    parsed.toolName === undefined &&
    parsed.tool_name === undefined &&
    parsed.functionResponse === undefined &&
    parsed.function_response === undefined
  ) {
    return true;
  }
  return false;
}

function isSubagentCompletionObject(obj: Record<string, unknown>): boolean {
  if (obj.subagentCompleted === true || obj.subagent_completed === true) {
    return true;
  }
  if (obj.subagentResult !== undefined || obj.subagent_result !== undefined) {
    return true;
  }

  const typeLikeFields = [obj.type, obj.event, obj.kind, obj.action, obj.status];
  for (const field of typeLikeFields) {
    if (typeof field === "string") {
      if (SUBAGENT_COMPLETE_TYPES.has(field.trim().toLowerCase())) {
        return true;
      }
    }
  }

  const sourceOrSender =
    typeof obj.source === "string"
      ? obj.source.trim().toLowerCase()
      : typeof obj.sender === "string"
        ? obj.sender.trim().toLowerCase()
        : "";

  if (sourceOrSender.includes("subagent")) {
    if (
      sourceOrSender.includes("complete") ||
      sourceOrSender.includes("finish") ||
      sourceOrSender.includes("result") ||
      sourceOrSender.includes("done")
    ) {
      return true;
    }
    const statusLower =
      typeof obj.status === "string" ? obj.status.trim().toLowerCase() : "";
    const typeLower =
      typeof obj.type === "string" ? obj.type.trim().toLowerCase() : "";
    if (
      statusLower === "completed" ||
      statusLower === "complete" ||
      statusLower === "done" ||
      statusLower === "finished" ||
      statusLower === "success" ||
      statusLower === "ok" ||
      typeLower === "result" ||
      typeLower === "complete" ||
      typeLower === "completed"
    ) {
      return true;
    }
  }

  return false;
}

function createPulse(
  trigger: EffectPulse["trigger"],
  animation: EffectPulse["animation"],
  nowMs: number,
  durationMs: number,
  color?: string,
  intensity?: number,
  customSvgFragment?: string,
): EffectPulse {
  return {
    nonce: `${trigger}-${nowMs}-${randomBytes(4).toString("hex")}`,
    trigger,
    ...(color ? { color } : {}),
    animation,
    ...(intensity !== undefined ? { intensity } : {}),
    durationMs,
    createdAt: nowMs,
    expiresAt: nowMs + durationMs,
    ...(customSvgFragment ? { customSvgFragment } : {}),
  };
}

export class LiveThemeWatcher {
  private readonly store: PluginStore;
  private readonly contextResolver: ContextResolver;
  private readonly materializer: ThemeMaterializer;
  private readonly dataManager?: ExternalDataManager;
  private readonly antigravityRoot: string;
  private readonly annotationsDebounceMs: number;
  private readonly runtimeDebounceMs: number;
  private readonly nowFn: () => number;

  private running = false;
  private stopped = false;
  private stopGeneration = 0;
  private annotationsAvailable = false;
  private annotationsWatcher: FSWatcher | null = null;
  private dataWatcher: FSWatcher | null = null;
  private transcriptWatcher: FSWatcher | null = null;
  private watchedTranscriptConvId: string | null = null;
  private annotationsTimer: ReturnType<typeof setTimeout> | null = null;
  private runtimeTimer: ReturnType<typeof setTimeout> | null = null;
  private transcriptDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  private widgetsTimer: ReturnType<typeof setTimeout> | null = null;
  private autoReturnTimer: ReturnType<typeof setTimeout> | null = null;
  private workingTimeoutTimer: ReturnType<typeof setTimeout> | null = null;
  private pulseExpireTimer: ReturnType<typeof setTimeout> | null = null;
  private deferredRetryTimer: ReturnType<typeof setTimeout> | null = null;
  private passiveTranscriptTimer: ReturnType<typeof setInterval> | null = null;
  private runtimeStatTimer: ReturnType<typeof setInterval> | null = null;
  private lastRuntimeStatSig: string | null = null;
  private lastAnnotationsDirSig: string | null = null;

  private manualPulse: EffectPulse | null = null;
  private reconcileInFlight: Promise<LiveRuntimeSnapshot> | null = null;
  private queuedReconcileOpts: ReconcileNowOptions | null = null;
  private queuedReconcileWaiters: Array<{
    resolve: (snap: LiveRuntimeSnapshot) => void;
    reject: (err: unknown) => void;
  }> = [];
  private annotationsDirty = true;
  private lastAnnotationsScanAt = 0;
  private readonly renderedPulseNonces: Record<ThemeMode, Set<string>> = {
    dark: new Set<string>(),
    light: new Set<string>(),
  };
  private readonly transcriptOffsets = new Map<string, number>();
  private readonly lastTranscriptToolWasTest = new Map<string, boolean>();
  private readonly firedMilestones = new Map<string, Set<number>>();
  private readonly contextHighAlerted = new Set<string>();
  private readonly lastTriggerFiredAt = new Map<string, number>();
  private readonly variantCursor = new Map<TriggerKey, number>();
  private readonly lastChosenVariant = new Map<TriggerKey, AnimationKind>();
  private readonly triggerBurstCounts = new Map<
    TriggerKey,
    { count: number; lastAt: number }
  >();
  private readonly zoneCursor = new Map<TriggerKey, number>();
  private readonly lastChosenZone = new Map<TriggerKey, EffectPlacement>();
  private readonly resolvedPulseVariations = new Map<
    string,
    { animation: AnimationKind; placement?: EffectPlacement }
  >();
  private lastObservedConversationId: string | null = null;
  private readonly seenSessionStarts = new Map<string, number>();
  private lastFirstPromptDayKey: string | null = null;
  private readonly recentActivityTimestamps = new Map<string, number[]>();
  private readonly upgradedPulses = new Map<string, EffectPulse>();
  private readonly lastObservedStatuses = new Map<
    string,
    { status: BaseStatus; statusChangedAt: number; pulseNonce: string | null }
  >();
  private observedStatusesSeeded = false;
  private activeDerivedPulse: EffectPulse | null = null;

  private snapshot: LiveRuntimeSnapshot;

  constructor(options: LiveThemeWatcherOptions) {
    this.store = options.store;
    this.contextResolver = options.contextResolver;
    this.materializer = options.materializer;
    this.dataManager = options.dataManager;
    this.antigravityRoot = path.resolve(
      options.antigravityRoot ?? resolveAntigravityRoot(),
    );
    this.annotationsDebounceMs =
      options.annotationsDebounceMs ?? DEFAULT_ANNOTATIONS_DEBOUNCE_MS;
    this.runtimeDebounceMs =
      options.runtimeDebounceMs ?? DEFAULT_RUNTIME_DEBOUNCE_MS;
    this.nowFn = options.now ?? (() => Date.now());

    // Seed lastFirstPromptDayKey from persisted runtime.json so MCP server restarts
    // on the same calendar day do not replay firstPromptOfDay.
    this.seedFirstPromptDayKeyFromRuntime(
      this.store.loadRuntime(),
      this.nowFn(),
    );

    const settings = this.store.loadSettings();
    const darkSlot = this.materializer.getSlotSnapshot("dark");
    const lightSlot = this.materializer.getSlotSnapshot("light");

    this.snapshot = {
      running: false,
      paused: settings.paused,
      watcherEnabled: settings.watcherEnabled,
      annotationsAvailable: existsSync(
        path.join(this.antigravityRoot, "annotations"),
      ),
      activeContext: null,
      activeStatus: "idle",
      activePulse: null,
      slots: {
        dark: {
          presetId: darkSlot.recipeId ?? "deep-indigo",
          matchedScope: "global",
          matchedKey: null,
          slot: darkSlot.slot,
          baseStatus: darkSlot.baseStatus,
          pulseNonce: darkSlot.pulseNonce,
          lastSwapAt: darkSlot.lastSwapAt,
        },
        light: {
          presetId: lightSlot.recipeId ?? "alabaster-daylight",
          matchedScope: "global",
          matchedKey: null,
          slot: lightSlot.slot,
          baseStatus: lightSlot.baseStatus,
          pulseNonce: lightSlot.pulseNonce,
          lastSwapAt: lightSlot.lastSwapAt,
        },
      },
      lastReconcileAt: null,
      lastError: null,
    };
  }

  start(): void {
    if (this.running) {
      return;
    }

    const settings = this.store.loadSettings();
    this.stopped = false;
    this.running = true;
    this.snapshot.running = true;
    this.snapshot.paused = settings.paused;
    this.snapshot.watcherEnabled = settings.watcherEnabled;

    if (settings.watcherEnabled) {
      this.attachWatchers();
    }

    void this.reconcileNow();
  }

  stop(): void {
    this.running = false;
    this.stopped = true;
    this.stopGeneration += 1;
    this.snapshot.running = false;
    this.detachWatchers();
    this.clearTimers();
  }

  /**
   * Synchronizes watcher attachment after settings changes (e.g. watcherEnabled toggled).
   */
  syncSettings(): void {
    const settings = this.store.loadSettings();
    this.snapshot.paused = settings.paused;
    this.snapshot.watcherEnabled = settings.watcherEnabled;

    if (!this.running) {
      return;
    }

    if (settings.watcherEnabled) {
      if (!this.dataWatcher && !this.annotationsWatcher) {
        this.attachWatchers();
      }
      this.syncPassiveTranscriptPolling(settings);
      this.syncTranscriptWatcher(
        this.snapshot.activeContext?.conversationId ?? null,
        settings,
      );
    } else {
      this.detachWatchers();
      this.clearTimers();
    }
  }

  getSnapshot(): LiveRuntimeSnapshot {
    return structuredClone(this.snapshot);
  }

  private attachWatchers(): void {
    // 1. Watch annotations/ gracefully (missing dir is NOT an error).
    const annotationsDir = path.join(this.antigravityRoot, "annotations");
    if (existsSync(annotationsDir)) {
      try {
        const w = watch(annotationsDir, (_eventType, filename) => {
          if (
            typeof filename === "string" &&
            filename.length > 0 &&
            !filename.endsWith(".pbtxt") &&
            !filename.includes(".pbtxt") &&
            !filename.endsWith(".tmp")
          ) {
            return;
          }
          this.annotationsDirty = true;
          this.scheduleAnnotationsReconcile();
        });
        w.on("error", () => {
          this.annotationsAvailable = false;
          this.snapshot.annotationsAvailable = false;
          try {
            w.close();
          } catch {
            // ignore close error
          }
          if (this.annotationsWatcher === w) {
            this.annotationsWatcher = null;
          }
        });
        w.unref();
        this.annotationsWatcher = w;
        this.annotationsAvailable = true;
        this.snapshot.annotationsAvailable = true;
      } catch {
        this.annotationsAvailable = false;
        this.snapshot.annotationsAvailable = false;
      }
    } else {
      this.annotationsAvailable = false;
      this.snapshot.annotationsAvailable = false;
    }

    // 2. Watch ${PLUGIN_DATA} directory for runtime.json / pins.json / settings.json updates.
    try {
      if (existsSync(this.store.dataDir)) {
        const dw = watch(this.store.dataDir, (_eventType, filename) => {
          if (typeof filename === "string" && filename.length > 0) {
            const base = path.basename(filename);
            if (base === "widgets.json") {
              this.dataManager?.syncWithStore();
              this.scheduleWidgetsReconcile();
              return;
            }
            if (
              base !== "runtime.json" &&
              base !== "pins.json" &&
              base !== "settings.json" &&
              base !== "library.json"
            ) {
              return;
            }
          }
          this.scheduleRuntimeReconcile();
        });
        dw.on("error", () => {
          try {
            dw.close();
          } catch {
            // ignore
          }
          if (this.dataWatcher === dw) {
            this.dataWatcher = null;
          }
        });
        dw.unref();
        this.dataWatcher = dw;
      }
    } catch {
      // Data dir might not exist yet; manual reconcile calls still work cleanly.
    }

    const currentSettings = this.store.loadSettings();
    this.lastRuntimeStatSig = this.readRuntimeStatSig();
    this.lastAnnotationsDirSig = this.readAnnotationsDirSig();
    if (!this.runtimeStatTimer) {
      this.runtimeStatTimer = setInterval(() => {
        if (!this.running || this.stopped) return;
        const sig = this.readRuntimeStatSig();
        if (sig !== null && sig !== this.lastRuntimeStatSig) {
          this.lastRuntimeStatSig = sig;
          this.scheduleRuntimeReconcile();
        }
        const annSig = this.readAnnotationsDirSig();
        if (annSig !== null && annSig !== this.lastAnnotationsDirSig) {
          this.lastAnnotationsDirSig = annSig;
          this.annotationsDirty = true;
          this.scheduleAnnotationsReconcile();
        }
      }, RUNTIME_STAT_POLL_MS);
      this.runtimeStatTimer.unref();
    }

    this.syncPassiveTranscriptPolling(currentSettings);
    this.syncTranscriptWatcher(
      this.snapshot.activeContext?.conversationId ?? null,
      currentSettings,
    );
  }

  private readRuntimeStatSig(): string | null {
    try {
      const st = statSync(this.store.runtimePath);
      if (!st.isFile()) return null;
      return `${st.mtimeMs}:${st.size}`;
    } catch {
      return null;
    }
  }

  private readAnnotationsDirSig(): string | null {
    let annMtime = 0;
    let dbMtime = 0;
    let found = false;
    try {
      const st = statSync(path.join(this.antigravityRoot, "annotations"));
      annMtime = st.mtimeMs;
      found = true;
    } catch {
      // ignore missing annotations dir
    }
    try {
      const st = statSync(
        path.join(this.antigravityRoot, "conversations", "conversation_summaries.db"),
      );
      dbMtime = st.mtimeMs;
      found = true;
    } catch {
      // ignore missing sqlite db
    }
    return found ? `${annMtime}:${dbMtime}` : null;
  }

  private closeTranscriptWatcher(): void {
    if (this.transcriptWatcher) {
      try {
        this.transcriptWatcher.close();
      } catch {
        // ignore
      }
      this.transcriptWatcher = null;
    }
    this.watchedTranscriptConvId = null;
  }

  private syncTranscriptWatcher(
    convId: string | null,
    settings: SettingsStore,
  ): void {
    if (
      !this.running ||
      this.stopped ||
      !settings.watcherEnabled ||
      !settings.passiveTranscriptTriggers ||
      !convId
    ) {
      this.closeTranscriptWatcher();
      return;
    }

    if (this.watchedTranscriptConvId === convId && this.transcriptWatcher) {
      return;
    }

    this.closeTranscriptWatcher();

    const transcriptPath = path.join(
      this.antigravityRoot,
      "brain",
      convId,
      ".system_generated",
      "logs",
      "transcript.jsonl",
    );
    if (!existsSync(transcriptPath)) {
      return;
    }

    try {
      const tw = watch(transcriptPath, () => {
        if (!this.running || this.stopped) return;
        if (this.transcriptDebounceTimer) {
          clearTimeout(this.transcriptDebounceTimer);
        }
        this.transcriptDebounceTimer = setTimeout(() => {
          this.transcriptDebounceTimer = null;
          if (this.running && !this.stopped) {
            void this.pollPassiveTranscript();
          }
        }, TRANSCRIPT_WATCH_DEBOUNCE_MS);
        this.transcriptDebounceTimer.unref();
      });
      tw.on("error", () => {
        if (this.transcriptWatcher === tw) {
          this.closeTranscriptWatcher();
        }
      });
      tw.unref();
      this.transcriptWatcher = tw;
      this.watchedTranscriptConvId = convId;
    } catch {
      this.closeTranscriptWatcher();
    }
  }

  private detachWatchers(): void {
    if (this.annotationsWatcher) {
      try {
        this.annotationsWatcher.close();
      } catch {
        // ignore
      }
      this.annotationsWatcher = null;
    }
    if (this.dataWatcher) {
      try {
        this.dataWatcher.close();
      } catch {
        // ignore
      }
      this.dataWatcher = null;
    }
    this.closeTranscriptWatcher();
    if (this.runtimeStatTimer) {
      clearInterval(this.runtimeStatTimer);
      this.runtimeStatTimer = null;
    }
    if (this.passiveTranscriptTimer) {
      clearInterval(this.passiveTranscriptTimer);
      this.passiveTranscriptTimer = null;
    }
  }

  private clearTimers(): void {
    if (this.annotationsTimer) {
      clearTimeout(this.annotationsTimer);
      this.annotationsTimer = null;
    }
    if (this.runtimeTimer) {
      clearTimeout(this.runtimeTimer);
      this.runtimeTimer = null;
    }
    if (this.transcriptDebounceTimer) {
      clearTimeout(this.transcriptDebounceTimer);
      this.transcriptDebounceTimer = null;
    }
    if (this.widgetsTimer) {
      clearTimeout(this.widgetsTimer);
      this.widgetsTimer = null;
    }
    if (this.autoReturnTimer) {
      clearTimeout(this.autoReturnTimer);
      this.autoReturnTimer = null;
    }
    if (this.workingTimeoutTimer) {
      clearTimeout(this.workingTimeoutTimer);
      this.workingTimeoutTimer = null;
    }
    if (this.pulseExpireTimer) {
      clearTimeout(this.pulseExpireTimer);
      this.pulseExpireTimer = null;
    }
    if (this.deferredRetryTimer) {
      clearTimeout(this.deferredRetryTimer);
      this.deferredRetryTimer = null;
    }
  }

  private syncPassiveTranscriptPolling(settings: SettingsStore): void {
    if (
      this.running &&
      settings.watcherEnabled &&
      settings.passiveTranscriptTriggers
    ) {
      if (!this.passiveTranscriptTimer) {
        this.passiveTranscriptTimer = setInterval(() => {
          if (this.running) {
            void this.pollPassiveTranscript();
          }
        }, PASSIVE_TRANSCRIPT_POLL_MS);
        this.passiveTranscriptTimer.unref();
      }
    } else if (this.passiveTranscriptTimer) {
      clearInterval(this.passiveTranscriptTimer);
      this.passiveTranscriptTimer = null;
    }
  }

  private scheduleAnnotationsReconcile(): void {
    if (!this.running) return;
    if (this.annotationsTimer) {
      clearTimeout(this.annotationsTimer);
    }
    this.annotationsTimer = setTimeout(() => {
      this.annotationsTimer = null;
      void this.reconcileNow({ source: "annotations" });
    }, this.annotationsDebounceMs);
    this.annotationsTimer.unref();
  }

  private scheduleRuntimeReconcile(): void {
    if (!this.running) return;
    if (this.runtimeTimer) {
      clearTimeout(this.runtimeTimer);
    }
    this.runtimeTimer = setTimeout(() => {
      this.runtimeTimer = null;
      void this.reconcileNow({ source: "runtime" });
    }, this.runtimeDebounceMs);
    this.runtimeTimer.unref();
  }

  scheduleWidgetsReconcile(): void {
    if (!this.running || this.stopped) return;
    if (this.widgetsTimer) {
      clearTimeout(this.widgetsTimer);
    }
    this.widgetsTimer = setTimeout(() => {
      this.widgetsTimer = null;
      if (this.stopped) return;
      void this.reconcileNow({ source: "widgets" });
    }, this.annotationsDebounceMs);
    this.widgetsTimer.unref();
  }

  private recordRenderedPulse(mode: ThemeMode, nonce: string): void {
    const bucket = this.renderedPulseNonces[mode];
    if (bucket.has(nonce)) return;
    bucket.add(nonce);
    if (bucket.size > MAX_TRACKED_PULSE_NONCES) {
      const oldest = bucket.values().next().value;
      if (oldest !== undefined) {
        bucket.delete(oldest);
      }
    }
  }

  private recordUpgradedPulse(rawNonce: string, upgraded: EffectPulse): void {
    this.upgradedPulses.set(rawNonce, upgraded);
    if (this.upgradedPulses.size > MAX_TRACKED_UPGRADED_PULSES) {
      const oldest = this.upgradedPulses.keys().next().value;
      if (oldest !== undefined) {
        this.upgradedPulses.delete(oldest);
      }
    }
  }

  private canFireTrigger(
    trigger: TriggerKey,
    cfg: TriggerConfig | undefined,
    settings: SettingsStore,
    nowMs: number,
  ): boolean {
    const defaultCooldown =
      trigger === "burstActivity"
        ? DEFAULT_BURST_COOLDOWN_MS
        : settings.cooldownMs;
    const cooldownMs = cfg?.cooldownMs ?? defaultCooldown;
    if (cooldownMs <= 0) {
      return true;
    }
    const lastFired = this.lastTriggerFiredAt.get(trigger);
    if (lastFired === undefined) {
      return true;
    }
    return nowMs - lastFired >= cooldownMs;
  }

  private recordTriggerFired(trigger: TriggerKey, nowMs: number): void {
    this.lastTriggerFiredAt.set(trigger, nowMs);
  }

  private seedFirstPromptDayKeyFromRuntime(
    runtime: { conversations: Record<string, RuntimeConversationState> },
    nowMs: number,
    pendingFreshConvId?: string,
    pendingFreshCreatedAt?: number,
  ): void {
    if (this.lastFirstPromptDayKey !== null) {
      return;
    }
    const todayKey = localDayKey(nowMs);
    for (const conv of Object.values(runtime.conversations)) {
      if (conv.lastMessagePulseAt === undefined) continue;
      if (localDayKey(conv.lastMessagePulseAt) !== todayKey) continue;

      // Do not suppress a brand-new, currently-pending messageSent pulse written moments ago.
      const isPendingFromCaller =
        pendingFreshConvId !== undefined &&
        pendingFreshCreatedAt !== undefined &&
        conv.conversationId === pendingFreshConvId &&
        conv.lastMessagePulseAt === pendingFreshCreatedAt;
      const isPendingAtBoot =
        pendingFreshConvId === undefined &&
        conv.pulse !== null &&
        conv.pulse.trigger === "messageSent" &&
        conv.pulse.expiresAt > nowMs &&
        conv.pulse.createdAt === conv.lastMessagePulseAt;

      if (!isPendingFromCaller && !isPendingAtBoot) {
        this.lastFirstPromptDayKey = todayKey;
        return;
      }
    }
  }

  private resolveEligibleModes(
    settings: SettingsStore,
    overrideHostMode?: ThemeMode | null,
  ): ThemeMode[] {
    const effectiveHostMode =
      overrideHostMode !== undefined
        ? overrideHostMode
        : settings.activeHostMode;
    if (effectiveHostMode === "dark") return ["dark"];
    if (effectiveHostMode === "light") return ["light"];
    return ["dark", "light"];
  }

  private findEnabledTriggerConfig(
    recipes: readonly ThemeRecipe[],
    trigger: TriggerKey,
  ): TriggerConfig | undefined {
    for (const recipe of recipes) {
      const cfg = recipe.triggers[trigger];
      if (cfg?.enabled) {
        return cfg;
      }
    }
    return undefined;
  }

  private resolveStatefulVariation(
    nonce: string,
    trigger: TriggerKey,
    baseAnimation: AnimationKind,
    cfg: TriggerConfig | undefined,
    pulseOverrides: {
      placement?: EffectPlacement;
      zoneMode?: TriggerConfig["zoneMode"];
      variants?: AnimationKind[];
      variationMode?: TriggerConfig["variationMode"];
    },
    nowMs: number,
  ): { animation: AnimationKind; placement?: EffectPlacement } {
    const cacheKey = `${nonce}:${trigger}`;
    const cached = this.resolvedPulseVariations.get(cacheKey);
    if (cached) {
      return cached;
    }

    const variants =
      pulseOverrides.variants && pulseOverrides.variants.length > 0
        ? pulseOverrides.variants
        : cfg?.variants && cfg.variants.length > 0
          ? cfg.variants
          : null;
    const variationMode =
      pulseOverrides.variationMode ?? cfg?.variationMode ?? "fixed";

    let chosenAnimation: AnimationKind = baseAnimation;
    if (variants && variants.length > 0 && variationMode !== "fixed") {
      if (variants.length === 1) {
        chosenAnimation = variants[0]!;
      } else if (variationMode === "cycle") {
        const idx = this.variantCursor.get(trigger) ?? 0;
        chosenAnimation = variants[idx % variants.length]!;
        this.variantCursor.set(trigger, idx + 1);
      } else if (variationMode === "random") {
        const prev = this.lastChosenVariant.get(trigger);
        const pool = variants.filter((v) => v !== prev);
        const activePool = pool.length > 0 ? pool : variants;
        chosenAnimation =
          activePool[Math.floor(Math.random() * activePool.length)]!;
        this.lastChosenVariant.set(trigger, chosenAnimation);
      } else if (variationMode === "escalate") {
        const prevBurst = this.triggerBurstCounts.get(trigger);
        const count =
          prevBurst && nowMs - prevBurst.lastAt <= ESCALATE_BURST_WINDOW_MS
            ? prevBurst.count + 1
            : 0;
        this.triggerBurstCounts.set(trigger, { count, lastAt: nowMs });
        const idx = Math.min(count, variants.length - 1);
        chosenAnimation = variants[idx]!;
      }
    }

    const basePlacement = pulseOverrides.placement ?? cfg?.placement;
    const zoneMode = pulseOverrides.zoneMode ?? cfg?.zoneMode ?? "fixed";
    let chosenPlacement: EffectPlacement | undefined = basePlacement;

    if (zoneMode !== "fixed") {
      const pool = zonePoolForPlacement(basePlacement);
      if (zoneMode === "alternate") {
        const idx = this.zoneCursor.get(trigger) ?? 0;
        chosenPlacement = pool[idx % pool.length]!;
        this.zoneCursor.set(trigger, idx + 1);
      } else if (zoneMode === "random") {
        const prev = this.lastChosenZone.get(trigger);
        const filtered = pool.filter((z) => z !== prev);
        const activePool = filtered.length > 0 ? filtered : pool;
        chosenPlacement =
          activePool[Math.floor(Math.random() * activePool.length)]!;
        this.lastChosenZone.set(trigger, chosenPlacement);
      }
    }

    const resolved = {
      animation: chosenAnimation,
      ...(chosenPlacement !== undefined ? { placement: chosenPlacement } : {}),
    };
    setBoundedMap(
      this.resolvedPulseVariations,
      cacheKey,
      resolved,
      MAX_TRACKED_PULSE_NONCES,
    );
    return resolved;
  }

  private resolvePulseForMode(
    mode: ThemeMode,
    recipe: ThemeRecipe,
    baseStatus: BaseStatus,
    manualPulse: EffectPulse | null,
    runtimePulse: EffectPulse | null,
    nowMs: number,
  ): { pulse: EffectPulse | null; isFreshUrgent: boolean } {
    let candidate: EffectPulse | null = null;
    let appliedCfg: TriggerConfig | undefined;

    if (manualPulse) {
      candidate = { ...manualPulse };
      appliedCfg = recipe.triggers[manualPulse.trigger];
    } else if (runtimePulse) {
      const trigCfg = recipe.triggers[runtimePulse.trigger];
      appliedCfg = trigCfg;
      const isCrossSessionTrigger =
        runtimePulse.trigger === "otherSessionDone" ||
        runtimePulse.trigger === "otherSessionError" ||
        runtimePulse.trigger === "otherSessionSignal";
      const isOptInTrigger =
        runtimePulse.trigger !== "messageSent" &&
        runtimePulse.trigger !== "agentCustom" &&
        !isCrossSessionTrigger;
      if (
        isCrossSessionTrigger
          ? trigCfg?.enabled === false
          : isOptInTrigger
            ? !trigCfg?.enabled
            : trigCfg?.enabled === false
      ) {
        candidate = null;
      } else if (trigCfg) {
        const nextCandidate: EffectPulse = {
          ...runtimePulse,
          animation: trigCfg.animation,
          intensity: trigCfg.intensity,
          durationMs: trigCfg.durationMs,
        };
        if (trigCfg.accentColor !== undefined) {
          nextCandidate.color = trigCfg.accentColor;
        } else if (runtimePulse.trigger !== "agentCustom") {
          delete nextCandidate.color;
        }
        if (trigCfg.customSvgFragment !== undefined) {
          nextCandidate.customSvgFragment = trigCfg.customSvgFragment;
        } else if (runtimePulse.trigger !== "agentCustom") {
          delete nextCandidate.customSvgFragment;
        }
        candidate = nextCandidate;
      } else {
        candidate = { ...runtimePulse };
      }
    }

    if (!candidate) {
      return { pulse: null, isFreshUrgent: false };
    }

    const alreadyRendered = this.renderedPulseNonces[mode].has(candidate.nonce);
    if (alreadyRendered) {
      const slot = this.materializer.getSlotSnapshot(mode);
      const stillSameRender =
        slot.recipeId === recipe.id &&
        slot.recipeUpdatedAt === recipe.updatedAt &&
        slot.baseStatus === baseStatus &&
        slot.pulseNonce === candidate.nonce;
      // Never re-inject an already-played one-shot pulse into a new A/B swap
      // (prevents duplicate wave playback when Stop/status changes while pulse is unexpired).
      if (!stillSameRender) {
        return { pulse: null, isFreshUrgent: false };
      }
    }

    // Apply stateful variant resolution, zone alternation, and deterministic hue jitter.
    const cfgForVariation = manualPulse ? undefined : appliedCfg;
    const variation = this.resolveStatefulVariation(
      candidate.nonce,
      candidate.trigger,
      candidate.animation,
      cfgForVariation,
      {
        placement: candidate.placement,
        zoneMode: candidate.zoneMode,
        variants: candidate.variants,
        variationMode: candidate.variationMode,
      },
      nowMs,
    );
    candidate.animation = variation.animation;
    if (variation.placement !== undefined) {
      candidate.placement = variation.placement;
    }

    const jitterDeg =
      candidate.hueJitterDeg ??
      (manualPulse ? undefined : appliedCfg?.hueJitterDeg);
    if (typeof jitterDeg === "number" && jitterDeg > 0) {
      const baseColor =
        candidate.color ??
        (!manualPulse ? appliedCfg?.accentColor : undefined) ??
        fallbackColorForTrigger(candidate.trigger, recipe);
      const degShift = deterministicHueShiftDeg(candidate.nonce, jitterDeg);
      if (degShift !== 0) {
        candidate.color = shiftHexHue(baseColor, degShift);
      }
    }

    if (alreadyRendered) {
      return { pulse: candidate, isFreshUrgent: false };
    }

    const isFreshUrgent =
      manualPulse !== null || PASSIVE_URGENT_TRIGGERS.has(candidate.trigger);
    return { pulse: candidate, isFreshUrgent };
  }

  async pollPassiveTranscript(): Promise<LiveRuntimeSnapshot | null> {
    const settings = this.store.loadSettings();
    if (
      settings.paused ||
      !settings.watcherEnabled ||
      !settings.passiveTranscriptTriggers
    ) {
      return null;
    }

    const activeCtx = this.snapshot.activeContext;
    if (!activeCtx?.conversationId) {
      return null;
    }

    const convId = activeCtx.conversationId;
    const nowMs = this.nowFn();
    const runtime = this.store.loadRuntime();
    const conv = runtime.conversations[convId];
    const library = this.store.loadLibrary();
    const eligibleModes = this.resolveEligibleModes(settings);
    const eligibleRecipes: ThemeRecipe[] = [];
    for (const mode of eligibleModes) {
      const rec = library.themeMap.get(this.snapshot.slots[mode].presetId);
      if (rec) eligibleRecipes.push(rec);
    }

    if (eligibleRecipes.length === 0) {
      return null;
    }

    // Reset milestone tracking when the conversation is no longer working.
    if (!conv || conv.baseStatus !== "working") {
      this.firedMilestones.delete(convId);
    }

    // 1. Check long-run milestones when active conversation is working.
    const milestoneCfg = this.findEnabledTriggerConfig(
      eligibleRecipes,
      "longRunMilestone",
    );
    if (conv && conv.baseStatus === "working" && milestoneCfg) {
      const elapsed = nowMs - conv.statusChangedAt;
      let fired = this.firedMilestones.get(convId);
      if (!fired) {
        fired = new Set<number>();
        setBoundedMap(this.firedMilestones, convId, fired);
      }
      for (const milestoneMs of settings.longRunMilestonesMs) {
        if (
          elapsed >= milestoneMs &&
          !fired.has(milestoneMs) &&
          this.canFireTrigger("longRunMilestone", milestoneCfg, settings, nowMs)
        ) {
          fired.add(milestoneMs);
          this.recordTriggerFired("longRunMilestone", nowMs);
          const pulse = createPulse(
            "longRunMilestone",
            milestoneCfg.animation,
            nowMs,
            milestoneCfg.durationMs,
            undefined,
            milestoneCfg.intensity,
            undefined,
          );
          this.activeDerivedPulse = pulse;
          return await this.reconcileNow();
        }
      }
    }

    // 2. Tail-read appended bytes from active conversation's transcript.jsonl.
    const transcriptPath = path.join(
      this.antigravityRoot,
      "brain",
      convId,
      ".system_generated",
      "logs",
      "transcript.jsonl",
    );
    if (!existsSync(transcriptPath)) {
      return null;
    }

    let size: number;
    try {
      const st = statSync(transcriptPath);
      if (!st.isFile()) return null;
      size = st.size;
    } catch {
      return null;
    }

    const prevOffset = this.transcriptOffsets.get(convId);
    if (prevOffset === undefined) {
      // Start tailing from current EOF so historical events do not trigger stale pulses.
      setBoundedMap(this.transcriptOffsets, convId, size);
      return null;
    }
    if (size <= prevOffset) {
      if (size < prevOffset) {
        setBoundedMap(this.transcriptOffsets, convId, size);
      }
      return null;
    }

    const readLen = Math.min(size - prevOffset, MAX_TRANSCRIPT_TAIL_BYTES);
    const buf = Buffer.alloc(readLen);
    let fd: number | null = null;
    let bytesRead = 0;
    try {
      fd = openSync(transcriptPath, "r");
      bytesRead = readSync(fd, buf, 0, readLen, prevOffset);
    } catch {
      return null;
    } finally {
      if (fd !== null) {
        try {
          closeSync(fd);
        } catch {
          // ignore
        }
      }
    }

    setBoundedMap(this.transcriptOffsets, convId, prevOffset + bytesRead);
    if (bytesRead <= 0) {
      return null;
    }

    const lines = buf
      .subarray(0, bytesRead)
      .toString("utf8")
      .split(/\r?\n/);

    let sawToolError = false;
    let sawTestFailed = false;
    let sawTestPassed = false;
    let sawCheckpointCompacted = false;
    let sawContextHigh = false;
    let sawSubagentFinished = false;
    let sawPlanReady = false;
    let sawSwarmActivity = false;
    const seenToolCalls: TriggerKey[] = [];
    let burstEventCount = 0;

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      let parsed: Record<string, unknown>;
      try {
        const value: unknown = JSON.parse(trimmed);
        if (!value || typeof value !== "object" || Array.isArray(value)) {
          continue;
        }
        parsed = value as Record<string, unknown>;
      } catch {
        continue;
      }

      const rootTypeLower =
        typeof parsed.type === "string" ? parsed.type.trim().toLowerCase() : "";
      if (rootTypeLower === "checkpoint") {
        sawCheckpointCompacted = true;
      }

      const nodes = collectTranscriptNodes(parsed);

      let lineToolCallCount = 0;
      let lineHasToolRef = false;
      for (const { obj, inToolCallContainer, inToolResponseContainer } of nodes) {
        if (!inToolResponseContainer) {
          let nodeToolName: string | null = null;
          for (const key of ["tool", "toolName", "tool_name"] as const) {
            const rawTool = obj[key];
            if (typeof rawTool === "string" && rawTool.trim().length > 0) {
              nodeToolName = rawTool;
              break;
            }
          }
          if (nodeToolName === null && inToolCallContainer) {
            const rawName = obj.name;
            if (typeof rawName === "string" && rawName.trim().length > 0) {
              nodeToolName = rawName;
            }
          }

          if (nodeToolName !== null) {
            lineHasToolRef = true;
            lineToolCallCount += 1;
            const rawArgs =
              obj.args ??
              obj.arguments ??
              obj.input ??
              obj.toolInput ??
              obj.tool_input;
            const classified = classifyToolName(nodeToolName, rawArgs);
            if (classified === "planReady") {
              sawPlanReady = true;
            } else if (classified === "swarmActivity") {
              sawSwarmActivity = true;
            } else if (classified) {
              seenToolCalls.push(classified);
              if (classified === "toolCall:test") {
                setBoundedMap(this.lastTranscriptToolWasTest, convId, true);
              } else if (
                classified === "toolCall:command" ||
                classified === "toolCall:git"
              ) {
                setBoundedMap(this.lastTranscriptToolWasTest, convId, false);
              }
            }
          }
        }
      }

      if (lineToolCallCount > 0) {
        burstEventCount += lineToolCallCount;
      } else if (isUserPromptTranscriptLine(parsed)) {
        burstEventCount += 1;
      }

      for (const { obj } of nodes) {
        const typeLower =
          typeof obj.type === "string" ? obj.type.trim().toLowerCase() : "";
        if (typeLower === "checkpoint") {
          sawCheckpointCompacted = true;
        }

        const exitCode =
          typeof obj.exit_code === "number" && Number.isFinite(obj.exit_code)
            ? obj.exit_code
            : typeof obj.exitCode === "number" && Number.isFinite(obj.exitCode)
              ? obj.exitCode
              : null;

        if (exitCode !== null) {
          const wasTest = this.lastTranscriptToolWasTest.get(convId) === true;
          if (exitCode !== 0) {
            sawToolError = true;
            if (wasTest) {
              sawTestFailed = true;
              setBoundedMap(this.lastTranscriptToolWasTest, convId, false);
            }
          } else if (wasTest) {
            sawTestPassed = true;
            setBoundedMap(this.lastTranscriptToolWasTest, convId, false);
          }
        }

        if (
          obj.isError === true ||
          obj.is_error === true ||
          obj.toolError === true ||
          obj.tool_error === true ||
          typeLower === "tool_error" ||
          typeLower === "toolerror" ||
          (typeof obj.status === "string" &&
            obj.status.trim().toLowerCase() === "error" &&
            (obj.tool !== undefined ||
              obj.toolName !== undefined ||
              obj.tool_name !== undefined ||
              lineHasToolRef))
        ) {
          sawToolError = true;
        }

        let usedFraction: number | null =
          typeof obj.usedFraction === "number"
            ? obj.usedFraction
            : typeof obj.promptTokens === "number" &&
                typeof obj.contextLimit === "number" &&
                obj.contextLimit > 0
              ? obj.promptTokens / obj.contextLimit
              : null;

        if (usedFraction === null) {
          const inputTokens =
            typeof obj.input_tokens === "number" && Number.isFinite(obj.input_tokens)
              ? obj.input_tokens
              : typeof obj.inputTokens === "number" && Number.isFinite(obj.inputTokens)
                ? obj.inputTokens
                : null;
          const cacheReadTokens =
            typeof obj.cache_read_tokens === "number" &&
            Number.isFinite(obj.cache_read_tokens)
              ? obj.cache_read_tokens
              : typeof obj.cacheReadTokens === "number" &&
                  Number.isFinite(obj.cacheReadTokens)
                ? obj.cacheReadTokens
                : 0;
          const limit =
            typeof obj.context_limit === "number" && obj.context_limit > 0
              ? obj.context_limit
              : typeof obj.contextLimit === "number" && obj.contextLimit > 0
                ? obj.contextLimit
                : typeof obj.max_context_tokens === "number" &&
                    obj.max_context_tokens > 0
                  ? obj.max_context_tokens
                  : DEFAULT_CONTEXT_WINDOW_TOKENS;
          if (inputTokens !== null && inputTokens > 0) {
            usedFraction = (inputTokens + Math.max(0, cacheReadTokens)) / limit;
          }
        }

        if (
          usedFraction !== null &&
          usedFraction >= settings.contextHighThreshold
        ) {
          sawContextHigh = true;
        }

        if (isSubagentCompletionObject(obj)) {
          sawSubagentFinished = true;
        }
      }
    }

    // Track sliding activity timestamp window (20s) for burstActivity
    // using distinct tool-call / user-prompt events (never raw JSONL line count).
    let sawBurst = false;
    if (burstEventCount > 0) {
      const existingTimestamps = this.recentActivityTimestamps.get(convId) ?? [];
      const cutoff = nowMs - BURST_WINDOW_MS;
      const pruned = existingTimestamps.filter((ts) => ts >= cutoff && ts <= nowMs);
      for (let i = 0; i < burstEventCount; i += 1) {
        pruned.push(nowMs);
      }
      const bounded = pruned.length > 64 ? pruned.slice(-64) : pruned;
      setBoundedMap(this.recentActivityTimestamps, convId, bounded);
      if (bounded.length >= BURST_MIN_EVENTS) {
        sawBurst = true;
      }
    }

    // Fire AT MOST ONE highest-priority passive pulse per poll cycle:
    // testFailed > toolError > checkpointCompacted > contextHigh > testPassed > planReady > subagentFinished > swarmActivity > toolCall:* > burstActivity
    const candidates: TriggerKey[] = [];
    if (sawTestFailed) {
      candidates.push("testFailed");
    }
    if (sawToolError) {
      candidates.push("toolError");
    }
    if (sawCheckpointCompacted) {
      candidates.push("checkpointCompacted");
    }
    if (sawContextHigh && !this.contextHighAlerted.has(convId)) {
      candidates.push("contextHigh");
    }
    if (sawTestPassed) {
      candidates.push("testPassed");
    }
    if (sawPlanReady) {
      candidates.push("planReady");
    }
    if (sawSubagentFinished) {
      candidates.push("subagentFinished");
    }
    if (sawSwarmActivity) {
      candidates.push("swarmActivity");
    }
    if (seenToolCalls.length > 0) {
      const uniqueRecentTools: TriggerKey[] = [];
      for (let i = seenToolCalls.length - 1; i >= 0; i -= 1) {
        const t = seenToolCalls[i]!;
        if (!uniqueRecentTools.includes(t)) {
          uniqueRecentTools.push(t);
        }
      }
      candidates.push(...uniqueRecentTools);
    }
    if (sawBurst) {
      candidates.push("burstActivity");
    }

    for (const trigger of candidates) {
      const cfg = this.findEnabledTriggerConfig(eligibleRecipes, trigger);
      if (!cfg) {
        continue;
      }
      if (!this.canFireTrigger(trigger, cfg, settings, nowMs)) {
        continue;
      }
      if (trigger === "contextHigh") {
        addBoundedSet(this.contextHighAlerted, convId);
      }
      this.recordTriggerFired(trigger, nowMs);
      const pulse = createPulse(
        trigger,
        cfg.animation,
        nowMs,
        cfg.durationMs,
        undefined,
        cfg.intensity,
        undefined,
      );
      this.activeDerivedPulse = pulse;
      return await this.reconcileNow();
    }

    return null;
  }

  private resolveEffectiveStatus(
    conv: RuntimeConversationState | undefined,
    settings: SettingsStore,
    primaryRecipe: ThemeRecipe | undefined,
    nowMs: number,
  ): {
    baseStatus: BaseStatus;
    doneRemainingMs: number | null;
    workingRemainingMs: number | null;
  } {
    if (!conv) {
      return {
        baseStatus: "idle",
        doneRemainingMs: null,
        workingRemainingMs: null,
      };
    }

    const elapsed = Math.max(0, nowMs - conv.statusChangedAt);

    if (conv.baseStatus === "done") {
      const doneAutoReturnMs =
        primaryRecipe?.triggers.turnDone?.autoReturnMs ??
        settings.doneAutoReturnMs;
      if (doneAutoReturnMs > 0) {
        if (elapsed >= doneAutoReturnMs) {
          return {
            baseStatus: "idle",
            doneRemainingMs: null,
            workingRemainingMs: null,
          };
        }
        return {
          baseStatus: "done",
          doneRemainingMs: doneAutoReturnMs - elapsed,
          workingRemainingMs: null,
        };
      }
      return {
        baseStatus: "done",
        doneRemainingMs: null,
        workingRemainingMs: null,
      };
    }

    if (conv.baseStatus === "working") {
      const timeoutMs = settings.workingTimeoutMs;
      if (timeoutMs > 0) {
        if (elapsed >= timeoutMs) {
          return {
            baseStatus: "idle",
            doneRemainingMs: null,
            workingRemainingMs: null,
          };
        }
        return {
          baseStatus: "working",
          doneRemainingMs: null,
          workingRemainingMs: timeoutMs - elapsed,
        };
      }
      return {
        baseStatus: "working",
        doneRemainingMs: null,
        workingRemainingMs: null,
      };
    }

    return {
      baseStatus: conv.baseStatus,
      doneRemainingMs: null,
      workingRemainingMs: null,
    };
  }

  private scheduleStatusTimers(params: {
    doneRemainingMs: number | null;
    workingRemainingMs: number | null;
    pulse: EffectPulse | null;
    nowMs: number;
  }): void {
    if (this.autoReturnTimer) {
      clearTimeout(this.autoReturnTimer);
      this.autoReturnTimer = null;
    }
    if (this.workingTimeoutTimer) {
      clearTimeout(this.workingTimeoutTimer);
      this.workingTimeoutTimer = null;
    }
    if (this.pulseExpireTimer) {
      clearTimeout(this.pulseExpireTimer);
      this.pulseExpireTimer = null;
    }

    if (this.stopped) {
      return;
    }

    if (params.doneRemainingMs !== null && params.doneRemainingMs > 0) {
      this.autoReturnTimer = setTimeout(() => {
        this.autoReturnTimer = null;
        if (this.stopped) return;
        void this.reconcileNow({ forceSwap: true });
      }, params.doneRemainingMs + 10);
      this.autoReturnTimer.unref();
    }

    if (params.workingRemainingMs !== null && params.workingRemainingMs > 0) {
      this.workingTimeoutTimer = setTimeout(() => {
        this.workingTimeoutTimer = null;
        if (this.stopped) return;
        void this.reconcileNow({ forceSwap: true });
      }, this.workingTimeoutTimerMs(params.workingRemainingMs));
      this.workingTimeoutTimer.unref();
    }

    // Only schedule a post-expiry disk swap for explicit manual pulses (trigger_effect / UI test).
    // Hook-driven one-shot pulses (e.g. waterRippleUp with animation-fill-mode: forwards) naturally
    // finish at opacity: 0 — skipping a forced swap avoids ambient animation jumps and preserves swap headroom.
    if (
      params.pulse &&
      this.manualPulse &&
      this.manualPulse.nonce === params.pulse.nonce &&
      params.pulse.expiresAt > params.nowMs
    ) {
      const remaining = params.pulse.expiresAt - params.nowMs;
      this.pulseExpireTimer = setTimeout(() => {
        this.pulseExpireTimer = null;
        if (this.stopped) return;
        if (
          this.manualPulse &&
          this.manualPulse.nonce === params.pulse?.nonce
        ) {
          this.manualPulse = null;
        }
        void this.reconcileNow({ forceSwap: false });
      }, remaining + 10);
      this.pulseExpireTimer.unref();
    }
  }

  private workingTimeoutTimerMs(remaining: number): number {
    // Cap individual setTimeout delay well within signed 32-bit timer max.
    return Math.min(remaining + 10, 2_147_483_000);
  }

  async reconcileNow(
    opts?: ReconcileNowOptions,
  ): Promise<LiveRuntimeSnapshot> {
    if (this.reconcileInFlight) {
      this.queuedReconcileOpts = mergeReconcileOptions(
        this.queuedReconcileOpts,
        opts,
      );
      return new Promise<LiveRuntimeSnapshot>((resolve, reject) => {
        this.queuedReconcileWaiters.push({ resolve, reject });
      });
    }

    return new Promise<LiveRuntimeSnapshot>((resolveFirst, rejectFirst) => {
      const drain = async (): Promise<LiveRuntimeSnapshot> => {
        let currentOpts = opts;
        let currentWaiters: Array<{
          resolve: (snap: LiveRuntimeSnapshot) => void;
          reject: (err: unknown) => void;
        }> = [{ resolve: resolveFirst, reject: rejectFirst }];

        try {
          let lastSnap!: LiveRuntimeSnapshot;
          while (true) {
            const snap = await this.performReconcile(currentOpts);
            lastSnap = snap;
            const toResolve = currentWaiters;
            currentWaiters = [];
            for (const waiter of toResolve) {
              waiter.resolve(snap);
            }
            if (this.queuedReconcileOpts === null) {
              return lastSnap;
            }
            currentOpts = this.queuedReconcileOpts;
            this.queuedReconcileOpts = null;
            currentWaiters = this.queuedReconcileWaiters;
            this.queuedReconcileWaiters = [];
          }
        } catch (err) {
          for (const waiter of currentWaiters) {
            waiter.reject(err);
          }
          for (const waiter of this.queuedReconcileWaiters) {
            waiter.reject(err);
          }
          this.queuedReconcileOpts = null;
          this.queuedReconcileWaiters = [];
          throw err;
        } finally {
          if (this.reconcileInFlight === run) {
            this.reconcileInFlight = null;
          }
        }
      };

      const run = drain();
      run.catch(() => {
        // Callers handle their own promises.
      });
      this.reconcileInFlight = run;
    });
  }

  private async performReconcile(
    opts?: ReconcileNowOptions,
  ): Promise<LiveRuntimeSnapshot> {
    const startStopGen = this.stopGeneration;
    if (opts?.triggerPulse !== undefined) {
      this.manualPulse = opts.triggerPulse;
    }

    const nowMs = this.nowFn();
    const settings = this.store.loadSettings();
    const library = this.store.loadLibrary();
    const pins = this.store.loadPins();
    const runtime = this.store.loadRuntime();
    this.lastRuntimeStatSig = this.readRuntimeStatSig();

    const annotationsDirExists = existsSync(
      path.join(this.antigravityRoot, "annotations"),
    );
    this.annotationsAvailable = annotationsDirExists;

    // Discover the user's active on-screen conversation.
    // Fast-path: when a hook runtime.json event fires while annotationsWatcher is live
    // and annotations/ hasn't changed, reuse cached activeContext ONLY if runtime
    // didn't just receive a fresh user prompt in a different conversation.
    const cachedConvId = this.snapshot.activeContext?.conversationId ?? null;
    const rtActiveId = runtime.lastActiveConversationId;
    const rtConv = rtActiveId ? runtime.conversations[rtActiveId] : undefined;
    const rtPromptInDifferentChat =
      Boolean(rtActiveId && cachedConvId && rtActiveId !== cachedConvId) &&
      typeof rtConv?.lastMessagePulseAt === "number" &&
      rtConv.lastMessagePulseAt >= this.lastAnnotationsScanAt - 500;

    const canUseCachedContext =
      (opts?.source === "runtime" || opts?.source === "widgets") &&
      !rtPromptInDifferentChat &&
      this.running &&
      this.annotationsWatcher !== null &&
      annotationsDirExists &&
      !this.annotationsDirty &&
      this.snapshot.activeContext !== null &&
      nowMs - this.lastAnnotationsScanAt < ANNOTATIONS_CACHE_TTL_MS;

    const activeCtx = canUseCachedContext
      ? this.snapshot.activeContext
      : await this.contextResolver.discoverActiveConversation(runtime, {
          allowRuntimeFallback: !annotationsDirExists,
        });

    if (!canUseCachedContext) {
      this.annotationsDirty = false;
      this.lastAnnotationsScanAt = nowMs;
    }

    if (this.running && !this.stopped) {
      this.syncTranscriptWatcher(activeCtx?.conversationId ?? null, settings);
    }

    const availableIds = new Set(library.themeMap.keys());
    const pinCtx = {
      conversationId: activeCtx?.conversationId ?? null,
      sessionRootId: activeCtx?.sessionRootId ?? null,
      workspacePath: activeCtx?.workspacePath ?? null,
    };

    const resolvedByMode: Record<
      ThemeMode,
      ReturnType<typeof resolvePinnedPreset>
    > = {
      dark: resolvePinnedPreset(pins, pinCtx, "dark", availableIds),
      light: resolvePinnedPreset(pins, pinCtx, "light", availableIds),
    };

    const preferredMode: ThemeMode =
      opts?.activeHostMode ?? settings.activeHostMode ?? "dark";
    const primaryRecipe = library.themeMap.get(
      resolvedByMode[preferredMode].presetId,
    );
    const eligibleModes = this.resolveEligibleModes(
      settings,
      opts?.activeHostMode,
    );
    const eligibleRecipes: ThemeRecipe[] = [];
    for (const mode of eligibleModes) {
      const rec = library.themeMap.get(resolvedByMode[mode].presetId);
      if (rec) eligibleRecipes.push(rec);
    }

    // Select primary conversation for `baseStatus` & primary pulses according to `settings.reactionScope`.
    // Note: theme pinning above ALWAYS follows `activeCtx` on screen so background sessions never steal themes.
    let primaryTargetId: string | null = null;
    let activeConv: RuntimeConversationState | undefined;
    if (settings.reactionScope === "lockedSession" && settings.lockedSessionId) {
      const lockedId = settings.lockedSessionId;
      if (runtime.conversations[lockedId]) {
        primaryTargetId = lockedId;
        activeConv = runtime.conversations[lockedId];
      } else if (
        activeCtx &&
        (activeCtx.conversationId === lockedId ||
          activeCtx.sessionRootId === lockedId)
      ) {
        primaryTargetId = activeCtx.conversationId;
        activeConv = runtime.conversations[activeCtx.conversationId];
      } else {
        primaryTargetId = lockedId;
        activeConv = undefined;
      }
    } else if (settings.reactionScope === "all") {
      let newest: RuntimeConversationState | undefined;
      for (const conv of Object.values(runtime.conversations)) {
        if (!newest || conv.lastEventAt > newest.lastEventAt) {
          newest = conv;
        }
      }
      if (newest) {
        primaryTargetId = newest.conversationId;
        activeConv = newest;
      } else if (activeCtx) {
        primaryTargetId = activeCtx.conversationId;
        activeConv = runtime.conversations[activeCtx.conversationId];
      }
    } else {
      primaryTargetId = activeCtx?.conversationId ?? null;
      activeConv = activeCtx
        ? runtime.conversations[activeCtx.conversationId]
        : undefined;
    }

    const { baseStatus, doneRemainingMs, workingRemainingMs } =
      this.resolveEffectiveStatus(activeConv, settings, primaryRecipe, nowMs);

    if (activeConv && baseStatus !== "working") {
      this.firedMilestones.delete(activeConv.conversationId);
    }

    if (this.manualPulse && this.manualPulse.expiresAt <= nowMs) {
      this.manualPulse = null;
    }
    if (this.activeDerivedPulse && this.activeDerivedPulse.expiresAt <= nowMs) {
      this.activeDerivedPulse = null;
    }

    const suppressedByPause = settings.paused && !opts?.ignorePaused;

    const rawRuntimePulse =
      activeConv?.pulse && activeConv.pulse.expiresAt > nowMs
        ? activeConv.pulse
        : null;

    // Seed lastFirstPromptDayKey from persisted runtime if an earlier prompt already occurred today.
    this.seedFirstPromptDayKeyFromRuntime(
      runtime,
      nowMs,
      rawRuntimePulse?.trigger === "messageSent"
        ? activeConv?.conversationId
        : undefined,
      rawRuntimePulse?.trigger === "messageSent"
        ? rawRuntimePulse.createdAt
        : undefined,
    );

    let effectiveRuntimePulse: EffectPulse | null = rawRuntimePulse;
    let upgradedSourceNonce: string | null = null;

    if (rawRuntimePulse && rawRuntimePulse.trigger === "messageSent") {
      const existingUpgraded = this.upgradedPulses.get(rawRuntimePulse.nonce);
      if (existingUpgraded) {
        effectiveRuntimePulse =
          existingUpgraded.expiresAt > nowMs ? existingUpgraded : null;
      } else if (
        !suppressedByPause &&
        !this.manualPulse &&
        !eligibleModes.some((m) =>
          this.renderedPulseNonces[m].has(rawRuntimePulse.nonce),
        )
      ) {
        const todayKey = localDayKey(nowMs);
        const fpodCfg = this.findEnabledTriggerConfig(
          eligibleRecipes,
          "firstPromptOfDay",
        );
        if (
          this.lastFirstPromptDayKey !== todayKey &&
          fpodCfg &&
          this.canFireTrigger("firstPromptOfDay", fpodCfg, settings, nowMs)
        ) {
          const upgraded = createPulse(
            "firstPromptOfDay",
            fpodCfg.animation,
            nowMs,
            fpodCfg.durationMs,
            undefined,
            fpodCfg.intensity,
            undefined,
          );
          this.recordUpgradedPulse(rawRuntimePulse.nonce, upgraded);
          this.lastFirstPromptDayKey = todayKey;
          this.recordTriggerFired("firstPromptOfDay", nowMs);
          effectiveRuntimePulse = upgraded;
          upgradedSourceNonce = rawRuntimePulse.nonce;
        } else {
          const msgEnabledRecipe = eligibleRecipes.find(
            (r) => r.triggers.messageSent?.enabled !== false,
          );
          if (msgEnabledRecipe) {
            const msgCfg = msgEnabledRecipe.triggers.messageSent;
            if (!this.canFireTrigger("messageSent", msgCfg, settings, nowMs)) {
              this.recordRenderedPulse("dark", rawRuntimePulse.nonce);
              this.recordRenderedPulse("light", rawRuntimePulse.nonce);
              effectiveRuntimePulse = null;
            } else {
              this.recordTriggerFired("messageSent", nowMs);
            }
          }
        }
      }
    } else if (
      rawRuntimePulse &&
      !suppressedByPause &&
      !this.manualPulse &&
      !eligibleModes.some((m) =>
        this.renderedPulseNonces[m].has(rawRuntimePulse.nonce),
      )
    ) {
      const trig = rawRuntimePulse.trigger;
      const isCrossSession =
        trig === "otherSessionDone" ||
        trig === "otherSessionError" ||
        trig === "otherSessionSignal";
      const isDefaultEnabled = isCrossSession || trig === "agentCustom";
      const enabledCfg = isDefaultEnabled
        ? eligibleRecipes
            .map((r) => r.triggers[trig])
            .find((c) => c !== undefined && c.enabled !== false) ??
          (eligibleRecipes.some((r) => r.triggers[trig]?.enabled !== false)
            ? undefined
            : null)
        : this.findEnabledTriggerConfig(eligibleRecipes, trig) ?? null;

      if (enabledCfg !== null) {
        if (!this.canFireTrigger(trig, enabledCfg, settings, nowMs)) {
          this.recordRenderedPulse("dark", rawRuntimePulse.nonce);
          this.recordRenderedPulse("light", rawRuntimePulse.nonce);
          effectiveRuntimePulse = null;
        } else {
          this.recordTriggerFired(trig, nowMs);
          this.activeDerivedPulse = null;
        }
      }
    }

    const hasFreshMessagePulse =
      effectiveRuntimePulse !== null &&
      (effectiveRuntimePulse.trigger === "messageSent" ||
        effectiveRuntimePulse.trigger === "firstPromptOfDay") &&
      !eligibleModes.some((m) =>
        this.renderedPulseNonces[m].has(effectiveRuntimePulse!.nonce),
      ) &&
      (effectiveRuntimePulse.trigger === "firstPromptOfDay"
        ? this.findEnabledTriggerConfig(eligibleRecipes, "firstPromptOfDay") !==
          undefined
        : eligibleRecipes.some(
            (r) => r.triggers.messageSent?.enabled !== false,
          ));

    const prevObservedConvId = this.lastObservedConversationId;
    if (activeCtx?.conversationId) {
      this.lastObservedConversationId = activeCtx.conversationId;
    }
    const didSwitchChat =
      prevObservedConvId !== null &&
      activeCtx?.conversationId !== undefined &&
      prevObservedConvId !== activeCtx.conversationId;

    if (didSwitchChat || this.manualPulse || hasFreshMessagePulse) {
      this.activeDerivedPulse = null;
    }

    let freshDerivedPulse: EffectPulse | null = null;

    // Live sessionStart trigger: fires once per unseen lastSessionStartAt within 10s of nowMs.
    if (activeConv?.lastSessionStartAt !== undefined) {
      const startAt = activeConv.lastSessionStartAt;
      const seenAt = this.seenSessionStarts.get(activeConv.conversationId);
      if (seenAt !== startAt) {
        const ageMs = nowMs - startAt;
        if (ageMs >= -5_000 && ageMs <= SESSION_START_FRESHNESS_MS) {
          if (!suppressedByPause) {
            setBoundedMap(
              this.seenSessionStarts,
              activeConv.conversationId,
              startAt,
            );
            const ssCfg = this.findEnabledTriggerConfig(
              eligibleRecipes,
              "sessionStart",
            );
            if (
              !this.manualPulse &&
              !hasFreshMessagePulse &&
              ssCfg &&
              this.canFireTrigger("sessionStart", ssCfg, settings, nowMs)
            ) {
              freshDerivedPulse = createPulse(
                "sessionStart",
                ssCfg.animation,
                nowMs,
                ssCfg.durationMs,
                undefined,
                ssCfg.intensity,
                undefined,
              );
              this.activeDerivedPulse = freshDerivedPulse;
              this.recordTriggerFired("sessionStart", nowMs);
            }
          }
        } else if (ageMs > SESSION_START_FRESHNESS_MS) {
          setBoundedMap(
            this.seenSessionStarts,
            activeConv.conversationId,
            startAt,
          );
        }
      }
    }

    // Live chatSwitched trigger: fires after initial boot when active conversation changes
    // (lower priority than explicit manualPulse, fresh messageSent, or sessionStart).
    if (
      !suppressedByPause &&
      !this.manualPulse &&
      !hasFreshMessagePulse &&
      !freshDerivedPulse &&
      didSwitchChat
    ) {
      const csCfg = this.findEnabledTriggerConfig(
        eligibleRecipes,
        "chatSwitched",
      );
      if (
        csCfg &&
        this.canFireTrigger("chatSwitched", csCfg, settings, nowMs)
      ) {
        freshDerivedPulse = createPulse(
          "chatSwitched",
          csCfg.animation,
          nowMs,
          csCfg.durationMs,
          undefined,
          csCfg.intensity,
          undefined,
        );
        this.activeDerivedPulse = freshDerivedPulse;
        this.recordTriggerFired("chatSwitched", nowMs);
      }
    }

    // Child session attribution (`settings.includeChildSessions !== false`):
    // Identify child subagent/swarm conversations belonging to the active/locked
    // session root so their events attribute to the active session instead of
    // being misclassified as unrelated `otherSession*` signals.
    const includeChildSessions = settings.includeChildSessions !== false;
    const primaryRootId =
      settings.reactionScope === "lockedSession" && settings.lockedSessionId
        ? settings.lockedSessionId
        : activeCtx?.sessionRootId ?? activeCtx?.conversationId ?? primaryTargetId;

    const childSessionIds = new Set<string>();
    if (includeChildSessions && primaryRootId) {
      for (const [otherId, conv] of Object.entries(runtime.conversations)) {
        if (otherId === primaryTargetId) continue;
        if (
          conv.parentConversationId === primaryTargetId ||
          conv.parentConversationId === primaryRootId
        ) {
          childSessionIds.add(otherId);
          continue;
        }
        const resolvedRoot = await this.contextResolver.resolveSessionRootId(
          otherId,
          runtime,
        );
        if (
          resolvedRoot !== otherId &&
          (resolvedRoot === primaryRootId || resolvedRoot === primaryTargetId)
        ) {
          childSessionIds.add(otherId);
        }
      }
    }

    // Attribute fresh child-session pulses/completions to the active/locked session.
    let childAttributedPulse: EffectPulse | null = null;
    if (
      includeChildSessions &&
      childSessionIds.size > 0 &&
      !suppressedByPause &&
      !this.manualPulse &&
      !hasFreshMessagePulse &&
      !freshDerivedPulse
    ) {
      let bestChildPulse: { priority: number; pulse: EffectPulse } | null = null;
      const considerChild = (priority: number, pulse: EffectPulse): void => {
        if (!bestChildPulse || priority > bestChildPulse.priority) {
          bestChildPulse = { priority, pulse };
        }
      };

      for (const childId of childSessionIds) {
        const conv = runtime.conversations[childId];
        if (!conv) continue;
        const prev = this.lastObservedStatuses.get(childId);

        const convPulse = conv.pulse;
        if (
          convPulse &&
          convPulse.expiresAt > nowMs &&
          convPulse.nonce !== prev?.pulseNonce &&
          !eligibleModes.some((m) =>
            this.renderedPulseNonces[m].has(convPulse.nonce),
          )
        ) {
          const cfg = this.findEnabledTriggerConfig(
            eligibleRecipes,
            convPulse.trigger,
          );
          if (
            cfg &&
            this.canFireTrigger(convPulse.trigger, cfg, settings, nowMs)
          ) {
            const prio =
              convPulse.trigger === "testFailed" ||
              convPulse.trigger === "toolError"
                ? 4
                : convPulse.trigger === "subagentFinished"
                  ? 3
                  : 2;
            considerChild(prio, convPulse);
          }
        }

        if (this.observedStatusesSeeded) {
          const statusChanged =
            !prev ||
            prev.status !== conv.baseStatus ||
            prev.statusChangedAt !== conv.statusChangedAt;
          const statusAgeMs = nowMs - conv.statusChangedAt;
          if (
            statusChanged &&
            statusAgeMs >= -5_000 &&
            statusAgeMs <= CROSS_SESSION_FRESHNESS_MS
          ) {
            if (conv.baseStatus === "error") {
              const errCfg = this.findEnabledTriggerConfig(
                eligibleRecipes,
                "toolError",
              );
              if (
                errCfg &&
                this.canFireTrigger("toolError", errCfg, settings, nowMs)
              ) {
                considerChild(
                  3,
                  createPulse(
                    "toolError",
                    errCfg.animation,
                    nowMs,
                    errCfg.durationMs,
                    undefined,
                    errCfg.intensity,
                    undefined,
                  ),
                );
              }
            } else if (conv.baseStatus === "done") {
              const subCfg = this.findEnabledTriggerConfig(
                eligibleRecipes,
                "subagentFinished",
              );
              if (
                subCfg &&
                this.canFireTrigger("subagentFinished", subCfg, settings, nowMs)
              ) {
                considerChild(
                  3,
                  createPulse(
                    "subagentFinished",
                    subCfg.animation,
                    nowMs,
                    subCfg.durationMs,
                    undefined,
                    subCfg.intensity,
                    undefined,
                  ),
                );
              }
            }
          }
        }
      }

      if (bestChildPulse !== null) {
        const pickedChild: { priority: number; pulse: EffectPulse } =
          bestChildPulse;
        childAttributedPulse = pickedChild.pulse;
        this.activeDerivedPulse = childAttributedPulse;
        this.recordTriggerFired(childAttributedPulse.trigger, nowMs);
      }
    }

    // Cross-session background signal detection:
    // On first reconcile pass, seed `lastObservedStatuses` silently so boot never fires stale alerts.
    let crossSessionPulse: EffectPulse | null = null;
    if (this.observedStatusesSeeded) {
      const csConfig = settings.crossSessionSignals;
      if (
        csConfig.enabled &&
        !suppressedByPause &&
        !this.manualPulse &&
        !hasFreshMessagePulse &&
        !freshDerivedPulse &&
        !childAttributedPulse
      ) {
        type CrossCandidate = {
          priority: number;
          sourceConversationId: string;
          trigger: "otherSessionError" | "otherSessionDone" | "otherSessionSignal";
          defaultAnimation: "cornerFlare" | "edgeBeacon" | "horizonShimmer";
          defaultDurationMs: number;
          defaultIntensity: number;
        };
        let bestCandidate: CrossCandidate | null = null;
        const considerCandidate = (cand: CrossCandidate): void => {
          if (!bestCandidate || cand.priority > bestCandidate.priority) {
            bestCandidate = cand;
          }
        };

        for (const [otherId, conv] of Object.entries(runtime.conversations)) {
          if (otherId === primaryTargetId || childSessionIds.has(otherId)) {
            continue;
          }
          const prev = this.lastObservedStatuses.get(otherId);
          const statusChanged =
            !prev ||
            prev.status !== conv.baseStatus ||
            prev.statusChangedAt !== conv.statusChangedAt;
          const statusAgeMs = nowMs - conv.statusChangedAt;

          if (
            statusChanged &&
            statusAgeMs >= -5_000 &&
            statusAgeMs <= CROSS_SESSION_FRESHNESS_MS
          ) {
            if (conv.baseStatus === "error" && csConfig.onError) {
              considerCandidate({
                priority: 3,
                sourceConversationId: otherId,
                trigger: "otherSessionError",
                defaultAnimation: "cornerFlare",
                defaultDurationMs: 2400,
                defaultIntensity: 0.34,
              });
            } else if (conv.baseStatus === "done" && csConfig.onDone) {
              considerCandidate({
                priority: 2,
                sourceConversationId: otherId,
                trigger: "otherSessionDone",
                defaultAnimation: "edgeBeacon",
                defaultDurationMs: 2200,
                defaultIntensity: 0.3,
              });
            }
          }

          const convPulse = conv.pulse;
          if (
            convPulse &&
            convPulse.expiresAt > nowMs &&
            convPulse.nonce !== prev?.pulseNonce
          ) {
            if (
              (convPulse.trigger === "subagentFinished" &&
                csConfig.onSubagentFinished) ||
              (convPulse.trigger === "longRunMilestone" && csConfig.onLongRun)
            ) {
              considerCandidate({
                priority: 1,
                sourceConversationId: otherId,
                trigger: "otherSessionSignal",
                defaultAnimation: "horizonShimmer",
                defaultDurationMs: 2200,
                defaultIntensity: 0.28,
              });
            }
          }
        }

        if (bestCandidate !== null) {
          const picked: CrossCandidate = bestCandidate;
          const sigCfg = eligibleRecipes
            .map((r) => r.triggers[picked.trigger])
            .find((c) => c !== undefined);
          if (
            sigCfg?.enabled !== false &&
            this.canFireTrigger(picked.trigger, sigCfg, settings, nowMs)
          ) {
            crossSessionPulse = createPulse(
              picked.trigger,
              sigCfg?.animation ?? picked.defaultAnimation,
              nowMs,
              sigCfg?.durationMs ?? picked.defaultDurationMs,
              sigCfg?.accentColor,
              sigCfg?.intensity ?? picked.defaultIntensity,
              sigCfg?.customSvgFragment,
            );
            this.activeDerivedPulse = crossSessionPulse;
            this.recordTriggerFired(picked.trigger, nowMs);

            // Optional opt-in: allow a neighboring session with its own pinned theme
            // to also switch the active background/theme (off by default).
            if (csConfig.allowThemeSwitch === true) {
              const otherConv = runtime.conversations[picked.sourceConversationId];
              const otherPinCtx = {
                conversationId: picked.sourceConversationId,
                sessionRootId: otherConv?.parentConversationId ?? null,
                workspacePath: otherConv?.workspacePaths[0] ?? otherConv?.cwd ?? null,
              };
              for (const mode of eligibleModes) {
                const otherResolved = resolvePinnedPreset(
                  pins,
                  otherPinCtx,
                  mode,
                  availableIds,
                );
                if (otherResolved.matchedScope !== "global") {
                  resolvedByMode[mode] = otherResolved;
                }
              }
            }
          }
        }
      }
    }

    for (const [convId, conv] of Object.entries(runtime.conversations)) {
      setBoundedMap(this.lastObservedStatuses, convId, {
        status: conv.baseStatus,
        statusChangedAt: conv.statusChangedAt,
        pulseNonce: conv.pulse?.nonce ?? null,
      });
    }
    this.observedStatusesSeeded = true;

    const candidateRuntimePulse =
      freshDerivedPulse ??
      childAttributedPulse ??
      crossSessionPulse ??
      this.activeDerivedPulse ??
      effectiveRuntimePulse;

    const effectivePulse = this.manualPulse ?? candidateRuntimePulse;

    let lastError: string | null = null;
    let maxDeferredMs = 0;

    if (!suppressedByPause) {
      const modeOrder: ThemeMode[] =
        preferredMode === "light" ? ["light", "dark"] : ["dark", "light"];

      for (const mode of modeOrder) {
        const resolved = resolvedByMode[mode];
        const recipe = library.themeMap.get(resolved.presetId);
        if (!recipe) {
          continue;
        }

        // Skip rewriting the inactive host mode during transient status/pulse events
        // if its recipe/revision is already materialized on disk (cuts per-turn I/O in half).
        const existingSlot = this.materializer.getSlotSnapshot(mode);
        const isInactiveHostMode =
          settings.activeHostMode !== null &&
          mode !== settings.activeHostMode &&
          !opts?.forceSwap &&
          existingSlot.recipeId === recipe.id &&
          existingSlot.recipeUpdatedAt === recipe.updatedAt;
        if (isInactiveHostMode) {
          continue;
        }

        const { pulse: modePulse, isFreshUrgent } = this.resolvePulseForMode(
          mode,
          recipe,
          baseStatus,
          this.manualPulse,
          candidateRuntimePulse,
          nowMs,
        );

        const widgetsStore = this.store.loadWidgets();
        const widgetSnapshots = this.dataManager
          ? this.dataManager.getSnapshots()
          : undefined;
        const widgetsFingerprint = this.dataManager
          ? this.dataManager.getWidgetsFingerprint()
          : undefined;

        const updateRes = this.materializer.updateLiveSlot(mode, {
          recipe,
          baseStatus,
          pulse: modePulse,
          forceSwap: Boolean(opts?.forceSwap || isFreshUrgent),
          nowMs,
          widgetsStore,
          ...(widgetSnapshots ? { widgetSnapshots } : {}),
          ...(widgetsFingerprint ? { widgetsFingerprint } : {}),
        });
        if (!updateRes.ok && updateRes.error) {
          lastError = updateRes.error;
        }
        if (updateRes.ok && updateRes.updated && modePulse) {
          this.recordRenderedPulse(mode, modePulse.nonce);
          if (upgradedSourceNonce) {
            this.recordRenderedPulse(mode, upgradedSourceNonce);
          }
        }
        if (
          typeof updateRes.deferredForMs === "number" &&
          updateRes.deferredForMs > maxDeferredMs
        ) {
          maxDeferredMs = updateRes.deferredForMs;
        }
      }

      if (!this.stopped && this.stopGeneration === startStopGen) {
        if (maxDeferredMs > 0) {
          if (this.deferredRetryTimer) {
            clearTimeout(this.deferredRetryTimer);
          }
          this.deferredRetryTimer = setTimeout(() => {
            this.deferredRetryTimer = null;
            if (this.stopped) return;
            void this.reconcileNow();
          }, maxDeferredMs + 15);
          this.deferredRetryTimer.unref();
        } else if (this.deferredRetryTimer) {
          clearTimeout(this.deferredRetryTimer);
          this.deferredRetryTimer = null;
        }

        this.scheduleStatusTimers({
          doneRemainingMs,
          workingRemainingMs,
          pulse: effectivePulse,
          nowMs,
        });
      }
    }

    const darkSlot = this.materializer.getSlotSnapshot("dark");
    const lightSlot = this.materializer.getSlotSnapshot("light");

    this.snapshot = {
      running: this.running,
      paused: settings.paused,
      watcherEnabled: settings.watcherEnabled,
      annotationsAvailable: this.annotationsAvailable,
      activeContext: activeCtx,
      activeStatus: baseStatus,
      activePulse: effectivePulse,
      slots: {
        dark: {
          presetId: resolvedByMode.dark.presetId,
          matchedScope: resolvedByMode.dark.matchedScope,
          matchedKey: resolvedByMode.dark.matchedKey,
          slot: darkSlot.slot,
          baseStatus: darkSlot.baseStatus,
          pulseNonce: darkSlot.pulseNonce,
          lastSwapAt: darkSlot.lastSwapAt,
        },
        light: {
          presetId: resolvedByMode.light.presetId,
          matchedScope: resolvedByMode.light.matchedScope,
          matchedKey: resolvedByMode.light.matchedKey,
          slot: lightSlot.slot,
          baseStatus: lightSlot.baseStatus,
          pulseNonce: lightSlot.pulseNonce,
          lastSwapAt: lightSlot.lastSwapAt,
        },
      },
      lastReconcileAt: nowMs,
      lastError,
    };

    return this.getSnapshot();
  }
}
