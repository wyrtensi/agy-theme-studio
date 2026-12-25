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
[![Presets](https://img.shields.io/badge/presets-21%20(15%20WebGL2%20%2B%206%20SVG)-818cf8?style=flat-square)](#visual-showcase)
[![Effects](https://img.shields.io/badge/effects-19%20animations%20%7C%2021%20triggers-22d3ee?style=flat-square)](#session-reaction-routing--cross-session-signals)
[![Widgets](https://img.shields.io/badge/widgets-14%20styles%20%7C%2012%20placements-38bdf8?style=flat-square)](#free-positioned-widgets--external-data-sources)
[![Privacy](https://img.shields.io/badge/privacy-local--first%20%7C%20zero%20telemetry-0f172a?style=flat-square)](#privacy-and-security)

**[English](README.md)** · **[Русский (README.ru.md)](README.ru.md)**

An open-source visual theme studio, **forward-looping 1920&times;1200@20fps WebGL2 shader** and animated SVG wallpaper engine, reading-safe chat corridors, **19 pure-vector optical status effects**, session-scoped reaction routing (**21 triggers**), WCAG AA contrast validation, and **12-anchor free-positioned live HUD widgets** packaged as a single self-contained plugin for Antigravity.

</div>

---

## Visual Showcase

### Curated Preset Fleet (15 Forward-Looping WebGL2 Shaders + 6 Scenic Vector Themes)

![AGY Theme Studio 21 built-in presets gallery](docs/assets/showcase-themes.png)

### Reading-Safe Chat Corridors & Free-Positioned Live Widgets (Dark & Light)

![Reading-safe corridors and adaptive widgets in dark and light modes](docs/assets/showcase-widgets.png)

### 6-Tab Studio UI, Session Routing & Interactive Drag-and-Drop Canvas

![AGY Theme Studio 6-tab UI and draggable widgets workspace](docs/assets/showcase-studio.png)

---

## Architecture

```mermaid
flowchart LR
    subgraph Engine["Theme & Visual Engine"]
        S["WebGL2 Shader Engine (9 Paper + 6 Periodic GLSL)"]
        B["Forward-Loop Baker (Chrome + ffmpeg libwebp_anim)"]
        V["Pure-Vector Optical Effects (19 60fps pulses)"]
        C["WCAG AA Contrast & Auto-Fix Engine"]
        W["Free-Positioned HUD Renderer (12 placements)"]
    end

    subgraph Runtime["Local MCP Plugin Runtime"]
        M["MCP Server (16 public + 7 Studio App tools)"]
        H["Lifecycle Hook (SessionStart / PreInvocation / Stop)"]
        R["Reaction Router (active / lockedSession / all)"]
        UI["6-Tab Studio UI (single-file HTML, CSP none)"]
        DS["Data Sources (httpJson / jsonFile / push)"]
    end

    subgraph Disk["Local Storage & Host Slots"]
        P["PLUGIN_DATA (recipes, pins, widgets.json)"]
        A["assets/bundled (30 WebPs @ 1920x1200 / 20fps)"]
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

## Key Features (v1.0.0)

- **21 Curated Built-In Presets (15 Forward-Looping WebGL2 Shaders + 6 Scenic Vector):**
  - **4 New Non-Abstract Procedural WebGL2 Scenes** (dramatic full-bleed `home`, calm reading-safe `chat` corridor):
    - `rainy-midnight-glass` (dark, `rainWindow`) — staggered continuously falling rain streaks with soft refracted city bokeh.
    - `alpine-starlight-ridge` (dark, `starlightHorizon`) — Milky Way, twinkling stars, 3 layered alpine ridges, and serene lake reflection.
    - `botanical-sunlit-glass` (light, `sunlitCanopy`) — golden morning sunbeams, dappled bokeh, and softly swaying conservatory leaves.
    - `moonlit-coastal-tide` (dark, `oceanHorizon`) — moonlit rolling ocean swells, horizon shimmer, stars, and distant lighthouse beam.
  - **11 Abstract & Atmospheric Shader Presets:**
    - `deep-indigo` (dark, flagship) — `fluidCaustics` on Home, calm `meshGradient` + `readingCorridor` on Chat.
    - `alabaster-daylight` (light, flagship) — warm Scandinavian `grainGradient` on Home and Chat + `readingCorridor`.
    - `calm-space-observatory` (dark), `midnight-ridge` (dark), `pixel-dusk` (dark), `aurora-silk` (dark), `topographic-dusk` (dark), `forest-firefly-canopy` (dark), `monochrome-ink` (dark), `paper-editorial` (light), and `bioluminescent-drift` (dark).
  - **6 Scenic Architectural & Weather Presets (Layered SVG):**
    - `kyoto-rain-shrine`, `lighthouse-storm-coast`, `sunlit-greenhouse`, `neon-rain-alley`, `sakura-evening-window`, and `hearth-observatory`.
- **True Forward-Only Seamless Looping (Zero Ping-Pong):**
  - **6 natively periodic custom GLSL shaders** (`oklchAurora`, `fluidCaustics`, `rainWindow`, `starlightHorizon`, `sunlitCanopy`, `oceanHorizon`) loop smoothly via exact monotonic toroidal phase.
  - **9 `@paper-design/shaders`** (`meshGradient`, `grainGradient`, `liquidMetal`, `godRays`, `water`, `flutedGlass`, `smokeRing`, `neuroNoise`, `warp`) use **dual-phase forward flow crossfade in linear light space** (`fboA`/`fboB` half a cycle apart, equal-power raised cosine) — zero backwards bounce or seam!
  - `gl.LINEAR` texture filtering across all passes and subtle triangular-PDF anti-banding dithering (`<= 0.012`).
- **Reading-Safe Center Corridor (`readingCorridor`):**
  - Expressive full-bleed `home` scenes pair with calm matte central reading/writing corridors on `chat` surfaces framed by luminous margins and horizons (`0–90%` live slider in the `Wallpapers` tab).
- **19 Pure-Vector Optical Animations & 21 Triggers:**
  - Original 13 (`none`, `waterRippleUp`, `sweep`, `halo`, `breathe`, `crossfade`, `dualPulse`, `customSvgEffect`, `prismRefraction`, `emberRise`, `auroraCurtain`, `sonarPing`, `petalDrift`) plus **6 perimeter/edge-safe effects** (`edgeBeacon`, `cornerFlare`, `horizonShimmer`, `starlightDrift`, `chromaticWave`, `liquidCausticEdge`).
  - Built purely with HiDPI cubic-Bezier vector geometry and layered gradients — zero `<feTurbulence>` / `<feDisplacementMap>` filter pixelation.
- **Session-Scoped Reaction Routing & Cross-Session Signals:**
  - Route primary status reactions by `reactionScope` (`active`, `lockedSession`, `all`) with optional `lockedSessionId`.
  - Non-intrusive background signals (`otherSessionDone` -> `edgeBeacon`, `otherSessionError` -> `cornerFlare`, `otherSessionSignal` -> `horizonShimmer`) emit brief peripheral pulses without ever hijacking the active chat theme or primary `baseStatus`.
  - 1-click **Pin to Session**, **Pin to Chat**, **Pin Dark+Light Pair**, **Lock Reactions**, and live status dots on recent sessions.
- **Free-Positioned & Multi-Anchored Adaptive Widgets:**
  - Interactive drag-and-drop preview stage with dashed `50%` X/Y centerlines, edge margin guides, `4%` magnetic snap (`Alt` or `Snap`/`Free` switch to disable), and mock bottom chat composer bar.
  - **14 pure-vector widget styles** in a 3-group **Visual Style Picker** (plus 4 one-click starter chips: `Minimal Line`, `Dual Bars`, `Side Rail`, `Arc Gauge`), 12 placements (9-point grid + `topEdgeBar`, `bottomRail`, `custom`), and 4 `pinTo` targets (`columnEdge`, `headerBelow`, `composerTop`, `outerMargin`).

---

## Bundled Asset Summary

| Metric | Value |
| :--- | :--- |
| Pre-baked shader WebPs | `30` animated loops (`15` presets &times; `home` / `chat`) |
| Resolution & frame rate | All `30` at `1920x1200 @ 20 fps`, `40` frames (`2.0s` forward-only loop) |
| Static thumbnails | `30` files (`320x200` WebP, `81.8 KiB` total) |
| Total `assets/bundled/` size | `36.07 MiB` (max single file `3.74 MiB <= 3.8 MiB` target / `4.0 MiB` hard limit) |

---

## Installation

### Option 1: GitHub Release Zip (Recommended)

1. Download `agy-theme-studio-v1.0.0.zip` from the GitHub Releases page.
2. Extract it into your Antigravity plugins directory so the files sit at:
   - Windows: `%USERPROFILE%\.gemini\config\plugins\agy-theme-studio\`
   - macOS / Linux: `~/.gemini/config/plugins/agy-theme-studio/`
3. Reload plugins (or restart the host app / refresh MCP servers).
4. In **Appearance** settings, select **AGY Theme Studio** and click **Apply** once to activate the live Dark/Light slot pair.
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

## Session Reaction Routing & Cross-Session Signals

Control which conversation drives primary status visuals and whether background sessions emit subtle peripheral alerts:

- **Scopes (`reactionScope`):**
  - `active` *(default)* — tracks strictly the conversation currently open on screen.
  - `lockedSession` — locks primary status/pulses to `lockedSessionId` even when browsing other chats.
  - `all` — follows the most recently active conversation.
- **Cross-Session Signals (`crossSessionSignals`):**
  - Toggle `enabled`, `onDone` (`otherSessionDone` / `edgeBeacon`), `onError` (`otherSessionError` / `cornerFlare`), `onSubagentFinished` (`otherSessionSignal` / `horizonShimmer`), and `onLongRun`.
  - Theme pinning **always** follows the chat on screen — background activity never steals your active theme or mutates primary `baseStatus`.
- **1-Click Session UX:** Use **Pin to Session**, **Pin to Chat**, **Pin Pair** (dark + light together), and **Lock Reactions** right inside `Presets` and `Pins`.

---

## MCP Tools Reference

### Public MCP Tools (16)

| Tool | Description |
| :--- | :--- |
| `open_studio` | Open the 6-tab Studio UI (`aux_pane` or `global`), optionally focusing `presets`, `palette`, `wallpapers`, `reactions`, `pins`, or `widgets`. |
| `list_themes` | List all 21 presets, active live slots, detected project/session/chat context, pins, and watcher state. |
| `get_theme` | Fetch a full theme recipe, WCAG AA contrast report, and chat readability diagnostics. |
| `save_theme` | Create or update a theme via full recipe or `baseThemeId` patch (supports `autoFixContrast` and `allowCenterChatLayers`). |
| `delete_theme` | Delete a custom theme or reset an overridden built-in preset to defaults. |
| `apply_theme` | Load a preset into `live-dark` or `live-light` (optional `publishStatic: true` registers up to 30 Appearance presets). |
| `pin_theme` | Pin a preset or `{ dark?, light? }` pair to `global`, `project`, `session`, or `chat`. |
| `unpin_theme` | Remove a pin entry (or a single mode) from any scope. |
| `trigger_effect` | Fire any of the 19 one-shot 60 FPS pure-vector optical pulses. |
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
- **Requires clicking Apply once:** Base UI palette (`seeds`) and syntax highlighting (`syntax`) changes write immediately to `themes/live-dark.json` / `themes/live-light.json` and activate after clicking **Apply** on **AGY Theme Studio** in Appearance settings (`seedsChanged: true`).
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
