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

import {
  classifyHookToolTrigger,
  processHookEvent,
} from "../src/hook/index.ts";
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
      4000,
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
      4000,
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
      4000,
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
      4000,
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
      4000,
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

  it("handles PreToolUse, PostToolUse, PostInvocation, and richer Stop reasons with full tool classification", () => {
    // 1. Tool classification across all 10 categories
    assert.equal(classifyHookToolTrigger("run_command", { CommandLine: "ls -la" }), "toolCall:command");
    assert.equal(classifyHookToolTrigger("run_command", { CommandLine: "git status -s" }), "toolCall:git");
    assert.equal(classifyHookToolTrigger("run_command", { CommandLine: "npm.cmd test" }), "toolCall:test");
    assert.equal(classifyHookToolTrigger("run_command", { CommandLine: "pytest -q" }), "toolCall:test");
    assert.equal(classifyHookToolTrigger("run_command", { CommandLine: "cargo test" }), "toolCall:test");
    assert.equal(classifyHookToolTrigger("edit_file"), "toolCall:edit");
    assert.equal(classifyHookToolTrigger("browser_subagent"), "toolCall:browser");
    assert.equal(classifyHookToolTrigger("invoke_subagent"), "toolCall:subagent");
    assert.equal(classifyHookToolTrigger("grep_search"), "toolCall:search");
    assert.equal(classifyHookToolTrigger("call_mcp_tool"), "toolCall:mcp");
    assert.equal(classifyHookToolTrigger("swarm"), "swarmActivity");
    assert.equal(classifyHookToolTrigger("post_message"), "swarmActivity");
    assert.equal(classifyHookToolTrigger("exit_plan_mode"), "planReady");

    // 2. PreToolUse emits immediate tool pulse
    const preGit = processHookEvent(
      {
        hook_event_name: "PreToolUse",
        conversation_id: "conv-tools",
        tool_name: "run_command",
        tool_input: { CommandLine: "git diff --stat" },
      },
      emptyRuntime(),
      10_000,
    );
    assert.equal(preGit.changed, true);
    assert.equal(preGit.next.conversations["conv-tools"]?.baseStatus, "working");
    assert.equal(preGit.next.conversations["conv-tools"]?.pulse?.trigger, "toolCall:git");

    // 3. PostToolUse emits testPassed / testFailed / toolError / subagentFinished immediately
    const postTestPass = processHookEvent(
      {
        hook_event_name: "PostToolUse",
        conversation_id: "conv-tools",
        tool_name: "run_command",
        tool_input: { CommandLine: "vitest run" },
        exit_code: 0,
      },
      preGit.next,
      11_000,
    );
    assert.equal(postTestPass.changed, true);
    assert.equal(postTestPass.next.conversations["conv-tools"]?.pulse?.trigger, "testPassed");

    const postTestFail = processHookEvent(
      {
        hook_event_name: "PostToolUse",
        conversation_id: "conv-tools",
        tool_name: "run_command",
        tool_input: { CommandLine: "npm test" },
        exit_code: 1,
      },
      postTestPass.next,
      12_000,
    );
    assert.equal(postTestFail.changed, true);
    assert.equal(postTestFail.next.conversations["conv-tools"]?.pulse?.trigger, "testFailed");

    const postToolErr = processHookEvent(
      {
        hook_event_name: "PostToolUse",
        conversation_id: "conv-tools",
        tool_name: "run_command",
        tool_input: { CommandLine: "node bad.js" },
        is_error: true,
      },
      postTestFail.next,
      13_000,
    );
    assert.equal(postToolErr.changed, true);
    assert.equal(postToolErr.next.conversations["conv-tools"]?.pulse?.trigger, "toolError");

    const postSub = processHookEvent(
      {
        hook_event_name: "PostToolUse",
        conversation_id: "conv-tools",
        tool_name: "invoke_subagent",
      },
      postToolErr.next,
      14_000,
    );
    assert.equal(postSub.changed, true);
    assert.equal(postSub.next.conversations["conv-tools"]?.pulse?.trigger, "subagentFinished");

    // Benign successful edit PostToolUse skips disk write
    const postBenign = processHookEvent(
      {
        hook_event_name: "PostToolUse",
        conversation_id: "conv-tools",
        tool_name: "edit_file",
      },
      postSub.next,
      14_500,
    );
    assert.equal(postBenign.changed, false);

    // 4. PostInvocation handles continuationActive and fullyIdle
    const postInvContinue = processHookEvent(
      {
        hook_event_name: "PostInvocation",
        conversation_id: "conv-tools",
        continuationActive: true,
      },
      postSub.next,
      15_000,
    );
    assert.equal(postInvContinue.changed, false);

    const postInvIdle = processHookEvent(
      {
        hook_event_name: "PostInvocation",
        conversation_id: "conv-tools",
        fullyIdle: true,
      },
      postSub.next,
      16_000,
    );
    assert.equal(postInvIdle.changed, true);
    assert.equal(postInvIdle.next.conversations["conv-tools"]?.baseStatus, "done");

    // 5. Richer Stop reasons: MAX_INVOCATIONS, MAX_TOKEN_BUDGET_EXCEEDED, continuationActive
    const stopCont = processHookEvent(
      {
        event: "Stop",
        conversationId: "conv-tools",
        terminationReason: "NO_TOOL_CALL",
        continuationActive: true,
        fullyIdle: false,
      },
      postSub.next,
      17_000,
    );
    assert.equal(stopCont.next.conversations["conv-tools"]?.baseStatus, "working");

    const stopMaxInv = processHookEvent(
      {
        event: "Stop",
        conversationId: "conv-tools",
        terminationReason: "MAX_INVOCATIONS",
      },
      postSub.next,
      18_000,
    );
    assert.equal(stopMaxInv.next.conversations["conv-tools"]?.baseStatus, "canceled");

    const stopBudget = processHookEvent(
      {
        event: "Stop",
        conversationId: "conv-tools",
        terminationReason: "MAX_TOKEN_BUDGET_EXCEEDED",
      },
      postSub.next,
      19_000,
    );
    assert.equal(stopBudget.next.conversations["conv-tools"]?.baseStatus, "error");
    assert.equal(stopBudget.next.conversations["conv-tools"]?.pulse?.trigger, "contextHigh");

    // 6. Verify hooks.json registers all 6 native hooks with exact matcher and timeout: 5
    const hooksJson = JSON.parse(
      readFileSync(path.join(projectRoot, "hooks.json"), "utf8"),
    ) as Record<
      string,
      Record<
        string,
        Array<{
          type?: string;
          command?: string;
          matcher?: string;
          timeout?: number;
          hooks?: Array<{ type: string; command: string; timeout: number }>;
        }>
      >
    >;
    const lifecycle = hooksJson["agy-theme-studio-lifecycle"];
    assert.ok(lifecycle);
    for (const flatHook of ["SessionStart", "PreInvocation", "PostInvocation", "Stop"]) {
      assert.ok(Array.isArray(lifecycle[flatHook]), `Missing hook ${flatHook}`);
      assert.equal(lifecycle[flatHook]![0]?.timeout, 5);
    }
    for (const toolHook of ["PreToolUse", "PostToolUse"]) {
      assert.ok(Array.isArray(lifecycle[toolHook]), `Missing hook ${toolHook}`);
      assert.equal(lifecycle[toolHook]![0]?.hooks?.[0]?.timeout, 5);
    }
    assert.ok(lifecycle.PreToolUse![0]?.matcher?.includes("exit_plan_mode"));
    assert.ok(lifecycle.PostToolUse![0]?.matcher?.includes("call_mcp_tool"));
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
