---
name: agy-theme-studio
description: Create, edit, bake WebGL2 shaders, validate WCAG AA contrast, configure adaptive live widgets, apply, pin, import/export, and animate visual themes in AGY Theme Studio via MCP tools while keeping chat readability intact.
---

# AGY Theme Studio Agent Skill

Use this skill when the user asks to design, tweak, bake WebGL2 shaders for, switch, pin, import/export, configure live HUD widgets, or visually animate their workspace theme using the AGY Theme Studio MCP server.

## Public MCP Tools

| Tool | Purpose |
| :--- | :--- |
| `open_studio` | Open the interactive AGY Theme Studio UI (`aux_pane` or `global`), optionally focusing `tab`: `presets`, `palette`, `wallpapers`, `reactions`, `pins`, or `widgets`. |
| `list_themes` | Inspect all available presets (`id`, `name`, `mode`, `tags`, `builtIn`), active live slot state, detected chat/session/project context, pins, and watcher status. |
| `get_theme` | Fetch a full theme recipe together with its WCAG AA contrast report and chat readability check. |
| `save_theme` | Create or update a theme using a full recipe, a partial patch on top of `baseThemeId`, WebGL2 shader configs (`mode: "shader"`), `bundledAsset` refs, or custom SVG surfaces (`customSvg` / `svgFragment`). Supports `autoFixContrast` and `allowCenterChatLayers`. |
| `delete_theme` | Remove a custom theme or reset an overridden built-in preset back to defaults. |
| `apply_theme` | Load a preset into its mode's live slot (`live-dark` or `live-light`). Optional `publishStatic: true` also registers it in Appearance presets (up to 30 static presets). |
| `pin_theme` | Pin a preset (or a `{ dark?, light? }` pair) to `scope: "global" | "project" | "session" | "chat"`. Omit `targetId` to target the active detected context. |
| `unpin_theme` | Remove a pin (entire scope entry or a single `mode`) for `global`, `project`, `session`, or `chat`. |
| `trigger_effect` | Fire a one-shot 60 FPS visual pulse (`working`, `done`, `error`, `warning`, `celebrate`, `focus`, `waterRippleUp`, `custom`) with optional `color`, `animation`, `durationMs`, and `autoReturnMs`. |
| `export_theme` | Export a portable JSON theme bundle (inline JSON for recipes and assets <= 512 KiB; disk path for larger custom rasters up to 4 MiB). |
| `import_theme` | Import and sanitize a JSON theme bundle (inline or from disk). Rejects unsafe SVG or oversized assets. |
| `import_local_plugins` | Import installed local theme plugins (for example `calm-space-floating-theme`) into the AGY Theme Studio library as editable recipes. |
| `list_widgets` | List configured external data sources (header values redacted), adaptive live widgets, global enabled state, and latest metric snapshots. |
| `manage_data_source` | Create, update, delete, test, or manually refresh an external data source (`action: "upsert" | "delete" | "test" | "refresh"`) for `httpJson`, `jsonFile`, or `push` feeds. |
| `manage_widget` | Create, update, or delete an adaptive live widget, or toggle global widgets (`action: "upsert" | "delete" | "set_global"`). |
| `push_widget_data` | Push live metric key/value updates for a `push` data source (maintaining a rolling 12-point numeric history) and trigger a debounced live widget update. |
| `get_asset_preview` | *(App tool)* Fetch a base64 data URI preview of a bundled asset (`assets/bundled/` or `assets/bundled/thumbs/`) or uploaded custom asset for Studio UI inspection. |
| `bake_shader_wallpaper` | *(App tool)* Deterministically bake a `ShaderSurfaceConfig` into a seamless animated (or static) `.webp` asset stored in `${PLUGIN_DATA}/custom-assets/` using headless Chrome WebGL2 + `ffmpeg` (`libwebp_anim`), returning a `customAsset` reference ready to attach to a surface. |

## Built-In Preset Fleet (17 Presets)

- **11 Forward-Looping WebGL2 Shader Presets** (`22` animated `.webp` loops pre-baked at `1920x1200 @ 20 fps`, `40` frames / `2.0s` loop, `<= 3.74 MiB` max single file, zero ping-pong reversal; original `layered` compositions preserved on flagship themes):
  - `deep-indigo` (`fluidCaustics` home / `meshGradient` chat + `readingCorridor`), `alabaster-daylight` (`grainGradient` home & chat + `readingCorridor`), `calm-space-observatory` (`smokeRing` / `meshGradient`), `midnight-ridge` (`water` / `meshGradient`), `pixel-dusk` (`flutedGlass` / `meshGradient`), `aurora-silk` (`oklchAurora` / `oklchAurora`), `topographic-dusk` (`warp` / `grainGradient`), `forest-firefly-canopy` (`godRays` / `meshGradient`), `monochrome-ink` (`liquidMetal` / `grainGradient` + `readingCorridor`), `paper-editorial` (`flutedGlass` / `grainGradient`), `bioluminescent-drift` (`neuroNoise` / `meshGradient` + `readingCorridor`).
- **6 Photographic/Painterly Scenic `bundledAsset` Themes** (`12` static matte-graded `1920x1200` WebP pairs with reading-safe center corridors on `chat`, `320x200` thumbs, zero clipart scenes; combined `assets/bundled/` footprint `29.58 MiB` across 34 WebPs + 34 thumbs):
  - `rainy-midnight-glass` (dark), `alpine-starlight-ridge` (dark), `moonlit-coastal-tide` (dark), `kyoto-rain-shrine` (dark), `botanical-sunlit-glass` (light), `sakura-evening-window` (light).

## Workflow Best Practices

1. **Inspect before editing:** Call `list_themes` (and `get_theme` when modifying an existing preset) so you preserve the user's current palette, shader settings, layers, and triggers.
2. **Prefer `baseThemeId` patches:** When making targeted adjustments (accent color, shader palette/speed/vignette tweak, new layer), pass `baseThemeId` plus only the changed `seeds`, `syntax`, `surfaces`, or `triggers` to `save_theme`.
3. **Bake custom shaders before applying live:** When creating or modifying a custom `mode: "shader"` surface, call `bake_shader_wallpaper` to produce a seamless animated `.webp` asset (`<= 4 MiB`), attach the resulting `customAsset` (or update the surface), and then `save_theme` + `apply_theme`.
4. **Never reuse reserved built-in labels:** Do not name themes `Default`, `Default Dark`, `Default Light`, `Legacy Dark`, `Legacy Light`, `Catppuccin`, `Everforest`, `Gruvbox Material`, `Dracula`, `Monokai`, `Nord`, `One Dark Pro`, `One Light`, `Solarized Dark`, `Solarized Light`, `Tokyo Night`, or `Vesper`.
5. **Always report `hostPresetHint` and `seedsChanged`:** `apply_theme` always returns `hostPresetHint` explaining that **Settings > Appearance > Preset -> AGY Theme Studio** (or plugin card **Apply**) must be selected once for live slot updates to display, even when `seedsChanged === false`. When `seedsChanged: true`, also remind the user to click **Apply** so updated base UI `seeds` and `syntax` tokens take effect.

## WCAG AA & Chat Readability Rules

- Maintain WCAG AA contrast: at least **4.5:1** for body text and code (`foreground`, `codeForeground`, `primaryForeground`, core syntax tokens) and **3.0:1** for secondary accents and comments, measured against `background`, `card`, and the worst-case `chat` glow/shader/asset peak.
- For `mode: "shader"` on `chat`, keep `vignette` high (`0.72`-`0.82`) and use deep/muted colors close to `colorBack` (or light pastels close to paper `colorBack` in light themes) so the reading center stays calm and passes WCAG AA.
- For `mode: "bundledAsset"` on `chat`, set accurate `peakOverlayColor` and low `peakOverlayOpacity` (`<= 0.25`).
- If `save_theme` reports contrast `warnings`, adjust the flagged tokens/vignette or pass `autoFixContrast: true` when the user wants automatic AA tuning.
- Keep the central reading column of `chat` clean and legible:
  - Prefer corner/edge glows, `readingVeil`, `mask: "margins"` on `dotGrid`, or `region: "edges" | "top" | "bottom"` on ribbons/contours.
  - Dense central layers in `chat` trigger readability warnings and require explicit `allowCenterChatLayers: true` only when the user specifically requests them.

## Surfaces, WebGL2 Shaders, 16 Layers & Custom SVG

Each theme defines three independent surfaces: `home`, `chat`, and `chatColumn` (ideal for a `readingVeil` or status overlays above shader/raster wallpapers). Each surface supports:
- `mode`: `"shader" | "bundledAsset" | "layered" | "customSvg" | "customAsset"`
- `rendering`: `"auto" | "pixelated"`

### 15 WebGL2 Shader Kinds (Forward-Only Seamless Looping)

Powered by `@paper-design/shaders` (Apache-2.0) + periodic custom GLSL shaders:
- **Paper Shaders (9, dual-phase forward linear crossfade — zero ping-pong):** `meshGradient`, `grainGradient`, `liquidMetal`, `godRays`, `water`, `flutedGlass`, `smokeRing`, `neuroNoise`, `warp`.
- **Custom Periodic GLSL Shaders (2 full + 4 scenic-compat aliases):** `oklchAurora`, `fluidCaustics`, plus `rainWindow`, `starlightHorizon`, `sunlitCanopy`, and `oceanHorizon` (kept as periodic atmospheric fallback kinds while the 6 scenic presets ship photographic/painterly `bundledAsset` WebP artwork).

All shaders share `colors`, `colorBack`, `speed`, `scale`, `distortion`, `swirl`, `softness`, `grain`, `vignette`, `seed`, and optional `params` (including `readingCorridor: 0..0.92` on `chat` surfaces to calm the central reading column while framing margins/horizons).

### 16 Composable SVG Layer Types

- **Abstract & atmospheric:** `auroraMesh`, `dotGrid`, `silkRibbons`, `topographicContours`, `floatingBokeh`, `glidingStreaks`, `readingVeil`.
- **Space, scenic, architecture, weather & water:** `orbitalAstrolabe`, `celestialBody`, `scenicLandscape`, `pixelArtScene`, `starfield`, `weatherAtmosphere` (`rain`, `snow`, `petals`, `embers`, `dustMotes`, `fogDrifts`), `architecturalScene` (`rainyWindow`, `japaneseShrine`, `lighthouseCoast`, `greenhouseGlass`, `cyberAlley`, `desertObservatory`), `waterSurface`.
- **Custom vector scenes:** `svgFragment` (sanitized `<g>` fragment inside a layered scene) or `mode: "customSvg"` for a full hand-crafted SVG scene.

When authoring `customSvg` or `svgFragment`:
- Root must be `<svg xmlns="http://www.w3.org/2000/svg">` with **no** root `viewBox`, `width`, or `height` so responsive `@media` breakpoints receive real panel CSS pixels.
- Animate moving `<mask>` elements with SMIL `<animate>` (not CSS animations) and respect `@media (prefers-reduced-motion: reduce)`.
- Stay strictly under `512 KiB`, valid UTF-8 XML, with zero `<!DOCTYPE>`, `<script>`, `on*=` attributes, `<foreignObject>`, or external `http(s)://` / `file://` references.

## Dual-Mode Pinning

`pin_theme` stores independent `{ dark?, light? }` pairs at every scope with priority:

`chat[mode]` > `session[mode]` > `project[mode]` > `global[mode]`

Pinning only `dark` for a project leaves `light` inheriting from the nearest parent scope.

### 6 Native Hooks, Low-Latency Watcher & Session Detection

- **Hooks (`hooks.json`, `timeout: 5`, fail-open `{}`):** `SessionStart`, `PreInvocation`, `PostInvocation`, `PreToolUse`, `PostToolUse`, `Stop`. Tool classifier maps `command`, `edit`, `browser`, `subagent`, `search`, `mcp`, `git`, `test`, `swarmActivity`, and `planReady`; `PostToolUse` emits `testPassed`, `testFailed`, `toolError`, and `subagentFinished` immediately.
- **Defaults & watcher reliability:** `minSwapGapMs: 250`, `cooldownMs: 1500`, `passiveTranscriptTriggers: true`, `includeChildSessions: true`, debounces (`40ms` annotations / `8ms` runtime), `350ms` unref'd `statSync` poll on `runtime.json`, direct `fs.watch` (`60ms` debounce) on active `transcript.jsonl` + `1500ms` fallback poll.
- **Session detection:** millisecond `seconds + nanos` annotation parsing, read-only SQLite `conversation_summaries` + `conversation_parents` (graceful fallback), subagent exclusion & `sessionRootId` chaining, tie-breaking within `2000ms` by `lastEventAt` / `last_user_input_time` / `CASCADE_RUN_STATUS_RUNNING` instead of alphabetical ID.

## 30 Triggers, 11 Zones, Variability & 24 Optical Animations

- **Dialog, tool & cross-session triggers (30):** `messageSent`, `sessionStart`, `chatSwitched`, `thinkingTurn`, `turnDone`, `turnError`, `turnCanceled`, `toolCall:command`, `toolCall:edit`, `toolCall:browser`, `toolCall:subagent`, `toolCall:search`, `toolCall:mcp`, `toolCall:git`, `toolCall:test`, `testPassed`, `testFailed`, `planReady`, `swarmActivity`, `checkpointCompacted`, `toolError`, `longRunMilestone`, `contextHigh`, `agentCustom`, `firstPromptOfDay`, `subagentFinished`, `burstActivity`, `otherSessionDone` (`edgeBeacon`), `otherSessionError` (`cornerFlare`), `otherSessionSignal` (`horizonShimmer`).
- **Session-scoped reaction routing (`app_update_settings`):** `reactionScope` (`active` | `lockedSession` | `all`), `lockedSessionId`, `includeChildSessions`, and `crossSessionSignals` (`enabled`, `onDone`, `onError`, `onSubagentFinished`, `onLongRun`). Cross-session signals emit a peripheral pulse only — they never hijack the active chat theme or primary `baseStatus`.
- **11 placement zones (`placement`):** `auto`, `composerBottom`, `topEdge`, `leftRail`, `rightRail`, `bothRails`, `corners`, `topCorners`, `bottomCorners`, `perimeter`, `ambientWash`.
- **Variability fields on `TriggerConfig` / `EffectPulse`:** `zoneMode` (`fixed` | `alternate` | `random`), `variationMode` (`fixed` | `cycle` | `random` | `escalate`), `variants` (`AnimationKind[]`), `hueJitterDeg` (`0..45`).
- **Pure-vector 60 FPS animations (24):** `none`, `waterRippleUp`, `sweep`, `halo`, `breathe`, `crossfade`, `dualPulse`, `customSvgEffect`, `prismRefraction`, `emberRise`, `auroraCurtain`, `sonarPing`, `petalDrift`, `edgeBeacon`, `cornerFlare`, `horizonShimmer`, `starlightDrift`, `chromaticWave`, `liquidCausticEdge`, `cometTrace`, `rippleRings`, `silkVeil`, `latticePulse`, `prismSpark`. All built-in effects use pure-vector cubic-Bezier geometry and layered gradients (zero `<feTurbulence>` / `<feDisplacementMap>` filter pixelation).

Use `trigger_effect` intentionally for meaningful milestones rather than rapid repeated pulses — the platform file watcher coalesces updates over ~1-2 seconds.

## External Data Sources & Adaptive Live Widgets

AGY Theme Studio can overlay live, theme-native SVG HUD widgets on `chatColumn` and/or `home` without disturbing `chat` animated `.webp` wallpapers.

- **Data source kinds (`manage_data_source`):**
  - `httpJson`: polls a local JSON endpoint such as `http://127.0.0.1:9000/metrics.json` or `http://127.0.0.1:8080/api/streams` (loopback-only by default; set `allowRemote: true` explicitly for remote HTTPS endpoints; 2 MiB body cap; no shell execution).
  - `jsonFile`: reads a local JSON file (2 MiB cap).
  - `push`: accepts direct metric pushes via `push_widget_data` with a rolling 12-point numeric history per key.
- **Extraction rules:** `jsonPath` (dot/bracket paths), `arrayMatch` (`matchField`/`matchValue` + `valueField`), and `streamLatest` (stream-array JSON `{ data: { result: [{ stream, values }] } }`), plus optional bounded `regex` capture group 1, `scale`, `round`, and `fallback`.
- **Widget styles & placements (`manage_widget`):**
  - 14 pure-vector styles in 3 groups (also exposed via the Studio Visual Style Picker + 4 quick starter chips: `Minimal Line`, `Dual Bars`, `Side Rail`, `Arc Gauge`):
    - **Bars & Strips (5):** `minimalLine`, `thinStrip`, `segmentedBar`, `dualBar`, `hairlineBar`.
    - **Compact & Rails (4):** `microDot`, `floatingText`, `verticalRail`, `glassPill`.
    - **Gauges & HUD (5):** `arcGauge`, `sparkStrip`, `telemetryHud`, `metricCard` (12-bar sparklines), `ringGauge`.
  - Placements: `topLeft`, `topCenter`, `topRight`, `middleLeft`, `center`, `middleRight`, `bottomLeft`, `bottomCenter`, `bottomRight`, `topEdgeBar`, `bottomRail`, and `custom` (with optional `position: { xPct, yPct, anchorX, anchorY, offsetX, offsetY, pinTo }` supporting `columnEdge`, `headerBelow`, `composerTop`, `outerMargin` — percentage-anchored, aspect-safe, responsive `@media` degradation to compact and minimal tiers).
  - Subtitle formats: `raw`, `durationMin` (`287` -> `4h 47m`), `percent` (`98%`), `compactNum` (`1.4k`).
- **Privacy:** Widget configs, headers, and pushed values live strictly inside `${PLUGIN_DATA}/widgets.json`, are never included in `export_theme`, and always have request header values redacted in MCP/UI outputs.
