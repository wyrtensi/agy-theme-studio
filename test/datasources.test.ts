import assert from "node:assert/strict";
import http from "node:http";
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  ExternalDataManager,
  MAX_DATA_SOURCE_BYTES,
  MAX_REGEX_INPUT_CHARS,
  computeWidgetsFingerprint,
  extractMetricsFromPayload,
  validateHttpDataSourceUrl,
} from "../src/server/datasources.ts";
import { PluginStore } from "../src/server/store.ts";
import type {
  DataExtractionRule,
  ExternalDataSourceConfig,
  WidgetConfig,
} from "../src/shared/types.ts";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("extractMetricsFromPayload", () => {
  it("supports jsonPath with dot and bracket indexing, scale, round, regex, and fallback", () => {
    const payload = {
      system: {
        nodes: [
          {
            cpu: 0.73456,
            mem: "64.2",
            banner: "status: ok latency=42.8ms",
            "custom-key": "online",
          },
        ],
      },
    };

    const rules: DataExtractionRule[] = [
      {
        key: "cpuPct",
        mode: "jsonPath",
        path: "system.nodes[0].cpu",
        scale: 100,
        round: 1,
      },
      {
        key: "memPct",
        mode: "jsonPath",
        path: "$.system.nodes[0].mem",
        round: 0,
      },
      {
        key: "latencyMs",
        mode: "jsonPath",
        path: "system.nodes[0].banner",
        regex: "latency=([0-9.]+)ms",
        round: 1,
      },
      {
        key: "state",
        mode: "jsonPath",
        path: 'system.nodes[0]["custom-key"]',
      },
      {
        key: "missingWithFallback",
        mode: "jsonPath",
        path: "system.nodes[9].cpu",
        fallback: -1,
      },
      {
        key: "invalidRegexFallback",
        mode: "jsonPath",
        path: "system.nodes[0].banner",
        regex: "([unclosed",
        fallback: "n/a",
      },
    ];

    const out = extractMetricsFromPayload(payload, rules);
    assert.deepEqual(out, {
      cpuPct: 73.5,
      memPct: 64,
      latencyMs: 42.8,
      state: "online",
      missingWithFallback: -1,
      invalidRegexFallback: "n/a",
    });
  });

  it("supports arrayMatch on both root arrays and nested path arrays", () => {
    const rootArr = [
      { name: "alpha", usage: 22.4 },
      { name: "beta", usage: 88.9 },
    ];
    const nested = {
      services: [
        { id: "db", stats: { qps: 1420 } },
        { id: "cache", stats: { qps: 9850 } },
      ],
    };

    const outRoot = extractMetricsFromPayload(rootArr, [
      {
        key: "betaUsage",
        mode: "arrayMatch",
        matchField: "name",
        matchValue: "beta",
        valueField: "usage",
        round: 0,
      },
    ]);
    assert.deepEqual(outRoot, { betaUsage: 89 });

    const outNested = extractMetricsFromPayload(nested, [
      {
        key: "cacheQps",
        mode: "arrayMatch",
        path: "services",
        matchField: "id",
        matchValue: "cache",
        valueField: "stats.qps",
      },
    ]);
    assert.deepEqual(outNested, { cacheQps: 9850 });
  });

  it("supports streamLatest choosing newest timestamp across streams and extracting stream field or regex from values[0][1]", () => {
    const payload = {
      status: "success",
      data: {
        result: [
          {
            stream: {
              service: "worker-a",
              remaining_pct: "61",
              observed_timestamp: "1766650000000000001",
            },
            values: [["1766650000000000001", "level=info remaining=61% reset_min=190"]],
          },
          {
            stream: {
              service: "worker-a",
              remaining_pct: "74",
              observed_timestamp: "1766650000000000099",
            },
            values: [["1766650000000000099", "level=info remaining=74% reset_min=287"]],
          },
          {
            stream: {
              service: "worker-b",
              remaining_pct: "12",
              observed_timestamp: "1766650000000000500",
            },
            values: [["1766650000000000500", "level=warn remaining=12% reset_min=15"]],
          },
        ],
      },
    };

    const rules: DataExtractionRule[] = [
      {
        key: "workerARemaining",
        mode: "streamLatest",
        matchField: "service",
        matchValue: "worker-a",
        valueField: "remaining_pct",
      },
      {
        key: "workerAResetMin",
        mode: "streamLatest",
        matchField: "service",
        matchValue: "worker-a",
        regex: "reset_min=(\\d+)",
      },
      {
        key: "workerBRemaining",
        mode: "streamLatest",
        path: "data.result",
        matchField: "service",
        matchValue: "worker-b",
        valueField: "remaining_pct",
      },
    ];

    const out = extractMetricsFromPayload(payload, rules);
    assert.deepEqual(out, {
      workerARemaining: 74,
      workerAResetMin: 287,
      workerBRemaining: 12,
    });
  });

  it("blocks prototype-pollution keys (__proto__, constructor, prototype) across all modes", () => {
    const payload = JSON.parse(
      '{"__proto__":{"polluted":1},"safe":{"val":42},"items":[{"name":"ok","val":7}]}',
    ) as unknown;

    const rules: DataExtractionRule[] = [
      { key: "p1", mode: "jsonPath", path: "__proto__.polluted", fallback: "blocked" },
      { key: "p2", mode: "jsonPath", path: "safe.constructor.name", fallback: "blocked" },
      { key: "p3", mode: "jsonPath", path: "safe.prototype", fallback: "blocked" },
      { key: "p4", mode: "jsonPath", path: '["__proto__"].polluted', fallback: "blocked" },
      {
        key: "p5",
        mode: "arrayMatch",
        path: "items",
        matchField: "name",
        matchValue: "ok",
        valueField: "constructor",
        fallback: "blocked",
      },
      {
        key: "__proto__",
        mode: "jsonPath",
        path: "safe.val",
      },
      {
        key: "constructor",
        mode: "jsonPath",
        path: "safe.val",
      },
      {
        key: "okVal",
        mode: "jsonPath",
        path: "safe.val",
      },
    ];

    const out = extractMetricsFromPayload(payload, rules);
    assert.equal(out.p1, "blocked");
    assert.equal(out.p2, "blocked");
    assert.equal(out.p3, "blocked");
    assert.equal(out.p4, "blocked");
    assert.equal(out.p5, "blocked");
    assert.equal(out.okVal, 42);
    assert.equal(Object.prototype.hasOwnProperty.call(out, "__proto__"), false);
    assert.equal(Object.prototype.hasOwnProperty.call(out, "constructor"), false);
  });

  it("rejects ReDoS regexes and caps regex input length before matching", () => {
    const hugeValue = "x".repeat(MAX_REGEX_INPUT_CHARS + 200) + "target=99";
    const out = extractMetricsFromPayload(
      { blob: hugeValue, tricky: "aaaaaaaaaaaaaaaaaaaaaaaaaaaa!" },
      [
        {
          key: "afterCap",
          mode: "jsonPath",
          path: "blob",
          regex: "target=(\\d+)",
          fallback: "truncated",
        },
        {
          key: "redosBlocked",
          mode: "jsonPath",
          path: "tricky",
          regex: "(a+)+$",
          fallback: "rejected",
        },
      ],
    );
    assert.equal(out.afterCap, "truncated");
    assert.equal(out.redosBlocked, "rejected");
  });
});

describe("ExternalDataManager security & polling", () => {
  it("enforces loopback SSRF guard by default, rejects non-http schemes, and allows remote only with allowRemote: true", async () => {
    assert.equal(validateHttpDataSourceUrl("http://127.0.0.1:9000/metrics.json").ok, true);
    assert.equal(validateHttpDataSourceUrl("http://localhost:8080/api/streams").ok, true);
    assert.equal(validateHttpDataSourceUrl("http://[::1]:8080/status").ok, true);

    assert.equal(validateHttpDataSourceUrl("https://api.example.com/metrics.json").ok, false);
    assert.equal(validateHttpDataSourceUrl("http://169.254.169.254/latest/meta-data").ok, false);
    assert.equal(validateHttpDataSourceUrl("http://localhost.evil.test/x").ok, false);
    assert.equal(validateHttpDataSourceUrl("file:///etc/passwd", true).ok, false);
    assert.equal(validateHttpDataSourceUrl("ftp://127.0.0.1/metrics.json", true).ok, false);

    assert.equal(validateHttpDataSourceUrl("https://api.example.com/metrics.json", true).ok, true);

    const dataDir = makeTempDir("ts-ds-ssrf-");
    const store = new PluginStore(dataDir);
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes("redirect-out")) {
        return new Response(null, {
          status: 302,
          headers: { location: "https://remote.example.com/secret.json" },
        });
      }
      return new Response(JSON.stringify({ ok: 99 }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    const mgr = new ExternalDataManager({ store, fetchImpl: mockFetch });

    // Blocked remote without allowRemote
    const blocked = await mgr.testSource({
      id: "remote-blocked",
      name: "Remote Blocked",
      enabled: true,
      kind: "httpJson",
      url: "https://api.example.com/metrics.json",
      pollIntervalMs: 60_000,
      timeoutMs: 3000,
      extract: [{ key: "v", mode: "jsonPath", path: "ok" }],
    });
    assert.equal(blocked.ok, false);
    assert.match(blocked.error ?? "", /allowRemote/i);

    // Blocked redirect from loopback -> remote without allowRemote
    const redirectBlocked = await mgr.testSource({
      id: "redirect-blocked",
      name: "Redirect Blocked",
      enabled: true,
      kind: "httpJson",
      url: "http://127.0.0.1:9000/redirect-out",
      pollIntervalMs: 60_000,
      timeoutMs: 3000,
      extract: [{ key: "v", mode: "jsonPath", path: "ok" }],
    });
    assert.equal(redirectBlocked.ok, false);
    assert.match(redirectBlocked.error ?? "", /allowRemote/i);

    // Allowed remote when allowRemote: true
    const allowed = await mgr.testSource({
      id: "remote-ok",
      name: "Remote OK",
      enabled: true,
      kind: "httpJson",
      url: "https://api.example.com/metrics.json",
      allowRemote: true,
      pollIntervalMs: 60_000,
      timeoutMs: 3000,
      extract: [{ key: "v", mode: "jsonPath", path: "ok" }],
    });
    assert.equal(allowed.ok, true);
    assert.deepEqual(allowed.values, { v: 99 });

    mgr.stop();
  });

  it("caps HTTP responses and jsonFile reads at 2 MiB and handles missing/corrupt files cleanly", async () => {
    const dataDir = makeTempDir("ts-ds-caps-");
    const store = new PluginStore(dataDir);

    const hugeFile = path.join(dataDir, "huge.json");
    writeFileSync(hugeFile, Buffer.alloc(MAX_DATA_SOURCE_BYTES + 64, 0x20));
    const corruptFile = path.join(dataDir, "corrupt.json");
    writeFileSync(corruptFile, "{ not valid json", "utf8");
    const validFile = path.join(dataDir, "valid.json");
    writeFileSync(validFile, JSON.stringify({ metrics: { score: 88 } }), "utf8");

    const hugeStreamFetch: typeof fetch = async () => {
      const chunk = new Uint8Array(512 * 1024);
      let count = 0;
      const stream = new ReadableStream<Uint8Array>({
        pull(controller) {
          count += 1;
          if (count <= 5) {
            controller.enqueue(chunk);
          } else {
            controller.close();
          }
        },
      });
      return new Response(stream, { status: 200 });
    };

    const mgr = new ExternalDataManager({ store, fetchImpl: hugeStreamFetch });

    const hugeHttpRes = await mgr.testSource({
      id: "huge-http",
      name: "Huge HTTP",
      enabled: true,
      kind: "httpJson",
      url: "http://127.0.0.1:9000/huge.json",
      pollIntervalMs: 60_000,
      timeoutMs: 3000,
      extract: [],
    });
    assert.equal(hugeHttpRes.ok, false);
    assert.match(hugeHttpRes.error ?? "", /2 MiB/i);

    const hugeFileRes = await mgr.testSource({
      id: "huge-file",
      name: "Huge File",
      enabled: true,
      kind: "jsonFile",
      filePath: hugeFile,
      pollIntervalMs: 60_000,
      timeoutMs: 3000,
      extract: [],
    });
    assert.equal(hugeFileRes.ok, false);
    assert.match(hugeFileRes.error ?? "", /2 MiB/i);

    const corruptRes = await mgr.testSource({
      id: "corrupt-file",
      name: "Corrupt File",
      enabled: true,
      kind: "jsonFile",
      filePath: corruptFile,
      pollIntervalMs: 60_000,
      timeoutMs: 3000,
      extract: [],
    });
    assert.equal(corruptRes.ok, false);
    assert.match(corruptRes.error ?? "", /Invalid JSON/i);

    const missingRes = await mgr.testSource({
      id: "missing-file",
      name: "Missing File",
      enabled: true,
      kind: "jsonFile",
      filePath: path.join(dataDir, "does-not-exist.json"),
      pollIntervalMs: 60_000,
      timeoutMs: 3000,
      extract: [],
    });
    assert.equal(missingRes.ok, false);
    assert.match(missingRes.error ?? "", /not found/i);

    const validRes = await mgr.testSource({
      id: "valid-file",
      name: "Valid File",
      enabled: true,
      kind: "jsonFile",
      filePath: validFile,
      pollIntervalMs: 60_000,
      timeoutMs: 3000,
      extract: [{ key: "score", mode: "jsonPath", path: "metrics.score" }],
    });
    assert.equal(validRes.ok, true);
    assert.deepEqual(validRes.values, { score: 88 });

    mgr.stop();
  });

  it("polls real loopback HTTP server, redacts headers, keeps rolling 12-point history, and deduplicates onChange via fingerprint", async () => {
    let currentLoad = 84.0001;
    const server = http.createServer((_req, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ load: currentLoad }));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address();
    assert.ok(addr && typeof addr === "object");
    const url = `http://127.0.0.1:${addr.port}/metrics.json`;

    try {
      const dataDir = makeTempDir("ts-ds-live-");
      const store = new PluginStore(dataDir);

      const src: ExternalDataSourceConfig = {
        id: "local-metrics",
        name: "Local Metrics",
        enabled: true,
        kind: "httpJson",
        url,
        headers: { Authorization: "Bearer super-secret-token" },
        pollIntervalMs: 60_000,
        timeoutMs: 3000,
        extract: [{ key: "load", mode: "jsonPath", path: "load", round: 0 }],
      };
      store.upsertDataSource(src);

      const widget: WidgetConfig = {
        id: "hud-1",
        name: "System Load",
        enabled: true,
        style: "glassPill",
        placement: "topRight",
        surfaces: "chatColumn",
        opacity: 0.92,
        scale: 1,
        metrics: [
          {
            id: "m1",
            label: "Load",
            sourceId: "local-metrics",
            valueKey: "load",
            unit: "%",
          },
        ],
      };
      store.upsertWidget(widget);

      const changes: string[] = [];
      const mgr = new ExternalDataManager({
        store,
        onChange: (fp) => changes.push(fp),
      });

      // Redaction check
      const redacted = mgr.getStoreRedacted();
      assert.equal(redacted.dataSources[0].headers?.Authorization, "[REDACTED]");

      // First poll: pending -> ok (84%) => fires onChange once
      await mgr.refreshSource("local-metrics");
      assert.equal(changes.length, 1);

      // Tiny jitter that still rounds to 84% => fingerprint unchanged, NO extra onChange
      currentLoad = 84.0002;
      await mgr.refreshSource("local-metrics");
      assert.equal(changes.length, 1);

      // Visible change 84 -> 72 => fires onChange
      currentLoad = 72;
      await mgr.refreshSource("local-metrics");
      assert.equal(changes.length, 2);

      // Push rolling 12-point history check
      for (let i = 1; i <= 15; i += 1) {
        store.pushWidgetData("push-src", { rpm: i * 10 });
      }
      const snaps = mgr.getSnapshots();
      assert.equal(snaps["push-src"].history.rpm.length, 12);
      assert.deepEqual(snaps["push-src"].history.rpm.slice(0, 2), [40, 50]);
      assert.equal(snaps["push-src"].history.rpm[11], 150);

      mgr.stop();
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("blocks jsonFile access to widgets.json/corrupt backups, strips headers on cross-origin redirects, and guards snapshots prototype lookups", async () => {
    const dataDir = makeTempDir("ts-ds-sec-");
    const store = new PluginStore(dataDir);

    // Seed widgets.json with a secret header and a simulated .corrupt backup
    store.upsertDataSource({
      id: "secret-api",
      name: "Secret API",
      enabled: true,
      kind: "httpJson",
      url: "http://127.0.0.1:9000/metrics.json",
      headers: { Authorization: "Bearer top-secret-xyz" },
      pollIntervalMs: 60_000,
      timeoutMs: 3000,
      extract: [],
    });
    const corruptBackup = path.join(dataDir, "widgets.json.corrupt.1234");
    writeFileSync(corruptBackup, JSON.stringify({ leak: "top-secret-xyz" }), "utf8");

    // Track headers sent across cross-port loopback redirect
    const seenHeaders: Array<{ url: string; auth: string | null }> = [];
    const redirectFetch: typeof fetch = async (input, init) => {
      const urlStr = String(input);
      const hdrs = new Headers(init?.headers);
      seenHeaders.push({ url: urlStr, auth: hdrs.get("authorization") });
      if (urlStr.includes(":9000/start")) {
        return new Response(null, {
          status: 302,
          headers: { location: "http://127.0.0.1:9001/target" },
        });
      }
      return new Response(JSON.stringify({ ok: 7 }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    const mgr = new ExternalDataManager({ store, fetchImpl: redirectFetch });

    // 1. Block reading widgets.json via jsonFile
    const readWidgetsRes = await mgr.testSource({
      id: "steal-widgets",
      name: "Steal Widgets",
      enabled: true,
      kind: "jsonFile",
      filePath: store.widgetsPath,
      pollIntervalMs: 60_000,
      timeoutMs: 3000,
      extract: [{ key: "leak", mode: "jsonPath", path: "dataSources[0].headers.Authorization" }],
    });
    assert.equal(readWidgetsRes.ok, false);
    assert.match(readWidgetsRes.error ?? "", /Access denied/i);

    // 2. Block reading *.corrupt.* backups in dataDir
    const readCorruptRes = await mgr.testSource({
      id: "steal-corrupt",
      name: "Steal Corrupt",
      enabled: true,
      kind: "jsonFile",
      filePath: corruptBackup,
      pollIntervalMs: 60_000,
      timeoutMs: 3000,
      extract: [{ key: "leak", mode: "jsonPath", path: "leak" }],
    });
    assert.equal(readCorruptRes.ok, false);
    assert.match(readCorruptRes.error ?? "", /Access denied/i);

    // 3. Cross-port redirect must strip Authorization header on hop 2
    const redirectRes = await mgr.testSource({
      id: "redirect-hdr-check",
      name: "Redirect Header Check",
      enabled: true,
      kind: "httpJson",
      url: "http://127.0.0.1:9000/start",
      headers: { Authorization: "Bearer hop-secret" },
      pollIntervalMs: 60_000,
      timeoutMs: 3000,
      extract: [{ key: "ok", mode: "jsonPath", path: "ok" }],
    });
    assert.equal(redirectRes.ok, true);
    assert.equal(seenHeaders.length, 2);
    assert.equal(seenHeaders[0].auth, "Bearer hop-secret");
    assert.equal(seenHeaders[1].auth, null);

    // 4. Prototype-key sourceId in computeWidgetsFingerprint must not throw
    const fp = computeWidgetsFingerprint(
      {
        schemaVersion: 1,
        enabled: true,
        dataSources: [],
        widgets: [
          {
            id: "w-proto",
            name: "Proto Check",
            enabled: true,
            style: "metricCard",
            placement: "topRight",
            surfaces: "chatColumn",
            opacity: 0.9,
            scale: 1,
            metrics: [
              {
                id: "m1",
                label: "Val",
                sourceId: "constructor",
                valueKey: "v",
                showSparkline: true,
              },
            ],
          },
        ],
        pushedData: {},
      },
      {},
    );
    assert.equal(fp.length, 64);

    mgr.stop();
  });
});

describe("Public repository privacy invariant", () => {
  it("contains zero private host/service/user/preset strings across src/ and test/", () => {
    const projectRoot = fileURLToPath(new URL("..", import.meta.url));
    const scanRoots = [
      path.join(projectRoot, "src"),
      path.join(projectRoot, "test"),
    ];

    // Base64-encoded tokens so the test itself never embeds private literals.
    const forbiddenEncoded = [
      "d3ktaHVi",
      "V3kgSHVi",
      "d3lfaHVi",
      "YWd5LW1ldHJpY3M=",
      "MzMxMDA=",
      "MzQzMTg=",
      "MzMwMDA=",
      "cHVzaF9xdW90YQ==",
      "YW50aWdyYXZpdHktcXVvdGE=",
      "Z2VtaW5pLTVo",
      "Z2VtaW5pLXdlZWtseQ==",
      "d3lydGVuc2k=",
      "RDpcaHVi",
      "RDpcXGh1Yg==",
      "ZDovaHVi",
      "QzpcVXNlcnM=",
      "QzpcXFVzZXJz",
      "YzovdXNlcnM=",
      "QGdtYWlsLmNvbQ==",
    ];
    const forbiddenTokens = forbiddenEncoded.map((b64) =>
      Buffer.from(b64, "base64").toString("utf8").toLowerCase(),
    );

    const files: string[] = [];
    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir)) {
        const full = path.join(dir, entry);
        const st = statSync(full);
        if (st.isDirectory()) {
          walk(full);
        } else if (st.isFile()) {
          files.push(full);
        }
      }
    };
    for (const root of scanRoots) {
      walk(root);
    }

    assert.ok(files.length > 0, "Expected source and test files under src/ and test/");
    for (const file of files) {
      const content = readFileSync(file, "utf8").toLowerCase();
      for (const token of forbiddenTokens) {
        assert.equal(
          content.includes(token),
          false,
          `Privacy violation in ${path.relative(projectRoot, file)}`,
        );
      }
    }
  });
});
