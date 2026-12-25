import { createHash } from "node:crypto";
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import path from "node:path";

import { formatMetricValue, formatSubtitle } from "../engine/widgets.ts";
import {
  REDACTED_HEADER_VALUE,
  externalDataSourceConfigSchema,
  isSafeMetricKey,
  isValidBoundedRegex,
} from "../shared/schema.ts";
import type {
  DataExtractionRule,
  ExternalDataSourceConfig,
  WidgetRuntimeDatum,
  WidgetsStore,
} from "../shared/types.ts";
import { MAX_WIDGET_HISTORY_POINTS, PluginStore } from "./store.ts";

export const MAX_DATA_SOURCE_BYTES = 2 * 1024 * 1024; // 2 MiB
export const MAX_REGEX_LENGTH = 256;
export const MAX_REGEX_INPUT_CHARS = 4096;
const MAX_HTTP_REDIRECTS = 3;

const FORBIDDEN_KEYS: ReadonlySet<string> = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);

const LOOPBACK_HOSTS: ReadonlySet<string> = new Set([
  "127.0.0.1",
  "localhost",
  "::1",
  "[::1]",
]);

export interface DataSourceTestResult {
  ok: boolean;
  status: WidgetRuntimeDatum["status"];
  values: Record<string, string | number | null>;
  error?: string;
  durationMs: number;
  byteLength?: number;
}

export interface ExternalDataManagerOptions {
  store: PluginStore;
  onChange?: (fingerprint: string) => void;
  fetchImpl?: typeof fetch;
  now?: () => number;
}

function isSafePropKey(key: string): boolean {
  return typeof key === "string" && key.length > 0 && !FORBIDDEN_KEYS.has(key);
}

function getSafeProperty(obj: unknown, key: string | number): unknown {
  if (obj === null || obj === undefined || typeof obj !== "object") {
    return undefined;
  }
  if (Array.isArray(obj)) {
    if (typeof key === "number") {
      return Number.isInteger(key) && key >= 0 && key < obj.length
        ? obj[key]
        : undefined;
    }
    if (/^\d+$/.test(key)) {
      const idx = Number.parseInt(key, 10);
      return idx >= 0 && idx < obj.length ? obj[idx] : undefined;
    }
    return undefined;
  }
  const strKey = String(key);
  if (!isSafePropKey(strKey)) {
    return undefined;
  }
  if (!Object.prototype.hasOwnProperty.call(obj, strKey)) {
    return undefined;
  }
  return (obj as Record<string, unknown>)[strKey];
}

function parseSafePath(rawPath: string): Array<string | number> | null {
  let src = rawPath.trim();
  if (src === "" || src === "$") {
    return [];
  }
  if (src.startsWith("$.")) {
    src = src.slice(2);
  } else if (src.startsWith("$[")) {
    src = src.slice(1);
  }

  const segments: Array<string | number> = [];
  let i = 0;

  while (i < src.length) {
    if (src[i] === ".") {
      i += 1;
      if (i >= src.length) return null;
      continue;
    }

    if (src[i] === "[") {
      i += 1;
      if (i >= src.length) return null;
      const quote = src[i];
      if (quote === '"' || quote === "'") {
        i += 1;
        let key = "";
        while (i < src.length && src[i] !== quote) {
          if (src[i] === "\\" && i + 1 < src.length) {
            i += 1;
          }
          key += src[i];
          i += 1;
        }
        if (i >= src.length || src[i] !== quote) return null;
        i += 1;
        if (i >= src.length || src[i] !== "]") return null;
        i += 1;
        if (!isSafePropKey(key)) return null;
        segments.push(key);
      } else {
        const close = src.indexOf("]", i);
        if (close === -1) return null;
        const token = src.slice(i, close).trim();
        i = close + 1;
        if (/^\d+$/.test(token)) {
          segments.push(Number.parseInt(token, 10));
        } else if (isSafePropKey(token)) {
          segments.push(token);
        } else {
          return null;
        }
      }
      continue;
    }

    const start = i;
    while (i < src.length && src[i] !== "." && src[i] !== "[") {
      i += 1;
    }
    const seg = src.slice(start, i);
    if (!isSafePropKey(seg)) {
      return null;
    }
    segments.push(seg);
  }

  return segments;
}

function resolveSafePath(
  root: unknown,
  rawPath?: string,
): { ok: boolean; value: unknown } {
  if (!rawPath || rawPath.trim() === "" || rawPath.trim() === "$") {
    return { ok: true, value: root };
  }
  const segments = parseSafePath(rawPath);
  if (segments === null) {
    return { ok: false, value: undefined };
  }
  let current: unknown = root;
  for (const seg of segments) {
    if (current === null || current === undefined || typeof current !== "object") {
      return { ok: true, value: undefined };
    }
    current = getSafeProperty(current, seg);
  }
  return { ok: true, value: current };
}

function parseTimestampScore(raw: unknown): bigint | null {
  if (typeof raw === "bigint") {
    return raw;
  }
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return BigInt(Math.trunc(raw));
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (/^\d+$/.test(trimmed)) {
      try {
        return BigInt(trimmed);
      } catch {
        return null;
      }
    }
    const asNum = Number(trimmed);
    if (trimmed.length > 0 && Number.isFinite(asNum)) {
      return BigInt(Math.trunc(asNum));
    }
    const asDate = Date.parse(trimmed);
    if (Number.isFinite(asDate)) {
      return BigInt(Math.trunc(asDate));
    }
  }
  return null;
}

function extractStreamLatestRaw(
  payload: unknown,
  rule: DataExtractionRule,
): unknown {
  let targetRes = rule.path
    ? resolveSafePath(payload, rule.path)
    : resolveSafePath(payload, "data.result");

  if (!targetRes.ok) {
    return undefined;
  }

  let streams: unknown = targetRes.value;
  if (!Array.isArray(streams) && !rule.path && Array.isArray(payload)) {
    streams = payload;
  }
  if (!Array.isArray(streams)) {
    return undefined;
  }

  if (rule.matchField !== undefined && !isSafePropKey(rule.matchField)) {
    return undefined;
  }
  if (rule.valueField !== undefined && parseSafePath(rule.valueField) === null) {
    return undefined;
  }

  let bestScore: bigint | null = null;
  let bestStream: unknown = null;
  let bestValueRow: unknown[] | null = null;

  for (const entry of streams) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      continue;
    }
    const streamObj = getSafeProperty(entry, "stream");
    const valuesArr = getSafeProperty(entry, "values");

    if (rule.matchField !== undefined) {
      const candidateMatch = getSafeProperty(streamObj, rule.matchField);
      if (candidateMatch === undefined || candidateMatch === null) {
        continue;
      }
      if (String(candidateMatch) !== String(rule.matchValue ?? "")) {
        continue;
      }
    }

    let entryScore: bigint | null = null;
    let entryBestRow: unknown[] | null = null;

    if (Array.isArray(valuesArr)) {
      for (const row of valuesArr) {
        if (!Array.isArray(row) || row.length === 0) continue;
        const rowScore = parseTimestampScore(row[0]);
        if (
          entryBestRow === null ||
          (rowScore !== null && (entryScore === null || rowScore > entryScore))
        ) {
          entryBestRow = row;
          if (rowScore !== null) {
            entryScore = rowScore;
          }
        }
      }
    }

    const observedStreamTs = parseTimestampScore(
      getSafeProperty(streamObj, "observed_timestamp"),
    );
    if (
      observedStreamTs !== null &&
      (entryScore === null || observedStreamTs > entryScore)
    ) {
      entryScore = observedStreamTs;
    }

    const effectiveScore = entryScore ?? 0n;
    if (bestScore === null || effectiveScore > bestScore) {
      bestScore = effectiveScore;
      bestStream = streamObj;
      bestValueRow = entryBestRow;
    }
  }

  if (bestScore === null) {
    return undefined;
  }

  if (rule.valueField) {
    const fieldRes = resolveSafePath(bestStream, rule.valueField);
    if (!fieldRes.ok) {
      return undefined;
    }
    if (fieldRes.value !== undefined) {
      return fieldRes.value;
    }
    if (rule.regex && bestValueRow && bestValueRow.length >= 2) {
      return bestValueRow[1];
    }
    return undefined;
  }

  if (bestValueRow && bestValueRow.length >= 2) {
    return bestValueRow[1];
  }
  return undefined;
}

function postProcessValue(
  raw: unknown,
  rule: DataExtractionRule,
): string | number | null {
  let current: unknown = raw;

  if (current !== undefined && current !== null && rule.regex) {
    if (rule.regex.length > MAX_REGEX_LENGTH || !isValidBoundedRegex(rule.regex)) {
      current = undefined;
    } else {
      try {
        const re = new RegExp(rule.regex);
        const boundedInput = String(current).slice(0, MAX_REGEX_INPUT_CHARS);
        const match = re.exec(boundedInput);
        if (!match) {
          current = undefined;
        } else {
          current = match[1] !== undefined ? match[1] : match[0];
        }
      } catch {
        current = undefined;
      }
    }
  }

  if (typeof current === "string") {
    const trimmed = current.trim();
    if (
      trimmed.length > 0 &&
      /^-?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(trimmed)
    ) {
      const parsedNum = Number(trimmed);
      if (Number.isFinite(parsedNum)) {
        current = parsedNum;
      }
    }
  } else if (typeof current === "boolean") {
    current = current ? 1 : 0;
  }

  if (typeof current === "number" && Number.isFinite(current)) {
    let val = current;
    if (typeof rule.scale === "number" && Number.isFinite(rule.scale)) {
      val *= rule.scale;
    }
    if (
      typeof rule.round === "number" &&
      Number.isInteger(rule.round) &&
      rule.round >= 0
    ) {
      const factor = 10 ** Math.min(6, rule.round);
      val = Math.round(val * factor) / factor;
    }
    if (Object.is(val, -0)) {
      val = 0;
    }
    if (Number.isFinite(val)) {
      return val;
    }
    current = undefined;
  }

  if (typeof current === "string") {
    return current.slice(0, 256);
  }

  return rule.fallback !== undefined ? rule.fallback : null;
}

export function extractMetricsFromPayload(
  payload: unknown,
  rules: readonly DataExtractionRule[],
): Record<string, string | number | null> {
  const out: Record<string, string | number | null> = {};

  for (const rule of rules) {
    if (!isSafeMetricKey(rule.key)) {
      continue;
    }

    let raw: unknown = undefined;

    if (rule.mode === "jsonPath") {
      const res = resolveSafePath(payload, rule.path);
      raw = res.ok ? res.value : undefined;
    } else if (rule.mode === "arrayMatch") {
      const arrRes = resolveSafePath(payload, rule.path);
      if (
        arrRes.ok &&
        Array.isArray(arrRes.value) &&
        rule.matchField &&
        isSafePropKey(rule.matchField)
      ) {
        const matched = arrRes.value.find((item) => {
          if (!item || typeof item !== "object" || Array.isArray(item)) {
            return false;
          }
          const fieldVal = getSafeProperty(item, rule.matchField!);
          return (
            fieldVal !== undefined &&
            fieldVal !== null &&
            String(fieldVal) === String(rule.matchValue ?? "")
          );
        });
        if (matched !== undefined) {
          if (rule.valueField) {
            const valRes = resolveSafePath(matched, rule.valueField);
            raw = valRes.ok ? valRes.value : undefined;
          } else {
            raw = matched;
          }
        }
      }
    } else if (rule.mode === "streamLatest") {
      raw = extractStreamLatestRaw(payload, rule);
    }

    out[rule.key] = postProcessValue(raw, rule);
  }

  return out;
}

export function validateHttpDataSourceUrl(
  rawUrl: string,
  allowRemote = false,
): { ok: true; url: URL } | { ok: false; error: string } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, error: `Invalid URL: "${rawUrl}"` };
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return {
      ok: false,
      error: `Disallowed URL scheme "${parsed.protocol}": only http: and https: are permitted.`,
    };
  }

  const host = parsed.hostname.toLowerCase();
  if (!allowRemote && !LOOPBACK_HOSTS.has(host)) {
    return {
      ok: false,
      error: `Remote host "${host}" is blocked by default; enable allowRemote: true to fetch non-loopback endpoints.`,
    };
  }

  return { ok: true, url: parsed };
}

async function readResponseWithLimit(
  res: Response,
  maxBytes: number,
): Promise<Buffer> {
  const contentLengthHeader = res.headers.get("content-length");
  if (contentLengthHeader) {
    const declared = Number.parseInt(contentLengthHeader, 10);
    if (Number.isFinite(declared) && declared > maxBytes) {
      try {
        await res.body?.cancel();
      } catch {
        // ignore cancel error
      }
      throw new Error(
        `Response body exceeds 2 MiB limit (${declared} bytes > ${maxBytes} bytes).`,
      );
    }
  }

  if (!res.body) {
    const ab = await res.arrayBuffer();
    if (ab.byteLength > maxBytes) {
      throw new Error(
        `Response body exceeds 2 MiB limit (${ab.byteLength} bytes > ${maxBytes} bytes).`,
      );
    }
    return Buffer.from(ab);
  }

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel();
          throw new Error(
            `Response body exceeds 2 MiB limit (> ${maxBytes} bytes).`,
          );
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock();
  }

  return Buffer.concat(chunks.map((c) => Buffer.from(c.buffer, c.byteOffset, c.byteLength)));
}

async function fetchHttpJsonPayload(
  config: ExternalDataSourceConfig,
  fetchImpl: typeof fetch,
): Promise<{ payload: unknown; byteLength: number }> {
  if (!config.url) {
    throw new Error(`Data source "${config.id}" is missing a url.`);
  }

  const allowRemote = Boolean(config.allowRemote);
  let currentUrlStr = config.url;
  let initialOrigin: string | null = null;

  for (let hop = 0; hop <= MAX_HTTP_REDIRECTS; hop += 1) {
    const urlCheck = validateHttpDataSourceUrl(currentUrlStr, allowRemote);
    if (!urlCheck.ok) {
      throw new Error(urlCheck.error);
    }

    if (initialOrigin === null) {
      initialOrigin = urlCheck.url.origin;
    }
    // Strip custom headers on cross-origin / cross-port redirects to prevent credential leaks.
    const sameOrigin = urlCheck.url.origin === initialOrigin;
    const reqHeaders: Record<string, string> = {
      Accept: "application/json",
      ...(sameOrigin && config.headers ? config.headers : {}),
    };

    const res = await fetchImpl(urlCheck.url.toString(), {
      method: "GET",
      headers: reqHeaders,
      redirect: "manual",
      signal: AbortSignal.timeout(config.timeoutMs),
    });

    if (
      res.status === 301 ||
      res.status === 302 ||
      res.status === 303 ||
      res.status === 307 ||
      res.status === 308
    ) {
      const location = res.headers.get("location");
      try {
        await res.body?.cancel();
      } catch {
        // ignore
      }
      if (!location) {
        throw new Error(`HTTP ${res.status} redirect without Location header.`);
      }
      if (hop === MAX_HTTP_REDIRECTS) {
        throw new Error(`Too many HTTP redirects (> ${MAX_HTTP_REDIRECTS}).`);
      }
      currentUrlStr = new URL(location, urlCheck.url).toString();
      continue;
    }

    if (!res.ok) {
      try {
        await res.body?.cancel();
      } catch {
        // ignore
      }
      throw new Error(`HTTP ${res.status} ${res.statusText}`.trim());
    }

    const buf = await readResponseWithLimit(res, MAX_DATA_SOURCE_BYTES);
    let payload: unknown;
    try {
      payload = JSON.parse(buf.toString("utf8"));
    } catch (err) {
      throw new Error(
        `Invalid JSON response: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    return { payload, byteLength: buf.byteLength };
  }

  throw new Error("HTTP request exhausted redirects.");
}

function normalizePathForCompare(p: string): string {
  const resolved = path.resolve(p);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

function tryRealPath(p: string): string {
  try {
    return realpathSync(p);
  } catch {
    return path.resolve(p);
  }
}

function isProtectedWidgetSecretFile(
  candidatePath: string,
  protectedPaths?: { dataDir: string; widgetsPath: string },
): boolean {
  if (!protectedPaths) return false;
  const checkOne = (rawCand: string, rawDataDir: string, rawWidgets: string): boolean => {
    const cand = normalizePathForCompare(rawCand);
    const widgets = normalizePathForCompare(rawWidgets);
    if (cand === widgets) return true;

    const dataDir = normalizePathForCompare(rawDataDir);
    const prefix = dataDir.endsWith(path.sep) ? dataDir : dataDir + path.sep;
    if (!cand.startsWith(prefix)) return false;

    const base = path.basename(cand).toLowerCase();
    return base === "widgets.json" || base.startsWith("widgets.json.") || base.includes(".corrupt.");
  };

  if (checkOne(candidatePath, protectedPaths.dataDir, protectedPaths.widgetsPath)) {
    return true;
  }
  const realCand = tryRealPath(candidatePath);
  const realDataDir = tryRealPath(protectedPaths.dataDir);
  const realWidgets = path.join(realDataDir, path.basename(protectedPaths.widgetsPath));
  return checkOne(realCand, realDataDir, realWidgets);
}

function readJsonFilePayload(
  config: ExternalDataSourceConfig,
  protectedPaths?: { dataDir: string; widgetsPath: string },
): { payload: unknown; byteLength: number } {
  if (!config.filePath || config.filePath.trim().length === 0) {
    throw new Error(`Data source "${config.id}" is missing a filePath.`);
  }
  const resolved = path.resolve(config.filePath);
  if (isProtectedWidgetSecretFile(resolved, protectedPaths)) {
    throw new Error(
      `Access denied: jsonFile data sources cannot read AGY Theme Studio internal widgets store or corrupt backups.`,
    );
  }
  if (!existsSync(resolved)) {
    throw new Error(`JSON file not found: ${resolved}`);
  }
  if (isProtectedWidgetSecretFile(tryRealPath(resolved), protectedPaths)) {
    throw new Error(
      `Access denied: jsonFile data sources cannot read AGY Theme Studio internal widgets store or corrupt backups.`,
    );
  }
  const st = statSync(resolved);
  if (!st.isFile()) {
    throw new Error(`JSON file path is not a regular file: ${resolved}`);
  }
  if (st.size > MAX_DATA_SOURCE_BYTES) {
    throw new Error(
      `JSON file exceeds 2 MiB limit (${st.size} bytes > ${MAX_DATA_SOURCE_BYTES} bytes).`,
    );
  }
  const raw = readFileSync(resolved, "utf8");
  let payload: unknown;
  try {
    payload = JSON.parse(raw);
  } catch (err) {
    throw new Error(
      `Invalid JSON in file: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  return { payload, byteLength: Buffer.byteLength(raw, "utf8") };
}

export function redactWidgetsStore(store: WidgetsStore): WidgetsStore {
  const copy = structuredClone(store);
  for (const src of copy.dataSources) {
    if (src.headers) {
      const redactedHeaders: Record<string, string> = {};
      for (const key of Object.keys(src.headers)) {
        redactedHeaders[key] = REDACTED_HEADER_VALUE;
      }
      src.headers = redactedHeaders;
    }
  }
  return copy;
}

export function buildSnapshotsFromPushedData(
  store: WidgetsStore,
): Record<string, WidgetRuntimeDatum> {
  const out: Record<string, WidgetRuntimeDatum> = {};
  for (const [sourceId, rec] of Object.entries(store.pushedData)) {
    out[sourceId] = {
      sourceId,
      updatedAt: rec.updatedAt,
      status: rec.updatedAt > 0 ? "ok" : "pending",
      values: { ...rec.values },
      history: rec.history ? structuredClone(rec.history) : {},
    };
  }
  return out;
}

export function computeWidgetsFingerprint(
  store: WidgetsStore,
  snapshots: Readonly<Record<string, WidgetRuntimeDatum>>,
): string {
  const enabledWidgets = store.enabled
    ? [...store.widgets]
        .filter((w) => w.enabled)
        .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    : [];

  const canonical = {
    enabled: store.enabled,
    widgets: enabledWidgets.map((w) => ({
      id: w.id,
      name: w.name,
      style: w.style,
      placement: w.placement,
      position: w.position ?? null,
      surfaces: w.surfaces,
      opacity: w.opacity,
      scale: w.scale,
      compactBelowPx: w.compactBelowPx ?? 560,
      minimalBelowPx: w.minimalBelowPx ?? 380,
      reactToAnimations: w.reactToAnimations !== false,
      hideOnReducedMotion: Boolean(w.hideOnReducedMotion),
      metrics: w.metrics.map((m) => {
        const datum = Object.prototype.hasOwnProperty.call(snapshots, m.sourceId)
          ? snapshots[m.sourceId]
          : undefined;
        const rawVal =
          datum &&
          datum.values &&
          Object.prototype.hasOwnProperty.call(datum.values, m.valueKey)
            ? datum.values[m.valueKey]
            : null;
        const rawSub =
          m.subtitleKey &&
          datum &&
          datum.values &&
          Object.prototype.hasOwnProperty.call(datum.values, m.subtitleKey)
            ? datum.values[m.subtitleKey]
            : undefined;
        const rawHistory =
          m.showSparkline &&
          datum &&
          datum.history &&
          Object.prototype.hasOwnProperty.call(datum.history, m.valueKey) &&
          Array.isArray(datum.history[m.valueKey])
            ? datum.history[m.valueKey]
            : [];
        return {
          id: m.id,
          label: m.label,
          sourceId: m.sourceId,
          valueKey: m.valueKey,
          unit: m.unit ?? "",
          min: m.min ?? 0,
          max: m.max ?? (m.min ?? 0) + 100,
          direction: m.direction ?? null,
          warnThreshold: m.warnThreshold ?? null,
          critThreshold: m.critThreshold ?? null,
          accentColor: m.accentColor ?? null,
          showSparkline: Boolean(m.showSparkline),
          status: datum?.status ?? "pending",
          formattedValue: formatMetricValue(rawVal, m.unit),
          formattedSubtitle: m.subtitleKey
            ? formatSubtitle(rawSub, m.subtitleFormat ?? "raw")
            : "",
          sparkline: rawHistory.map((n) => Number(n.toFixed(2))),
        };
      }),
    })),
  };

  return createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
}

export class ExternalDataManager {
  private readonly store: PluginStore;
  private readonly onChange?: (fingerprint: string) => void;
  private readonly fetchImpl: typeof fetch;
  private readonly nowFn: () => number;

  private readonly snapshots = new Map<string, WidgetRuntimeDatum>();
  private readonly timers = new Map<string, ReturnType<typeof setInterval>>();
  private running = false;
  private lastFingerprint: string | null = null;

  constructor(options: ExternalDataManagerOptions) {
    this.store = options.store;
    this.onChange = options.onChange;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
    this.nowFn = options.now ?? (() => Date.now());
    this.syncPushedData();
    this.lastFingerprint = this.getWidgetsFingerprint();
  }

  start(): void {
    if (this.running) {
      return;
    }
    this.running = true;
    this.syncTimers();
    void this.refreshAll();
  }

  stop(): void {
    this.running = false;
    for (const timer of this.timers.values()) {
      clearInterval(timer);
    }
    this.timers.clear();
  }

  syncWithStore(): string {
    this.syncPushedData();
    if (this.running) {
      this.syncTimers();
    }
    return this.notifyIfChanged();
  }

  private syncPushedData(): void {
    const wStore = this.store.loadWidgets();
    const validIds = new Set<string>(wStore.dataSources.map((s) => s.id));

    for (const [sourceId, rec] of Object.entries(wStore.pushedData)) {
      validIds.add(sourceId);
      const history: Record<string, number[]> = {};
      if (rec.history) {
        for (const [k, pts] of Object.entries(rec.history)) {
          history[k] = pts.slice(-MAX_WIDGET_HISTORY_POINTS);
        }
      }
      this.snapshots.set(sourceId, {
        sourceId,
        updatedAt: rec.updatedAt,
        status: rec.updatedAt > 0 ? "ok" : "pending",
        values: { ...rec.values },
        history,
      });
    }

    for (const src of wStore.dataSources) {
      if (!this.snapshots.has(src.id)) {
        this.snapshots.set(src.id, {
          sourceId: src.id,
          updatedAt: 0,
          status: "pending",
          values: {},
          history: {},
        });
      }
    }

    for (const existingId of Array.from(this.snapshots.keys())) {
      if (!validIds.has(existingId)) {
        this.snapshots.delete(existingId);
      }
    }
  }

  private syncTimers(): void {
    for (const timer of this.timers.values()) {
      clearInterval(timer);
    }
    this.timers.clear();

    if (!this.running) {
      return;
    }

    const wStore = this.store.loadWidgets();
    if (!wStore.enabled) {
      return;
    }

    for (const src of wStore.dataSources) {
      if (!src.enabled || src.kind === "push") {
        continue;
      }
      const interval = Math.max(5000, src.pollIntervalMs);
      const timer = setInterval(() => {
        if (!this.running) return;
        void this.refreshSource(src.id);
      }, interval);
      timer.unref();
      this.timers.set(src.id, timer);
    }
  }

  private notifyIfChanged(): string {
    const nextFp = this.getWidgetsFingerprint();
    if (this.lastFingerprint !== nextFp) {
      this.lastFingerprint = nextFp;
      this.onChange?.(nextFp);
    }
    return nextFp;
  }

  private mergeSuccessfulPoll(
    sourceId: string,
    values: Record<string, string | number | null>,
  ): WidgetRuntimeDatum {
    const prev = this.snapshots.get(sourceId);
    const history: Record<string, number[]> = prev
      ? structuredClone(prev.history)
      : {};

    for (const [k, v] of Object.entries(values)) {
      if (typeof v === "number" && Number.isFinite(v)) {
        const series = history[k] ?? [];
        series.push(v);
        history[k] = series.slice(-MAX_WIDGET_HISTORY_POINTS);
      }
    }

    const datum: WidgetRuntimeDatum = {
      sourceId,
      updatedAt: Math.max(0, Math.floor(this.nowFn())),
      status: "ok",
      values: { ...values },
      history,
    };
    this.snapshots.set(sourceId, datum);
    return datum;
  }

  private mergeFailedPoll(sourceId: string, errorMessage: string): WidgetRuntimeDatum {
    const prev = this.snapshots.get(sourceId);
    const datum: WidgetRuntimeDatum = {
      sourceId,
      updatedAt: prev?.updatedAt ?? 0,
      status: "error",
      error: errorMessage.slice(0, 512),
      values: prev ? { ...prev.values } : {},
      history: prev ? structuredClone(prev.history) : {},
    };
    this.snapshots.set(sourceId, datum);
    return datum;
  }

  private async pollSourceConfig(
    config: ExternalDataSourceConfig,
  ): Promise<WidgetRuntimeDatum> {
    if (config.kind === "push") {
      this.syncPushedData();
      return (
        this.snapshots.get(config.id) ?? {
          sourceId: config.id,
          updatedAt: 0,
          status: "pending",
          values: {},
          history: {},
        }
      );
    }

    try {
      const protectedPaths = {
        dataDir: this.store.dataDir,
        widgetsPath: this.store.widgetsPath,
      };
      const fetched =
        config.kind === "httpJson"
          ? await fetchHttpJsonPayload(config, this.fetchImpl)
          : readJsonFilePayload(config, protectedPaths);
      const extracted = extractMetricsFromPayload(fetched.payload, config.extract);
      return this.mergeSuccessfulPoll(config.id, extracted);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return this.mergeFailedPoll(config.id, message);
    }
  }

  async refreshSource(sourceId: string): Promise<WidgetRuntimeDatum | null> {
    this.syncPushedData();
    const wStore = this.store.loadWidgets();
    const config = wStore.dataSources.find((s) => s.id === sourceId);
    if (!config) {
      return this.snapshots.get(sourceId)
        ? structuredClone(this.snapshots.get(sourceId)!)
        : null;
    }

    const datum = await this.pollSourceConfig(config);
    this.notifyIfChanged();
    return structuredClone(datum);
  }

  async refreshAll(): Promise<Record<string, WidgetRuntimeDatum>> {
    this.syncPushedData();
    const wStore = this.store.loadWidgets();
    const pollTargets = wStore.dataSources.filter(
      (s) => s.enabled && s.kind !== "push",
    );

    await Promise.allSettled(
      pollTargets.map((src) => this.pollSourceConfig(src)),
    );

    this.notifyIfChanged();
    return this.getSnapshots();
  }

  async testSource(
    rawConfig: ExternalDataSourceConfig,
  ): Promise<DataSourceTestResult> {
    const startMs = this.nowFn();
    const parsed = externalDataSourceConfigSchema.safeParse(rawConfig);
    if (!parsed.success) {
      const msg = parsed.error.issues[0]?.message ?? "Invalid data source config";
      return {
        ok: false,
        status: "error",
        values: {},
        error: msg,
        durationMs: Math.max(0, this.nowFn() - startMs),
      };
    }

    const config = parsed.data;
    if (config.kind === "push") {
      const wStore = this.store.loadWidgets();
      const rec = wStore.pushedData[config.id];
      return {
        ok: true,
        status: rec && rec.updatedAt > 0 ? "ok" : "pending",
        values: rec ? { ...rec.values } : {},
        durationMs: Math.max(0, this.nowFn() - startMs),
      };
    }

    try {
      const protectedPaths = {
        dataDir: this.store.dataDir,
        widgetsPath: this.store.widgetsPath,
      };
      const fetched =
        config.kind === "httpJson"
          ? await fetchHttpJsonPayload(config, this.fetchImpl)
          : readJsonFilePayload(config, protectedPaths);
      const values = extractMetricsFromPayload(fetched.payload, config.extract);
      return {
        ok: true,
        status: "ok",
        values,
        durationMs: Math.max(0, this.nowFn() - startMs),
        byteLength: fetched.byteLength,
      };
    } catch (err) {
      return {
        ok: false,
        status: "error",
        values: {},
        error: err instanceof Error ? err.message : String(err),
        durationMs: Math.max(0, this.nowFn() - startMs),
      };
    }
  }

  getSnapshots(): Record<string, WidgetRuntimeDatum> {
    this.syncPushedData();
    const out: Record<string, WidgetRuntimeDatum> = {};
    for (const [id, datum] of this.snapshots.entries()) {
      out[id] = structuredClone(datum);
    }
    return out;
  }

  getStoreRedacted(): WidgetsStore {
    return redactWidgetsStore(this.store.loadWidgets());
  }

  getWidgetsFingerprint(): string {
    const wStore = this.store.loadWidgets();
    const snaps = this.getSnapshots();
    return computeWidgetsFingerprint(wStore, snaps);
  }
}
