import assert from "node:assert/strict";
import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";

import { ThemeMaterializer } from "../src/engine/materializer.ts";
import { ContextResolver } from "../src/server/context.ts";
import { setPin } from "../src/server/pins.ts";
import { PluginStore } from "../src/server/store.ts";
import { LiveThemeWatcher } from "../src/server/watcher.ts";
import type { ThemePluginJson } from "../src/shared/types.ts";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function writeAnnotation(
  agyRoot: string,
  conversationId: string,
  title: string,
  lastUserViewMs: number,
): void {
  const dir = path.join(agyRoot, "annotations");
  mkdirSync(dir, { recursive: true });
  const seconds = Math.floor(lastUserViewMs / 1000);
  const nanos = (lastUserViewMs % 1000) * 1_000_000;
  writeFileSync(
    path.join(dir, `${conversationId}.pbtxt`),
    `title: "${title}"\nlast_user_view_time {\n  seconds: ${seconds}\n  nanos: ${nanos}\n}\n`,
    "utf8",
  );
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("LiveThemeWatcher", () => {
  it("switches live slot once when active annotation switches to a pinned conversation", async () => {
    const dataDir = makeTempDir("ts-watch-data-");
    const pluginRoot = makeTempDir("ts-watch-root-");
    const agyRoot = makeTempDir("ts-watch-agy-");
    let clock = 100_000;

    const store = new PluginStore(dataDir);
    const contextResolver = new ContextResolver({ antigravityRoot: agyRoot });
    const materializer = new ThemeMaterializer(store, pluginRoot, {
      minSwapGapMs: 0,
      now: () => clock,
    });

    // Pin chat-b to aurora-silk
    let pins = store.loadPins();
    pins = setPin(pins, "chat", "chat-b", { dark: "aurora-silk" });
    store.savePins(pins);

    writeAnnotation(agyRoot, "chat-a", "Chat A", 1_766_620_000_000);
    writeAnnotation(agyRoot, "chat-b", "Chat B", 1_766_610_000_000);

    const watcher = new LiveThemeWatcher({
      store,
      contextResolver,
      materializer,
      antigravityRoot: agyRoot,
      now: () => clock,
    });

    const snap1 = await watcher.reconcileNow();
    assert.equal(snap1.activeContext?.conversationId, "chat-a");
    assert.equal(snap1.slots.dark.presetId, "deep-indigo");
    const firstSlot = snap1.slots.dark.slot;

    // Duplicate reconcile with unchanged annotation must NOT swap again
    clock += 2000;
    const snap1Again = await watcher.reconcileNow();
    assert.equal(snap1Again.slots.dark.slot, firstSlot);

    // User focuses chat-b -> single A/B swap to aurora-silk
    clock += 2000;
    writeAnnotation(agyRoot, "chat-b", "Chat B", 1_766_630_000_000);
    const snap2 = await watcher.reconcileNow();
    assert.equal(snap2.activeContext?.conversationId, "chat-b");
    assert.equal(snap2.slots.dark.presetId, "aurora-silk");
    assert.notEqual(snap2.slots.dark.slot, firstSlot);

    // Repeat reconcile stays on same slot
    clock += 2000;
    const snap2Again = await watcher.reconcileNow();
    assert.equal(snap2Again.slots.dark.slot, snap2.slots.dark.slot);

    watcher.stop();
  });

  it("isolates runtime status strictly to active on-screen conversation so subagents never hijack wallpaper", async () => {
    const dataDir = makeTempDir("ts-watch-sub-data-");
    const pluginRoot = makeTempDir("ts-watch-sub-root-");
    const agyRoot = makeTempDir("ts-watch-sub-agy-");
    let clock = 200_000;

    const store = new PluginStore(dataDir);
    const contextResolver = new ContextResolver({ antigravityRoot: agyRoot });
    const materializer = new ThemeMaterializer(store, pluginRoot, {
      minSwapGapMs: 0,
      now: () => clock,
    });

    writeAnnotation(agyRoot, "main-chat", "Main Chat", 1_766_640_000_000);

    // Background subagent is working in another conversationId
    store.saveRuntime({
      schemaVersion: 1,
      updatedAt: clock,
      lastActiveConversationId: "bg-subagent-1",
      conversations: {
        "main-chat": {
          conversationId: "main-chat",
          workspacePaths: ["d:/projects/app"],
          baseStatus: "idle",
          statusChangedAt: clock - 5000,
          lastEventAt: clock - 5000,
          pulse: null,
        },
        "bg-subagent-1": {
          conversationId: "bg-subagent-1",
          workspacePaths: ["d:/projects/app"],
          baseStatus: "working",
          statusChangedAt: clock,
          lastEventAt: clock,
          pulse: {
            nonce: "subagent-pulse-1",
            trigger: "messageSent",
            animation: "waterRippleUp",
            durationMs: 2600,
            createdAt: clock,
            expiresAt: clock + 2600,
          },
        },
      },
    });

    const watcher = new LiveThemeWatcher({
      store,
      contextResolver,
      materializer,
      antigravityRoot: agyRoot,
      now: () => clock,
    });

    const snap = await watcher.reconcileNow();
    assert.equal(snap.activeContext?.conversationId, "main-chat");
    assert.equal(snap.activeStatus, "idle");
    assert.equal(snap.activePulse, null);
    assert.equal(snap.slots.dark.baseStatus, "idle");
    assert.equal(snap.slots.dark.pulseNonce, null);

    watcher.stop();
  });

  it("auto-returns done -> idle via timer and downgrades stale working after workingTimeoutMs", async () => {
    const dataDir = makeTempDir("ts-watch-timer-data-");
    const pluginRoot = makeTempDir("ts-watch-timer-root-");
    const agyRoot = makeTempDir("ts-watch-timer-agy-");

    const store = new PluginStore(dataDir);
    store.updateSettings({
      doneAutoReturnMs: 60,
      workingTimeoutMs: 600_000,
      minSwapGapMs: 0,
    });

    // Clear recipe-level turnDone.autoReturnMs on deep-indigo so settings.doneAutoReturnMs governs
    const deepIndigo = store.getTheme("deep-indigo")!;
    if (deepIndigo.triggers.turnDone) {
      deepIndigo.triggers.turnDone.autoReturnMs = 60;
    }
    store.saveTheme(deepIndigo);

    writeAnnotation(agyRoot, "timer-chat", "Timer Chat", Date.now());
    const now = Date.now();
    store.saveRuntime({
      schemaVersion: 1,
      updatedAt: now,
      lastActiveConversationId: "timer-chat",
      conversations: {
        "timer-chat": {
          conversationId: "timer-chat",
          workspacePaths: [],
          baseStatus: "done",
          statusChangedAt: now,
          lastEventAt: now,
          pulse: null,
        },
      },
    });

    const contextResolver = new ContextResolver({ antigravityRoot: agyRoot });
    const materializer = new ThemeMaterializer(store, pluginRoot, {
      minSwapGapMs: 0,
    });

    const watcher = new LiveThemeWatcher({
      store,
      contextResolver,
      materializer,
      antigravityRoot: agyRoot,
    });

    const snapDone = await watcher.reconcileNow();
    assert.equal(snapDone.activeStatus, "done");

    // Wait for auto-return timer (60ms + small margin)
    await new Promise((resolve) => setTimeout(resolve, 140));
    const snapReturned = watcher.getSnapshot();
    assert.equal(snapReturned.activeStatus, "idle");

    // Now test 10-min stale working safety timeout
    const staleStart = Date.now() - 605_000;
    store.saveRuntime({
      schemaVersion: 1,
      updatedAt: Date.now(),
      lastActiveConversationId: "timer-chat",
      conversations: {
        "timer-chat": {
          conversationId: "timer-chat",
          workspacePaths: [],
          baseStatus: "working",
          statusChangedAt: staleStart,
          lastEventAt: staleStart,
          pulse: null,
        },
      },
    });

    const snapStale = await watcher.reconcileNow();
    assert.equal(snapStale.activeStatus, "idle");

    watcher.stop();
  });

  it("suppresses live writes when paused and degrades gracefully when annotations/ is missing", async () => {
    const dataDir = makeTempDir("ts-watch-pause-data-");
    const pluginRoot = makeTempDir("ts-watch-pause-root-");
    const missingAgyRoot = path.join(makeTempDir("ts-watch-noagy-"), "does-not-exist");

    const store = new PluginStore(dataDir);
    const contextResolver = new ContextResolver({ antigravityRoot: missingAgyRoot });
    const materializer = new ThemeMaterializer(store, pluginRoot, { minSwapGapMs: 0 });
    materializer.reconcileAll();

    const beforeJson = readFileSync(
      path.join(pluginRoot, "themes", "live-dark.json"),
      "utf8",
    );
    const beforeParsed = JSON.parse(beforeJson) as ThemePluginJson;

    // Pause automatic reactions and pin a different global theme
    store.updateSettings({ paused: true });
    let pins = store.loadPins();
    pins = setPin(pins, "global", "global", { dark: "aurora-silk" });
    store.savePins(pins);

    const watcher = new LiveThemeWatcher({
      store,
      contextResolver,
      materializer,
      antigravityRoot: missingAgyRoot,
    });

    // start() must not throw even when annotations/ does not exist
    assert.doesNotThrow(() => watcher.start());
    const snap = await watcher.reconcileNow();
    assert.equal(snap.annotationsAvailable, false);
    assert.equal(snap.paused, true);

    const afterParsed = JSON.parse(
      readFileSync(path.join(pluginRoot, "themes", "live-dark.json"), "utf8"),
    ) as ThemePluginJson;
    // Live slot was NOT rewritten while paused
    assert.equal(afterParsed.seeds.primary, beforeParsed.seeds.primary);

    watcher.stop();
  });

  it("schedules trailing retry when transitions or short pulse expiries fall inside minSwapGapMs", async () => {
    const dataDir = makeTempDir("ts-watch-defer-data-");
    const pluginRoot = makeTempDir("ts-watch-defer-root-");
    const agyRoot = makeTempDir("ts-watch-defer-agy-");

    const store = new PluginStore(dataDir);
    store.updateSettings({
      minSwapGapMs: 260,
      doneAutoReturnMs: 8000,
    });

    writeAnnotation(agyRoot, "fast-chat", "Fast Chat", Date.now());
    const contextResolver = new ContextResolver({ antigravityRoot: agyRoot });
    const materializer = new ThemeMaterializer(store, pluginRoot, {
      minSwapGapMs: 260,
    });
    const watcher = new LiveThemeWatcher({
      store,
      contextResolver,
      materializer,
      antigravityRoot: agyRoot,
    });

    // 1. Rapid PreInvocation -> Stop(ERROR) within minSwapGapMs (260ms)
    const now1 = Date.now();
    store.saveRuntime({
      schemaVersion: 1,
      updatedAt: now1,
      lastActiveConversationId: "fast-chat",
      conversations: {
        "fast-chat": {
          conversationId: "fast-chat",
          workspacePaths: [],
          baseStatus: "working",
          statusChangedAt: now1,
          lastEventAt: now1,
          pulse: null,
        },
      },
    });
    const snapWorking = await watcher.reconcileNow();
    assert.equal(snapWorking.slots.dark.baseStatus, "working");

    // Immediately transition to error inside the 260ms gap
    const now2 = Date.now();
    store.saveRuntime({
      schemaVersion: 1,
      updatedAt: now2,
      lastActiveConversationId: "fast-chat",
      conversations: {
        "fast-chat": {
          conversationId: "fast-chat",
          workspacePaths: [],
          baseStatus: "error",
          statusChangedAt: now2,
          lastEventAt: now2,
          pulse: null,
        },
      },
    });
    const snapDeferred = await watcher.reconcileNow();
    // Deferred immediately -> live slot still reflects working until trailing timer fires
    assert.equal(snapDeferred.slots.dark.baseStatus, "working");

    // Wait past minSwapGapMs + margin -> trailing retry converges live slot to "error"
    await new Promise((resolve) => setTimeout(resolve, 380));
    assert.equal(watcher.getSnapshot().slots.dark.baseStatus, "error");

    // 2. Short pulse (< minSwapGapMs) expires and converges back to pulseNonce === null
    const now3 = Date.now();
    await watcher.reconcileNow({
      triggerPulse: {
        nonce: "short-pulse-1",
        trigger: "agentCustom",
        animation: "halo",
        durationMs: 40,
        createdAt: now3,
        expiresAt: now3 + 40,
      },
      forceSwap: true,
    });
    assert.equal(watcher.getSnapshot().slots.dark.pulseNonce, "short-pulse-1");

    // Pulse expires at ~50ms (inside 260ms minSwapGapMs); trailing retry settles it cleanly
    await new Promise((resolve) => setTimeout(resolve, 380));
    assert.equal(watcher.getSnapshot().slots.dark.pulseNonce, null);

    watcher.stop();
  });

  it("never replays an already-rendered one-shot pulse on subsequent Stop transition and respects disabled messageSent trigger", async () => {
    const dataDir = makeTempDir("ts-watch-noreplay-data-");
    const pluginRoot = makeTempDir("ts-watch-noreplay-root-");
    const agyRoot = makeTempDir("ts-watch-noreplay-agy-");
    let clock = 500_000;

    const store = new PluginStore(dataDir);
    writeAnnotation(agyRoot, "chat-nr", "No Replay Chat", clock);

    const contextResolver = new ContextResolver({ antigravityRoot: agyRoot });
    const materializer = new ThemeMaterializer(store, pluginRoot, {
      minSwapGapMs: 1200,
      now: () => clock,
    });
    const watcher = new LiveThemeWatcher({
      store,
      contextResolver,
      materializer,
      antigravityRoot: agyRoot,
      now: () => clock,
    });

    // 1. Fresh messageSent pulse fires immediately (even inside minSwapGapMs)
    store.saveRuntime({
      schemaVersion: 1,
      updatedAt: clock,
      lastActiveConversationId: "chat-nr",
      conversations: {
        "chat-nr": {
          conversationId: "chat-nr",
          workspacePaths: [],
          baseStatus: "working",
          statusChangedAt: clock,
          lastEventAt: clock,
          pulse: {
            nonce: "msg-once-1",
            trigger: "messageSent",
            animation: "waterRippleUp",
            durationMs: 2400,
            createdAt: clock,
            expiresAt: clock + 2400,
          },
        },
      },
    });
    const snap1 = await watcher.reconcileNow();
    assert.equal(snap1.slots.dark.pulseNonce, "msg-once-1");

    // 2. Turn finishes 1.5s later while pulse.expiresAt is STILL in the future:
    //    watcher transitions to "done" WITHOUT re-injecting msg-once-1 into the new slot.
    clock += 1500;
    store.saveRuntime({
      schemaVersion: 1,
      updatedAt: clock,
      lastActiveConversationId: "chat-nr",
      conversations: {
        "chat-nr": {
          conversationId: "chat-nr",
          workspacePaths: [],
          baseStatus: "done",
          statusChangedAt: clock,
          lastEventAt: clock,
          pulse: {
            nonce: "msg-once-1",
            trigger: "messageSent",
            animation: "waterRippleUp",
            durationMs: 2400,
            createdAt: clock - 1500,
            expiresAt: clock + 900,
          },
        },
      },
    });
    const snap2 = await watcher.reconcileNow();
    assert.equal(snap2.slots.dark.baseStatus, "done");
    assert.equal(snap2.slots.dark.pulseNonce, null);

    // 3. Disabling messageSent in recipe suppresses runtime pulse completely
    const deepIndigo = store.getTheme("deep-indigo")!;
    if (deepIndigo.triggers.messageSent) {
      deepIndigo.triggers.messageSent.enabled = false;
    }
    store.saveTheme(deepIndigo);

    clock += 3000;
    store.saveRuntime({
      schemaVersion: 1,
      updatedAt: clock,
      lastActiveConversationId: "chat-nr",
      conversations: {
        "chat-nr": {
          conversationId: "chat-nr",
          workspacePaths: [],
          baseStatus: "working",
          statusChangedAt: clock,
          lastEventAt: clock,
          pulse: {
            nonce: "msg-disabled-2",
            trigger: "messageSent",
            animation: "waterRippleUp",
            durationMs: 2400,
            createdAt: clock,
            expiresAt: clock + 2400,
          },
        },
      },
    });
    const snap3 = await watcher.reconcileNow();
    assert.equal(snap3.slots.dark.baseStatus, "working");
    assert.equal(snap3.slots.dark.pulseNonce, null);

    watcher.stop();
  });

  it("fires chatSwitched after initial boot, enforces per-trigger cooldownMs, and yields to fresh messageSent and manualPulse", async () => {
    const dataDir = makeTempDir("ts-watch-switch-data-");
    const pluginRoot = makeTempDir("ts-watch-switch-root-");
    const agyRoot = makeTempDir("ts-watch-switch-agy-");
    let clock = 600_000;

    const store = new PluginStore(dataDir);
    store.updateSettings({ cooldownMs: 1000, minSwapGapMs: 0 });
    const deepIndigo = store.getTheme("deep-indigo")!;
    deepIndigo.triggers.chatSwitched = {
      enabled: true,
      accentColor: "#8ab4f8",
      animation: "prismRefraction",
      intensity: 0.35,
      durationMs: 2000,
      cooldownMs: 10_000,
    };
    store.saveTheme(deepIndigo);

    writeAnnotation(agyRoot, "chat-1", "Chat 1", clock);
    writeAnnotation(agyRoot, "chat-2", "Chat 2", clock - 10_000);
    writeAnnotation(agyRoot, "chat-3", "Chat 3", clock - 20_000);

    const contextResolver = new ContextResolver({ antigravityRoot: agyRoot });
    const materializer = new ThemeMaterializer(store, pluginRoot, {
      minSwapGapMs: 0,
      now: () => clock,
    });
    const watcher = new LiveThemeWatcher({
      store,
      contextResolver,
      materializer,
      antigravityRoot: agyRoot,
      now: () => clock,
    });

    // 1. Initial boot does NOT fire chatSwitched
    const bootSnap = await watcher.reconcileNow();
    assert.equal(bootSnap.activeContext?.conversationId, "chat-1");
    assert.equal(bootSnap.activePulse, null);

    // 2. Switching to chat-2 fires chatSwitched once
    clock += 2000;
    writeAnnotation(agyRoot, "chat-2", "Chat 2", clock);
    const switchSnap = await watcher.reconcileNow();
    assert.equal(switchSnap.activeContext?.conversationId, "chat-2");
    assert.equal(switchSnap.activePulse?.trigger, "chatSwitched");
    assert.equal(switchSnap.activePulse?.animation, "prismRefraction");
    const switchNonce = switchSnap.activePulse!.nonce;
    const slotAfterSwitch = switchSnap.slots.dark.slot;
    assert.equal(switchSnap.slots.dark.pulseNonce, switchNonce);

    // 3. Re-reconciling unchanged chat-2 does NOT double-swap
    clock += 400;
    const sameSnap = await watcher.reconcileNow();
    assert.equal(sameSnap.slots.dark.slot, slotAfterSwitch);

    // 4. Status change on chat-2 while chatSwitched is unexpired must NOT replay chatSwitched
    clock += 400;
    store.saveRuntime({
      schemaVersion: 1,
      updatedAt: clock,
      lastActiveConversationId: "chat-2",
      conversations: {
        "chat-2": {
          conversationId: "chat-2",
          workspacePaths: [],
          baseStatus: "working",
          statusChangedAt: clock,
          lastEventAt: clock,
          pulse: null,
        },
      },
    });
    const statusSnap = await watcher.reconcileNow();
    assert.equal(statusSnap.slots.dark.baseStatus, "working");
    assert.equal(statusSnap.slots.dark.pulseNonce, null);

    // 5. Switching to chat-3 inside chatSwitched's 10_000ms cooldown is throttled
    clock += 2000;
    writeAnnotation(agyRoot, "chat-3", "Chat 3", clock);
    const throttledSnap = await watcher.reconcileNow();
    assert.equal(throttledSnap.activeContext?.conversationId, "chat-3");
    assert.equal(throttledSnap.activePulse, null);

    // 6. After 10_000ms cooldown passes, switching back to chat-1 with a fresh messageSent gives priority to messageSent
    clock += 10_000;
    writeAnnotation(agyRoot, "chat-1", "Chat 1", clock);
    store.saveRuntime({
      schemaVersion: 1,
      updatedAt: clock,
      lastActiveConversationId: "chat-1",
      conversations: {
        "chat-1": {
          conversationId: "chat-1",
          workspacePaths: [],
          baseStatus: "working",
          statusChangedAt: clock,
          lastEventAt: clock,
          pulse: {
            nonce: "msg-priority-1",
            trigger: "messageSent",
            animation: "waterRippleUp",
            durationMs: 2400,
            createdAt: clock,
            expiresAt: clock + 2400,
          },
        },
      },
    });
    const msgPrioritySnap = await watcher.reconcileNow();
    assert.equal(msgPrioritySnap.activePulse?.trigger, "messageSent");
    assert.equal(msgPrioritySnap.slots.dark.pulseNonce, "msg-priority-1");

    watcher.stop();
  });

  it("fires sessionStart once for unseen lastSessionStartAt within 10s and ignores stale timestamps", async () => {
    const dataDir = makeTempDir("ts-watch-ss-data-");
    const pluginRoot = makeTempDir("ts-watch-ss-root-");
    const agyRoot = makeTempDir("ts-watch-ss-agy-");
    let clock = 700_000;

    const store = new PluginStore(dataDir);
    store.updateSettings({ cooldownMs: 5000, minSwapGapMs: 0 });
    const deepIndigo = store.getTheme("deep-indigo")!;
    deepIndigo.triggers.sessionStart = {
      enabled: true,
      accentColor: "#a8c7fa",
      animation: "auroraCurtain",
      intensity: 0.4,
      durationMs: 2800,
    };
    store.saveTheme(deepIndigo);

    writeAnnotation(agyRoot, "ss-chat", "Session Chat", clock);
    store.saveRuntime({
      schemaVersion: 1,
      updatedAt: clock,
      lastActiveConversationId: "ss-chat",
      conversations: {
        "ss-chat": {
          conversationId: "ss-chat",
          workspacePaths: [],
          baseStatus: "idle",
          statusChangedAt: clock - 2000,
          lastEventAt: clock - 2000,
          lastSessionStartAt: clock - 2000, // 2s ago -> fresh
          pulse: null,
        },
      },
    });

    const contextResolver = new ContextResolver({ antigravityRoot: agyRoot });
    const materializer = new ThemeMaterializer(store, pluginRoot, {
      minSwapGapMs: 0,
      now: () => clock,
    });
    const watcher = new LiveThemeWatcher({
      store,
      contextResolver,
      materializer,
      antigravityRoot: agyRoot,
      now: () => clock,
    });

    // 1. Fresh unseen lastSessionStartAt fires sessionStart
    const snap1 = await watcher.reconcileNow();
    assert.equal(snap1.activePulse?.trigger, "sessionStart");
    assert.equal(snap1.activePulse?.animation, "auroraCurtain");
    const firstNonce = snap1.activePulse!.nonce;
    assert.equal(snap1.slots.dark.pulseNonce, firstNonce);

    // 2. Subsequent reconcile after expiry does NOT re-fire same lastSessionStartAt
    clock += 6000;
    const snap2 = await watcher.reconcileNow();
    assert.equal(snap2.activePulse, null);

    // 3. Stale lastSessionStartAt (> 10_000ms old) on another conversation does NOT fire
    writeAnnotation(agyRoot, "stale-chat", "Stale Chat", clock);
    store.saveRuntime({
      schemaVersion: 1,
      updatedAt: clock,
      lastActiveConversationId: "stale-chat",
      conversations: {
        "stale-chat": {
          conversationId: "stale-chat",
          workspacePaths: [],
          baseStatus: "idle",
          statusChangedAt: clock - 15_000,
          lastEventAt: clock - 15_000,
          lastSessionStartAt: clock - 15_000, // 15s ago -> stale
          pulse: null,
        },
      },
    });
    const snap3 = await watcher.reconcileNow();
    assert.equal(snap3.activeContext?.conversationId, "stale-chat");
    assert.equal(snap3.activePulse, null);

    watcher.stop();
  });

  it("upgrades first fresh messageSent of the calendar day to firstPromptOfDay in a single swap without double-swapping", async () => {
    const dataDir = makeTempDir("ts-watch-fpod-data-");
    const pluginRoot = makeTempDir("ts-watch-fpod-root-");
    const agyRoot = makeTempDir("ts-watch-fpod-agy-");
    let clock = new Date(2026, 11, 25, 9, 0, 0).getTime();

    const store = new PluginStore(dataDir);
    store.updateSettings({ cooldownMs: 1000, minSwapGapMs: 0 });
    const deepIndigo = store.getTheme("deep-indigo")!;
    deepIndigo.triggers.firstPromptOfDay = {
      enabled: true,
      accentColor: "#f59e0b",
      animation: "auroraCurtain",
      intensity: 0.45,
      durationMs: 3200,
    };
    store.saveTheme(deepIndigo);

    writeAnnotation(agyRoot, "day-chat", "Day Chat", clock);
    const contextResolver = new ContextResolver({ antigravityRoot: agyRoot });
    const materializer = new ThemeMaterializer(store, pluginRoot, {
      minSwapGapMs: 0,
      now: () => clock,
    });
    const watcher = new LiveThemeWatcher({
      store,
      contextResolver,
      materializer,
      antigravityRoot: agyRoot,
      now: () => clock,
    });

    // Boot idle
    const bootSnap = await watcher.reconcileNow();
    const bootSlot = bootSnap.slots.dark.slot;

    // 1. First prompt of Day 1 -> upgraded cleanly to firstPromptOfDay in ONE swap
    clock += 5000;
    store.saveRuntime({
      schemaVersion: 1,
      updatedAt: clock,
      lastActiveConversationId: "day-chat",
      conversations: {
        "day-chat": {
          conversationId: "day-chat",
          workspacePaths: [],
          baseStatus: "working",
          statusChangedAt: clock,
          lastEventAt: clock,
          pulse: {
            nonce: "msg-day1-first",
            trigger: "messageSent",
            animation: "waterRippleUp",
            durationMs: 2800,
            createdAt: clock,
            expiresAt: clock + 2800,
          },
        },
      },
    });
    const snapFirst = await watcher.reconcileNow();
    assert.equal(snapFirst.activePulse?.trigger, "firstPromptOfDay");
    assert.equal(snapFirst.activePulse?.animation, "auroraCurtain");
    assert.notEqual(snapFirst.slots.dark.slot, bootSlot);
    const slotAfterFirst = snapFirst.slots.dark.slot;

    // 2. Re-reconcile while msg-day1-first is still in runtime.json -> NO second swap, stays firstPromptOfDay
    clock += 500;
    const snapRepeat = await watcher.reconcileNow();
    assert.equal(snapRepeat.activePulse?.trigger, "firstPromptOfDay");
    assert.equal(snapRepeat.slots.dark.slot, slotAfterFirst);

    // 3. Second prompt on the SAME calendar day -> normal messageSent
    clock += 10_000;
    store.saveRuntime({
      schemaVersion: 1,
      updatedAt: clock,
      lastActiveConversationId: "day-chat",
      conversations: {
        "day-chat": {
          conversationId: "day-chat",
          workspacePaths: [],
          baseStatus: "working",
          statusChangedAt: clock,
          lastEventAt: clock,
          pulse: {
            nonce: "msg-day1-second",
            trigger: "messageSent",
            animation: "waterRippleUp",
            durationMs: 2800,
            createdAt: clock,
            expiresAt: clock + 2800,
          },
        },
      },
    });
    const snapSecond = await watcher.reconcileNow();
    assert.equal(snapSecond.activePulse?.trigger, "messageSent");
    assert.equal(snapSecond.slots.dark.pulseNonce, "msg-day1-second");

    // 4. First prompt on the NEXT calendar day -> upgrades to firstPromptOfDay again
    clock = new Date(2026, 11, 26, 8, 30, 0).getTime();
    store.saveRuntime({
      schemaVersion: 1,
      updatedAt: clock,
      lastActiveConversationId: "day-chat",
      conversations: {
        "day-chat": {
          conversationId: "day-chat",
          workspacePaths: [],
          baseStatus: "working",
          statusChangedAt: clock,
          lastEventAt: clock,
          pulse: {
            nonce: "msg-day2-first",
            trigger: "messageSent",
            animation: "waterRippleUp",
            durationMs: 2800,
            createdAt: clock,
            expiresAt: clock + 2800,
          },
        },
      },
    });
    const snapNextDay = await watcher.reconcileNow();
    assert.equal(snapNextDay.activePulse?.trigger, "firstPromptOfDay");

    watcher.stop();
  });

  it("classifies passive transcript tool calls, subagentFinished, burstActivity, cooldowns, and priority ordering", async () => {
    const dataDir = makeTempDir("ts-watch-passive-data-");
    const pluginRoot = makeTempDir("ts-watch-passive-root-");
    const agyRoot = makeTempDir("ts-watch-passive-agy-");
    let clock = 900_000;

    const store = new PluginStore(dataDir);
    store.updateSettings({
      passiveTranscriptTriggers: true,
      cooldownMs: 2000,
      minSwapGapMs: 0,
    });

    const deepIndigo = store.getTheme("deep-indigo")!;
    deepIndigo.triggers["toolCall:command"] = {
      enabled: true,
      animation: "sonarPing",
      intensity: 0.35,
      durationMs: 1800,
      cooldownMs: 6000,
    };
    deepIndigo.triggers["toolCall:edit"] = {
      enabled: true,
      animation: "petalDrift",
      intensity: 0.35,
      durationMs: 1800,
      cooldownMs: 2000,
    };
    deepIndigo.triggers["toolCall:browser"] = {
      enabled: true,
      animation: "prismRefraction",
      intensity: 0.35,
      durationMs: 1800,
      cooldownMs: 2000,
    };
    deepIndigo.triggers["toolCall:subagent"] = {
      enabled: true,
      animation: "emberRise",
      intensity: 0.35,
      durationMs: 1800,
      cooldownMs: 2000,
    };
    deepIndigo.triggers.subagentFinished = {
      enabled: true,
      animation: "auroraCurtain",
      intensity: 0.4,
      durationMs: 2200,
      cooldownMs: 2000,
    };
    deepIndigo.triggers.toolError = {
      enabled: true,
      animation: "dualPulse",
      intensity: 0.42,
      durationMs: 2200,
      cooldownMs: 2000,
    };
    deepIndigo.triggers.burstActivity = {
      enabled: true,
      animation: "emberRise",
      intensity: 0.45,
      durationMs: 2400,
      // Leave cooldownMs undefined to verify default 30_000ms burst cooldown
    };
    store.saveTheme(deepIndigo);

    const convId = "passive-chat-1";
    writeAnnotation(agyRoot, convId, "Passive Chat", clock);
    const logsDir = path.join(agyRoot, "brain", convId, ".system_generated", "logs");
    mkdirSync(logsDir, { recursive: true });
    const transcriptPath = path.join(logsDir, "transcript.jsonl");
    writeFileSync(transcriptPath, `${JSON.stringify({ tool: "run_command" })}\n`, "utf8");

    const contextResolver = new ContextResolver({ antigravityRoot: agyRoot });
    const materializer = new ThemeMaterializer(store, pluginRoot, {
      minSwapGapMs: 0,
      now: () => clock,
    });
    const watcher = new LiveThemeWatcher({
      store,
      contextResolver,
      materializer,
      antigravityRoot: agyRoot,
      now: () => clock,
    });

    await watcher.reconcileNow();

    // Prime EOF offset (historical line must NOT fire)
    const primeRes = await watcher.pollPassiveTranscript();
    assert.equal(primeRes, null);

    // 1. Command tool -> toolCall:command
    clock += 1000;
    appendFileSync(transcriptPath, `${JSON.stringify({ tool: "shell_exec" })}\n`, "utf8");
    const cmdSnap = await watcher.pollPassiveTranscript();
    assert.equal(cmdSnap?.activePulse?.trigger, "toolCall:command");
    assert.equal(cmdSnap?.activePulse?.animation, "sonarPing");

    // 2. Second command tool inside 6000ms per-trigger cooldown is throttled
    clock += 2000;
    appendFileSync(transcriptPath, `${JSON.stringify({ toolName: "run_command" })}\n`, "utf8");
    const cmdThrottled = await watcher.pollPassiveTranscript();
    assert.equal(cmdThrottled, null);

    // 3. Edit tool (nested shape) -> toolCall:edit
    clock += 3000;
    appendFileSync(
      transcriptPath,
      `${JSON.stringify({ toolCall: { name: "replace_file_content" } })}\n`,
      "utf8",
    );
    const editSnap = await watcher.pollPassiveTranscript();
    assert.equal(editSnap?.activePulse?.trigger, "toolCall:edit");
    assert.equal(editSnap?.activePulse?.animation, "petalDrift");

    // 4. Browser tool inside tool_use container (browser_subagent maps to browser, not subagent)
    clock += 3000;
    appendFileSync(
      transcriptPath,
      `${JSON.stringify({ type: "tool_use", name: "browser_subagent" })}\n`,
      "utf8",
    );
    const browserSnap = await watcher.pollPassiveTranscript();
    assert.equal(browserSnap?.activePulse?.trigger, "toolCall:browser");
    assert.equal(browserSnap?.activePulse?.animation, "prismRefraction");

    // 4b. False-positive guards: bare { name: "shell" }, functionResponse, GENERIC content with "SUBAGENT_COMPLETED",
    //     and interim subagent messages must NOT fire toolCall:* or subagentFinished!
    clock += 7000;
    appendFileSync(
      transcriptPath,
      [
        JSON.stringify({ name: "shell", label: "not a tool call" }),
        JSON.stringify({
          type: "GENERIC",
          functionResponse: { name: "run_command", response: { ok: true } },
          content: "diff mentions SUBAGENT_COMPLETED and subagent_result",
        }),
        JSON.stringify({
          sender: "subagent-1",
          type: "message",
          content: "Still investigating step 2",
        }),
      ].join("\n") + "\n",
      "utf8",
    );
    const falsePosSnap = await watcher.pollPassiveTranscript();
    assert.equal(falsePosSnap, null);

    // 5. Subagent tool -> toolCall:subagent
    clock += 3000;
    appendFileSync(
      transcriptPath,
      `${JSON.stringify({ tool: "invoke_subagent" })}\n`,
      "utf8",
    );
    const subagentSnap = await watcher.pollPassiveTranscript();
    assert.equal(subagentSnap?.activePulse?.trigger, "toolCall:subagent");
    assert.equal(subagentSnap?.activePulse?.animation, "emberRise");

    // 6. Subagent completion signal -> subagentFinished (beats toolCall:* in same batch)
    clock += 3000;
    appendFileSync(
      transcriptPath,
      [
        JSON.stringify({ tool: "edit_file" }),
        JSON.stringify({ type: "SUBAGENT_COMPLETE", source: "subagent" }),
      ].join("\n") + "\n",
      "utf8",
    );
    const subDoneSnap = await watcher.pollPassiveTranscript();
    assert.equal(subDoneSnap?.activePulse?.trigger, "subagentFinished");
    assert.equal(subDoneSnap?.activePulse?.animation, "auroraCurtain");

    // 7. Priority ordering: toolError beats subagentFinished and toolCall:* in same poll cycle
    clock += 3000;
    appendFileSync(
      transcriptPath,
      [
        JSON.stringify({ tool: "bash" }),
        JSON.stringify({ type: "subagent_result" }),
        JSON.stringify({ toolName: "run_command", isError: true }),
      ].join("\n") + "\n",
      "utf8",
    );
    const errSnap = await watcher.pollPassiveTranscript();
    assert.equal(errSnap?.activePulse?.trigger, "toolError");
    assert.equal(errSnap?.activePulse?.animation, "dualPulse");

    // 8a. Single normal 1-tool Antigravity turn (4 JSONL lines: USER + PLANNER_RESPONSE(tool_calls) + GENERIC + reply)
    //     counts only 2 events (< 4) and must NOT falsely trigger burstActivity!
    clock += 25_000; // clear previous 20s window
    appendFileSync(
      transcriptPath,
      [
        JSON.stringify({ type: "USER", content: "Read README" }),
        JSON.stringify({
          type: "PLANNER_RESPONSE",
          tool_calls: [{ function: { name: "read_file" } }],
        }),
        JSON.stringify({
          type: "GENERIC",
          functionResponse: { name: "read_file", response: { ok: true } },
        }),
        JSON.stringify({ type: "PLANNER_RESPONSE", content: "Done reading." }),
      ].join("\n") + "\n",
      "utf8",
    );
    const singleTurnBurst = await watcher.pollPassiveTranscript();
    assert.equal(singleTurnBurst, null);

    // 8b. burstActivity: >= 4 distinct tool-call / user-prompt events within 20s fires burstActivity
    //     and obeys default 30_000ms cooldown
    clock += 25_000; // clear previous 20s window
    appendFileSync(
      transcriptPath,
      [
        JSON.stringify({ type: "tool_use", name: "read_file" }),
        JSON.stringify({ type: "tool_use", name: "read_file" }),
        JSON.stringify({ type: "tool_use", name: "grep_search" }),
        JSON.stringify({ type: "tool_use", name: "read_file" }),
      ].join("\n") + "\n",
      "utf8",
    );
    const burstSnap = await watcher.pollPassiveTranscript();
    assert.equal(burstSnap?.activePulse?.trigger, "burstActivity");
    assert.equal(burstSnap?.activePulse?.animation, "emberRise");

    // Inside default 30_000ms burst cooldown -> throttled
    clock += 10_000;
    appendFileSync(
      transcriptPath,
      [
        JSON.stringify({ type: "tool_use", name: "read_file" }),
        JSON.stringify({ type: "tool_use", name: "read_file" }),
        JSON.stringify({ type: "tool_use", name: "read_file" }),
        JSON.stringify({ type: "tool_use", name: "read_file" }),
      ].join("\n") + "\n",
      "utf8",
    );
    const burstThrottled = await watcher.pollPassiveTranscript();
    assert.equal(burstThrottled, null);

    // After 30_000ms default burst cooldown -> fires again
    clock += 21_000;
    appendFileSync(
      transcriptPath,
      [
        JSON.stringify({ type: "tool_use", name: "read_file" }),
        JSON.stringify({ type: "tool_use", name: "read_file" }),
        JSON.stringify({ type: "tool_use", name: "read_file" }),
        JSON.stringify({ type: "tool_use", name: "read_file" }),
      ].join("\n") + "\n",
      "utf8",
    );
    const burstAgain = await watcher.pollPassiveTranscript();
    assert.equal(burstAgain?.activePulse?.trigger, "burstActivity");

    watcher.stop();
  });

  it("keeps passive triggers lower priority than fresh user messageSent and skips inactive host mode writes", async () => {
    const dataDir = makeTempDir("ts-watch-prio-data-");
    const pluginRoot = makeTempDir("ts-watch-prio-root-");
    const agyRoot = makeTempDir("ts-watch-prio-agy-");
    let clock = 1_100_000;

    const store = new PluginStore(dataDir);
    store.updateSettings({
      activeHostMode: "dark",
      passiveTranscriptTriggers: true,
      cooldownMs: 1000,
      minSwapGapMs: 0,
    });

    const deepIndigo = store.getTheme("deep-indigo")!;
    deepIndigo.triggers["toolCall:command"] = {
      enabled: true,
      animation: "sonarPing",
      intensity: 0.35,
      durationMs: 2500,
      cooldownMs: 1000,
    };
    store.saveTheme(deepIndigo);

    const convId = "prio-chat";
    writeAnnotation(agyRoot, convId, "Prio Chat", clock);
    const logsDir = path.join(agyRoot, "brain", convId, ".system_generated", "logs");
    mkdirSync(logsDir, { recursive: true });
    const transcriptPath = path.join(logsDir, "transcript.jsonl");
    writeFileSync(transcriptPath, "", "utf8");

    const contextResolver = new ContextResolver({ antigravityRoot: agyRoot });
    const materializer = new ThemeMaterializer(store, pluginRoot, {
      minSwapGapMs: 0,
      now: () => clock,
    });
    const watcher = new LiveThemeWatcher({
      store,
      contextResolver,
      materializer,
      antigravityRoot: agyRoot,
      now: () => clock,
    });

    const bootSnap = await watcher.reconcileNow();
    const initialLightSlot = bootSnap.slots.light.slot;
    await watcher.pollPassiveTranscript(); // prime offset

    // Fire passive toolCall:command -> updates dark slot only, skips inactive light slot
    clock += 1000;
    appendFileSync(transcriptPath, `${JSON.stringify({ tool: "run_command" })}\n`, "utf8");
    const passiveSnap = await watcher.pollPassiveTranscript();
    assert.equal(passiveSnap?.activePulse?.trigger, "toolCall:command");
    assert.equal(passiveSnap?.slots.dark.pulseNonce, passiveSnap?.activePulse?.nonce);
    assert.equal(passiveSnap?.slots.light.slot, initialLightSlot);

    // While passive pulse is still unexpired, a fresh user messageSent MUST override it!
    clock += 500;
    store.saveRuntime({
      schemaVersion: 1,
      updatedAt: clock,
      lastActiveConversationId: convId,
      conversations: {
        [convId]: {
          conversationId: convId,
          workspacePaths: [],
          baseStatus: "working",
          statusChangedAt: clock,
          lastEventAt: clock,
          pulse: {
            nonce: "user-msg-beats-passive",
            trigger: "messageSent",
            animation: "waterRippleUp",
            durationMs: 2400,
            createdAt: clock,
            expiresAt: clock + 2400,
          },
        },
      },
    });
    const userSnap = await watcher.reconcileNow();
    assert.equal(userSnap.activePulse?.trigger, "messageSent");
    assert.equal(userSnap.slots.dark.pulseNonce, "user-msg-beats-passive");

    watcher.stop();
  });

  it("fires light-only triggers when activeHostMode is null and never leaks dark accentColor into light", async () => {
    const dataDir = makeTempDir("ts-watch-dualmode-data-");
    const pluginRoot = makeTempDir("ts-watch-dualmode-root-");
    const agyRoot = makeTempDir("ts-watch-dualmode-agy-");
    let clock = 1_200_000;

    const store = new PluginStore(dataDir);
    store.updateSettings({
      activeHostMode: null,
      cooldownMs: 1000,
      minSwapGapMs: 0,
    });

    // Pin sakura-evening-window (which has chatSwitched.enabled = true) for light, keep deep-indigo (chatSwitched.enabled = false) for dark
    let pins = store.loadPins();
    pins = setPin(pins, "global", "global", {
      dark: "deep-indigo",
      light: "sakura-evening-window",
    });
    store.savePins(pins);

    writeAnnotation(agyRoot, "dual-a", "Dual A", clock);
    writeAnnotation(agyRoot, "dual-b", "Dual B", clock - 5000);

    const contextResolver = new ContextResolver({ antigravityRoot: agyRoot });
    const materializer = new ThemeMaterializer(store, pluginRoot, {
      minSwapGapMs: 0,
      now: () => clock,
    });
    const watcher = new LiveThemeWatcher({
      store,
      contextResolver,
      materializer,
      antigravityRoot: agyRoot,
      now: () => clock,
    });

    await watcher.reconcileNow();

    // Switch chat -> light (sakura-evening-window) gets chatSwitched; dark (deep-indigo) does NOT
    clock += 2000;
    writeAnnotation(agyRoot, "dual-b", "Dual B", clock);
    const snapLightOnly = await watcher.reconcileNow();
    assert.equal(snapLightOnly.activePulse?.trigger, "chatSwitched");
    assert.equal(snapLightOnly.slots.light.pulseNonce, snapLightOnly.activePulse?.nonce);
    assert.equal(snapLightOnly.slots.dark.pulseNonce, null);

    // Now enable chatSwitched on dark with distinct accentColor "#ff00aa" and clear accentColor on light
    const deepIndigo = store.getTheme("deep-indigo")!;
    deepIndigo.triggers.chatSwitched = {
      enabled: true,
      accentColor: "#ff00aa",
      animation: "prismRefraction",
      intensity: 0.38,
      durationMs: 2200,
      cooldownMs: 1000,
    };
    store.saveTheme(deepIndigo);

    const sakura = store.getTheme("sakura-evening-window")!;
    sakura.triggers.chatSwitched = {
      enabled: true,
      animation: "petalDrift",
      intensity: 0.36,
      durationMs: 2200,
      cooldownMs: 1000,
    };
    store.saveTheme(sakura);

    clock += 3000;
    writeAnnotation(agyRoot, "dual-a", "Dual A", clock);
    const snapBoth = await watcher.reconcileNow();
    assert.equal(snapBoth.slots.dark.pulseNonce, snapBoth.activePulse?.nonce);
    assert.equal(snapBoth.slots.light.pulseNonce, snapBoth.activePulse?.nonce);

    // Verify dark's "#ff00aa" did NOT leak into light's rendered chat SVG
    const lightJson = JSON.parse(
      readFileSync(path.join(pluginRoot, "themes", "live-light.json"), "utf8"),
    ) as ThemePluginJson;
    const lightChatSvg = readFileSync(
      path.join(pluginRoot, lightJson.wallpapers!.chat!.src),
      "utf8",
    );
    assert.equal(lightChatSvg.includes("#ff00aa"), false);

    watcher.stop();
  });

  it("seeds firstPromptOfDay across restarts, serializes concurrent reconciles, guards post-stop timers, and resets milestones per turn", async () => {
    const dataDir = makeTempDir("ts-watch-robust-data-");
    const pluginRoot = makeTempDir("ts-watch-robust-root-");
    const agyRoot = makeTempDir("ts-watch-robust-agy-");
    let clock = new Date(2026, 11, 25, 11, 0, 0).getTime();

    const store = new PluginStore(dataDir);
    store.updateSettings({
      passiveTranscriptTriggers: true,
      longRunMilestonesMs: [10_000],
      cooldownMs: 1000,
      minSwapGapMs: 0,
      doneAutoReturnMs: 50,
    });

    const deepIndigo = store.getTheme("deep-indigo")!;
    deepIndigo.triggers.firstPromptOfDay = {
      enabled: true,
      animation: "auroraCurtain",
      intensity: 0.45,
      durationMs: 3000,
    };
    deepIndigo.triggers.longRunMilestone = {
      enabled: true,
      animation: "sonarPing",
      intensity: 0.4,
      durationMs: 2000,
      cooldownMs: 1000,
    };
    if (deepIndigo.triggers.turnDone) {
      deepIndigo.triggers.turnDone.autoReturnMs = 50;
    }
    store.saveTheme(deepIndigo);

    writeAnnotation(agyRoot, "restart-chat", "Restart Chat", clock);
    // Earlier prompt already happened today (1 hour ago) before MCP server restart
    store.saveRuntime({
      schemaVersion: 1,
      updatedAt: clock - 3_600_000,
      lastActiveConversationId: "restart-chat",
      conversations: {
        "restart-chat": {
          conversationId: "restart-chat",
          workspacePaths: [],
          baseStatus: "idle",
          statusChangedAt: clock - 3_600_000,
          lastEventAt: clock - 3_600_000,
          lastMessagePulseAt: clock - 3_600_000,
          pulse: null,
        },
      },
    });

    const contextResolver = new ContextResolver({ antigravityRoot: agyRoot });
    const materializer = new ThemeMaterializer(store, pluginRoot, {
      minSwapGapMs: 0,
      now: () => clock,
    });
    const watcher = new LiveThemeWatcher({
      store,
      contextResolver,
      materializer,
      antigravityRoot: agyRoot,
      now: () => clock,
    });

    // 1. After restart on same day, a new messageSent must NOT replay firstPromptOfDay
    store.saveRuntime({
      schemaVersion: 1,
      updatedAt: clock,
      lastActiveConversationId: "restart-chat",
      conversations: {
        "restart-chat": {
          conversationId: "restart-chat",
          workspacePaths: [],
          baseStatus: "working",
          statusChangedAt: clock,
          lastEventAt: clock,
          lastMessagePulseAt: clock,
          pulse: {
            nonce: "msg-after-restart",
            trigger: "messageSent",
            animation: "waterRippleUp",
            durationMs: 2400,
            createdAt: clock,
            expiresAt: clock + 2400,
          },
        },
      },
    });
    const afterRestartSnap = await watcher.reconcileNow();
    assert.equal(afterRestartSnap.activePulse?.trigger, "messageSent");
    assert.equal(afterRestartSnap.slots.dark.pulseNonce, "msg-after-restart");

    // 2. longRunMilestone fires on turn 1, resets when status becomes idle, and fires again on turn 2
    clock += 12_000;
    const ms1 = await watcher.pollPassiveTranscript();
    assert.equal(ms1?.activePulse?.trigger, "longRunMilestone");

    // Turn 1 ends -> idle clears firedMilestones
    clock += 3000;
    store.saveRuntime({
      schemaVersion: 1,
      updatedAt: clock,
      lastActiveConversationId: "restart-chat",
      conversations: {
        "restart-chat": {
          conversationId: "restart-chat",
          workspacePaths: [],
          baseStatus: "idle",
          statusChangedAt: clock,
          lastEventAt: clock,
          pulse: null,
        },
      },
    });
    await watcher.reconcileNow();

    // Turn 2 works for > 10s -> longRunMilestone fires again!
    clock += 2000;
    store.saveRuntime({
      schemaVersion: 1,
      updatedAt: clock,
      lastActiveConversationId: "restart-chat",
      conversations: {
        "restart-chat": {
          conversationId: "restart-chat",
          workspacePaths: [],
          baseStatus: "working",
          statusChangedAt: clock,
          lastEventAt: clock,
          pulse: null,
        },
      },
    });
    await watcher.reconcileNow();
    clock += 12_000;
    const ms2 = await watcher.pollPassiveTranscript();
    assert.equal(ms2?.activePulse?.trigger, "longRunMilestone");

    // 3. Concurrent reconcileNow calls serialize and preserve queued manual pulse
    const p1 = watcher.reconcileNow();
    const p2 = watcher.reconcileNow({
      triggerPulse: {
        nonce: "queued-manual-1",
        trigger: "agentCustom",
        animation: "prismRefraction",
        durationMs: 2000,
        createdAt: clock,
        expiresAt: clock + 2000,
      },
      forceSwap: true,
    });
    const [, snap2] = await Promise.all([p1, p2]);
    assert.equal(snap2.slots.dark.pulseNonce, "queued-manual-1");

    // 4. Calling stop() while a reconcile is in flight must NOT arm post-stop autoReturnTimer
    const realNow = Date.now();
    clock = realNow;
    store.saveRuntime({
      schemaVersion: 1,
      updatedAt: realNow,
      lastActiveConversationId: "restart-chat",
      conversations: {
        "restart-chat": {
          conversationId: "restart-chat",
          workspacePaths: [],
          baseStatus: "done",
          statusChangedAt: realNow,
          lastEventAt: realNow,
          pulse: null,
        },
      },
    });
    const inFlight = watcher.reconcileNow();
    watcher.stop();
    await inFlight;
    await new Promise((resolve) => setTimeout(resolve, 110));
    // Auto-return timer was NOT armed after stop(), so snapshot stays "done"
    assert.equal(watcher.getSnapshot().activeStatus, "done");
  });

  it("routes primary status via reactionScope (active, lockedSession, all) and emits cross-session signals without hijacking baseStatus or themes", async () => {
    const dataDir = makeTempDir("ts-watch-scope-data-");
    const pluginRoot = makeTempDir("ts-watch-scope-root-");
    const agyRoot = makeTempDir("ts-watch-scope-agy-");
    let clock = 500_000;

    const store = new PluginStore(dataDir);
    writeAnnotation(agyRoot, "chat-main", "Main Chat", clock);
    writeAnnotation(agyRoot, "chat-bg", "Background Chat", clock - 5000);

    // Pin a distinct preset on chat-bg to verify cross-session activity never steals active theme.
    store.savePins({
      schemaVersion: 1,
      global: { dark: "deep-indigo", light: "alabaster-daylight" },
      projects: {},
      sessions: {},
      chats: {
        "chat-bg": { dark: "midnight-ridge" },
      },
    });

    // Pre-existing done status on chat-bg before watcher boot (must NOT emit alert on boot).
    store.saveRuntime({
      schemaVersion: 1,
      updatedAt: clock,
      lastActiveConversationId: "chat-main",
      conversations: {
        "chat-main": {
          conversationId: "chat-main",
          workspacePaths: [],
          baseStatus: "working",
          statusChangedAt: clock - 2000,
          lastEventAt: clock - 2000,
          pulse: null,
        },
        "chat-bg": {
          conversationId: "chat-bg",
          workspacePaths: [],
          baseStatus: "done",
          statusChangedAt: clock - 1000,
          lastEventAt: clock - 1000,
          pulse: null,
        },
      },
    });

    const contextResolver = new ContextResolver({ antigravityRoot: agyRoot });
    const materializer = new ThemeMaterializer(store, pluginRoot, {
      minSwapGapMs: 0,
      now: () => clock,
    });
    const watcher = new LiveThemeWatcher({
      store,
      contextResolver,
      materializer,
      antigravityRoot: agyRoot,
      now: () => clock,
    });

    // 1. Silent boot seeding + reactionScope: "active" + default isolated crossSessionSignals (enabled: false)
    const bootSnap = await watcher.reconcileNow({ forceSwap: true });
    assert.equal(bootSnap.activeContext?.conversationId, "chat-main");
    assert.equal(bootSnap.activeStatus, "working");
    assert.equal(bootSnap.activePulse, null);
    assert.equal(bootSnap.slots.dark.presetId, "deep-indigo");

    // 1b. By default (isolated), a background session error emits NO pulse and NEVER steals theme/focus
    clock += 500;
    store.saveRuntime({
      schemaVersion: 1,
      updatedAt: clock,
      lastActiveConversationId: "chat-bg",
      conversations: {
        "chat-main": {
          conversationId: "chat-main",
          workspacePaths: [],
          baseStatus: "working",
          statusChangedAt: clock - 2500,
          lastEventAt: clock - 2500,
          pulse: null,
        },
        "chat-bg": {
          conversationId: "chat-bg",
          workspacePaths: [],
          baseStatus: "error",
          statusChangedAt: clock,
          lastEventAt: clock,
          pulse: null,
        },
      },
    });
    const isolatedSnap = await watcher.reconcileNow();
    assert.equal(isolatedSnap.activeContext?.conversationId, "chat-main");
    assert.equal(isolatedSnap.activeStatus, "working");
    assert.equal(isolatedSnap.slots.dark.presetId, "deep-indigo");
    assert.equal(isolatedSnap.activePulse, null);

    // 2. Opt-in effects-only mode: fresh error on chat-bg emits otherSessionError peripheral pulse without changing primary baseStatus or theme
    store.updateSettings({
      crossSessionSignals: { enabled: true, allowThemeSwitch: false },
    });
    clock += 1000;
    store.saveRuntime({
      schemaVersion: 1,
      updatedAt: clock,
      lastActiveConversationId: "chat-bg",
      conversations: {
        "chat-main": {
          conversationId: "chat-main",
          workspacePaths: [],
          baseStatus: "working",
          statusChangedAt: clock - 3500,
          lastEventAt: clock - 3500,
          pulse: null,
        },
        "chat-bg": {
          conversationId: "chat-bg",
          workspacePaths: [],
          baseStatus: "error",
          statusChangedAt: clock,
          lastEventAt: clock,
          pulse: null,
        },
      },
    });
    const errSnap = await watcher.reconcileNow();
    assert.equal(errSnap.activeStatus, "working");
    assert.equal(errSnap.slots.dark.presetId, "deep-indigo");
    assert.equal(errSnap.activePulse?.trigger, "otherSessionError");
    assert.equal(errSnap.activePulse?.animation, "cornerFlare");

    // 3. Respect toggle flags: disabling onDone prevents otherSessionDone
    clock += 10_000;
    store.updateSettings({
      crossSessionSignals: { onDone: false },
    });
    store.saveRuntime({
      schemaVersion: 1,
      updatedAt: clock,
      lastActiveConversationId: "chat-bg",
      conversations: {
        "chat-main": {
          conversationId: "chat-main",
          workspacePaths: [],
          baseStatus: "working",
          statusChangedAt: clock - 13_000,
          lastEventAt: clock - 13_000,
          pulse: null,
        },
        "chat-bg": {
          conversationId: "chat-bg",
          workspacePaths: [],
          baseStatus: "done",
          statusChangedAt: clock,
          lastEventAt: clock,
          pulse: null,
        },
      },
    });
    const mutedDoneSnap = await watcher.reconcileNow();
    assert.equal(mutedDoneSnap.activeStatus, "working");
    assert.equal(mutedDoneSnap.activePulse, null);

    // 4. Re-enable onDone -> fresh done emits otherSessionDone (edgeBeacon)
    clock += 10_000;
    store.updateSettings({
      crossSessionSignals: { onDone: true },
    });
    store.saveRuntime({
      schemaVersion: 1,
      updatedAt: clock,
      lastActiveConversationId: "chat-bg",
      conversations: {
        "chat-main": {
          conversationId: "chat-main",
          workspacePaths: [],
          baseStatus: "working",
          statusChangedAt: clock - 23_000,
          lastEventAt: clock - 23_000,
          pulse: null,
        },
        "chat-bg": {
          conversationId: "chat-bg",
          workspacePaths: [],
          baseStatus: "done",
          statusChangedAt: clock,
          lastEventAt: clock,
          pulse: null,
        },
      },
    });
    const doneSnap = await watcher.reconcileNow();
    assert.equal(doneSnap.activeStatus, "working");
    assert.equal(doneSnap.activePulse?.trigger, "otherSessionDone");
    assert.equal(doneSnap.activePulse?.animation, "edgeBeacon");

    // 5. subagentFinished pulse on chat-bg emits otherSessionSignal (horizonShimmer)
    clock += 10_000;
    store.saveRuntime({
      schemaVersion: 1,
      updatedAt: clock,
      lastActiveConversationId: "chat-bg",
      conversations: {
        "chat-main": {
          conversationId: "chat-main",
          workspacePaths: [],
          baseStatus: "working",
          statusChangedAt: clock - 33_000,
          lastEventAt: clock - 33_000,
          pulse: null,
        },
        "chat-bg": {
          conversationId: "chat-bg",
          workspacePaths: [],
          baseStatus: "done",
          statusChangedAt: clock - 10_000,
          lastEventAt: clock,
          pulse: {
            nonce: "bg-sub-1",
            trigger: "subagentFinished",
            animation: "sonarPing",
            durationMs: 2500,
            createdAt: clock,
            expiresAt: clock + 2500,
          },
        },
      },
    });
    const sigSnap = await watcher.reconcileNow();
    assert.equal(sigSnap.activeStatus, "working");
    assert.equal(sigSnap.activePulse?.trigger, "otherSessionSignal");
    assert.equal(sigSnap.activePulse?.animation, "horizonShimmer");

    // 6. reactionScope: "lockedSession" tracks strictly locked session even while viewing chat-main
    clock += 10_000;
    store.updateSettings({
      reactionScope: "lockedSession",
      lockedSessionId: "chat-bg",
    });
    store.saveRuntime({
      schemaVersion: 1,
      updatedAt: clock,
      lastActiveConversationId: "chat-main",
      conversations: {
        "chat-main": {
          conversationId: "chat-main",
          workspacePaths: [],
          baseStatus: "working",
          statusChangedAt: clock - 43_000,
          lastEventAt: clock - 43_000,
          pulse: null,
        },
        "chat-bg": {
          conversationId: "chat-bg",
          workspacePaths: [],
          baseStatus: "done",
          statusChangedAt: clock,
          lastEventAt: clock,
          pulse: null,
        },
      },
    });
    const lockedSnap = await watcher.reconcileNow({ forceSwap: true });
    assert.equal(lockedSnap.activeContext?.conversationId, "chat-main");
    assert.equal(lockedSnap.activeStatus, "done");
    assert.equal(lockedSnap.slots.dark.presetId, "deep-indigo");

    // 7. reactionScope: "all" follows the most recently updated conversation
    clock += 10_000;
    store.updateSettings({
      reactionScope: "all",
      lockedSessionId: null,
    });
    store.saveRuntime({
      schemaVersion: 1,
      updatedAt: clock,
      lastActiveConversationId: "chat-main",
      conversations: {
        "chat-main": {
          conversationId: "chat-main",
          workspacePaths: [],
          baseStatus: "working",
          statusChangedAt: clock - 43_000,
          lastEventAt: clock - 43_000,
          pulse: null,
        },
        "chat-bg": {
          conversationId: "chat-bg",
          workspacePaths: [],
          baseStatus: "canceled",
          statusChangedAt: clock,
          lastEventAt: clock,
          pulse: null,
        },
      },
    });
    const allSnap = await watcher.reconcileNow({ forceSwap: true });
    assert.equal(allSnap.activeStatus, "canceled");

    watcher.stop();
  });

  it("attributes child session events to active session when includeChildSessions is true and parses real Antigravity transcript entries", async () => {
    const dataDir = makeTempDir("ts-watch-child-data-");
    const pluginRoot = makeTempDir("ts-watch-child-root-");
    const agyRoot = makeTempDir("ts-watch-child-agy-");
    let clock = 2_000_000;

    const store = new PluginStore(dataDir);
    store.updateSettings({
      includeChildSessions: true,
      passiveTranscriptTriggers: true,
      cooldownMs: 500,
      minSwapGapMs: 0,
    });

    const deepIndigo = store.getTheme("deep-indigo")!;
    deepIndigo.triggers.subagentFinished = {
      enabled: true,
      animation: "auroraCurtain",
      intensity: 0.4,
      durationMs: 2200,
      cooldownMs: 500,
    };
    deepIndigo.triggers.swarmActivity = {
      enabled: true,
      animation: "latticePulse",
      intensity: 0.36,
      durationMs: 2200,
      cooldownMs: 500,
    };
    deepIndigo.triggers.checkpointCompacted = {
      enabled: true,
      animation: "halo",
      intensity: 0.35,
      durationMs: 2200,
      cooldownMs: 500,
    };
    deepIndigo.triggers.contextHigh = {
      enabled: true,
      animation: "halo",
      intensity: 0.38,
      durationMs: 2200,
      cooldownMs: 500,
    };
    deepIndigo.triggers.toolError = {
      enabled: true,
      animation: "dualPulse",
      intensity: 0.4,
      durationMs: 2200,
      cooldownMs: 500,
    };
    deepIndigo.triggers.planReady = {
      enabled: true,
      animation: "silkVeil",
      intensity: 0.36,
      durationMs: 2400,
      cooldownMs: 500,
    };
    store.saveTheme(deepIndigo);

    const parentId = "parent-chat-1";
    const childId = "child-worker-1";
    writeAnnotation(agyRoot, parentId, "Parent Session", clock);
    const logsDir = path.join(agyRoot, "brain", parentId, ".system_generated", "logs");
    mkdirSync(logsDir, { recursive: true });
    const transcriptPath = path.join(logsDir, "transcript.jsonl");
    writeFileSync(transcriptPath, "", "utf8");

    store.saveRuntime({
      schemaVersion: 1,
      updatedAt: clock,
      lastActiveConversationId: parentId,
      conversations: {
        [parentId]: {
          conversationId: parentId,
          workspacePaths: [],
          baseStatus: "working",
          statusChangedAt: clock,
          lastEventAt: clock,
          pulse: null,
        },
        [childId]: {
          conversationId: childId,
          parentConversationId: parentId,
          isSubagent: true,
          workspacePaths: [],
          baseStatus: "working",
          statusChangedAt: clock,
          lastEventAt: clock,
          pulse: null,
        },
      },
    });

    const contextResolver = new ContextResolver({ antigravityRoot: agyRoot });
    const materializer = new ThemeMaterializer(store, pluginRoot, {
      minSwapGapMs: 0,
      now: () => clock,
    });
    const watcher = new LiveThemeWatcher({
      store,
      contextResolver,
      materializer,
      antigravityRoot: agyRoot,
      now: () => clock,
    });

    // Seed statuses silently on boot
    await watcher.reconcileNow();
    await watcher.pollPassiveTranscript();

    // 1. Child finishes -> attributed as subagentFinished (NOT otherSessionDone!)
    clock += 1000;
    store.saveRuntime({
      schemaVersion: 1,
      updatedAt: clock,
      lastActiveConversationId: parentId,
      conversations: {
        [parentId]: {
          conversationId: parentId,
          workspacePaths: [],
          baseStatus: "working",
          statusChangedAt: clock - 1000,
          lastEventAt: clock - 1000,
          pulse: null,
        },
        [childId]: {
          conversationId: childId,
          parentConversationId: parentId,
          isSubagent: true,
          workspacePaths: [],
          baseStatus: "done",
          statusChangedAt: clock,
          lastEventAt: clock,
          pulse: null,
        },
      },
    });
    const childDoneSnap = await watcher.reconcileNow();
    assert.equal(childDoneSnap.activePulse?.trigger, "subagentFinished");

    // 2. Real Antigravity transcript entries: CHECKPOINT -> checkpointCompacted
    clock += 3000;
    appendFileSync(
      transcriptPath,
      `${JSON.stringify({ type: "CHECKPOINT", summary: "Compacted context" })}\n`,
      "utf8",
    );
    const cpSnap = await watcher.pollPassiveTranscript();
    assert.equal(cpSnap?.activePulse?.trigger, "checkpointCompacted");

    // 3. GENERIC with exit_code !== 0 -> toolError
    clock += 3000;
    appendFileSync(
      transcriptPath,
      `${JSON.stringify({ type: "GENERIC", exit_code: 2, output: "failed" })}\n`,
      "utf8",
    );
    const genericErrSnap = await watcher.pollPassiveTranscript();
    assert.equal(genericErrSnap?.activePulse?.trigger, "toolError");

    // 4. PLANNER_RESPONSE with high input_tokens + cache_read_tokens -> contextHigh
    clock += 3000;
    appendFileSync(
      transcriptPath,
      `${JSON.stringify({ type: "PLANNER_RESPONSE", input_tokens: 120000, cache_read_tokens: 60000, tool_calls: [{ name: "exit_plan_mode" }] })}\n`,
      "utf8",
    );
    const ctxSnap = await watcher.pollPassiveTranscript();
    assert.equal(ctxSnap?.activePulse?.trigger, "contextHigh");

    // 5. PLANNER_RESPONSE with exit_plan_mode tool call -> planReady
    clock += 3000;
    appendFileSync(
      transcriptPath,
      `${JSON.stringify({ type: "PLANNER_RESPONSE", input_tokens: 1000, tool_calls: [{ name: "exit_plan_mode" }] })}\n`,
      "utf8",
    );
    const planSnap = await watcher.pollPassiveTranscript();
    assert.equal(planSnap?.activePulse?.trigger, "planReady");

    watcher.stop();
  });

  it("resolves stateful variants (cycle, random, escalate), zone alternation, and deterministic hue jitter", async () => {
    const dataDir = makeTempDir("ts-watch-var-data-");
    const pluginRoot = makeTempDir("ts-watch-var-root-");
    const agyRoot = makeTempDir("ts-watch-var-agy-");
    let clock = 3_000_000;

    const store = new PluginStore(dataDir);
    store.updateSettings({
      activeHostMode: "dark",
      cooldownMs: 0,
      minSwapGapMs: 0,
    });

    const deepIndigo = store.getTheme("deep-indigo")!;
    deepIndigo.triggers.messageSent = {
      enabled: true,
      accentColor: "#6c8cff",
      animation: "waterRippleUp",
      intensity: 0.4,
      durationMs: 2400,
      cooldownMs: 0,
      placement: "bothRails",
      zoneMode: "alternate",
      variants: ["cometTrace", "rippleRings", "prismSpark"],
      variationMode: "cycle",
      hueJitterDeg: 24,
    };
    deepIndigo.triggers.swarmActivity = {
      enabled: true,
      accentColor: "#6c8cff",
      animation: "latticePulse",
      intensity: 0.4,
      durationMs: 2400,
      cooldownMs: 0,
      variants: ["prismSpark", "rippleRings", "latticePulse"],
      variationMode: "escalate",
    };
    store.saveTheme(deepIndigo);

    const convId = "var-chat";
    writeAnnotation(agyRoot, convId, "Var Chat", clock);

    const contextResolver = new ContextResolver({ antigravityRoot: agyRoot });
    const materializer = new ThemeMaterializer(store, pluginRoot, {
      minSwapGapMs: 0,
      now: () => clock,
    });
    const watcher = new LiveThemeWatcher({
      store,
      contextResolver,
      materializer,
      antigravityRoot: agyRoot,
      now: () => clock,
    });

    const readRenderedSvg = (): string => {
      const liveJson = JSON.parse(
        readFileSync(path.join(pluginRoot, "themes", "live-dark.json"), "utf8"),
      ) as ThemePluginJson;
      const src = liveJson.wallpapers?.chat?.src?.endsWith(".svg")
        ? liveJson.wallpapers.chat.src
        : liveJson.wallpapers!.chatColumn!.src;
      return readFileSync(path.join(pluginRoot, src), "utf8");
    };

    const fireRuntimePulse = async (nonce: string, trigger: "messageSent" | "swarmActivity") => {
      store.saveRuntime({
        schemaVersion: 1,
        updatedAt: clock,
        lastActiveConversationId: convId,
        conversations: {
          [convId]: {
            conversationId: convId,
            workspacePaths: [],
            baseStatus: "working",
            statusChangedAt: clock,
            lastEventAt: clock,
            pulse: {
              nonce,
              trigger,
              animation: "waterRippleUp",
              durationMs: 2400,
              createdAt: clock,
              expiresAt: clock + 2400,
            },
          },
        },
      });
      await watcher.reconcileNow();
      return readRenderedSvg();
    };

    // 1. cycle + alternate zone + deterministic hue jitter
    const svg1 = await fireRuntimePulse("var-n-1", "messageSent");
    assert.ok(svg1.includes('data-effect-animation="cometTrace"'));
    assert.ok(svg1.includes('data-effect-placement="leftRail"'));

    clock += 500;
    const svg2 = await fireRuntimePulse("var-n-2", "messageSent");
    assert.ok(svg2.includes('data-effect-animation="rippleRings"'));
    assert.ok(svg2.includes('data-effect-placement="rightRail"'));

    clock += 500;
    const svg3 = await fireRuntimePulse("var-n-3", "messageSent");
    assert.ok(svg3.includes('data-effect-animation="prismSpark"'));
    assert.ok(svg3.includes('data-effect-placement="leftRail"'));

    // 2. escalate steps up through variants during rapid bursts, then resets after >15s quiet
    clock += 1000;
    const esc1 = await fireRuntimePulse("esc-1", "swarmActivity");
    assert.ok(esc1.includes('data-effect-animation="prismSpark"'));

    clock += 1000;
    const esc2 = await fireRuntimePulse("esc-2", "swarmActivity");
    assert.ok(esc2.includes('data-effect-animation="rippleRings"'));

    clock += 1000;
    const esc3 = await fireRuntimePulse("esc-3", "swarmActivity");
    assert.ok(esc3.includes('data-effect-animation="latticePulse"'));

    clock += 20_000;
    const escReset = await fireRuntimePulse("esc-4", "swarmActivity");
    assert.ok(escReset.includes('data-effect-animation="prismSpark"'));

    // 3. random non-repeating picks different animation on consecutive pulses
    const updatedRecipe = store.getTheme("deep-indigo")!;
    updatedRecipe.triggers.swarmActivity = {
      enabled: true,
      accentColor: "#6c8cff",
      animation: "latticePulse",
      intensity: 0.4,
      durationMs: 2400,
      cooldownMs: 0,
      variants: ["cometTrace", "silkVeil"],
      variationMode: "random",
      zoneMode: "random",
    };
    store.saveTheme(updatedRecipe);

    clock += 1000;
    const rnd1 = await fireRuntimePulse("rnd-1", "swarmActivity");
    const anim1 = rnd1.includes('data-effect-animation="cometTrace"')
      ? "cometTrace"
      : "silkVeil";
    clock += 1000;
    const rnd2 = await fireRuntimePulse("rnd-2", "swarmActivity");
    const anim2 = rnd2.includes('data-effect-animation="cometTrace"')
      ? "cometTrace"
      : "silkVeil";
    assert.notEqual(anim2, anim1);

    // 4. start() attaches runtime stat poll & transcript watcher and stop() cleans them up cleanly
    watcher.start();
    await watcher.reconcileNow();
    watcher.stop();
  });

  it("shares cooldown between hook runtime pulses and passive transcript polling to prevent double-firing", async () => {
    const dataDir = makeTempDir("ts-watch-dedup-hook-data-");
    const pluginRoot = makeTempDir("ts-watch-dedup-hook-root-");
    const agyRoot = makeTempDir("ts-watch-dedup-hook-agy-");
    let clock = 4_000_000;

    const store = new PluginStore(dataDir);
    store.updateSettings({
      activeHostMode: "dark",
      passiveTranscriptTriggers: true,
      cooldownMs: 3000,
      minSwapGapMs: 0,
    });

    const deepIndigo = store.getTheme("deep-indigo")!;
    deepIndigo.triggers["toolCall:git"] = {
      enabled: true,
      animation: "cometTrace",
      intensity: 0.4,
      durationMs: 2200,
      cooldownMs: 3000,
    };
    store.saveTheme(deepIndigo);

    const convId = "dedup-hook-chat";
    writeAnnotation(agyRoot, convId, "Dedup Hook Chat", clock);
    const logsDir = path.join(agyRoot, "brain", convId, ".system_generated", "logs");
    mkdirSync(logsDir, { recursive: true });
    const transcriptPath = path.join(logsDir, "transcript.jsonl");
    writeFileSync(transcriptPath, "", "utf8");

    const contextResolver = new ContextResolver({ antigravityRoot: agyRoot });
    const materializer = new ThemeMaterializer(store, pluginRoot, {
      minSwapGapMs: 0,
      now: () => clock,
    });
    const watcher = new LiveThemeWatcher({
      store,
      contextResolver,
      materializer,
      antigravityRoot: agyRoot,
      now: () => clock,
    });

    await watcher.reconcileNow();
    await watcher.pollPassiveTranscript(); // prime EOF

    // 1. PreToolUse hook writes toolCall:git pulse to runtime.json -> fires once
    clock += 1000;
    store.saveRuntime({
      schemaVersion: 1,
      updatedAt: clock,
      lastActiveConversationId: convId,
      conversations: {
        [convId]: {
          conversationId: convId,
          workspacePaths: [],
          baseStatus: "working",
          statusChangedAt: clock,
          lastEventAt: clock,
          pulse: {
            nonce: "hook-git-1",
            trigger: "toolCall:git",
            animation: "cometTrace",
            durationMs: 2200,
            createdAt: clock,
            expiresAt: clock + 2200,
          },
        },
      },
    });
    const hookSnap = await watcher.reconcileNow();
    assert.equal(hookSnap.slots.dark.pulseNonce, "hook-git-1");

    // 2. 60ms later, transcript.jsonl flushes the same git command -> MUST NOT double-fire
    clock += 60;
    appendFileSync(
      transcriptPath,
      `${JSON.stringify({
        type: "PLANNER_RESPONSE",
        tool_calls: [{ name: "run_command", args: { CommandLine: "git status" } }],
      })}\n`,
      "utf8",
    );
    const passiveDup = await watcher.pollPassiveTranscript();
    assert.equal(passiveDup, null);

    // 3. Rapid second hook pulse inside 3000ms cooldown is suppressed and does not replay later
    clock += 500;
    store.saveRuntime({
      schemaVersion: 1,
      updatedAt: clock,
      lastActiveConversationId: convId,
      conversations: {
        [convId]: {
          conversationId: convId,
          workspacePaths: [],
          baseStatus: "working",
          statusChangedAt: clock - 560,
          lastEventAt: clock,
          pulse: {
            nonce: "hook-git-2-suppressed",
            trigger: "toolCall:git",
            animation: "cometTrace",
            durationMs: 2200,
            createdAt: clock,
            expiresAt: clock + 2200,
          },
        },
      },
    });
    const suppressedSnap = await watcher.reconcileNow();
    assert.equal(suppressedSnap.slots.dark.pulseNonce, null);

    // 4. After 3000ms cooldown elapses, a fresh hook pulse fires cleanly
    clock += 3000;
    store.saveRuntime({
      schemaVersion: 1,
      updatedAt: clock,
      lastActiveConversationId: convId,
      conversations: {
        [convId]: {
          conversationId: convId,
          workspacePaths: [],
          baseStatus: "working",
          statusChangedAt: clock - 3560,
          lastEventAt: clock,
          pulse: {
            nonce: "hook-git-3-allowed",
            trigger: "toolCall:git",
            animation: "cometTrace",
            durationMs: 2200,
            createdAt: clock,
            expiresAt: clock + 2200,
          },
        },
      },
    });
    const allowedSnap = await watcher.reconcileNow();
    assert.equal(allowedSnap.slots.dark.pulseNonce, "hook-git-3-allowed");

    watcher.stop();
  });
});
