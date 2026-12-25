import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { processHookEvent } from "../src/hook/index.ts";
import { runtimeStoreSchema } from "../src/shared/schema.ts";
import type { RuntimeStore } from "../src/shared/types.ts";

const projectRoot = fileURLToPath(new URL("..", import.meta.url));
const hookBundlePath = path.join(projectRoot, "dist", "hook.mjs");

function emptyRuntime(): RuntimeStore {
  return {
    schemaVersion: 1,
    updatedAt: 0,
    conversations: {},
  };
}

describe("processHookEvent", () => {
  it("handles SessionStart cleanly and sets baseStatus idle", () => {
    const res = processHookEvent(
      {
        event: "SessionStart",
        conversationId: "conv-1",
        workspacePaths: ["D:\\Projects\\App"],
        cwd: "D:\\Projects\\App",
        modelName: "test-model",
      },
      emptyRuntime(),
      1000,
    );

    assert.equal(res.changed, true);
    assert.equal(res.next.lastActiveConversationId, "conv-1");
    const conv = res.next.conversations["conv-1"];
    assert.ok(conv);
    assert.equal(conv.baseStatus, "idle");
    assert.deepEqual(conv.workspacePaths, ["D:\\Projects\\App"]);
    assert.equal(conv.cwd, "D:\\Projects\\App");
    assert.equal(conv.modelName, "test-model");
    assert.equal(conv.lastSessionStartAt, 1000);
    assert.equal(conv.pulse, null);
    assert.equal(runtimeStoreSchema.safeParse(res.next).success, true);

    // Identical SessionStart at same timestamp skips disk write
    const duplicate = processHookEvent(
      {
        event: "SessionStart",
        conversationId: "conv-1",
        workspacePaths: ["D:\\Projects\\App"],
        cwd: "D:\\Projects\\App",
        modelName: "test-model",
      },
      res.next,
      1000,
    );
    assert.equal(duplicate.changed, false);

    // Session restart at a later timestamp updates lastSessionStartAt while keeping pulse null
    const restarted = processHookEvent(
      {
        event: "SessionStart",
        conversationId: "conv-1",
        workspacePaths: ["D:\\Projects\\App"],
      },
      res.next,
      50_000,
    );
    assert.equal(restarted.changed, true);
    assert.equal(restarted.next.conversations["conv-1"]?.lastSessionStartAt, 50_000);
    assert.equal(restarted.next.conversations["conv-1"]?.pulse, null);

    // Subsequent PreInvocation and Stop preserve lastSessionStartAt
    const working = processHookEvent(
      {
        event: "PreInvocation",
        conversationId: "conv-1",
        invocationNum: 0,
      },
      restarted.next,
      51_000,
    );
    assert.equal(working.next.conversations["conv-1"]?.lastSessionStartAt, 50_000);

    const stopped = processHookEvent(
      {
        event: "Stop",
        conversationId: "conv-1",
        terminationReason: "NO_TOOL_CALL",
      },
      working.next,
      55_000,
    );
    assert.equal(stopped.next.conversations["conv-1"]?.lastSessionStartAt, 50_000);
  });

  it("emits messageSent pulse on PreInvocation(0), enforces 4000ms cooldown, and preserves pulse on PreInvocation(>0)", () => {
    // 1. First PreInvocation(0) emits messageSent pulse + working status
    const first = processHookEvent(
      {
        event: "PreInvocation",
        conversationId: "conv-1",
        invocationNum: 0,
        workspacePaths: ["/repo"],
      },
      emptyRuntime(),
      10_000,
    );
    assert.equal(first.changed, true);
    const conv1 = first.next.conversations["conv-1"];
    assert.ok(conv1);
    assert.equal(conv1.baseStatus, "working");
    assert.equal(conv1.lastMessagePulseAt, 10_000);
    assert.ok(conv1.pulse);
    assert.equal(conv1.pulse.trigger, "messageSent");
    assert.equal(conv1.pulse.animation, "waterRippleUp");
    const firstNonce = conv1.pulse.nonce;

    // 2. Second PreInvocation(0) within 4000ms does NOT emit a duplicate pulse
    const withinCooldown = processHookEvent(
      {
        event: "PreInvocation",
        conversationId: "conv-1",
        invocationNum: 0,
        workspacePaths: ["/repo"],
      },
      first.next,
      12_500,
    );
    assert.equal(withinCooldown.changed, false);
    assert.equal(
      withinCooldown.next.conversations["conv-1"]?.pulse?.nonce,
      firstNonce,
    );

    // 3. PreInvocation(1) while already working returns changed: false and leaves pulse untouched
    const followUp = processHookEvent(
      {
        event: "PreInvocation",
        conversationId: "conv-1",
        invocationNum: 1,
        workspacePaths: ["/repo"],
      },
      first.next,
      13_000,
    );
    assert.equal(followUp.changed, false);
    assert.equal(
      followUp.next.conversations["conv-1"]?.pulse?.nonce,
      firstNonce,
    );

    // 4. PreInvocation(0) at >= 4000ms emits a new pulse with a new nonce
    const afterCooldown = processHookEvent(
      {
        event: "PreInvocation",
        conversationId: "conv-1",
        invocationNum: 0,
        workspacePaths: ["/repo"],
      },
      first.next,
      14_000,
    );
    assert.equal(afterCooldown.changed, true);
    const conv4 = afterCooldown.next.conversations["conv-1"];
    assert.ok(conv4?.pulse);
    assert.notEqual(conv4.pulse.nonce, firstNonce);
    assert.equal(conv4.lastMessagePulseAt, 14_000);
    assert.equal(runtimeStoreSchema.safeParse(afterCooldown.next).success, true);

    // 5. After Stop, a new PreInvocation(0) within cooldown transitions status to working without emitting duplicate pulse
    const stopped = processHookEvent(
      {
        event: "Stop",
        conversationId: "conv-1",
        terminationReason: "NO_TOOL_CALL",
      },
      afterCooldown.next,
      15_000,
    );
    const quickRestart = processHookEvent(
      {
        event: "PreInvocation",
        conversationId: "conv-1",
        invocationNum: 0,
        workspacePaths: ["/repo"],
      },
      stopped.next,
      16_000,
    );
    assert.equal(quickRestart.changed, true);
    assert.equal(quickRestart.next.conversations["conv-1"]?.baseStatus, "working");
    assert.equal(
      quickRestart.next.conversations["conv-1"]?.pulse?.nonce,
      conv4.pulse.nonce,
    );
  });

  it("maps Stop terminationReason to done, error, canceled, and idle", () => {
    const started = processHookEvent(
      {
        event: "PreInvocation",
        conversationId: "conv-stop",
        invocationNum: 0,
      },
      emptyRuntime(),
      50_000,
    ).next;

    const doneRes = processHookEvent(
      {
        event: "Stop",
        conversationId: "conv-stop",
        terminationReason: "NO_TOOL_CALL",
      },
      started,
      55_000,
    );
    assert.equal(doneRes.changed, true);
    assert.equal(doneRes.next.conversations["conv-stop"]?.baseStatus, "done");
    assert.equal(doneRes.next.conversations["conv-stop"]?.statusChangedAt, 55_000);

    const errRes = processHookEvent(
      {
        event: "Stop",
        conversationId: "conv-stop",
        terminationReason: "ERROR",
      },
      started,
      56_000,
    );
    assert.equal(errRes.changed, true);
    assert.equal(errRes.next.conversations["conv-stop"]?.baseStatus, "error");

    const cancelRes = processHookEvent(
      {
        event: "Stop",
        conversationId: "conv-stop",
        terminationReason: "USER_CANCELED",
      },
      started,
      57_000,
    );
    assert.equal(cancelRes.changed, true);
    assert.equal(cancelRes.next.conversations["conv-stop"]?.baseStatus, "canceled");

    const otherRes = processHookEvent(
      {
        event: "Stop",
        conversationId: "conv-stop",
        terminationReason: "OTHER_REASON",
      },
      started,
      58_000,
    );
    assert.equal(otherRes.changed, true);
    assert.equal(otherRes.next.conversations["conv-stop"]?.baseStatus, "idle");
  });

  it("ignores unsafe conversationIds and unknown events safely", () => {
    const rt = emptyRuntime();
    const badId = processHookEvent(
      { event: "SessionStart", conversationId: "../escape" },
      rt,
      1000,
    );
    assert.equal(badId.changed, false);

    const unknown = processHookEvent(
      { event: "UnknownEvent", conversationId: "conv-safe" },
      rt,
      1000,
    );
    assert.equal(unknown.changed, false);

    // Subagent and system-triggered PreInvocation(0) must NOT emit messageSent pulses
    const subagentRes = processHookEvent(
      {
        event: "PreInvocation",
        conversationId: "sub-conv-1",
        parentConversationId: "parent-1",
        invocationNum: 0,
      },
      rt,
      2000,
    );
    assert.equal(subagentRes.changed, true);
    assert.equal(subagentRes.next.conversations["sub-conv-1"]?.pulse, null);
    assert.equal(subagentRes.next.lastActiveConversationId, undefined);

    const systemRes = processHookEvent(
      {
        event: "PreInvocation",
        conversationId: "conv-sys",
        invocationNum: 0,
        source: "SYSTEM",
      },
      rt,
      3000,
    );
    assert.equal(systemRes.changed, true);
    assert.equal(systemRes.next.conversations["conv-sys"]?.pulse, null);
  });
});

describe("dist/hook.mjs CLI end-to-end", () => {
  it("exits 0, outputs {}, and atomically writes runtime.json only when changed", () => {
    if (!existsSync(hookBundlePath)) {
      const buildRes = spawnSync(
        process.execPath,
        [path.join(projectRoot, "scripts", "build.mjs")],
        { cwd: projectRoot, encoding: "utf8" },
      );
      assert.equal(buildRes.status, 0, buildRes.stderr || buildRes.stdout);
    }
    assert.equal(
      existsSync(hookBundlePath),
      true,
      "dist/hook.mjs must exist after build",
    );

    const dataDir = mkdtempSync(path.join(os.tmpdir(), "ts-hook-cli-"));
    try {
      const runtimePath = path.join(dataDir, "runtime.json");

      // 1. Valid PreInvocation(0) writes runtime.json
      const firstRun = spawnSync(process.execPath, [hookBundlePath], {
        input: JSON.stringify({
          hook_event_name: "PreInvocation",
          conversation_id: "cli-conv-1",
          invocation_num: 0,
          workspace_paths: ["D:\\Workspace\\Demo"],
        }),
        env: { ...process.env, PLUGIN_DATA: dataDir },
        encoding: "utf8",
      });
      assert.equal(firstRun.status, 0);
      assert.equal(firstRun.stdout.trim(), "{}");
      assert.equal(existsSync(runtimePath), true);

      const saved = JSON.parse(readFileSync(runtimePath, "utf8")) as RuntimeStore;
      assert.equal(runtimeStoreSchema.safeParse(saved).success, true);
      assert.equal(saved.conversations["cli-conv-1"]?.baseStatus, "working");
      assert.equal(
        saved.conversations["cli-conv-1"]?.pulse?.trigger,
        "messageSent",
      );
      const firstMtime = statSync(runtimePath).mtimeMs;

      // 2. Subsequent PreInvocation(1) skips disk write (changed === false)
      const secondRun = spawnSync(process.execPath, [hookBundlePath], {
        input: JSON.stringify({
          hook_event_name: "PreInvocation",
          conversation_id: "cli-conv-1",
          invocation_num: 1,
          workspace_paths: ["D:\\Workspace\\Demo"],
        }),
        env: { ...process.env, PLUGIN_DATA: dataDir },
        encoding: "utf8",
      });
      assert.equal(secondRun.status, 0);
      assert.equal(secondRun.stdout.trim(), "{}");
      assert.equal(statSync(runtimePath).mtimeMs, firstMtime);

      // 3. Malformed stdin fails open with exit 0 and {}
      const malformedRun = spawnSync(process.execPath, [hookBundlePath], {
        input: "{not valid json!!!",
        env: { ...process.env, PLUGIN_DATA: dataDir },
        encoding: "utf8",
      });
      assert.equal(malformedRun.status, 0);
      assert.equal(malformedRun.stdout.trim(), "{}");

      // 4. Empty stdin fails open with exit 0 and {}
      const emptyRun = spawnSync(process.execPath, [hookBundlePath], {
        input: "",
        env: { ...process.env, PLUGIN_DATA: dataDir },
        encoding: "utf8",
      });
      assert.equal(emptyRun.status, 0);
      assert.equal(emptyRun.stdout.trim(), "{}");

      // 5. Corrupt pre-existing runtime.json recovers cleanly via --data-dir
      writeFileSync(runtimePath, "{corrupt json", "utf8");
      const recoverRun = spawnSync(
        process.execPath,
        [hookBundlePath, `--data-dir=${dataDir}`],
        {
          input: JSON.stringify({
            event: "Stop",
            conversationId: "cli-conv-2",
            terminationReason: "NO_TOOL_CALL",
          }),
          encoding: "utf8",
        },
      );
      assert.equal(recoverRun.status, 0);
      assert.equal(recoverRun.stdout.trim(), "{}");
      const recovered = JSON.parse(
        readFileSync(runtimePath, "utf8"),
      ) as RuntimeStore;
      assert.equal(recovered.conversations["cli-conv-2"]?.baseStatus, "done");
    } finally {
      rmSync(dataDir, { recursive: true, force: true });
    }
  });
});
