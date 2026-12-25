#!/usr/bin/env node
/**
 * Build matte-graded 1920x1200 WebP scenic wallpaper pairs (`<id>-home.webp`,
 * `<id>-chat.webp`) and 320x200 thumbnails (`thumbs/<id>-*.webp`) from raw
 * high-resolution scenic artworks.
 *
 * Uses only Node.js built-ins + local `ffmpeg` (`libwebp`), zero extra npm
 * dependencies. All child processes run with `windowsHide: true`.
 *
 * Usage:
 *   node scripts/build-scenic-assets.mjs --input-dir=/path/to/raw [--only=id1,id2] [--preview-dir=/path/to/previews]
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const PROJECT_ROOT = fileURLToPath(new URL("..", import.meta.url));
const WIDTH = 1920;
const HEIGHT = 1200;
const THUMB_WIDTH = 320;
const THUMB_HEIGHT = 200;
const MAX_HOME_BYTES = 900 * 1024;
const MAX_CHAT_BYTES = 450 * 1024;

export const SCENIC_SPECS = [
  {
    id: "rainy-midnight-glass",
    mode: "dark",
    background: "#0b101b",
    foreground: "#edf2fa",
    homeEdgeMatte: 0.04,
    homeCenterMatte: 0.14,
    chatOuterMatte: 0.22,
    chatCenterMatte: 0.88,
  },
  {
    id: "alpine-starlight-ridge",
    mode: "dark",
    background: "#090d18",
    foreground: "#edf1fa",
    homeEdgeMatte: 0.03,
    homeCenterMatte: 0.12,
    chatOuterMatte: 0.2,
    chatCenterMatte: 0.88,
  },
  {
    id: "moonlit-coastal-tide",
    mode: "dark",
    background: "#081119",
    foreground: "#ebf3f7",
    homeEdgeMatte: 0.04,
    homeCenterMatte: 0.13,
    chatOuterMatte: 0.22,
    chatCenterMatte: 0.88,
  },
  {
    id: "kyoto-rain-shrine",
    mode: "dark",
    background: "#0d1019",
    foreground: "#f0ece6",
    homeEdgeMatte: 0.04,
    homeCenterMatte: 0.14,
    chatOuterMatte: 0.22,
    chatCenterMatte: 0.88,
  },
  {
    id: "botanical-sunlit-glass",
    mode: "light",
    background: "#f5f5f0",
    foreground: "#1c211b",
    homeEdgeMatte: 0.04,
    homeCenterMatte: 0.14,
    chatOuterMatte: 0.24,
    chatCenterMatte: 0.9,
  },
  {
    id: "sakura-evening-window",
    mode: "light",
    background: "#f7f4f1",
    foreground: "#231820",
    homeEdgeMatte: 0.04,
    homeCenterMatte: 0.14,
    chatOuterMatte: 0.2,
    chatCenterMatte: 0.9,
    preserveTopFrame: 0.082,
    preserveBottomFrame: 0.082,
  },
];

function parseArgs(argv) {
  let inputDir = null;
  let outDir = path.join(PROJECT_ROOT, "assets", "bundled");
  let previewDir = null;
  let onlyIds = null;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg.startsWith("--input-dir=")) {
      inputDir = arg.slice("--input-dir=".length);
    } else if (arg === "--input-dir" && i + 1 < argv.length) {
      inputDir = argv[++i];
    } else if (arg.startsWith("--out-dir=")) {
      outDir = arg.slice("--out-dir=".length);
    } else if (arg === "--out-dir" && i + 1 < argv.length) {
      outDir = argv[++i];
    } else if (arg.startsWith("--preview-dir=")) {
      previewDir = arg.slice("--preview-dir=".length);
    } else if (arg === "--preview-dir" && i + 1 < argv.length) {
      previewDir = argv[++i];
    } else if (arg.startsWith("--only=")) {
      onlyIds = new Set(
        arg
          .slice("--only=".length)
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
      );
    } else if (arg === "--only" && i + 1 < argv.length) {
      onlyIds = new Set(
        argv[++i]
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
      );
    } else if (arg === "--help" || arg === "-h") {
      console.log(
        "Usage: node scripts/build-scenic-assets.mjs --input-dir=<dir> [--only=id1,id2] [--out-dir=assets/bundled] [--preview-dir=<dir>]",
      );
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  if (!inputDir) {
    throw new Error("Missing required --input-dir=<dir> pointing to raw scenic artwork files.");
  }
  return { inputDir, outDir, previewDir, onlyIds };
}

function resolveFfmpeg() {
  const candidate = process.env.FFMPEG_PATH || "ffmpeg";
  const check = spawnSync(candidate, ["-hide_banner", "-encoders"], {
    encoding: "utf8",
    windowsHide: true,
  });
  if (check.error || check.status !== 0) {
    throw new Error(
      `ffmpeg not available (${check.error?.message ?? `exit ${check.status}`})`,
    );
  }
  if (!/\blibwebp\b/.test(check.stdout)) {
    throw new Error("ffmpeg is missing the libwebp encoder");
  }
  return candidate;
}

function parseHexRgb(hex) {
  const clean = hex.trim().replace(/^#/, "");
  return [
    Number.parseInt(clean.slice(0, 2), 16),
    Number.parseInt(clean.slice(2, 4), 16),
    Number.parseInt(clean.slice(4, 6), 16),
  ];
}

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function relativeLuminance(r, g, b) {
  const lin = (c) => {
    const n = c / 255;
    return n <= 0.04045 ? n / 12.92 : Math.pow((n + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrastRatioRgb(fg, bg) {
  const l1 = relativeLuminance(fg[0], fg[1], fg[2]);
  const l2 = relativeLuminance(bg[0], bg[1], bg[2]);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function hash01(x, y, salt) {
  let n = Math.imul(x + 374761393, 668265263) ^ Math.imul(y + 1274126177, 2246822519) ^ salt;
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function findSourceFile(inputDir, id) {
  for (const ext of [".png", ".webp", ".jpg", ".jpeg"]) {
    const candidate = path.join(inputDir, `${id}${ext}`);
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

function decodeCoverRgba(ffmpeg, srcPath) {
  const vf = `scale=${WIDTH}:${HEIGHT}:force_original_aspect_ratio=increase:flags=lanczos,crop=${WIDTH}:${HEIGHT}`;
  const res = spawnSync(
    ffmpeg,
    [
      "-v",
      "error",
      "-i",
      srcPath,
      "-vf",
      vf,
      "-frames:v",
      "1",
      "-f",
      "rawvideo",
      "-pix_fmt",
      "rgba",
      "pipe:1",
    ],
    {
      maxBuffer: WIDTH * HEIGHT * 4 + 1024 * 1024,
      windowsHide: true,
    },
  );
  if (res.error || res.status !== 0) {
    throw new Error(
      `ffmpeg decode failed for ${path.basename(srcPath)}: ${res.stderr?.toString("utf8") || res.error?.message}`,
    );
  }
  const expected = WIDTH * HEIGHT * 4;
  if (res.stdout.length !== expected) {
    throw new Error(
      `Unexpected raw RGBA byte count for ${path.basename(srcPath)}: got ${res.stdout.length}, expected ${expected}`,
    );
  }
  return res.stdout;
}

function buildHomeRgba(src, spec) {
  const out = Buffer.allocUnsafe(src.length);
  const [bgR, bgG, bgB] = parseHexRgb(spec.background);
  const edgeMatte = spec.homeEdgeMatte;
  const centerDelta = spec.homeCenterMatte - spec.homeEdgeMatte;

  for (let y = 0; y < HEIGHT; y += 1) {
    const v = (y + 0.5) / HEIGHT;
    const dy = (v - 0.5) * 1.15;
    for (let x = 0; x < WIDTH; x += 1) {
      const u = (x + 0.5) / WIDTH;
      const dx = (u - 0.5) * 1.38;
      const dist = Math.hypot(dx, dy);
      const centerWeight = 1 - smoothstep(0.18, 0.92, dist);
      const alpha = clamp(edgeMatte + centerDelta * centerWeight, 0, 0.35);
      const inv = 1 - alpha;

      // Triangular-PDF dither (+/- 0.5 lsb) prevents 8-bit matte banding
      const dither = (hash01(x, y, 17) + hash01(x, y, 53) - 1.0) * 0.65;

      const idx = (y * WIDTH + x) * 4;
      out[idx] = clamp(Math.round(src[idx] * inv + bgR * alpha + dither), 0, 255);
      out[idx + 1] = clamp(Math.round(src[idx + 1] * inv + bgG * alpha + dither), 0, 255);
      out[idx + 2] = clamp(Math.round(src[idx + 2] * inv + bgB * alpha + dither), 0, 255);
      out[idx + 3] = 255;
    }
  }
  return out;
}

function buildChatRgba(src, spec) {
  const out = Buffer.allocUnsafe(src.length);
  const [bgR, bgG, bgB] = parseHexRgb(spec.background);
  const fgRgb = parseHexRgb(spec.foreground);
  const outerMatte = spec.chatOuterMatte;
  const centerMatte = spec.chatCenterMatte;

  // Precompute 1D horizontal raised-cosine corridor across center ~55%
  const horizCorridor = new Float64Array(WIDTH);
  for (let x = 0; x < WIDTH; x += 1) {
    const u = (x + 0.5) / WIDTH;
    const dx = Math.abs(u - 0.5) * 2.0; // 0 at center, 1 at outer border
    // Full calm across center ~44%, smooth cosine falloff through 88%, artwork shines on outer edges
    const t = clamp((dx - 0.44) / (0.88 - 0.44), 0, 1);
    horizCorridor[x] = 0.5 + 0.5 * Math.cos(Math.PI * t);
  }

  let minCenterContrast = Number.POSITIVE_INFINITY;
  let contrastSum = 0;
  let contrastSamples = 0;

  const topFrame = spec.preserveTopFrame ?? 0;
  const bottomFrame = spec.preserveBottomFrame ?? 0;

  for (let y = 0; y < HEIGHT; y += 1) {
    const v = (y + 0.5) / HEIGHT;
    // Slight top/bottom breathing room while keeping the full reading corridor calm;
    // optionally preserves crisp horizontal architectural window rails at top/bottom edges.
    let vMask = 0.86 + 0.14 * smoothstep(0.0, 0.12, v) * smoothstep(0.0, 0.1, 1.0 - v);
    let edgeMul = 1.0;
    if (topFrame > 0 || bottomFrame > 0) {
      const topOpen = topFrame > 0 ? smoothstep(topFrame * 0.88, topFrame * 1.38, v) : 1.0;
      const botOpen = bottomFrame > 0 ? smoothstep(bottomFrame * 0.88, bottomFrame * 1.38, 1.0 - v) : 1.0;
      const interior = topOpen * botOpen;
      vMask = interior;
      edgeMul = 0.15 + 0.85 * interior;
    }
    const inVertReadingZone = v >= 0.12 && v <= 0.88;

    for (let x = 0; x < WIDTH; x += 1) {
      const corridor = horizCorridor[x];
      const alpha = clamp(
        outerMatte * edgeMul + (centerMatte - outerMatte * edgeMul) * corridor * vMask,
        0,
        0.95,
      );
      const inv = 1 - alpha;
      const dither = (hash01(x, y, 97) + hash01(x, y, 193) - 1.0) * 0.75;

      const idx = (y * WIDTH + x) * 4;
      const r = clamp(Math.round(src[idx] * inv + bgR * alpha + dither), 0, 255);
      const g = clamp(Math.round(src[idx + 1] * inv + bgG * alpha + dither), 0, 255);
      const b = clamp(Math.round(src[idx + 2] * inv + bgB * alpha + dither), 0, 255);
      out[idx] = r;
      out[idx + 1] = g;
      out[idx + 2] = b;
      out[idx + 3] = 255;

      // Sample every 8th pixel inside the center 52% reading zone for WCAG verification
      if (inVertReadingZone && (x & 7) === 0 && (y & 7) === 0) {
        const dx = Math.abs((x + 0.5) / WIDTH - 0.5) * 2.0;
        if (dx <= 0.52) {
          const ratio = contrastRatioRgb(fgRgb, [r, g, b]);
          if (ratio < minCenterContrast) minCenterContrast = ratio;
          contrastSum += ratio;
          contrastSamples += 1;
        }
      }
    }
  }

  return {
    rgba: out,
    minCenterContrast,
    avgCenterContrast: contrastSamples > 0 ? contrastSum / contrastSamples : 0,
  };
}

function encodeWebpFromRgba(ffmpeg, rgba, outPath, qualitySteps, maxBytes) {
  let lastBytes = 0;
  let chosenQuality = qualitySteps[qualitySteps.length - 1];

  for (const q of qualitySteps) {
    const res = spawnSync(
      ffmpeg,
      [
        "-v",
        "error",
        "-y",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgba",
        "-s",
        `${WIDTH}x${HEIGHT}`,
        "-i",
        "pipe:0",
        "-c:v",
        "libwebp",
        "-quality",
        String(q),
        "-compression_level",
        "6",
        "-preset",
        "picture",
        outPath,
      ],
      {
        input: rgba,
        windowsHide: true,
      },
    );
    if (res.error || res.status !== 0) {
      throw new Error(
        `ffmpeg webp encode failed for ${path.basename(outPath)} (q=${q}): ${res.stderr?.toString("utf8") || res.error?.message}`,
      );
    }
    const size = statSync(outPath).size;
    lastBytes = size;
    chosenQuality = q;
    if (size <= maxBytes) {
      return { bytes: size, quality: q };
    }
  }

  throw new Error(
    `${path.basename(outPath)} exceeded budget (${lastBytes} B > ${maxBytes} B even at q=${chosenQuality})`,
  );
}

function encodePngPreview(ffmpeg, rgba, outPath) {
  const res = spawnSync(
    ffmpeg,
    [
      "-v",
      "error",
      "-y",
      "-f",
      "rawvideo",
      "-pix_fmt",
      "rgba",
      "-s",
      `${WIDTH}x${HEIGHT}`,
      "-i",
      "pipe:0",
      "-frames:v",
      "1",
      outPath,
    ],
    {
      input: rgba,
      windowsHide: true,
    },
  );
  if (res.error || res.status !== 0) {
    throw new Error(
      `ffmpeg preview encode failed for ${path.basename(outPath)}: ${res.stderr?.toString("utf8") || res.error?.message}`,
    );
  }
}

function encodeThumbnail(ffmpeg, sourceWebpPath, thumbPath) {
  const res = spawnSync(
    ffmpeg,
    [
      "-v",
      "error",
      "-y",
      "-i",
      sourceWebpPath,
      "-vf",
      `scale=${THUMB_WIDTH}:${THUMB_HEIGHT}:flags=lanczos`,
      "-c:v",
      "libwebp",
      "-quality",
      "88",
      "-compression_level",
      "6",
      "-preset",
      "picture",
      thumbPath,
    ],
    { windowsHide: true },
  );
  if (res.error || res.status !== 0) {
    throw new Error(
      `ffmpeg thumbnail encode failed for ${path.basename(thumbPath)}: ${res.stderr?.toString("utf8") || res.error?.message}`,
    );
  }
  return statSync(thumbPath).size;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const ffmpeg = resolveFfmpeg();

  const thumbsDir = path.join(opts.outDir, "thumbs");
  mkdirSync(opts.outDir, { recursive: true });
  mkdirSync(thumbsDir, { recursive: true });
  if (opts.previewDir) {
    mkdirSync(opts.previewDir, { recursive: true });
  }

  const targets = opts.onlyIds
    ? SCENIC_SPECS.filter((s) => opts.onlyIds.has(s.id))
    : SCENIC_SPECS;

  if (targets.length === 0) {
    console.log("build-scenic-assets: no matching scenic presets.");
    return;
  }

  const summary = [];
  for (const spec of targets) {
    const srcPath = findSourceFile(opts.inputDir, spec.id);
    if (!srcPath) {
      throw new Error(`Missing raw source image for "${spec.id}" in ${opts.inputDir}`);
    }

    const srcRgba = decodeCoverRgba(ffmpeg, srcPath);
    const homeRgba = buildHomeRgba(srcRgba, spec);
    const chatResult = buildChatRgba(srcRgba, spec);

    if (chatResult.minCenterContrast < 4.5) {
      throw new Error(
        `WCAG AA center-corridor contrast failed for "${spec.id}": min=${chatResult.minCenterContrast.toFixed(2)}:1 (< 4.5:1)`,
      );
    }

    const homeOut = path.join(opts.outDir, `${spec.id}-home.webp`);
    const chatOut = path.join(opts.outDir, `${spec.id}-chat.webp`);
    const homeThumbOut = path.join(thumbsDir, `${spec.id}-home.webp`);
    const chatThumbOut = path.join(thumbsDir, `${spec.id}-chat.webp`);

    const homeEnc = encodeWebpFromRgba(
      ffmpeg,
      homeRgba,
      homeOut,
      [92, 90, 88, 84, 80],
      MAX_HOME_BYTES,
    );
    const chatEnc = encodeWebpFromRgba(
      ffmpeg,
      chatResult.rgba,
      chatOut,
      [88, 86, 84, 80, 76, 72],
      MAX_CHAT_BYTES,
    );
    const homeThumbBytes = encodeThumbnail(ffmpeg, homeOut, homeThumbOut);
    const chatThumbBytes = encodeThumbnail(ffmpeg, chatOut, chatThumbOut);

    if (opts.previewDir) {
      encodePngPreview(ffmpeg, homeRgba, path.join(opts.previewDir, `${spec.id}-home.png`));
      encodePngPreview(ffmpeg, chatResult.rgba, path.join(opts.previewDir, `${spec.id}-chat.png`));
    }

    const row = {
      id: spec.id,
      homeKiB: (homeEnc.bytes / 1024).toFixed(1),
      homeQ: homeEnc.quality,
      chatKiB: (chatEnc.bytes / 1024).toFixed(1),
      chatQ: chatEnc.quality,
      homeThumbKiB: (homeThumbBytes / 1024).toFixed(1),
      chatThumbKiB: (chatThumbBytes / 1024).toFixed(1),
      minCenterContrast: chatResult.minCenterContrast.toFixed(2),
      avgCenterContrast: chatResult.avgCenterContrast.toFixed(2),
    };
    summary.push(row);
    console.log(
      `OK ${row.id}: home=${row.homeKiB} KiB (q=${row.homeQ}), chat=${row.chatKiB} KiB (q=${row.chatQ}), thumbs=${row.homeThumbKiB}/${row.chatThumbKiB} KiB, centerWCAG=${row.minCenterContrast}:1 (avg ${row.avgCenterContrast}:1)`,
    );
  }

  if (opts.previewDir) {
    writeFileSync(
      path.join(opts.previewDir, "manifest.json"),
      JSON.stringify(summary, null, 2),
      "utf8",
    );
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (err) {
    console.error(
      `build-scenic-assets: ${err instanceof Error ? err.message : String(err)}`,
    );
    process.exit(1);
  }
}
