import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { parseAnnotationPbtxt } from "../src/server/pbtxt.ts";
import {
  ContextResolver,
  parseWorkspaceUri,
  parseWorkspaceUrisField,
} from "../src/server/context.ts";
import { normalizeWorkspacePath } from "../src/shared/paths.ts";
import type { RuntimeStore } from "../src/shared/types.ts";

function makeTempDir(prefix: string): string {
  return mkdtempSync(path.join(os.tmpdir(), prefix));
}

function emptyRuntime(): RuntimeStore {
  return {
    schemaVersion: 1,
    updatedAt: 0,
    conversations: {},
  };
}

describe("parseAnnotationPbtxt", () => {
  it("parses nested protobuf last_user_view_time { seconds nanos } and title", () => {
    const content = [
      "# Generated annotation",
      'title: "AGY Theme Studio Design"',
      "last_user_view_time {",
      "  seconds: 1766620000",
      "  nanos: 500000000",
      "}",
    ].join("\n");

    const parsed = parseAnnotationPbtxt(content);
    assert.equal(parsed.title, "AGY Theme Studio Design");
    assert.equal(parsed.lastUserViewMs, 1766620000500);
  });

  it("parses angle-bracket message blocks and camelCase field names", () => {
    const content = [
      'title = "Angle Bracket Chat"',
      "lastUserViewTime < seconds: 1766620001 nanos: 250000000 >",
    ].join("\n");

    const parsed = parseAnnotationPbtxt(content);
    assert.equal(parsed.title, "Angle Bracket Chat");
    assert.equal(parsed.lastUserViewMs, 1766620001250);
  });

  it("parses scalar epoch milliseconds, epoch seconds, and ISO-8601 timestamps", () => {
    assert.equal(
      parseAnnotationPbtxt("last_user_view_time: 1766620000000").lastUserViewMs,
      1766620000000,
    );
    assert.equal(
      parseAnnotationPbtxt("last_user_view_time: 1766620000").lastUserViewMs,
      1766620000000,
    );
    assert.equal(
      parseAnnotationPbtxt('last_user_view_time: "2026-12-25T00:00:00.500Z"')
        .lastUserViewMs,
      Date.parse("2026-12-25T00:00:00.500Z"),
    );
  });

  it("decodes escaped quotes, backslashes, Cyrillic UTF-8, unicode and octal byte escapes", () => {
    const content = [
      'title: "Привет \\"мир\\" \\\\ \\u0422\\u0435\\u0441\\u0442 \\320\\224\\320\\260"',
      "last_user_view_time { seconds: 1766620000 }",
    ].join("\n");

    const parsed = parseAnnotationPbtxt(content);
    assert.equal(parsed.title, 'Привет "мир" \\ Тест Да');
    assert.equal(parsed.lastUserViewMs, 1766620000000);
  });

  it("ignores nested title fields and comments when finding top-level title", () => {
    const content = [
      '# title: "commented out"',
      "metadata {",
      '  title: "nested title"',
      "}",
      'title: "Top Level Title"',
      "last_user_view_time { seconds: 1766620010 nanos: 0 }",
    ].join("\n");

    const parsed = parseAnnotationPbtxt(content);
    assert.equal(parsed.title, "Top Level Title");
    assert.equal(parsed.lastUserViewMs, 1766620010000);
  });

  it("never throws on malformed, unterminated, or empty inputs", () => {
    const malformedInputs = [
      "",
      "   \n# only comments",
      'title: "unterminated string with \\',
      "last_user_view_time { seconds: not_a_number",
      "last_user_view_time { seconds: -50 }",
      'last_user_view_time: "not-a-date"',
      "{{{{}}}}[[[[\0\x01\x02",
    ];

    for (const input of malformedInputs) {
      const result = parseAnnotationPbtxt(input);
      assert.equal(typeof result, "object");
      assert.ok(result.title === null || typeof result.title === "string");
      assert.ok(
        result.lastUserViewMs === null || typeof result.lastUserViewMs === "number",
      );
    }
  });
});

describe("ContextResolver", () => {
  it("returns null cleanly when annotations/ is absent", async () => {
    const root = makeTempDir("ts-ctx-missing-");
    try {
      const resolver = new ContextResolver({ antigravityRoot: root });
      const active = await resolver.discoverActiveConversation(emptyRuntime());
      assert.equal(active, null);
      const recent = await resolver.listRecentConversations(10);
      assert.deepEqual(recent, []);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("selects newest last_user_view_time and ignores unannotated subagent chats", async () => {
    const root = makeTempDir("ts-ctx-newest-");
    try {
      mkdirSync(path.join(root, "annotations"), { recursive: true });
      mkdirSync(path.join(root, "brain", "subagent-unannotated"), {
        recursive: true,
      });

      writeFileSync(
        path.join(root, "annotations", "conv-older.pbtxt"),
        'title: "Older Chat"\nlast_user_view_time { seconds: 1766620000 nanos: 0 }\n',
        "utf8",
      );
      writeFileSync(
        path.join(root, "annotations", "conv-newest.pbtxt"),
        'title: "Newest Chat"\nlast_user_view_time { seconds: 1766620500 nanos: 250000000 }\n',
        "utf8",
      );

      const runtime: RuntimeStore = {
        schemaVersion: 1,
        updatedAt: 1766620999000,
        lastActiveConversationId: "subagent-unannotated",
        conversations: {
          "subagent-unannotated": {
            conversationId: "subagent-unannotated",
            workspacePaths: ["D:\\other\\subagent"],
            baseStatus: "working",
            statusChangedAt: 1766620999000,
            lastEventAt: 1766620999000,
            pulse: null,
          },
          "conv-newest": {
            conversationId: "conv-newest",
            workspacePaths: ["D:\\Projects\\ThemeStudio"],
            baseStatus: "idle",
            statusChangedAt: 1766620400000,
            lastEventAt: 1766620400000,
            pulse: null,
          },
        },
      };

      const resolver = new ContextResolver({ antigravityRoot: root });
      const active = await resolver.discoverActiveConversation(runtime);

      assert.ok(active);
      assert.equal(active.conversationId, "conv-newest");
      assert.equal(active.title, "Newest Chat");
      assert.equal(active.lastUserViewMs, 1766620500250);
      assert.equal(active.sessionRootId, "conv-newest");
      assert.equal(
        active.workspacePath,
        normalizeWorkspacePath("D:\\Projects\\ThemeStudio"),
      );
      assert.equal(active.source, "annotations");

      const recent = await resolver.listRecentConversations(1);
      assert.equal(recent.length, 1);
      assert.equal(recent[0]?.conversationId, "conv-newest");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("falls back to transcript.jsonl workspace-marker inference walking up max 6 levels", async () => {
    const root = makeTempDir("ts-ctx-transcript-");
    const projectRoot = makeTempDir("ts-proj-root-");
    try {
      // Create marker at projectRoot and a deeply nested file 4 levels down.
      writeFileSync(path.join(projectRoot, "package.json"), '{"name":"demo"}', "utf8");
      const nestedDir = path.join(projectRoot, "a", "b", "c", "d");
      mkdirSync(nestedDir, { recursive: true });
      const nestedFile = path.join(nestedDir, "index.ts");
      writeFileSync(nestedFile, "export const x = 1;\n", "utf8");

      mkdirSync(path.join(root, "annotations"), { recursive: true });
      writeFileSync(
        path.join(root, "annotations", "conv-transcript.pbtxt"),
        'title: "Transcript Inference"\nlast_user_view_time { seconds: 1766621000 }\n',
        "utf8",
      );

      const logsDir = path.join(
        root,
        "brain",
        "conv-transcript",
        ".system_generated",
        "logs",
      );
      mkdirSync(logsDir, { recursive: true });
      writeFileSync(
        path.join(logsDir, "transcript.jsonl"),
        [
          "{corrupt line that should be skipped",
          JSON.stringify({
            type: "tool_call",
            args: { Path: nestedFile },
          }),
        ].join("\n"),
        "utf8",
      );

      const resolver = new ContextResolver({ antigravityRoot: root });
      const active = await resolver.discoverActiveConversation(emptyRuntime());

      assert.ok(active);
      assert.equal(active.conversationId, "conv-transcript");
      assert.equal(active.workspacePath, normalizeWorkspacePath(projectRoot));
    } finally {
      rmSync(root, { recursive: true, force: true });
      rmSync(projectRoot, { recursive: true, force: true });
    }
  });

  it("stops workspace-marker walk after 6 levels", async () => {
    const root = makeTempDir("ts-ctx-depth-");
    const projectRoot = makeTempDir("ts-proj-deep-");
    try {
      writeFileSync(path.join(projectRoot, "AGENTS.md"), "# agents", "utf8");
      // 8 levels deep from projectRoot so walking 6 levels up from parent dir won't reach AGENTS.md
      const deepDir = path.join(projectRoot, "1", "2", "3", "4", "5", "6", "7", "8");
      mkdirSync(deepDir, { recursive: true });
      const deepFile = path.join(deepDir, "leaf.ts");
      writeFileSync(deepFile, "export {};\n", "utf8");

      mkdirSync(path.join(root, "annotations"), { recursive: true });
      writeFileSync(
        path.join(root, "annotations", "conv-deep.pbtxt"),
        'title: "Too Deep"\nlast_user_view_time { seconds: 1766621500 }\n',
        "utf8",
      );
      const logsDir = path.join(
        root,
        "brain",
        "conv-deep",
        ".system_generated",
        "logs",
      );
      mkdirSync(logsDir, { recursive: true });
      writeFileSync(
        path.join(logsDir, "transcript.jsonl"),
        JSON.stringify({ args: { Path: deepFile } }) + "\n",
        "utf8",
      );

      const resolver = new ContextResolver({ antigravityRoot: root });
      const active = await resolver.discoverActiveConversation(emptyRuntime());

      assert.ok(active);
      assert.equal(active.workspacePath, null);
    } finally {
      rmSync(root, { recursive: true, force: true });
      rmSync(projectRoot, { recursive: true, force: true });
    }
  });

  it("resolves sessionRootId via subagent manifest fallback when node:sqlite is unavailable", async () => {
    const root = makeTempDir("ts-ctx-subagent-fallback-");
    try {
      mkdirSync(path.join(root, "annotations"), { recursive: true });
      writeFileSync(
        path.join(root, "annotations", "child-conv.pbtxt"),
        'title: "Child Chat"\nlast_user_view_time { seconds: 1766622000 }\n',
        "utf8",
      );

      // root-session -> mid-session -> child-conv
      const subDir1 = path.join(
        root,
        "brain",
        "mid-session",
        ".system_generated",
        "subagents",
      );
      mkdirSync(subDir1, { recursive: true });
      writeFileSync(
        path.join(subDir1, "child-conv.json"),
        JSON.stringify({ id: "child-conv" }),
        "utf8",
      );

      const subDir2 = path.join(
        root,
        "brain",
        "root-session",
        ".system_generated",
        "subagents",
      );
      mkdirSync(subDir2, { recursive: true });
      writeFileSync(
        path.join(subDir2, "mid-session.json"),
        JSON.stringify({ id: "mid-session" }),
        "utf8",
      );

      const resolver = new ContextResolver({
        antigravityRoot: root,
        loadSqlite: async () => null,
      });
      const resolvedRoot = await resolver.resolveSessionRootId("child-conv");
      assert.equal(resolvedRoot, "root-session");

      const active = await resolver.discoverActiveConversation(emptyRuntime());
      assert.ok(active);
      assert.equal(active.conversationId, "root-session");
      assert.equal(active.sessionRootId, "root-session");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("resolves sessionRootId via lazy read-only node:sqlite conversation_summaries.db when available", async () => {
    interface TestSqliteMod {
      DatabaseSync: new (location: string) => {
        exec(sql: string): void;
        close(): void;
      };
    }

    const sqliteSpecifier = "node:sqlite";
    let sqliteMod: TestSqliteMod | null = null;
    try {
      sqliteMod = (await import(sqliteSpecifier)) as TestSqliteMod;
    } catch {
      sqliteMod = null;
    }
    if (!sqliteMod || typeof sqliteMod.DatabaseSync !== "function") {
      return;
    }

    const root = makeTempDir("ts-ctx-sqlite-");
    try {
      mkdirSync(path.join(root, "annotations"), { recursive: true });
      writeFileSync(
        path.join(root, "annotations", "leaf-conv.pbtxt"),
        'title: "SQLite Child"\nlast_user_view_time { seconds: 1766623000 }\n',
        "utf8",
      );

      const dbPath = path.join(root, "conversation_summaries.db");
      const db = new sqliteMod.DatabaseSync(dbPath);
      db.exec(`
        CREATE TABLE conversation_summaries (
          conversation_id TEXT PRIMARY KEY,
          parent_conversation_id TEXT
        );
        INSERT INTO conversation_summaries (conversation_id, parent_conversation_id)
        VALUES
          ('top-root', NULL),
          ('branch-conv', 'top-root'),
          ('leaf-conv', 'branch-conv');
      `);
      db.close();

      const resolver = new ContextResolver({ antigravityRoot: root });
      assert.equal(await resolver.resolveSessionRootId("leaf-conv"), "top-root");

      const active = await resolver.discoverActiveConversation(emptyRuntime());
      assert.ok(active);
      assert.equal(active.conversationId, "top-root");
      assert.equal(active.sessionRootId, "top-root");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("falls back gracefully when conversation_summaries.db is corrupt and transcript.jsonl is absent", async () => {
    const root = makeTempDir("ts-ctx-corrupt-db-");
    try {
      mkdirSync(path.join(root, "annotations"), { recursive: true });
      writeFileSync(
        path.join(root, "annotations", "orphan-child.pbtxt"),
        'title: "Corrupt DB Fallback"\nlast_user_view_time { seconds: 1766624000 }\n',
        "utf8",
      );
      writeFileSync(
        path.join(root, "conversation_summaries.db"),
        "not a real sqlite database",
        "utf8",
      );
      const subDir = path.join(
        root,
        "brain",
        "fallback-parent",
        ".system_generated",
        "subagents",
      );
      mkdirSync(subDir, { recursive: true });
      writeFileSync(
        path.join(subDir, "orphan-child.json"),
        "{}",
        "utf8",
      );

      const resolver = new ContextResolver({ antigravityRoot: root });
      assert.equal(
        await resolver.resolveSessionRootId("orphan-child"),
        "fallback-parent",
      );

      const active = await resolver.discoverActiveConversation(emptyRuntime());
      assert.ok(active);
      assert.equal(active.conversationId, "fallback-parent");
      assert.equal(active.sessionRootId, "fallback-parent");
      assert.equal(active.workspacePath, null);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("parses file:/// workspace URIs with percent-encoded Windows drive letters cleanly", () => {
    assert.equal(
      parseWorkspaceUri("file:///d%3A/projects/workspace"),
      "d:/projects/workspace",
    );
    assert.equal(
      parseWorkspaceUri("file:///C:/Work/dev/app/"),
      "c:/work/dev/app",
    );
    assert.equal(
      parseWorkspaceUri("file:///workspace/demo-repo"),
      "/workspace/demo-repo",
    );
    assert.equal(
      parseWorkspaceUrisField('["file:///d%3A/projects/workspace"]'),
      "d:/projects/workspace",
    );
  });

  it("breaks annotation timestamp ties (within 2000ms) by activity/running status instead of alphabetical ID and excludes subagents", async () => {
    interface TestSqliteMod {
      DatabaseSync: new (location: string) => {
        exec(sql: string): void;
        close(): void;
      };
    }

    const sqliteSpecifier = "node:sqlite";
    let sqliteMod: TestSqliteMod | null = null;
    try {
      sqliteMod = (await import(sqliteSpecifier)) as TestSqliteMod;
    } catch {
      sqliteMod = null;
    }
    if (!sqliteMod || typeof sqliteMod.DatabaseSync !== "function") {
      return;
    }

    const root = makeTempDir("ts-ctx-tiebreak-");
    try {
      mkdirSync(path.join(root, "annotations"), { recursive: true });

      // Regression: bb... and be... share last_user_view_time.seconds = 1798240371;
      // previously bb... < be... alphabetically locked onto the idle conversation!
      writeFileSync(
        path.join(root, "annotations", "bb111111-idle.pbtxt"),
        'title: "Idle Conversation"\nlast_user_view_time {\n  seconds: 1798240371\n  nanos: 100000000\n}\n',
        "utf8",
      );
      writeFileSync(
        path.join(root, "annotations", "be222222-active.pbtxt"),
        'title: "Active Running Conversation"\nlast_user_view_time {\n  seconds: 1798240371\n  nanos: 100000000\n}\n',
        "utf8",
      );
      // Subagent with even NEWER last_user_view_time must NEVER be selected as active top-level!
      writeFileSync(
        path.join(root, "annotations", "aa000000-subagent.pbtxt"),
        'title: "Subagent Worker"\nlast_user_view_time {\n  seconds: 1798240999\n  nanos: 900000000\n}\n',
        "utf8",
      );

      const dbPath = path.join(root, "conversation_summaries.db");
      const db = new sqliteMod.DatabaseSync(dbPath);
      db.exec(`
        CREATE TABLE conversation_summaries (
          conversation_id TEXT PRIMARY KEY,
          title TEXT,
          status TEXT,
          parent_conversation_id TEXT,
          nesting_depth INTEGER,
          agent_name TEXT,
          workspace_uris TEXT,
          last_user_input_time INTEGER,
          last_modified_time INTEGER
        );
        CREATE TABLE conversation_parents (
          conversation_id TEXT PRIMARY KEY,
          parent_conversation_id TEXT
        );
        INSERT INTO conversation_summaries VALUES
          ('bb111111-idle', 'Idle Conversation', 'CASCADE_RUN_STATUS_IDLE', '', 0, 'main', '["file:///d%3A/projects/idle-app"]', 1798240000, 1798240100),
          ('be222222-active', 'Active Running Conversation', 'CASCADE_RUN_STATUS_RUNNING', '', 0, 'main', '["file:///d%3A/projects/active-app"]', 1798240370, 1798240372),
          ('aa000000-subagent', 'Subagent Worker', 'CASCADE_RUN_STATUS_RUNNING', 'be222222-active', 1, 'helper', '["file:///d%3A/projects/active-app"]', 1798240999, 1798240999);
        INSERT INTO conversation_parents VALUES
          ('aa000000-subagent', 'be222222-active');
      `);
      db.close();

      const resolver = new ContextResolver({ antigravityRoot: root });
      const active = await resolver.discoverActiveConversation(emptyRuntime());

      assert.ok(active);
      assert.equal(active.conversationId, "be222222-active");
      assert.equal(active.sessionRootId, "be222222-active");
      assert.equal(active.workspacePath, "d:/projects/active-app");
      assert.equal(active.status, "CASCADE_RUN_STATUS_RUNNING");
      assert.equal(active.isRunning, true);
      assert.equal(active.childCount, 1);

      // listRecentConversations excludes subagents and enriches summaries from SQLite
      const recent = await resolver.listRecentConversations(10, emptyRuntime());
      assert.equal(recent.length, 2);
      assert.equal(
        recent.some((c) => c.conversationId === "aa000000-subagent"),
        false,
      );
      const activeSummary = recent.find(
        (c) => c.conversationId === "be222222-active",
      );
      assert.equal(activeSummary?.workspacePath, "d:/projects/active-app");
      assert.equal(activeSummary?.childCount, 1);
      assert.equal(activeSummary?.isRunning, true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("prefers fresh non-subagent runtime.lastActiveConversationId when lastEventAt exceeds top annotation timestamp", async () => {
    const root = makeTempDir("ts-ctx-fresh-rt-");
    try {
      mkdirSync(path.join(root, "annotations"), { recursive: true });
      writeFileSync(
        path.join(root, "annotations", "conv-idle.pbtxt"),
        'title: "Idle Chat"\nlast_user_view_time { seconds: 1798240371 nanos: 0 }\n',
        "utf8",
      );
      writeFileSync(
        path.join(root, "annotations", "conv-active.pbtxt"),
        'title: "Active Chat"\nlast_user_view_time { seconds: 1798240360 nanos: 0 }\n',
        "utf8",
      );

      const runtime: RuntimeStore = {
        schemaVersion: 1,
        updatedAt: 1798240380000,
        lastActiveConversationId: "conv-active",
        conversations: {
          "conv-idle": {
            conversationId: "conv-idle",
            workspacePaths: [],
            baseStatus: "idle",
            statusChangedAt: 1798240300000,
            lastEventAt: 1798240300000,
            pulse: null,
          },
          "conv-active": {
            conversationId: "conv-active",
            workspacePaths: ["d:/projects/live"],
            modelName: "model-alpha",
            baseStatus: "working",
            statusChangedAt: 1798240380000,
            lastEventAt: 1798240380000,
            lastMessagePulseAt: 1798240380000,
            pulse: null,
          },
        },
      };

      const resolver = new ContextResolver({ antigravityRoot: root });
      const active = await resolver.discoverActiveConversation(runtime);
      assert.ok(active);
      assert.equal(active.conversationId, "conv-active");
      assert.equal(active.modelName, "model-alpha");
      assert.equal(active.isRunning, true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
