import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { parseAnnotationPbtxt } from "../src/server/pbtxt.ts";
import { ContextResolver } from "../src/server/context.ts";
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
      const active = await resolver.discoverActiveConversation(emptyRuntime());

      assert.ok(active);
      assert.equal(active.conversationId, "child-conv");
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
      const active = await resolver.discoverActiveConversation(emptyRuntime());

      assert.ok(active);
      assert.equal(active.conversationId, "leaf-conv");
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
      const active = await resolver.discoverActiveConversation(emptyRuntime());

      assert.ok(active);
      assert.equal(active.conversationId, "orphan-child");
      assert.equal(active.sessionRootId, "fallback-parent");
      assert.equal(active.workspacePath, null);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
