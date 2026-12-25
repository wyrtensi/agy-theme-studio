import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { MAX_RASTER_BYTES, validateRasterAsset } from "../engine/sanitizer.ts";
import type { ShaderSurfaceConfig } from "../shared/types.ts";

export interface BakeCapabilities {
  ok: boolean;
  chromePath: string | null;
  ffmpegPath: string | null;
  hasLibwebpAnim: boolean;
  hasEsbuild: boolean;
  reason?: string;
}

export interface BakeShaderOptions {
  config: ShaderSurfaceConfig;
  outPath: string;
  width?: number;
  height?: number;
  animated?: boolean;
  frames?: number;
  fps?: number;
  quality?: number;
  tryLossless?: boolean;
  compressionLevel?: number;
  staticPhase?: number;
  thumbOutPath?: string;
  thumbWidth?: number;
  thumbHeight?: number;
  thumbQuality?: number;
  projectRoot?: string;
  timeoutMs?: number;
}

export interface BakeShaderResult {
  ok: boolean;
  outPath?: string;
  byteLength?: number;
  thumbOutPath?: string;
  thumbByteLength?: number;
  backend?: "angle-gpu" | "swiftshader";
  renderer?: string;
  nonBlackPixels?: number;
  totalSampled?: number;
  avgLuminance?: number;
  width?: number;
  height?: number;
  frames?: number;
  fps?: number;
  quality?: number;
  lossless?: boolean;
  compressionLevel?: number;
  error?: string;
}

interface EsbuildLike {
  build(options: Record<string, unknown>): Promise<{
    outputFiles?: Array<{ text: string }>;
  }>;
}

const DEFAULT_WIDTH = 1920;
const DEFAULT_HEIGHT = 1200;
const DEFAULT_FRAMES = 40;
const DEFAULT_FPS = 20;
const DEFAULT_QUALITY = 96;
const DEFAULT_COMPRESSION_LEVEL = 4;
const TARGET_MAX_WEBP_BYTES = Math.floor(3.8 * 1024 * 1024);
const DEFAULT_THUMB_WIDTH = 320;
const DEFAULT_THUMB_HEIGHT = 200;
const DEFAULT_THUMB_QUALITY = 88;
const DEFAULT_TIMEOUT_MS = 180_000;

let cachedRunnerBundleKey: string | null = null;
let cachedRunnerBundleJs: string | null = null;

function resolveDefaultProjectRoot(): string {
  const moduleDir = path.dirname(fileURLToPath(import.meta.url));
  if (path.basename(moduleDir) === "dist") {
    return path.resolve(moduleDir, "..");
  }
  if (path.basename(moduleDir) === "server") {
    return path.resolve(moduleDir, "..", "..");
  }
  return path.resolve(moduleDir, "..");
}

function findChromePath(): string | null {
  const envPath = process.env.CHROME_PATH?.trim() || process.env.THEME_STUDIO_CHROME?.trim();
  if (envPath && existsSync(envPath)) {
    return envPath;
  }

  const candidates =
    process.platform === "win32"
      ? [
          "C:/Program Files/Google/Chrome/Application/chrome.exe",
          "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
          path.join(
            process.env.LOCALAPPDATA ?? "",
            "Google",
            "Chrome",
            "Application",
            "chrome.exe",
          ),
          "C:/Program Files/Chromium/Application/chrome.exe",
        ]
      : process.platform === "darwin"
        ? [
            "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
            "/Applications/Chromium.app/Contents/MacOS/Chromium",
          ]
        : [
            "/usr/bin/google-chrome",
            "/usr/bin/google-chrome-stable",
            "/usr/bin/chromium",
            "/usr/bin/chromium-browser",
          ];

  for (const candidate of candidates) {
    if (candidate && existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

function detectFfmpeg(): { ffmpegPath: string | null; hasLibwebpAnim: boolean } {
  const ffmpegBin = process.env.FFMPEG_PATH?.trim() || "ffmpeg";
  const res = spawnSync(ffmpegBin, ["-hide_banner", "-encoders"], {
    encoding: "utf8",
    timeout: 8000,
    windowsHide: true,
  });
  if (res.error || res.status !== 0) {
    return { ffmpegPath: null, hasLibwebpAnim: false };
  }
  const stdout = res.stdout ?? "";
  const hasLibwebpAnim = /\blibwebp_anim\b/.test(stdout);
  return { ffmpegPath: ffmpegBin, hasLibwebpAnim };
}

async function loadEsbuild(): Promise<EsbuildLike | null> {
  try {
    // Indirection avoids bundling esbuild's native binary into dist/server.mjs.
    const pkgName = ["es", "build"].join("");
    const mod = (await import(pkgName)) as unknown as EsbuildLike & {
      default?: EsbuildLike;
    };
    const api = typeof mod.build === "function" ? mod : mod.default;
    return api && typeof api.build === "function" ? api : null;
  } catch {
    return null;
  }
}

export async function detectBakeCapabilities(
  projectRoot?: string,
): Promise<BakeCapabilities> {
  const root = path.resolve(projectRoot ?? resolveDefaultProjectRoot());
  const chromePath = findChromePath();
  const { ffmpegPath, hasLibwebpAnim } = detectFfmpeg();
  const esbuild = await loadEsbuild();
  const hasEsbuild = Boolean(esbuild);
  const shaderRendererPath = path.join(root, "src", "engine", "shader-renderer.ts");
  const hasRendererSource = existsSync(shaderRendererPath);

  if (!chromePath) {
    return {
      ok: false,
      chromePath: null,
      ffmpegPath,
      hasLibwebpAnim,
      hasEsbuild,
      reason:
        "Headless Chrome not found. Set CHROME_PATH or install Google Chrome.",
    };
  }
  if (!ffmpegPath || !hasLibwebpAnim) {
    return {
      ok: false,
      chromePath,
      ffmpegPath,
      hasLibwebpAnim,
      hasEsbuild,
      reason:
        "ffmpeg with libwebp_anim encoder is unavailable on PATH.",
    };
  }
  if (!hasEsbuild || !hasRendererSource) {
    return {
      ok: false,
      chromePath,
      ffmpegPath,
      hasLibwebpAnim,
      hasEsbuild,
      reason:
        "Local esbuild + shader-renderer source is required for in-memory shader baking.",
    };
  }

  return {
    ok: true,
    chromePath,
    ffmpegPath,
    hasLibwebpAnim,
    hasEsbuild,
  };
}

async function buildRunnerBundle(projectRoot: string): Promise<string> {
  const rendererPath = path.join(projectRoot, "src", "engine", "shader-renderer.ts");
  const mtime = existsSync(rendererPath) ? String(statSync(rendererPath).mtimeMs) : "0";
  const cacheKey = `${projectRoot}|${mtime}`;
  if (cachedRunnerBundleKey === cacheKey && cachedRunnerBundleJs) {
    return cachedRunnerBundleJs;
  }

  const esbuild = await loadEsbuild();
  if (!esbuild) {
    throw new Error("esbuild is unavailable for bundling shader baker runner");
  }

  const runnerEntrySource = `
import { mountLiveShaderCanvas } from "./src/engine/shader-renderer.ts";

async function runBake() {
  const params = new URLSearchParams(window.location.search);
  const token = params.get("token") || "";
  const postJson = async (endpoint, payload) => {
    await fetch(endpoint + "?token=" + encodeURIComponent(token), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
  };

  try {
    const jobRes = await fetch("/job?token=" + encodeURIComponent(token));
    if (!jobRes.ok) throw new Error("Failed to fetch bake job: " + jobRes.status);
    const job = await jobRes.json();

    const canvas = document.createElement("canvas");
    canvas.width = job.width;
    canvas.height = job.height;
    canvas.style.width = job.width + "px";
    canvas.style.height = job.height + "px";
    document.body.appendChild(canvas);

    let controller;
    try {
      controller = mountLiveShaderCanvas(canvas, job.config);
      controller.setReducedMotion(true);
    } catch (err) {
      await postJson("/error", {
        code: "webgl_unavailable",
        message: err && err.message ? err.message : String(err),
      });
      return;
    }

    const gl = canvas.getContext("webgl2");
    let renderer = "unknown";
    if (gl) {
      const dbg = gl.getExtension("WEBGL_debug_renderer_info");
      renderer = dbg
        ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL))
        : String(gl.getParameter(gl.RENDERER));
    }

    let nonBlackPixels = 0;
    let totalSampled = 0;
    let lumSum = 0;

    const sampleFramePixels = () => {
      if (!gl) return;
      const grid = 16;
      const px = new Uint8Array(4);
      for (let gy = 0; gy < grid; gy++) {
        const y = Math.min(job.height - 1, Math.floor(((gy + 0.5) / grid) * job.height));
        for (let gx = 0; gx < grid; gx++) {
          const x = Math.min(job.width - 1, Math.floor(((gx + 0.5) / grid) * job.width));
          gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
          totalSampled += 1;
          if (px[0] > 2 || px[1] > 2 || px[2] > 2) {
            nonBlackPixels += 1;
          }
          lumSum += (0.2126 * px[0] + 0.7152 * px[1] + 0.0722 * px[2]) / 255;
        }
      }
    };

    const canvasToPngBuffer = () =>
      new Promise((resolve, reject) => {
        canvas.toBlob(async (blob) => {
          if (!blob) {
            reject(new Error("canvas.toBlob returned null"));
            return;
          }
          resolve(await blob.arrayBuffer());
        }, "image/png");
      });

    const frameCount = Math.max(1, job.frames);
    for (let i = 0; i < frameCount; i++) {
      const phase = frameCount === 1 ? job.staticPhase : i / frameCount;
      controller.renderAtPhase(phase);
      if (gl) gl.finish();
      if (i === 0 || i === Math.floor(frameCount / 2)) {
        sampleFramePixels();
      }
      const pngBuf = await canvasToPngBuffer();
      const postRes = await fetch(
        "/frame?i=" + i + "&token=" + encodeURIComponent(token),
        {
          method: "POST",
          headers: { "content-type": "image/png" },
          body: pngBuf,
        },
      );
      if (!postRes.ok) {
        throw new Error("Frame " + i + " upload failed: HTTP " + postRes.status);
      }
    }

    if (job.thumbWidth && job.thumbHeight) {
      canvas.width = job.thumbWidth;
      canvas.height = job.thumbHeight;
      canvas.style.width = job.thumbWidth + "px";
      canvas.style.height = job.thumbHeight + "px";
      controller.renderAtPhase(job.staticPhase);
      if (gl) gl.finish();
      const thumbBuf = await canvasToPngBuffer();
      const thumbRes = await fetch(
        "/thumb?token=" + encodeURIComponent(token),
        {
          method: "POST",
          headers: { "content-type": "image/png" },
          body: thumbBuf,
        },
      );
      if (!thumbRes.ok) {
        throw new Error("Thumbnail upload failed: HTTP " + thumbRes.status);
      }
    }

    controller.dispose();
    await postJson("/done", {
      renderer,
      nonBlackPixels,
      totalSampled,
      avgLuminance: totalSampled > 0 ? lumSum / totalSampled : 0,
    });
  } catch (err) {
    await postJson("/error", {
      code: "runtime_error",
      message: err && err.message ? err.message : String(err),
    });
  }
}

runBake();
`;

  const result = await esbuild.build({
    stdin: {
      contents: runnerEntrySource,
      resolveDir: projectRoot,
      sourcefile: "baker-runner-entry.ts",
      loader: "ts",
    },
    bundle: true,
    write: false,
    format: "iife",
    platform: "browser",
    target: "es2022",
    sourcemap: false,
    legalComments: "none",
  });

  const code = result.outputFiles?.[0]?.text;
  if (!code) {
    throw new Error("esbuild produced empty shader baker runner bundle");
  }
  cachedRunnerBundleKey = cacheKey;
  cachedRunnerBundleJs = code;
  return code;
}

function readRequestBody(req: http.IncomingMessage, maxBytes: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on("data", (chunk: Buffer) => {
      total += chunk.byteLength;
      if (total > maxBytes) {
        reject(new Error(`Request body exceeded ${maxBytes} bytes`));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function encodeStaticPngToWebp(
  ffmpegPath: string,
  pngBytes: Buffer,
  outPath: string,
  quality: number,
): Promise<void> {
  return new Promise((resolve, reject) => {
    mkdirSync(path.dirname(outPath), { recursive: true });
    // Omit `-preset` because FFmpeg's libwebp encoder resets explicit quality/lossless flags when preset is set.
    const args = [
      "-y",
      "-hide_banner",
      "-loglevel",
      "error",
      "-f",
      "image2pipe",
      "-vcodec",
      "png",
      "-i",
      "-",
      "-vcodec",
      "libwebp",
      "-lossless",
      "0",
      "-q:v",
      String(quality),
      "-compression_level",
      String(DEFAULT_COMPRESSION_LEVEL),
      outPath,
    ];
    const proc = spawn(ffmpegPath, args, {
      stdio: ["pipe", "ignore", "pipe"],
      windowsHide: true,
    });
    let stderr = "";
    proc.stderr.on("data", (d: Buffer) => {
      stderr += d.toString("utf8");
    });
    proc.stdin.on("error", () => {
      // Ignore EPIPE if ffmpeg exits before stdin finishes draining.
    });
    proc.on("error", reject);
    proc.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg thumbnail encode failed (exit ${code}): ${stderr.trim()}`));
    });
    proc.stdin.end(pngBytes);
  });
}

interface EncodeStep {
  width: number;
  height: number;
  lossless: boolean;
  quality: number;
}

function buildAdaptiveEncodeLadder(params: {
  width: number;
  height: number;
  quality?: number;
  tryLossless?: boolean;
}): EncodeStep[] {
  const steps: EncodeStep[] = [];
  const seen = new Set<string>();
  const push = (step: EncodeStep): void => {
    const key = `${step.width}x${step.height}:${step.lossless ? "L" : step.quality}`;
    if (seen.has(key)) return;
    seen.add(key);
    steps.push(step);
  };

  if (params.tryLossless) {
    push({ width: params.width, height: params.height, lossless: true, quality: 75 });
  }

  const startQ = params.quality !== undefined ? Math.max(88, Math.min(100, Math.round(params.quality))) : DEFAULT_QUALITY;
  for (const q of [startQ, 96, 94, 92, 90, 88]) {
    if (q <= startQ) {
      push({ width: params.width, height: params.height, lossless: false, quality: q });
    }
  }

  if (params.width > 1600 || params.height > 1000) {
    const scale = Math.min(1600 / params.width, 1000 / params.height);
    const dw = Math.max(64, Math.round((params.width * scale) / 2) * 2);
    const dh = Math.max(64, Math.round((params.height * scale) / 2) * 2);
    for (const q of [92, 90, 88]) {
      push({ width: dw, height: dh, lossless: false, quality: q });
    }
  }

  return steps;
}

function encodeFrameDirToWebp(params: {
  ffmpegPath: string;
  frameDir: string;
  srcWidth: number;
  srcHeight: number;
  frames: number;
  fps: number;
  outPath: string;
  step: EncodeStep;
  compressionLevel: number;
}): Promise<{ ok: boolean; byteLength: number; stderr: string; spawnError?: string }> {
  return new Promise((resolve) => {
    mkdirSync(path.dirname(params.outPath), { recursive: true });
    const needScale =
      params.step.width !== params.srcWidth || params.step.height !== params.srcHeight;
    const inputArgs =
      params.frames > 1
        ? [
            "-framerate",
            String(params.fps),
            "-i",
            path.join(params.frameDir, "frame_%04d.png"),
          ]
        : ["-i", path.join(params.frameDir, "frame_0000.png")];
    const scaleArgs = needScale
      ? ["-vf", `scale=${params.step.width}:${params.step.height}:flags=lanczos`]
      : [];
    // Omit `-preset` because FFmpeg's libwebp_anim resets `-lossless 1` and overrides `-q:v` when `-preset` is specified.
    const codecArgs =
      params.frames > 1
        ? ["-vcodec", "libwebp_anim", "-loop", "0"]
        : ["-vcodec", "libwebp"];
    const qualityArgs = params.step.lossless
      ? ["-lossless", "1", "-compression_level", String(params.compressionLevel)]
      : [
          "-lossless",
          "0",
          "-q:v",
          String(params.step.quality),
          "-compression_level",
          String(params.compressionLevel),
        ];

    const args = [
      "-y",
      "-hide_banner",
      "-loglevel",
      "error",
      ...inputArgs,
      ...scaleArgs,
      ...codecArgs,
      ...qualityArgs,
      params.outPath,
    ];

    const proc = spawn(params.ffmpegPath, args, {
      stdio: ["ignore", "ignore", "pipe"],
      windowsHide: true,
    });
    let stderr = "";
    proc.stderr.on("data", (d: Buffer) => {
      stderr += d.toString("utf8");
    });
    proc.on("error", (err) => {
      resolve({ ok: false, byteLength: 0, stderr, spawnError: err.message });
    });
    proc.on("close", (code) => {
      if (code !== 0) {
        resolve({ ok: false, byteLength: 0, stderr: stderr.trim() });
        return;
      }
      const byteLength = existsSync(params.outPath) ? statSync(params.outPath).size : 0;
      resolve({ ok: byteLength > 0, byteLength, stderr: stderr.trim() });
    });
  });
}

async function rmDirWithRetry(dirPath: string): Promise<void> {
  for (let i = 0; i < 4; i += 1) {
    try {
      rmSync(dirPath, { recursive: true, force: true });
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 100));
    }
  }
}

interface BakeAttemptResult {
  ok: boolean;
  renderer?: string;
  nonBlackPixels: number;
  totalSampled: number;
  avgLuminance: number;
  thumbEncoded: boolean;
  encodedWidth?: number;
  encodedHeight?: number;
  encodedQuality?: number;
  encodedLossless?: boolean;
  errorCode?: string;
  error?: string;
}

async function runBakeAttempt(params: {
  chromePath: string;
  ffmpegPath: string;
  runnerJs: string;
  backend: "angle-gpu" | "swiftshader";
  config: ShaderSurfaceConfig;
  outPath: string;
  width: number;
  height: number;
  frames: number;
  fps: number;
  quality?: number;
  tryLossless?: boolean;
  compressionLevel: number;
  staticPhase: number;
  thumbOutPath?: string;
  thumbWidth?: number;
  thumbHeight?: number;
  thumbQuality: number;
  timeoutMs: number;
}): Promise<BakeAttemptResult> {
  const token = randomBytes(16).toString("hex");
  const tmpProfile = mkdtempSync(path.join(os.tmpdir(), "ts-bake-chrome-"));
  const tmpFramesDir = mkdtempSync(path.join(os.tmpdir(), "ts-bake-frames-"));
  mkdirSync(path.dirname(params.outPath), { recursive: true });

  let receivedFrames = 0;
  let thumbEncoded = false;
  let finished = false;
  let chromeProc: ReturnType<typeof spawn> | null = null;
  let timeoutHandle: NodeJS.Timeout | null = null;

  const jobPayload = JSON.stringify({
    config: params.config,
    width: params.width,
    height: params.height,
    frames: params.frames,
    staticPhase: params.staticPhase,
    thumbWidth: params.thumbOutPath ? params.thumbWidth : undefined,
    thumbHeight: params.thumbOutPath ? params.thumbHeight : undefined,
  });

  const indexHtml = `<!doctype html>
<html>
<head><meta charset="utf-8"><style>html,body{margin:0;padding:0;overflow:hidden;background:#000}</style></head>
<body><script src="/runner.js?token=${token}"></script></body>
</html>`;

  let settleAttempt!: (res: BakeAttemptResult) => void;
  const attemptPromise = new Promise<BakeAttemptResult>((resolve) => {
    settleAttempt = (res) => {
      if (finished) return;
      finished = true;
      resolve(res);
    };
  });

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      if (url.searchParams.get("token") !== token) {
        res.writeHead(403);
        res.end("forbidden");
        return;
      }

      if (req.method === "GET" && url.pathname === "/") {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        res.end(indexHtml);
        return;
      }
      if (req.method === "GET" && url.pathname === "/runner.js") {
        res.writeHead(200, { "content-type": "application/javascript; charset=utf-8" });
        res.end(params.runnerJs);
        return;
      }
      if (req.method === "GET" && url.pathname === "/job") {
        res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
        res.end(jobPayload);
        return;
      }
      if (req.method === "POST" && url.pathname === "/frame") {
        const idxRaw = Number.parseInt(url.searchParams.get("i") ?? "-1", 10);
        if (!Number.isInteger(idxRaw) || idxRaw < 0 || idxRaw >= params.frames) {
          res.writeHead(400);
          res.end("invalid frame index");
          return;
        }
        const body = await readRequestBody(req, 32 * 1024 * 1024);
        const frameFile = path.join(
          tmpFramesDir,
          `frame_${String(idxRaw).padStart(4, "0")}.png`,
        );
        writeFileSync(frameFile, body);
        receivedFrames += 1;
        res.writeHead(200);
        res.end("ok");
        return;
      }
      if (req.method === "POST" && url.pathname === "/thumb") {
        const body = await readRequestBody(req, 16 * 1024 * 1024);
        if (params.thumbOutPath) {
          await encodeStaticPngToWebp(
            params.ffmpegPath,
            body,
            params.thumbOutPath,
            params.thumbQuality,
          );
          thumbEncoded = true;
        }
        res.writeHead(200);
        res.end("ok");
        return;
      }
      if (req.method === "POST" && url.pathname === "/done") {
        const body = await readRequestBody(req, 256 * 1024);
        const info = JSON.parse(body.toString("utf8")) as {
          renderer?: string;
          nonBlackPixels?: number;
          totalSampled?: number;
          avgLuminance?: number;
        };
        res.writeHead(200);
        res.end("ok");
        settleAttempt({
          ok: true,
          renderer: info.renderer,
          nonBlackPixels: info.nonBlackPixels ?? 0,
          totalSampled: info.totalSampled ?? 0,
          avgLuminance: info.avgLuminance ?? 0,
          thumbEncoded,
        });
        return;
      }
      if (req.method === "POST" && url.pathname === "/error") {
        const body = await readRequestBody(req, 256 * 1024);
        const info = JSON.parse(body.toString("utf8")) as {
          code?: string;
          message?: string;
        };
        res.writeHead(200);
        res.end("ok");
        settleAttempt({
          ok: false,
          nonBlackPixels: 0,
          totalSampled: 0,
          avgLuminance: 0,
          thumbEncoded: false,
          errorCode: info.code ?? "runner_error",
          error: info.message ?? "Unknown browser shader error",
        });
        return;
      }

      res.writeHead(404);
      res.end("not found");
    } catch (err) {
      res.writeHead(500);
      res.end(err instanceof Error ? err.message : String(err));
      settleAttempt({
        ok: false,
        nonBlackPixels: 0,
        totalSampled: 0,
        avgLuminance: 0,
        thumbEncoded: false,
        errorCode: "server_error",
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  try {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => resolve());
    });
    const addr = server.address();
    if (!addr || typeof addr === "string") {
      throw new Error("Failed to bind localhost baker server");
    }
    const targetUrl = `http://127.0.0.1:${addr.port}/?token=${token}`;

    const chromeArgs = [
      "--headless=new",
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-extensions",
      "--disable-background-networking",
      "--disable-sync",
      "--metrics-recording-only",
      "--mute-audio",
      "--hide-scrollbars",
      "--disable-component-update",
      `--window-size=${params.width},${params.height}`,
      `--user-data-dir=${tmpProfile}`,
      ...(params.backend === "angle-gpu"
        ? ["--ignore-gpu-blocklist", "--use-gl=angle"]
        : [
            "--use-gl=angle",
            "--use-angle=swiftshader",
            "--enable-unsafe-swiftshader",
          ]),
      targetUrl,
    ];

    let chromeStderr = "";
    chromeProc = spawn(params.chromePath, chromeArgs, {
      stdio: ["ignore", "ignore", "pipe"],
      windowsHide: true,
    });
    chromeProc.stderr?.on("data", (d: Buffer) => {
      if (chromeStderr.length < 4096) {
        chromeStderr += d.toString("utf8");
      }
    });
    chromeProc.on("error", (err) => {
      settleAttempt({
        ok: false,
        nonBlackPixels: 0,
        totalSampled: 0,
        avgLuminance: 0,
        thumbEncoded: false,
        errorCode: "chrome_spawn_error",
        error: `Chrome launch failed: ${err.message}`,
      });
    });
    chromeProc.on("close", (code) => {
      if (!finished) {
        settleAttempt({
          ok: false,
          nonBlackPixels: 0,
          totalSampled: 0,
          avgLuminance: 0,
          thumbEncoded: false,
          errorCode: "chrome_exited_early",
          error: `Chrome exited prematurely (code=${code}): ${chromeStderr.trim().slice(0, 400)}`,
        });
      }
    });

    timeoutHandle = setTimeout(() => {
      settleAttempt({
        ok: false,
        nonBlackPixels: 0,
        totalSampled: 0,
        avgLuminance: 0,
        thumbEncoded: false,
        errorCode: "timeout",
        error: `Shader bake timed out after ${params.timeoutMs}ms (frames received: ${receivedFrames}/${params.frames})`,
      });
    }, params.timeoutMs);

    const outcome = await attemptPromise;
    if (!outcome.ok) {
      return outcome;
    }

    if (receivedFrames !== params.frames) {
      return {
        ...outcome,
        ok: false,
        errorCode: "incomplete_frames",
        error: `Expected ${params.frames} frames, received ${receivedFrames}`,
      };
    }

    const ladder = buildAdaptiveEncodeLadder({
      width: params.width,
      height: params.height,
      quality: params.quality,
      tryLossless: params.tryLossless,
    });

    let lastEncodeErr = "No encoding step executed";
    let lastBytes = 0;
    let lastStep = ladder[ladder.length - 1];

    for (const step of ladder) {
      const enc = await encodeFrameDirToWebp({
        ffmpegPath: params.ffmpegPath,
        frameDir: tmpFramesDir,
        srcWidth: params.width,
        srcHeight: params.height,
        frames: params.frames,
        fps: params.fps,
        outPath: params.outPath,
        step,
        compressionLevel: params.compressionLevel,
      });

      if (enc.spawnError) {
        return {
          ...outcome,
          ok: false,
          errorCode: "ffmpeg_spawn_error",
          error: `ffmpeg launch failed: ${enc.spawnError}`,
        };
      }
      if (!enc.ok) {
        lastEncodeErr = `ffmpeg failed at ${step.width}x${step.height} ${step.lossless ? "lossless" : `q=${step.quality}`}: ${enc.stderr}`;
        return {
          ...outcome,
          ok: false,
          errorCode: "ffmpeg_failed",
          error: lastEncodeErr,
        };
      }

      lastBytes = enc.byteLength;
      lastStep = step;
      if (enc.byteLength <= TARGET_MAX_WEBP_BYTES) {
        return {
          ...outcome,
          encodedWidth: step.width,
          encodedHeight: step.height,
          encodedQuality: step.lossless ? 100 : step.quality,
          encodedLossless: step.lossless,
        };
      }
    }

    // Fallback: if even the bottom ladder step exceeded 3.8 MiB but still fits hard 4 MiB limit, allow it; otherwise fail cleanly.
    if (lastBytes <= MAX_RASTER_BYTES) {
      return {
        ...outcome,
        encodedWidth: lastStep.width,
        encodedHeight: lastStep.height,
        encodedQuality: lastStep.lossless ? 100 : lastStep.quality,
        encodedLossless: lastStep.lossless,
      };
    }

    return {
      ...outcome,
      ok: false,
      errorCode: "ffmpeg_failed",
      error: `Baked WebP exceeded ${TARGET_MAX_WEBP_BYTES} B target even after adaptive step-down (last: ${lastBytes} B at ${lastStep.width}x${lastStep.height} ${lastStep.lossless ? "lossless" : `q=${lastStep.quality}`})`,
    };
  } finally {
    if (timeoutHandle) clearTimeout(timeoutHandle);
    if (chromeProc && !chromeProc.killed) {
      try {
        chromeProc.kill("SIGKILL");
      } catch {
        // Ignore kill error on already exited process.
      }
    }
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections?.();
    });
    await rmDirWithRetry(tmpProfile);
    await rmDirWithRetry(tmpFramesDir);
  }
}

export function validateBakedWebp(
  buffer: Buffer,
  sampleStats?: { nonBlackPixels: number; totalSampled: number },
): { ok: boolean; errors: string[] } {
  const errors: string[] = [];
  const raster = validateRasterAsset(buffer, "webp");
  if (!raster.ok) {
    errors.push(...raster.errors);
  }
  if (buffer.byteLength > MAX_RASTER_BYTES) {
    errors.push(
      `Baked WebP exceeds 4 MiB limit (${buffer.byteLength} bytes > ${MAX_RASTER_BYTES} bytes)`,
    );
  }
  if (sampleStats && sampleStats.totalSampled > 0 && sampleStats.nonBlackPixels === 0) {
    errors.push("Baked shader produced an all-black frame (0 non-black sampled pixels)");
  }
  return { ok: errors.length === 0, errors };
}

export async function bakeShaderWallpaper(
  options: BakeShaderOptions,
): Promise<BakeShaderResult> {
  const projectRoot = path.resolve(
    options.projectRoot ?? resolveDefaultProjectRoot(),
  );
  const caps = await detectBakeCapabilities(projectRoot);
  if (!caps.ok || !caps.chromePath || !caps.ffmpegPath) {
    return {
      ok: false,
      error: caps.reason ?? "Shader baking environment unavailable",
    };
  }

  let runnerJs: string;
  try {
    runnerJs = await buildRunnerBundle(projectRoot);
  } catch (err) {
    return {
      ok: false,
      error: `Failed to bundle shader runner: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  const animated = options.animated !== false;
  const width = Math.max(64, Math.min(2560, Math.round(options.width ?? DEFAULT_WIDTH)));
  const height = Math.max(64, Math.min(1600, Math.round(options.height ?? DEFAULT_HEIGHT)));
  const frames = animated
    ? Math.max(2, Math.min(240, Math.round(options.frames ?? DEFAULT_FRAMES)))
    : 1;
  const fps = Math.max(1, Math.min(30, Math.round(options.fps ?? DEFAULT_FPS)));
  const quality =
    options.quality !== undefined
      ? Math.max(88, Math.min(100, Math.round(options.quality)))
      : undefined;
  const compressionLevel = Math.max(
    0,
    Math.min(6, Math.round(options.compressionLevel ?? DEFAULT_COMPRESSION_LEVEL)),
  );
  const staticPhase = options.staticPhase ?? 0.25;
  const thumbWidth = options.thumbWidth ?? DEFAULT_THUMB_WIDTH;
  const thumbHeight = options.thumbHeight ?? DEFAULT_THUMB_HEIGHT;
  const thumbQuality = options.thumbQuality ?? DEFAULT_THUMB_QUALITY;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  const backends: Array<"angle-gpu" | "swiftshader"> = ["angle-gpu", "swiftshader"];
  let lastError = "Unknown bake failure";

  for (const backend of backends) {
    const attempt = await runBakeAttempt({
      chromePath: caps.chromePath,
      ffmpegPath: caps.ffmpegPath,
      runnerJs,
      backend,
      config: options.config,
      outPath: options.outPath,
      width,
      height,
      frames,
      fps,
      quality,
      tryLossless: options.tryLossless,
      compressionLevel,
      staticPhase,
      thumbOutPath: options.thumbOutPath,
      thumbWidth,
      thumbHeight,
      thumbQuality,
      timeoutMs,
    });

    if (!attempt.ok) {
      lastError = `[${backend}] ${attempt.error ?? "bake failed"}`;
      // Don't retry if ffmpeg itself failed after Chrome succeeded
      if (attempt.errorCode === "ffmpeg_failed") {
        return { ok: false, error: lastError };
      }
      continue;
    }

    if (!existsSync(options.outPath)) {
      lastError = `[${backend}] Output WebP file was not created at ${options.outPath}`;
      continue;
    }

    const webpBytes = readFileSync(options.outPath);
    const check = validateBakedWebp(webpBytes, {
      nonBlackPixels: attempt.nonBlackPixels,
      totalSampled: attempt.totalSampled,
    });

    if (!check.ok) {
      lastError = `[${backend}] Validation failed: ${check.errors.join("; ")}`;
      // If hardware GPU produced an all-black frame, try SwiftShader fallback!
      continue;
    }

    let thumbByteLength: number | undefined;
    if (options.thumbOutPath) {
      if (!existsSync(options.thumbOutPath)) {
        return {
          ok: false,
          error: `Thumbnail WebP was not created at ${options.thumbOutPath}`,
        };
      }
      const thumbBytes = readFileSync(options.thumbOutPath);
      const thumbCheck = validateBakedWebp(thumbBytes);
      if (!thumbCheck.ok) {
        return {
          ok: false,
          error: `Thumbnail validation failed: ${thumbCheck.errors.join("; ")}`,
        };
      }
      thumbByteLength = thumbBytes.byteLength;
    }

    return {
      ok: true,
      outPath: options.outPath,
      byteLength: webpBytes.byteLength,
      ...(options.thumbOutPath ? { thumbOutPath: options.thumbOutPath, thumbByteLength } : {}),
      backend,
      renderer: attempt.renderer,
      nonBlackPixels: attempt.nonBlackPixels,
      totalSampled: attempt.totalSampled,
      avgLuminance: attempt.avgLuminance,
      width: attempt.encodedWidth ?? width,
      height: attempt.encodedHeight ?? height,
      frames,
      fps,
      quality: attempt.encodedQuality ?? quality ?? DEFAULT_QUALITY,
      lossless: attempt.encodedLossless ?? false,
      compressionLevel,
    };
  }

  return {
    ok: false,
    error: `All WebGL2 backends failed: ${lastError}`,
  };
}
