#!/usr/bin/env node
/**
 * Bake built-in WebGL2 shader presets into seamless animated `.webp` wallpapers
 * in `assets/bundled/` and static `320x200` thumbnails in `assets/bundled/thumbs/`.
 *
 * Usage:
 *   node scripts/bake-shaders.mjs [--only=deep-indigo,alabaster-daylight] [--width=1920] [--height=1200] [--frames=40] [--fps=20] [--quality=96] [--lossless]
 *
 * Note: Requires Node >= 22.6 (or run via `npx tsx scripts/bake-shaders.mjs`) if TypeScript stripping is unavailable.
 */
import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = fileURLToPath(new URL("..", import.meta.url));

function parseArgs(argv) {
  let onlyIds = null;
  let width = 1920;
  let height = 1200;
  let frames = 40;
  let fps = 20;
  let quality = 96;
  let tryLossless = false;
  let forceSize = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg.startsWith("--only=")) {
      onlyIds = new Set(
        arg
          .slice("--only=".length)
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
      );
    } else if (arg === "--only" && i + 1 < argv.length) {
      onlyIds = new Set(
        argv[i + 1]
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
      );
      i += 1;
    } else if (arg.startsWith("--width=")) {
      width = Number.parseInt(arg.slice("--width=".length), 10);
      forceSize = true;
    } else if (arg.startsWith("--height=")) {
      height = Number.parseInt(arg.slice("--height=".length), 10);
      forceSize = true;
    } else if (arg.startsWith("--frames=")) {
      frames = Number.parseInt(arg.slice("--frames=".length), 10);
    } else if (arg.startsWith("--fps=")) {
      fps = Number.parseInt(arg.slice("--fps=".length), 10);
    } else if (arg.startsWith("--quality=")) {
      quality = Number.parseInt(arg.slice("--quality=".length), 10);
    } else if (arg === "--lossless") {
      tryLossless = true;
    } else if (arg === "--help" || arg === "-h") {
      console.log(
        "Usage: node scripts/bake-shaders.mjs [--only=id1,id2] [--width=1920] [--height=1200] [--frames=40] [--fps=20] [--quality=96] [--lossless]",
      );
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return { onlyIds, width, height, frames, fps, quality, tryLossless, forceSize };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));

  // Import TypeScript sources directly (Node >= 22.6 strips TS natively, or via tsx).
  const { BUILT_IN_PRESETS } = await import(
    new URL("../src/engine/presets.ts", import.meta.url).href
  );
  const { bakeShaderWallpaper, detectBakeCapabilities } = await import(
    new URL("../src/server/baker.ts", import.meta.url).href
  );

  const caps = await detectBakeCapabilities(projectRoot);
  if (!caps.ok) {
    console.error(`bake-shaders: environment check failed: ${caps.reason}`);
    process.exit(1);
  }
  console.log(
    `bake-shaders: Chrome="${caps.chromePath}", ffmpeg="${caps.ffmpegPath}" (libwebp_anim=${caps.hasLibwebpAnim})`,
  );

  const bundledDir = path.join(projectRoot, "assets", "bundled");
  const thumbsDir = path.join(bundledDir, "thumbs");
  mkdirSync(bundledDir, { recursive: true });
  mkdirSync(thumbsDir, { recursive: true });

  const targets = [];
  for (const preset of BUILT_IN_PRESETS) {
    if (opts.onlyIds && !opts.onlyIds.has(preset.id)) {
      continue;
    }
    for (const surfaceKey of ["home", "chat", "chatColumn"]) {
      const surface = preset.surfaces[surfaceKey];
      if (!surface || !surface.enabled) continue;
      if (surface.mode !== "shader" || !surface.shader) continue;
      const outFile =
        surface.bundledAsset?.file ?? `${preset.id}-${surfaceKey}.webp`;
      const animated = surface.bundledAsset?.animated !== false;
      const targetW = opts.forceSize ? opts.width : (surface.bundledAsset?.width ?? opts.width);
      const targetH = opts.forceSize ? opts.height : (surface.bundledAsset?.height ?? opts.height);
      targets.push({
        presetId: preset.id,
        surfaceKey,
        shader: surface.shader,
        outFile,
        animated,
        width: targetW,
        height: targetH,
      });
    }
  }

  if (targets.length === 0) {
    console.log("bake-shaders: no matching shader surfaces found to bake.");
    return;
  }

  console.log(`bake-shaders: baking ${targets.length} shader surface(s)...`);

  let failures = 0;
  let totalBytes = 0;
  for (const target of targets) {
    const outPath = path.join(bundledDir, target.outFile);
    const thumbOutPath = path.join(thumbsDir, target.outFile);
    const start = Date.now();

    console.log(
      `  -> ${target.presetId}/${target.surfaceKey} [${target.shader.kind}] -> ${target.outFile} (${target.width}x${target.height}, ${target.animated ? `${opts.frames}f@${opts.fps}fps` : "static"})...`,
    );

    const res = await bakeShaderWallpaper({
      config: target.shader,
      outPath,
      width: target.width,
      height: target.height,
      animated: target.animated,
      frames: target.animated ? opts.frames : 1,
      fps: opts.fps,
      quality: opts.quality,
      tryLossless: opts.tryLossless,
      thumbOutPath,
      thumbWidth: 320,
      thumbHeight: 200,
      thumbQuality: 88,
      projectRoot,
    });

    const elapsedSec = ((Date.now() - start) / 1000).toFixed(1);
    if (!res.ok) {
      failures += 1;
      console.error(
        `  !! FAILED ${target.presetId}/${target.surfaceKey} (${elapsedSec}s): ${res.error}`,
      );
      continue;
    }

    totalBytes += res.byteLength ?? 0;
    const sizeKiB = ((res.byteLength ?? 0) / 1024).toFixed(1);
    const thumbKiB = ((res.thumbByteLength ?? 0) / 1024).toFixed(1);
    const encTag = res.lossless ? "lossless" : `q=${res.quality}`;
    console.log(
      `  OK ${target.outFile}: ${res.width}x${res.height} ${res.frames}f@${res.fps}fps [${encTag}] ${sizeKiB} KiB (${res.byteLength} B), thumb ${thumbKiB} KiB, backend=${res.backend}, nonBlack=${res.nonBlackPixels}/${res.totalSampled}, ${elapsedSec}s`,
    );
    if (!existsSync(outPath) || !existsSync(thumbOutPath)) {
      failures += 1;
      console.error(`  !! Missing expected output files for ${target.outFile}`);
    }
  }
  console.log(`bake-shaders: total WebP size = ${(totalBytes / 1024 / 1024).toFixed(2)} MiB (${totalBytes} B)`);

  if (failures > 0) {
    console.error(`bake-shaders: ${failures} target(s) failed.`);
    process.exit(1);
  }
  console.log(`bake-shaders: completed ${targets.length} target(s) cleanly.`);
}

main().catch((err) => {
  console.error(`bake-shaders: fatal error: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
