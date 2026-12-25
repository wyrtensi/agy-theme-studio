import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT_MODE_PRESET_IDS,
  removePin,
  resolvePinnedPreset,
  setPin,
} from "../src/server/pins.ts";
import type { PinsStore } from "../src/shared/types.ts";

const AVAILABLE = new Set<string>([
  "deep-indigo",
  "alabaster-daylight",
  "midnight-ridge",
  "aurora-silk",
  "pixel-dusk",
  "paper-editorial",
  "monochrome-ink",
]);

function basePins(): PinsStore {
  return {
    schemaVersion: 1,
    global: {
      dark: "deep-indigo",
      light: "alabaster-daylight",
    },
    projects: {
      "d:/projects/workspace": { dark: "aurora-silk", light: "paper-editorial" },
      "d:/projects/workspace/apps/agy-theme-studio": { dark: "midnight-ridge" },
      "d:/projects/work": { dark: "monochrome-ink" },
    },
    sessions: {
      "session-1": { dark: "pixel-dusk" },
    },
    chats: {
      "chat-1": { light: "alabaster-daylight" },
    },
  };
}

describe("resolvePinnedPreset", () => {
  it("enforces chat > session > longest project prefix > global independently per mode", () => {
    const pins = basePins();
    const ctx = {
      conversationId: "chat-1",
      sessionRootId: "session-1",
      workspacePath: "D:\\projects\\workspace\\Apps\\agy-theme-studio\\src",
    };

    // Dark: chat-1 has no dark pin -> session-1 wins
    const dark = resolvePinnedPreset(pins, ctx, "dark", AVAILABLE);
    assert.deepEqual(dark, {
      presetId: "pixel-dusk",
      matchedScope: "session",
      matchedKey: "session-1",
    });

    // Light: chat-1 has a light pin -> chat-1 wins
    const light = resolvePinnedPreset(pins, ctx, "light", AVAILABLE);
    assert.deepEqual(light, {
      presetId: "alabaster-daylight",
      matchedScope: "chat",
      matchedKey: "chat-1",
    });
  });

  it("matches longest normalized project prefix without matching partial directory names", () => {
    const pins = basePins();

    // Inside agy-theme-studio: dark matches longer app pin, light falls back to parent workspace pin
    const innerDark = resolvePinnedPreset(
      pins,
      { workspacePath: "D:\\PROJECTS\\workspace\\apps\\agy-theme-studio\\nested\\dir\\" },
      "dark",
      AVAILABLE,
    );
    assert.deepEqual(innerDark, {
      presetId: "midnight-ridge",
      matchedScope: "project",
      matchedKey: "d:/projects/workspace/apps/agy-theme-studio",
    });

    const innerLight = resolvePinnedPreset(
      pins,
      { workspacePath: "D:\\PROJECTS\\workspace\\apps\\agy-theme-studio\\nested\\dir\\" },
      "light",
      AVAILABLE,
    );
    assert.deepEqual(innerLight, {
      presetId: "paper-editorial",
      matchedScope: "project",
      matchedKey: "d:/projects/workspace",
    });

    // Partial directory prefix `d:/projects/work` must NOT match `d:/projects/workspace-other`
    const partialMiss = resolvePinnedPreset(
      pins,
      { workspacePath: "D:\\projects\\workspace-other" },
      "dark",
      AVAILABLE,
    );
    assert.deepEqual(partialMiss, {
      presetId: "deep-indigo",
      matchedScope: "global",
      matchedKey: null,
    });
  });

  it("supports POSIX root and Windows drive root prefixes", () => {
    const pins: PinsStore = {
      schemaVersion: 1,
      global: {},
      projects: {
        "/": { dark: "monochrome-ink" },
        "/srv/app": { dark: "aurora-silk" },
        "c:/": { light: "paper-editorial" },
      },
      sessions: {},
      chats: {},
    };

    assert.deepEqual(
      resolvePinnedPreset(pins, { workspacePath: "/srv/app/api" }, "dark", AVAILABLE),
      {
        presetId: "aurora-silk",
        matchedScope: "project",
        matchedKey: "/srv/app",
      },
    );
    assert.deepEqual(
      resolvePinnedPreset(pins, { workspacePath: "/tmp/other" }, "dark", AVAILABLE),
      {
        presetId: "monochrome-ink",
        matchedScope: "project",
        matchedKey: "/",
      },
    );
    assert.deepEqual(
      resolvePinnedPreset(pins, { workspacePath: "C:\\Work\\demo" }, "light", AVAILABLE),
      {
        presetId: "paper-editorial",
        matchedScope: "project",
        matchedKey: "c:/",
      },
    );
  });

  it("silently skips stale/deleted preset IDs and falls back down the precedence chain", () => {
    const pins: PinsStore = {
      schemaVersion: 1,
      global: { dark: "deleted-global", light: "deleted-light" },
      projects: {
        "d:/repo": { dark: "aurora-silk" },
        "d:/repo/sub": { dark: "deleted-project" },
      },
      sessions: {
        "s-1": { dark: "deleted-session" },
      },
      chats: {
        "c-1": { dark: "deleted-chat" },
      },
    };

    const resolvedDark = resolvePinnedPreset(
      pins,
      {
        conversationId: "c-1",
        sessionRootId: "s-1",
        workspacePath: "D:\\repo\\sub\\pkg",
      },
      "dark",
      AVAILABLE,
    );
    assert.deepEqual(resolvedDark, {
      presetId: "aurora-silk",
      matchedScope: "project",
      matchedKey: "d:/repo",
    });

    const resolvedLight = resolvePinnedPreset(
      pins,
      { conversationId: "c-1" },
      "light",
      AVAILABLE,
    );
    assert.deepEqual(resolvedLight, {
      presetId: DEFAULT_MODE_PRESET_IDS.light,
      matchedScope: "global",
      matchedKey: null,
    });
    assert.equal(resolvedLight.presetId, "alabaster-daylight");

    const resolvedStaleDark = resolvePinnedPreset(
      {
        schemaVersion: 1,
        global: { dark: "removed-legacy-preset" },
        projects: {},
        sessions: {},
        chats: {},
      },
      {},
      "dark",
      AVAILABLE,
    );
    assert.deepEqual(resolvedStaleDark, {
      presetId: "deep-indigo",
      matchedScope: "global",
      matchedKey: null,
    });

    const withCustomFallback = resolvePinnedPreset(
      pins,
      {},
      "light",
      AVAILABLE,
      "paper-editorial",
    );
    assert.deepEqual(withCustomFallback, {
      presetId: "paper-editorial",
      matchedScope: "global",
      matchedKey: null,
    });
  });
});

describe("setPin and removePin", () => {
  it("merges mode pairs immutably and normalizes project keys", () => {
    const initial = basePins();
    const updated = setPin(
      initial,
      "project",
      "D:\\Projects\\Workspace\\Apps\\AGY-Theme-Studio\\",
      { light: "paper-editorial" },
    );

    // Original untouched
    assert.equal(
      initial.projects["d:/projects/workspace/apps/agy-theme-studio"]?.light,
      undefined,
    );
    // Updated keeps existing dark and adds light
    assert.deepEqual(
      updated.projects["d:/projects/workspace/apps/agy-theme-studio"],
      { dark: "midnight-ridge", light: "paper-editorial" },
    );
  });

  it("removes a single mode or entire pin entry cleanly", () => {
    const initial = basePins();

    // Remove only dark from a two-mode project pin
    const partialRemoved = removePin(
      initial,
      "project",
      "D:\\projects\\workspace\\",
      "dark",
    );
    assert.deepEqual(partialRemoved.projects["d:/projects/workspace"], {
      light: "paper-editorial",
    });
    assert.deepEqual(initial.projects["d:/projects/workspace"], {
      dark: "aurora-silk",
      light: "paper-editorial",
    });

    // Remove remaining light mode -> key deleted entirely
    const fullyRemoved = removePin(
      partialRemoved,
      "project",
      "d:/projects/workspace",
      "light",
    );
    assert.equal(fullyRemoved.projects["d:/projects/workspace"], undefined);

    // Remove entire session pin without mode
    const sessionCleared = removePin(initial, "session", "session-1");
    assert.equal(sessionCleared.sessions["session-1"], undefined);

    // Remove global mode
    const globalCleared = removePin(initial, "global", "", "dark");
    assert.deepEqual(globalCleared.global, { light: "alabaster-daylight" });
  });
});
