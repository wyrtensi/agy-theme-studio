<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/banner-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/banner-light.png">
  <img alt="AGY Theme Studio" src="docs/assets/banner-dark.png" width="100%">
</picture>

<br/>

[![Version](https://img.shields.io/badge/version-1.0.0-60a5fa?style=flat-square)](package.json)
[![License: MIT](https://img.shields.io/badge/license-MIT-34d399?style=flat-square)](LICENSE)
[![Node](https://img.shields.io/badge/node-%3E%3D20.19%20%7C%2022%2B-339933?style=flat-square&logo=nodedotjs&logoColor=white)](package.json)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178c6?style=flat-square&logo=typescript&logoColor=white)](tsconfig.json)
[![Presets](https://img.shields.io/badge/presets-17%20(11%20WebGL2%20%2B%206%20scenic)-818cf8?style=flat-square)](#visual-showcase)
[![Hooks](https://img.shields.io/badge/hooks-6%20native%20lifecycle-6366f1?style=flat-square)](#6-native-hooks-low-latency-watcher--session-detection)
[![Effects](https://img.shields.io/badge/effects-24%20animations%20%7C%2030%20triggers%20%7C%2011%20zones-22d3ee?style=flat-square)](#session-reaction-routing--cross-session-signals)
[![Widgets](https://img.shields.io/badge/widgets-14%20styles%20%7C%2012%20placements-38bdf8?style=flat-square)](#free-positioned-widgets--external-data-sources)
[![Privacy](https://img.shields.io/badge/privacy-local--first%20%7C%20zero%20telemetry-0f172a?style=flat-square)](#privacy-and-security)

**[English](README.md)** · **[Русский (README.ru.md)](README.ru.md)**

An open-source visual theme studio, **forward-looping 1920&times;1200@20fps WebGL2 shader** and matte photographic scenic wallpaper engine, reading-safe chat corridors, **6 native Antigravity hooks**, **24 pure-vector optical status effects**, **30 triggers** across **11 placement zones** with session-scoped reaction routing, WCAG AA contrast validation, and **14-style, 12-anchor free-positioned live HUD widgets** packaged as a single self-contained plugin for Antigravity.

</div>

---

## Visual Showcase

### Curated Preset Fleet (11 Forward-Looping WebGL2 Shaders + 6 Scenic Themes)

![AGY Theme Studio preset gallery](docs/assets/showcase-themes.png)

### Reading-Safe Chat Corridors & Free-Positioned Live Widgets (Dark & Light)

![Reading-safe corridors and adaptive widgets in dark and light modes](docs/assets/showcase-widgets.png)

### 6-Tab Studio UI, Session Routing & Interactive Drag-and-Drop Canvas

![AGY Theme Studio 6-tab UI and draggable widgets workspace](docs/assets/showcase-studio.png)

---

## Architecture

```mermaid
flowchart LR
    subgraph Engine["Theme & Visual Engine"]
        S["WebGL2 Shader Engine (9 Paper + 2 Periodic GLSL)"]
        B["Forward-Loop Baker & Scenic Processor (WebP)"]
        V["Pure-Vector Effects (24 pulses, 11 zones)"]
        C["WCAG AA Contrast & Auto-Fix Engine"]
        W["Free-Positioned HUD Renderer (14 styles)"]
    end

    subgraph Runtime["Local MCP Plugin Runtime"]
        M["MCP Server (16 public + 7 Studio App tools)"]
        H["6 Native Hooks (Start / Invoke / Tool / Stop)"]
        R["Reaction Router & Session Resolver (SQLite)"]
        UI["6-Tab Studio UI (single-file HTML, CSP none)"]
        DS["Data Sources (httpJson / jsonFile / push)"]
    end

    subgraph Disk["Local Storage & Host Slots"]
        P["PLUGIN_DATA (recipes, pins, widgets.json)"]
        A["assets/bundled (34 WebPs @ 1920x1200)"]
        L["themes/live-dark.json & live-light.json"]
    end

    S --> B --> A
    S --> UI
    C --> M
    DS --> W --> L
    H --> R --> V --> L
    M <--> UI
    M <--> P
    M --> L
```

---

## Key Features

- **17 Curated Built-In Presets (11 WebGL2 Shaders + 6 Photographic/Painterly Scenic Themes):**
  - **6 Scenic `bundledAsset` Themes** (static `1920x1200` matte-graded WebP pairs with smooth **reading-safe center corridors** on `chat`, `320x200` thumbnails, and subtle outer-margin `chatColumn` accents — zero clipart scenes):
    - `rainy-midnight-glass` (dark) — nocturnal rain-streaked architectural glass with soft amber and indigo city lights along the outer margins.
    - `alpine-starlight-ridge` (dark) — twilight alpine ridge under a subtle Milky Way and glacial lake reflection.
    - `moonlit-coastal-tide` (dark) — dark-slate ocean swells under silver moonlight and misty cliff horizon.
    - `kyoto-rain-shrine` (dark) — wet-stone cedar temple garden at twilight in fine rain with warm outer-margin lantern glow.
    - `botanical-sunlit-glass` (light) — frosted conservatory glass with dappled morning light and muted sage botanical silhouettes.
    - `sakura-evening-window` (light) — minimalist timber window framing pale cherry blossoms at golden hour along the margins.
  - **11 Forward-Looping WebGL2 Shader Presets** (animated `1920x1200 @ 20 fps`, 40 frames / 2.0s loop):
    - `deep-indigo` (dark, flagship) — `fluidCaustics` on Home, calm `meshGradient` + `readingCorridor` on Chat.
    - `alabaster-daylight` (light, flagship) — warm Scandinavian `grainGradient` on Home and Chat + `readingCorridor`.
    - `calm-space-observatory` (dark), `midnight-ridge` (dark), `pixel-dusk` (dark), `aurora-silk` (dark), `topographic-dusk` (dark), `forest-firefly-canopy` (dark), `monochrome-ink` (dark), `paper-editorial` (light), and `bioluminescent-drift` (dark).
- **True Forward-Only Seamless Looping (Zero Ping-Pong):**
  - Natively periodic custom GLSL shaders (`oklchAurora`, `fluidCaustics`) loop smoothly via exact monotonic toroidal phase.
  - **9 `@paper-design/shaders`** (`meshGradient`, `grainGradient`, `liquidMetal`, `godRays`, `water`, `flutedGlass`, `smokeRing`, `neuroNoise`, `warp`) use **dual-phase forward flow crossfade in linear light space** (`fboA`/`fboB` half a cycle apart, equal-power raised cosine) — zero backwards bounce or seam.
  - `gl.LINEAR` texture filtering across all passes and subtle triangular-PDF anti-banding dithering (`<= 0.012`).
- **Reading-Safe Center Corridor:**
  - Expressive full-bleed `home` scenes pair with calm matte central reading/writing corridors on `chat` surfaces framed by luminous margins and horizons (live `0–90%` slider for shader chat surfaces; matte-composited WebP corridors for all 6 scenic themes).
- **6 Native Antigravity Hooks & 10-Way Tool Classification:**
  - Registers `SessionStart`, `PreInvocation`, `PostInvocation`, `PreToolUse`, `PostToolUse`, and `Stop` (`timeout: 5`), classifying tool activity into `command`, `edit`, `browser`, `subagent`, `search`, `mcp`, `git`, `test`, `swarmActivity`, and `planReady`.
- **30 Triggers, 24 Pure-Vector Optical Animations, 11 Zones & Variability:**
  - Original 19 animations plus 5 new pure-vector effects (`cometTrace`, `rippleRings`, `silkVeil`, `latticePulse`, `prismSpark`) — zero `<feTurbulence>` / `<feDisplacementMap>` filter pixelation.
  - **11 placement zones** (`auto`, `composerBottom`, `topEdge`, `leftRail`, `rightRail`, `bothRails`, `corners`, `topCorners`, `bottomCorners`, `perimeter`, `ambientWash`) with configurable `zoneMode` (`fixed` | `alternate` | `random`), `variationMode` (`fixed` | `cycle` | `random` | `escalate`), `variants`, and deterministic `hueJitterDeg` (`0..45`).
- **Session-Scoped Reaction Routing & Cross-Session Signals:**
  - Route primary status reactions by `reactionScope` (`active`, `lockedSession`, `all`) with optional `lockedSessionId` and `includeChildSessions: true`.
  - Non-intrusive background signals (`otherSessionDone` -> `edgeBeacon`, `otherSessionError` -> `cornerFlare`, `otherSessionSignal` -> `horizonShimmer`) emit brief peripheral pulses without ever hijacking the active chat theme or primary `baseStatus`.
  - 1-click **Pin to Session**, **Pin to Chat**, **Pin Dark+Light Pair**, **Lock Reactions**, and live status dots on recent sessions.
- **Free-Positioned & Multi-Anchored Adaptive Widgets:**
  - Interactive drag-and-drop preview stage with dashed `50%` X/Y centerlines, edge margin guides, `4%` magnetic snap (`Alt` or `Snap`/`Free` switch to disable), and mock bottom chat composer bar.
  - **14 pure-vector widget styles** in a 3-group **Visual Style Picker** (plus 4 one-click starter chips: `Minimal Line`, `Dual Bars`, `Side Rail`, `Arc Gauge`), 12 placements (9-point grid + `topEdgeBar`, `bottomRail`, `custom`), and 4 `pinTo` targets (`columnEdge`, `headerBelow`, `composerTop`, `outerMargin`).

---

## Bundled Asset Summary

| Metric | Value |
| :--- | :--- |
| Pre-baked shader WebPs | `22` animated loops (`11` shader presets &times; `home` / `chat`, `1920x1200 @ 20 fps`, `40` frames) |
| Scenic photographic/painterly WebPs | `12` static matte-graded assets (`6` scenic presets &times; `home` / `chat`, `1920x1200`, reading-safe center corridors) |
| Static thumbnails | `34` files (`320x200` WebP, `115.3 KiB` total) |
| Total `assets/bundled/` size | `29.58 MiB` (`30,899,802 B` WebPs + `118,030 B` thumbs; max single file `3.74 MiB <= 3.8 MiB` target / `4.0 MiB` hard limit) |

---

## Installation

### Option 1: GitHub Release Zip (Recommended)

1. Download `agy-theme-studio-v1.0.0.zip` from the GitHub Releases page.
2. Extract it into your Antigravity plugins directory so the files sit at:
   - Windows: `%USERPROFILE%\.gemini\config\plugins\agy-theme-studio\`
   - macOS / Linux: `~/.gemini/config/plugins/agy-theme-studio/`
3. Reload plugins (or restart the host app / refresh MCP servers).
4. Select **Settings > Appearance > Preset -> AGY Theme Studio** (or click **Apply** on the plugin card) once so live slot updates display (`hostPresetHint`).
5. Open the Studio from the sidebar or invoke the `open_studio` MCP tool.

### Option 2: Build and Install from Source

```bash
git clone https://github.com/wyrtensi/agy-theme-studio.git
cd agy-theme-studio
npm ci
npm run build
npm run install:local
```

`npm run install:local` copies only clean distributable plugin files (`plugin.json`, `mcp_config.json`, `hooks.json`, `LICENSE`, `README.md`, `README.ru.md`, `dist/`, `skills/`, `assets/logo.svg`, `assets/bundled/`, and initial `themes/` if present) without copying `node_modules` or `.git` and without modifying `${PLUGIN_DATA}`.

Useful developer scripts:

```bash
npm run typecheck         # TypeScript strict check
npm run build             # Bundle server, hook, and single-file Studio UI
npm test                  # Run full unit & privacy test suite
npm run package           # Create release/agy-theme-studio-v1.0.0.zip
node scripts/bake-shaders.mjs
```

---

## 6 Native Hooks, Low-Latency Watcher & Session Detection

AGY Theme Studio ships all 6 native Antigravity lifecycle hooks in `hooks.json` (`timeout: 5`, fail-open `{}` stdout):

- **Hooks:** `SessionStart`, `PreInvocation`, `PostInvocation`, `PreToolUse`, `PostToolUse`, `Stop`.
- **Tool classification (10 categories):** `command`, `edit`, `browser`, `subagent`, `search`, `mcp`, `git`, `test`, `swarmActivity`, and `planReady`. `PostToolUse` emits `testPassed`, `testFailed`, `toolError`, and `subagentFinished` immediately with zero polling delay.
- **Low-latency defaults & Windows reliability:** `minSwapGapMs: 250`, `cooldownMs: 1500`, `passiveTranscriptTriggers: true`, `includeChildSessions: true`, watcher debounces (`40ms` annotations / `8ms` runtime), a `350ms` unref'd `statSync` mtime/size check on `runtime.json` (so atomic `rename` swaps are never dropped on Windows), and direct `fs.watch` (`60ms` debounce) on the active `transcript.jsonl` plus a `1500ms` fallback poll.
- **Accurate session detection:** parses both `seconds` and `nanos` from `last_user_view_time` to millisecond precision; queries read-only `node:sqlite` (`conversation_summaries` and `conversation_parents`, graceful fallback when absent); excludes subagents from top-level selection and resolves `sessionRootId` cleanly up the parent chain; breaks timestamp ties (within `2000ms`) by `lastEventAt`, `last_user_input_time`, and `CASCADE_RUN_STATUS_RUNNING` instead of alphabetical IDs.

## Session Reaction Routing & Cross-Session Signals

Control which conversation drives primary status visuals and whether background sessions emit subtle peripheral alerts:

- **Scopes (`reactionScope`):**
  - `active` *(default)* — tracks strictly the conversation currently open on screen.
  - `lockedSession` — locks primary status/pulses to `lockedSessionId` even when browsing other chats.
  - `all` — follows the most recently active conversation.
- **Child session attribution (`includeChildSessions: true`):** subagent and swarm events belonging to the active `sessionRootId` (or `lockedSessionId`) stay attributed to that session instead of firing as unrelated `otherSession*` alerts.
- **Cross-Session Signals (`crossSessionSignals`):**
  - Toggle `enabled`, `onDone` (`otherSessionDone` / `edgeBeacon`), `onError` (`otherSessionError` / `cornerFlare`), `onSubagentFinished` (`otherSessionSignal` / `horizonShimmer`), and `onLongRun`.
  - Theme pinning **always** follows the chat on screen — background activity never steals your active theme or mutates primary `baseStatus`.
- **30 triggers, 24 animations, 11 placement zones & variability:**
  - New triggers: `toolCall:search`, `toolCall:mcp`, `toolCall:git`, `toolCall:test`, `testPassed`, `testFailed`, `planReady`, `swarmActivity`, `checkpointCompacted`.
  - New pure-vector animations: `cometTrace`, `rippleRings`, `silkVeil`, `latticePulse`, `prismSpark`.
  - Placement zones (`placement`): `auto`, `composerBottom`, `topEdge`, `leftRail`, `rightRail`, `bothRails`, `corners`, `topCorners`, `bottomCorners`, `perimeter`, `ambientWash`.
  - Variability options: `zoneMode` (`fixed` | `alternate` | `random`), `variationMode` (`fixed` | `cycle` | `random` | `escalate`), `variants` (`AnimationKind[]`), and `hueJitterDeg` (`0..45`).
- **1-Click Session UX:** Use **Pin to Session**, **Pin to Chat**, **Pin Pair** (dark + light together), and **Lock Reactions** right inside `Presets` and `Pins`.

---

## MCP Tools Reference

### Public MCP Tools (16)

| Tool | Description |
| :--- | :--- |
| `open_studio` | Open the 6-tab Studio UI (`aux_pane` or `global`), optionally focusing `presets`, `palette`, `wallpapers`, `reactions`, `pins`, or `widgets`. |
| `list_themes` | List all 17 presets, active live slots, detected project/session/chat context, pins, and watcher state. |
| `get_theme` | Fetch a full theme recipe, WCAG AA contrast report, and chat readability diagnostics. |
| `save_theme` | Create or update a theme via full recipe or `baseThemeId` patch (supports `autoFixContrast` and `allowCenterChatLayers`). |
| `delete_theme` | Delete a custom theme or reset an overridden built-in preset to defaults. |
| `apply_theme` | Load a preset into `live-dark` or `live-light` (optional `publishStatic: true` registers up to 30 Appearance presets). |
| `pin_theme` | Pin a preset or `{ dark?, light? }` pair to `global`, `project`, `session`, or `chat`. |
| `unpin_theme` | Remove a pin entry (or a single mode) from any scope. |
| `trigger_effect` | Fire any of the 24 one-shot 60 FPS pure-vector optical pulses (supports optional `placement` zone). |
| `export_theme` | Export a portable JSON theme bundle (inline <= `700 KiB` bundle / `<= 512 KiB` per asset; disk path for larger rasters up to `4 MiB`). |
| `import_theme` | Import and strictly sanitize a JSON theme bundle. |
| `import_local_plugins` | Import installed local theme plugins as editable recipes. |
| `list_widgets` | List configured data sources (headers redacted), widgets, global toggle, and latest metric snapshots. |
| `manage_data_source` | Upsert, delete, test, or refresh `httpJson`, `jsonFile`, or `push` data sources. |
| `manage_widget` | Upsert/delete adaptive widgets or toggle global widget rendering (`set_global`). |
| `push_widget_data` | Push live key/value metrics for a `push` source (rolling 12-point history). |

### Studio App Internal Tools (7)

`app_get_state` (includes `conversationStatuses`), `app_update_settings` (supports `reactionScope`, `lockedSessionId`, partial `crossSessionSignals`), `app_preview_svg`, `app_check_contrast`, `app_upload_asset`, `get_asset_preview`, and `bake_shader_wallpaper`.

---

## Free-Positioned Widgets & External Data Sources

Widgets overlay `chatColumn` and/or `home`, leaving animated `chat` WebP wallpapers untouched. The **Widgets** tab provides a 3-group **Visual Style Picker** (with miniature inline SVG silhouettes) and **4 quick 1-click starter chips** (`Minimal Line`, `Dual Bars`, `Side Rail`, `Arc Gauge`).

### 14 Pure-Vector Widget Styles

| Group | Styles | Notes |
| :--- | :--- | :--- |
| **Bars & Strips (5)** | `minimalLine`, `thinStrip`, `segmentedBar`, `dualBar`, `hairlineBar` | Zero-chrome progress lines, slim strips, 10-block LED bars, stacked dual bars, and composer-width hairlines. |
| **Compact & Rails (4)** | `microDot`, `floatingText`, `verticalRail`, `glassPill` | Nano dot pills, borderless halo typography, vertical margin edge rails, and frosted glass capsules. |
| **Gauges & HUD (5)** | `arcGauge`, `sparkStrip`, `telemetryHud`, `metricCard`, `ringGauge` | 180-deg SVG arcs, inline sparkline strips, corner-bracket HUDs, 12-bar sparkline cards, and circular ring gauges. |

- **9-Point Anchor Grid:** `topLeft`, `topCenter`, `topRight`, `middleLeft`, `center`, `middleRight`, `bottomLeft`, `bottomCenter`, `bottomRight`
- **Edge Rails:** `topEdgeBar`, `bottomRail`
- **Free Position:** `custom` with `position: { xPct, yPct, anchorX, anchorY, offsetX, offsetY, pinTo }`
- **Pin Targets (`pinTo`):** `columnEdge`, `headerBelow`, `composerTop`, `outerMargin`

### Example Local Data Source (`httpJson`)

```json
{
  "id": "local-status",
  "name": "Local Status Feed",
  "enabled": true,
  "kind": "httpJson",
  "url": "http://127.0.0.1:8080/status.json",
  "pollIntervalMs": 15000,
  "timeoutMs": 3000,
  "extract": [
    { "key": "quota", "mode": "jsonPath", "path": "quota.remainingPct", "round": 0, "fallback": 0 },
    { "key": "latencyMs", "mode": "jsonPath", "path": "build.latencyMs", "round": 0, "fallback": 0 },
    { "key": "cacheHit", "mode": "jsonPath", "path": "cache.hitPct", "round": 0, "fallback": 0 }
  ]
}
```

> **Note:** `httpJson` sources are restricted to loopback hosts (`127.0.0.1`, `localhost`, `::1`, `[::1]`) by default unless `allowRemote: true` is explicitly enabled.

---

## Platform Behavior (Transparent Expectations)

- **Live immediately (no Apply needed):** Wallpapers (SVG and baked/bundled animated WebP), automatic project/session/chat atmosphere switching, pure-vector 60 FPS status pulses, cross-session peripheral signals, and live widget overlays.
- **First-time host activation (`hostPresetHint`):** **Settings > Appearance > Preset -> AGY Theme Studio** (or plugin card **Apply**) must be selected once for live slot updates to display. `apply_theme` always returns `hostPresetHint` even when `seedsChanged === false`.
- **Requires clicking Apply once after palette edits:** Base UI palette (`seeds`) and syntax highlighting (`syntax`) changes write immediately to `themes/live-dark.json` / `themes/live-light.json` and activate after clicking **Apply** on **AGY Theme Studio** in Appearance settings (`seedsChanged: true`).
- **Watcher latency (~1–2s):** Because the host coalesces disk writes over ~1–2s, AGY Theme Studio performs a single atomic A/B slot swap per transition and executes all 60 FPS motion natively inside WebP loops and SVG animations.
- **Node.js requirements:** Node `>= 22.5` is recommended for built-in read-only `node:sqlite` parent-session resolution (Node `>= 20.19` falls back gracefully using subagent metadata files). Local Chrome/Chromium and `ffmpeg` (`libwebp_anim`) are only needed when re-baking custom shaders via `bake_shader_wallpaper` or `scripts/bake-shaders.mjs`.

---

## Privacy and Security

- **Local-only metadata:** Reads only local workspace paths and conversation metadata to resolve active chat/project context. Conversation content is never logged, exported, or sent over the network.
- **Zero telemetry:** Studio UI ships as a single-file bundle with strict `default-src 'none'` CSP and zero external font/script/style fetches.
- **Redacted, sandboxed data sources:** Widget configurations live strictly inside `${PLUGIN_DATA}/widgets.json`, are excluded from `export_theme`, redact all request header values in UI/MCP responses, block prototype-pollution keys, cap responses/files at `2 MiB`, and never execute shell commands.
- **Strict asset sanitization:** Rejects `<!DOCTYPE>`, `<!ENTITY>`, `<script>`, `on*=` attributes, `<foreignObject>`, external `http(s)://`/`file://` URLs, oversized SVGs (`> 512 KiB`), GIFs, and invalid/spoofed raster headers (`> 4 MiB`).
- **Path safety & atomic writes:** Blocks path traversal and symlink escapes; persists files via temp-file + atomic `rename`.

---

## Attribution & License

- **Plugin code:** MIT License — see [LICENSE](LICENSE).
- **Bundled GLSL fragment shaders** (`meshGradient`, `grainGradient`, `liquidMetal`, `godRays`, `water`, `flutedGlass`, `smokeRing`, `neuroNoise`, `warp`): `@paper-design/shaders` (Paper Shaders, Copyright 2026 Paper), licensed under the **Apache License, Version 2.0**.
