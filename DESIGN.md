# AGY Theme Studio v1.0.0 — Design System & UI Specification

**Target**: AGY Theme Studio MCP App (`src/ui/**`)  
**Scope**: Complete visual architecture, host-bound design tokens, motion choreography, responsive layout rules (`380px` aux pane to `1440px` wide pane), and component specs for all 6 workspaces (`Presets`, `Palette`, `Wallpapers`, `Reactions`, `Pins`, `Widgets`) in Dark and Light modes.

---

## 0. Flagship Defaults & Media Architecture

- **Flagship Theme Pair & Non-Abstract Scenes**: `deep-indigo` (dark, `fluidCaustics`), `alabaster-daylight` (light, `grainGradient`), plus 4 procedural non-abstract WebGL2 scenes: `rainy-midnight-glass` (`rainWindow`), `alpine-starlight-ridge` (`starlightHorizon`), `botanical-sunlit-glass` (`sunlitCanopy`), and `moonlit-coastal-tide` (`oceanHorizon`). Total built-in fleet: **21 presets** (**15** shader presets + **6** scenic SVG presets).
- **Baked WebGL2 Shader Spec (Forward-Only Seamless Looping)**: `30` seamless animated WebP loops rendered deterministically at `1920x1200 @ 20 fps` (`40` frames, `2.0s` loop, `<= 3.74 MiB` per file, `36.07 MiB` total incl. `30` `320x200` thumbs). Uses linear-space dual-phase forward flow crossfade for `@paper-design/shaders` kinds and natively periodic toroidal phase for all 6 custom GLSL shaders (`oklchAurora`, `fluidCaustics`, `rainWindow`, `starlightHorizon`, `sunlitCanopy`, `oceanHorizon`) — **zero ping-pong reversal**.
- **Reading-Safe Center Corridor (`readingCorridor`)**: Expressive full-bleed `home` scenes pair with calm matte central reading/writing corridors on `chat` surfaces framed by luminous margins/horizons (`0..90%` slider in `Wallpapers` tab).
- **Pure-Vector Optical Status Effects (19 Animations / 21 Triggers)**: All 19 one-shot pulse effects (original 13 + 6 perimeter/edge-safe: `edgeBeacon`, `cornerFlare`, `horizonShimmer`, `starlightDrift`, `chromaticWave`, `liquidCausticEdge`) use native-HiDPI multi-layered vector cubic-Bezier geometry and layered gradients — zero `<feTurbulence>` / `<feDisplacementMap>` raster filter bottlenecks.
- **Session-Scoped Reaction Routing & Cross-Session Signals**: `reactionScope` (`active` | `lockedSession` | `all`), optional `lockedSessionId`, and non-intrusive peripheral pulses (`otherSessionDone`, `otherSessionError`, `otherSessionSignal`) that never hijack the active chat theme or `baseStatus`.

---

## 1. Design Philosophy: Calm Matte Precision Instrument

Theme Studio sits inside an IDE/agent host (`380px` auxiliary side pane up to `1440px` wide tab). Because the user is evaluating color palettes, GPU shaders, and atmospheric artwork, the studio chrome itself must be **recessed, optically neutral, low-noise, and razor-crisp** — closer to Linear, Raycast, and Figma's inspector panels than a generic SaaS dashboard.

### Non-Negotiable Visual Rules

1. **Zero Card-in-Card Nesting**: Never place bordered mini-cards inside bordered panels inside bordered containers. Use at most **one** structural container boundary per region, and separate internal items using `1px` hairlines (`--border-subtle`), spacing rhythm, or a subtle tonal shift (`--surface-0` vs `--surface-1`).
2. **Zero Badge Soup**: Never display 4–5 pill badges on a gallery card or list row. Show at most **one** primary status signal (e.g., an active `Live` indicator dot) and reserve warning badges strictly for genuine issues (e.g., failing WCAG AA contrast).
3. **Zero Button Soup**: Gallery cards expose at most **two** visible actions (`Apply`, `Edit`) plus one compact overflow menu (`...`) containing secondary/destructive actions (`Publish Static`, `Duplicate`, `Export JSON`, `Reset` / `Delete`).
4. **Zero Emoji in Chrome**: All UI chrome uses `14px` or `16px` inline SVG stroke icons (`stroke-width="1.5"`, `stroke-linecap="round"`, `stroke-linejoin="round"`).
5. **Tabular Numerics Everywhere**: Every hex value, WCAG ratio, slider readout, byte budget, resolution label, and millisecond timing uses `font-variant-numeric: tabular-nums` so live scrubbing never jitters layout horizontally.
6. **100% Host-Bound Theming**: Every background, text, border, and focus ring binds to Antigravity host CSS variables (`--color-background-*`, `--color-text-*`, `--color-border-*`, `--color-ring-primary`, `--font-sans`) with calibrated matte fallbacks for standalone preview.

---

## 2. Token Architecture (Dark & Light)

All UI tokens live in `src/ui/styles.css` under `:root, [data-theme="dark"]` and `[data-theme="light"]`.

### 2.1 Surface, Text, Border & Semantic Tokens

```css
:root,
[data-theme="dark"] {
  /* Host-bound surfaces */
  --surface-0: var(--color-background-primary, #0e1117);
  --surface-1: var(--color-background-secondary, #141821);
  --surface-2: var(--color-background-tertiary, #1b212e);
  --surface-hover: color-mix(in srgb, var(--surface-2) 72%, var(--text-primary) 4%);
  --surface-active: color-mix(in srgb, var(--surface-2) 84%, var(--accent) 12%);
  --surface-glass: color-mix(in srgb, var(--surface-0) 86%, transparent);

  /* Host-bound typography */
  --text-primary: var(--color-text-primary, #e9edf5);
  --text-secondary: var(--color-text-secondary, #9aa4ba);
  --text-tertiary: var(--color-text-tertiary, #6d7891);

  /* Host-bound hairline borders */
  --border-subtle: var(--color-border-secondary, rgba(148, 163, 200, 0.09));
  --border-default: var(--color-border-primary, rgba(148, 163, 200, 0.16));
  --border-strong: color-mix(in srgb, var(--border-default) 65%, var(--text-primary) 18%);

  /* Accent & interactive focus */
  --accent: var(--color-ring-primary, #6c8cff);
  --accent-fg: #ffffff;
  --accent-soft: var(--color-background-info, rgba(108, 140, 255, 0.13));
  --accent-border: var(--color-border-info, rgba(108, 140, 255, 0.38));

  /* Semantic statuses */
  --status-info-bg: var(--color-background-info, rgba(108, 140, 255, 0.12));
  --status-info-fg: var(--color-text-info, #93b0ff);
  --status-info-border: var(--color-border-info, rgba(108, 140, 255, 0.34));

  --status-success-bg: var(--color-background-success, rgba(74, 222, 128, 0.12));
  --status-success-fg: var(--color-text-success, #6ee7a0);
  --status-success-border: var(--color-border-success, rgba(74, 222, 128, 0.32));

  --status-warning-bg: var(--color-background-warning, rgba(251, 191, 36, 0.13));
  --status-warning-fg: var(--color-text-warning, #fcd34d);
  --status-warning-border: var(--color-border-warning, rgba(251, 191, 36, 0.32));

  --status-danger-bg: var(--color-background-danger, rgba(248, 113, 113, 0.13));
  --status-danger-fg: var(--color-text-danger, #fca5a5);
  --status-danger-border: var(--color-border-danger, rgba(248, 113, 113, 0.34));

  /* Elevation (recessed matte, never muddy) */
  --shadow-xs: 0 1px 1px rgba(0, 0, 0, 0.24);
  --shadow-card: 0 1px 2px rgba(0, 0, 0, 0.28), 0 0 0 1px var(--border-subtle);
  --shadow-card-hover: 0 8px 24px -8px rgba(0, 0, 0, 0.52), 0 0 0 1px var(--border-strong);
  --shadow-popover: 0 12px 32px -6px rgba(0, 0, 0, 0.58), 0 0 0 1px var(--border-default);
}

[data-theme="light"] {
  --surface-0: var(--color-background-primary, #f6f7fa);
  --surface-1: var(--color-background-secondary, #ffffff);
  --surface-2: var(--color-background-tertiary, #eceff5);
  --surface-hover: color-mix(in srgb, var(--surface-2) 65%, var(--text-primary) 3%);
  --surface-active: color-mix(in srgb, var(--surface-1) 88%, var(--accent) 10%);
  --surface-glass: color-mix(in srgb, var(--surface-0) 88%, transparent);

  --text-primary: var(--color-text-primary, #141925);
  --text-secondary: var(--color-text-secondary, #4b556b);
  --text-tertiary: var(--color-text-tertiary, #737e96);

  --border-subtle: var(--color-border-secondary, rgba(20, 25, 37, 0.08));
  --border-default: var(--color-border-primary, rgba(20, 25, 37, 0.13));
  --border-strong: color-mix(in srgb, var(--border-default) 70%, var(--text-primary) 18%);

  --accent: var(--color-ring-primary, #2f5edb);
  --accent-fg: #ffffff;
  --accent-soft: var(--color-background-info, rgba(47, 94, 219, 0.09));
  --accent-border: var(--color-border-info, rgba(47, 94, 219, 0.30));

  --status-info-bg: var(--color-background-info, rgba(47, 94, 219, 0.09));
  --status-info-fg: var(--color-text-info, #244db8);
  --status-info-border: var(--color-border-info, rgba(47, 94, 219, 0.28));

  --status-success-bg: var(--color-background-success, rgba(22, 128, 61, 0.09));
  --status-success-fg: var(--color-text-success, #166534);
  --status-success-border: var(--color-border-success, rgba(22, 128, 61, 0.26));

  --status-warning-bg: var(--color-background-warning, rgba(180, 83, 9, 0.09));
  --status-warning-fg: var(--color-text-warning, #9a4a09);
  --status-warning-border: var(--color-border-warning, rgba(180, 83, 9, 0.26));

  --status-danger-bg: var(--color-background-danger, rgba(185, 28, 28, 0.09));
  --status-danger-fg: var(--color-text-danger, #b91c1c);
  --status-danger-border: var(--color-border-danger, rgba(185, 28, 28, 0.26));

  --shadow-xs: 0 1px 2px rgba(15, 23, 42, 0.05);
  --shadow-card: 0 1px 2px rgba(15, 23, 42, 0.06), 0 0 0 1px var(--border-subtle);
  --shadow-card-hover: 0 10px 26px -10px rgba(15, 23, 42, 0.16), 0 0 0 1px var(--border-strong);
  --shadow-popover: 0 12px 30px -6px rgba(15, 23, 42, 0.16), 0 0 0 1px var(--border-default);
}
```

### 2.2 Typography Scale

```css
:root {
  --font-ui: var(--font-sans, "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif);
  --font-mono: ui-monospace, "Cascadia Code", "JetBrains Mono", Consolas, monospace;
}
```

| Role | Size | Weight | Line Height | Tracking | Usage |
|---|---|---|---|---|---|
| `text-eyebrow` | `10.5px` | `600` | `1.3` | `+0.06em` uppercase | Inspector section labels, precedence tags |
| `text-micro` | `11px` | `500` | `1.35` | `+0.01em` | Status pills, metadata strips, shortcut hints |
| `text-mono` | `11.5px` | `400` | `1.4` | `0` (`tabular-nums`) | Hex inputs, WCAG ratios, byte sizes, target IDs, slider readouts |
| `text-control` | `12px` | `500` | `1.35` | `0` | Buttons, segmented pills, field labels, selects |
| `text-body` | `13px` | `400` / `500` | `1.45` | `-0.005em` | Row titles, descriptions, trigger labels, body copy |
| `text-card-title` | `13.5px` | `600` | `1.3` | `-0.012em` | Preset card titles, scope headers |
| `text-brand` | `14px` | `600` | `1.25` | `-0.015em` | Header brand title (`AGY Theme Studio`), panel headings |

### 2.3 Spacing Scale & Corner Radii

Strict `4px` spatial rhythm (`2px` allowed only for hairline offsets and segmented control insets):

```css
:root {
  --space-1: 4px;
  --space-2: 8px;
  --space-3: 12px;
  --space-4: 16px;
  --space-5: 20px;
  --space-6: 24px;

  --radius-xs: 4px;    /* color dots, micro chips, segmented active thumb */
  --radius-sm: 6px;    /* buttons, inputs, selects, swatch rows */
  --radius-md: 10px;   /* gallery cards, drawers, popover menus */
  --radius-lg: 12px;   /* live preview stages, modal sheets */
  --radius-pill: 999px;/* switches, filter pills, status dots */
}
```

### 2.4 Surface & Border Hierarchy

| Layer | Background | Border | Shadow | Allowed Children |
|---|---|---|---|---|
| **L0 — Canvas** | `--surface-0` | none | none | Sticky header, main workspace, toolbar |
| **L1 — Primary Section / Card** | `--surface-1` | `1px solid var(--border-subtle)` | `--shadow-xs` (hover: `--shadow-card-hover` on interactive cards only) | Flat rows separated by `1px solid var(--border-subtle)`, never bordered sub-cards |
| **L2 — Recessed Well / Segmented Track / Stage** | `--surface-0` (inside L1) or `--surface-2` (for controls) | `1px solid var(--border-subtle)` | none | Code preview, expanded trigger tray, live shader canvas, segmented buttons |
| **L3 — Floating Popover / Toast** | `--surface-1` | `1px solid var(--border-default)` | `--shadow-popover` | Overflow menu (`...`), toast notifications |

---

## 3. Motion Choreography (Emil Kowalski Aligned)

Motion must feel **immediate, crisp, and interruptible** — never decorative, bouncy, or sluggish.

```css
:root {
  /* Deceleration curves — zero overshoot */
  --ease-out-expo: cubic-bezier(0.22, 1, 0.36, 1);
  --ease-out-quart: cubic-bezier(0.25, 1, 0.5, 1);

  /* Crisp duration tiers */
  --dur-micro: 150ms;   /* color/border/opacity hover, button press */
  --dur-ui: 190ms;      /* card hover lift, switch thumb, segmented tab, active rail */
  --dur-panel: 240ms;   /* drawer/accordion expand, popover enter, toast enter */
}
```

### Interaction Motion Rules

- **Interactive buttons (`.btn`)**: `transition: background-color var(--dur-micro) var(--ease-out-quart), border-color var(--dur-micro) var(--ease-out-quart), color var(--dur-micro) var(--ease-out-quart), transform 120ms var(--ease-out-expo);` — on `:active:not(:disabled)`, apply `transform: scale(0.98)`.
- **Preset gallery cards (`.preset-card`)**: On `:hover`, `transform: translateY(-2px); box-shadow: var(--shadow-card-hover); border-color: var(--border-strong);` over `190ms var(--ease-out-expo)`. Never animate layout dimensions.
- **Segmented control / Tab indicator**: Active tab rail animates color/opacity in `170ms var(--ease-out-expo)`.
- **Toggle switch (`.switch`)**: Thumb translates `translateX(12px)` in `160ms var(--ease-out-expo)`; track background fades in `150ms var(--ease-out-quart)`.
- **Accordion / Trigger parameter tray / Import-Export drawer**: Use CSS grid row collapse (`grid-template-rows: 0fr` to `1fr`) + inner `opacity: 0 -> 1` in `220ms var(--ease-out-expo)` (never `max-height` hacks).
- **Overflow popover (`.overflow-menu`)**: Enters with `opacity: 0; transform: translateY(-4px) scale(0.98)` -> `opacity: 1; transform: translateY(0) scale(1)` over `160ms var(--ease-out-expo)` with `transform-origin: top right`.
- **Toasts (`.toast`)**: Enter `translateY(8px) scale(0.98)` -> `0` in `200ms var(--ease-out-expo)`; exit `opacity: 0` in `150ms var(--ease-out-quart)`.
- **Reduced Motion Compliance**:
  ```css
  @media (prefers-reduced-motion: reduce) {
    *,
    *::before,
    *::after {
      animation-duration: 0.01ms !important;
      animation-iteration-count: 1 !important;
      transition-duration: 0.01ms !important;
      scroll-behavior: auto !important;
    }
    .preset-card:hover {
      transform: none;
    }
  }
  ```
  Additionally, `mountLiveShaderCanvas` listens to `window.matchMedia("(prefers-reduced-motion: reduce)")` and defaults the Wallpapers stage `reducedMotion` state to `true` when OS reduced motion is active, rendering a crisp static frame at `phase = 0` without running a `requestAnimationFrame` loop.

---

## 4. Responsive Layout Grid & Breakpoints

Theme Studio renders cleanly from `380px` (`aux_pane`) to `1440px` (`wide pane`), with zero horizontal page scroll (`overflow-x: hidden` on `html, body`, `min-width: 0` on all grid/flex children).

| Tier | Viewport Width | Shell Padding | Presets Grid | Wallpapers Split | Palette Split | Reactions / Pins |
|---|---|---|---|---|---|---|
| **Compact (`aux_pane`)** | `<= 520px` | Header `8px 12px 0`, Main `12px` | `1fr` (single column, full `16:10` cards) | Single col: Sticky preview on top (max-h `220px`), Inspector below | Single col: Preview+Contrast top or collapsible, 1-col token rows | Single-line rows wrap metadata cleanly; Pin rows stack `[Target]` above `[Dark | Light]` 2-col row |
| **Narrow Split** | `521px – 760px` (`<= 760px`) | Header `10px 14px 0`, Main `14px` | `repeat(auto-fill, minmax(230px, 1fr))` (2 cols) | Single col: Preview stage on top (`order: -1`), Inspector below | Single col: 2-col token grid, Preview+Contrast stacked | Trigger timeline single col; Pin rows 2-line compact |
| **Medium** | `761px – 959px` | Header `10px 16px 0`, Main `16px` | `repeat(auto-fill, minmax(256px, 1fr))` (2–3 cols) | Single col (preview top) or 2-col at `>= 960px` | Single col (3-col token grid) | Full inline trigger rows & 4-col pin rows |
| **Wide Studio** | `>= 960px` (capped at `1440px` centered) | Header `12px 20px 0`, Main `16px 20px 24px` | `repeat(auto-fill, minmax(276px, 1fr))` (3–4 cols) | 2-col split: **Left sticky preview `minmax(0, 1.15fr)`**, **Right inspector `minmax(360px, 430px)`** | 2-col split: **Left token groups `minmax(0, 1.1fr)`**, **Right sticky IDE+WCAG `minmax(350px, 0.9fr)`** | Max-width `1080px` centered readable measure for timeline & pin matrix |

---

## 5. Global Shell & Chrome

### 5.1 Sticky Header (`.studio-header`)

- `position: sticky; top: 0; z-index: 30; background: var(--surface-glass); backdrop-filter: blur(12px); border-bottom: 1px solid var(--border-subtle);`
- **Row 1 (`.studio-header__top`, height `40px`)**:
  - **Left (`.studio-brand`)**: `16px` studio vector mark (`--accent`) + `AGY Theme Studio` (`14px`, `600`) + subtle active-theme status chip (`.active-chip`: `6px` theme primary color dot + theme name + muted `Dark`/`Light` text, clickable to jump to `Wallpapers`). On `<= 520px`, truncate theme name cleanly (`max-width: 130px; text-overflow: ellipsis`).
  - **Right (`.studio-header__actions`)**: Connection dot indicator (`6px` green dot + `Live` text on `> 520px`, dot with `title` tooltip on `<= 520px`), `Refresh` ghost icon button (`28x28px`), and `EN / RU` compact ghost button (`28px` height).
- **Row 2 (`.studio-tabs`, height `36px`)**:
  - 6 tabs: `Presets`, `Palette`, `Wallpapers`, `Reactions`, `Pins`, `Widgets`.
  - Clean text-only tabs (optional `13px` icon hidden on `<= 520px` so all 6 tabs fit cleanly at `380px` with minimal/zero scroll!).
  - Padding: `8px 10px` (`8px 8px` at `<= 520px`), `font-size: 12.5px`, `font-weight: 500`, `color: var(--text-secondary)`, active `color: var(--text-primary)` with `2px` bottom bar (`--accent`, `border-radius: 2px 2px 0 0`).
  - Keyboard: `ArrowLeft` / `ArrowRight` / `Home` / `End` move focus across `role="tab"` items.

### 5.2 Global Banners (`.studio-banners`)

- Rendered only when active (`seedsChanged`, `modeMismatch`, `readOnlyPluginRoot`).
- Flat `1px` tinted ribbon (`padding: 8px 12px`, `border-radius: var(--radius-sm)`, `font-size: 12px`), single inline icon + concise message + `Dismiss` ghost icon button on right. Never taller than 2 lines on desktop.

---

## 6. Workspace Specifications (All 6 Tabs)

### 6.1 Tab 1: `Presets` (Gallery)

**Goal**: Showcase shaders and atmospheric scenes like a curated creative library — artwork first, zero chrome clutter.

#### Toolbar (`.presets-toolbar`)
- Left: Single segmented filter strip (`.segmented`) with 6 filters:
  - `All` | `Shaders` | `Scenes` | `Dark` | `Light` | `Custom`
  - (`Shaders` matches themes where `surfaces.home.mode === "shader"` or `surfaces.chat.mode === "shader"` or tag `"shader"`; `Scenes` matches `bundledAsset` scenic themes or scenic SVG layers.)
  - On `<= 520px`, filter strip scrolls horizontally with `scrollbar-width: none` and edge fade mask; search input drops cleanly to full-width row 2.
- Right: Compact search input (`width: 180px`, expands to `220px` on `:focus`, inline magnifying glass SVG, clear button) + single `Import` button/dropdown (`Import JSON`, `Import Local Plugins`) to eliminate dual-button toolbar clutter.

#### Hero Preset Card (`.preset-card`)
- Surface: `--surface-1`, `border-radius: var(--radius-md)`, `box-shadow: var(--shadow-card)`, `overflow: hidden`.
- Selected state (`.preset-card--selected`): `box-shadow: 0 0 0 1.5px var(--accent), var(--shadow-card)`.
- **Hero Media (`aspect-ratio: 16 / 10`, `.preset-card__hero`)**:
  - Displays the full-bleed `home` artwork (`320x200` bundled `.webp` thumbnail via `get_asset_preview`, offscreen shader snapshot via `renderShaderToDataUrl`, or compiled SVG Home scene). No ugly 50/50 split with fake bars.
  - **Subtle bottom gradient scrim**: `linear-gradient(to top, rgba(0,0,0,0.45) 0%, transparent 45%)` only when needed for chip legibility.
  - **Top-left live indicator** (shown ONLY if theme is currently active in dark or light live slot): translucent dark glass pill (`backdrop-filter: blur(8px)`, `rgba(14,17,23,0.72)`, `6px` glowing `--status-success-fg` dot + `Live`).
  - **Top-right mode & type micro-tag**: Subtle translucent pill showing a single clean label (`Shader` / `Scene` / `Optical`) + `11px` Moon/Sun icon.
  - **Bottom-right Home/Chat peek toggle** (appears on card `:hover` or `:focus-within`, always visible on touch): tiny 2-state pill (`Home` | `Chat`) that swaps the hero image between `home` and `chat` surface previews in-place.
- **Card Body (`.preset-card__body`, `padding: 12px`, `gap: 8px`)**:
  - **Title Row**: Theme name (`13.5px`, `600`, single-line ellipsis) on left; **4-dot palette preview** (`background`, `card`, `foreground`, `primary` — `10px` circles, `-2px` overlap with `1.5px solid var(--surface-1)` ring) on right.
  - **Meta/Description Row**: Single-line muted description (`12px`, `color: var(--text-secondary)`, `-webkit-line-clamp: 1` or `2`). If `contrast.pass === false`, append an inline amber warning dot (`! AA`) next to the palette strip — zero green "WCAG AA" badge noise on every passing card.
  - **Action Row (`.preset-card__actions`)**:
    - Primary button: `Apply` (`btn--primary btn--sm`, `flex: 1`) — or `Active` subtle checkmark state when already live in current host mode; or `Apply Dark` / `Apply Light` (`btn--subtle`) when host mode differs.
    - Quick-pin bar on active preset header provides 1-click **Pin to Session** and **Pin to Chat**, and cards currently pinned to the active session/chat display a subtle `Pinned` badge.
    - The 4 non-abstract WebGL2 scenes (`rainy-midnight-glass`, `alpine-starlight-ridge`, `botanical-sunlit-glass`, `moonlit-coastal-tide`) appear cleanly under both `Shaders` and `Scenes` filters.
    - Secondary button: `Edit` (`btn--ghost btn--sm`) — selects theme and switches to `Wallpapers` (or `Palette`).
    - Overflow button (`...`, `28x28px` `btn--ghost btn--icon`, `aria-haspopup="menu"`, `aria-expanded`): opens `.overflow-menu` popover containing:
      - `Edit Palette`
      - `Edit Wallpapers`
      - `Publish Static Preset` (shows checkmark if `isPublished`)
      - `Duplicate`
      - `Export JSON`
      - *(1px hairline divider)*
      - `Reset to Default` (for built-in) or `Delete Theme` (`.overflow-menu__item--danger`, for custom)

---

### 6.2 Tab 2: `Wallpapers` (60 FPS WebGL2 / Art Stage + Focused Inspector)

**Goal**: Make Wallpapers feel like a real-time shader & scene studio with zero re-mount flicker during slider drags.

#### Top Sub-Toolbar (`.workspace-bar`)
- Left: Theme selector (`select`, `max-width: 200px`) + Surface segmented switcher (`Home` | `Chat` | `ChatColumn`).
- Right: `Apply to Live Slot` (`btn--primary btn--sm`).

#### Split Layout (`.workspace-split--wallpapers`)
- `>= 960px`: `grid-template-columns: minmax(0, 1.15fr) minmax(360px, 430px); gap: 16px; align-items: start;`
  - Left column (`.stage-col`): `position: sticky; top: 92px;`
  - Right column (`.inspector-col`): scrollable inspector stack.
- `<= 959px`: single column; `.stage-col` stays on top (`order: -1`).

#### Left Column: Sticky Live Preview Stage (`.stage-card`)
- Single clean L1 surface (`--surface-1`, `border-radius: var(--radius-lg)`, `border: 1px solid var(--border-subtle)`, `overflow: hidden`).
- **Stage Header (`.stage-card__bar`, `padding: 8px 12px`, `border-bottom: 1px solid var(--border-subtle)`)**:
  - Left: Active engine indicator (`6px` accent dot + `WebGL2 · 60fps` or `Art Scene · WebP` or `Optical SVG`).
  - Center/Right: **Viewport Width Toggle** (`.segmented`, 3 crisp presets):
    - `Wide` (`1280px`) | `Split` (`760px`) | `Compact` (`380px`)
  - Far Right: Two compact `26px` icon toggles:
    - `Chat Overlay` toggle (overlays 2 subtle mock chat message cards over the stage so the user evaluates real reading contrast over shaders/art)
    - `Reduced Motion` toggle (pauses live WebGL2/SVG animation and shows static fallback frame)
- **Stage Viewport (`.stage-viewport`)**:
  - Centered inside a dark/neutral matte framing well (`--surface-0`, `padding: 12px`, subtle dot-grid backdrop).
  - Frame scales smoothly to fit container width while maintaining true aspect proportions (`1920x1200` native / `1280x800` logical for `Wide`, `760x680` for `Split`, `380x640` clamped to max-height `440px` for `Compact`).
  - **Shader Mode (`mode === "shader"`)**: Mounts exactly **one** `<canvas class="stage-canvas">` controlled by `mountLiveShaderCanvas(canvas, shaderConfig)`. Every slider/color input calls `controller.updateConfig(next)` synchronously on `input` — **never** triggers full DOM rerender! `controller.dispose()` runs on surface/mode/tab teardown.
  - **Art Scene Mode (`mode === "bundledAsset"`)**: Renders `<img class="stage-img">` from `get_asset_preview` with live CSS `opacity`, `image-rendering` (`auto` / `pixelated`), live Reading Veil overlay `<div>`, and optional Weather SVG overlay `<img>`.
  - **Optical SVG / Custom SVG / Upload Image**: Renders compiled SVG or uploaded raster with live scaling.
- **Stage Footer (`.stage-card__meta`, `padding: 7px 12px`, `border-top: 1px solid var(--border-subtle)`, `font-size: 11px`, `tabular-nums`)**:
  - Left: Surface mode + active width (`1280px`) + file/SVG budget (`312 KiB / 4.0 MiB` or `38.4 KiB / 512 KiB`).
  - Right: Optional inline warning pill if Chat Readability Guard triggers (with 1-click inline override checkbox drawer).

#### Right Column: Focused Inspector (`.inspector-pane`)
- Single unified L1 container (`--surface-1`, `border-radius: var(--radius-lg)`, `border: 1px solid var(--border-subtle)`). Internal sections are divided strictly by `1px solid var(--border-subtle)` — **no nested panels**.
- **Section 1 — Surface Mode Switcher (`.mode-switcher`)**:
  - 5-item segmented/pill strip (`overflow-x: auto` on `<= 520px`):
    1. `Shader` (`mode: "shader"`)
    2. `Art Scene` (`mode: "bundledAsset"`)
    3. `Optical SVG` (`mode: "layered"`)
    4. `Custom SVG` (`mode: "customSvg"`)
    5. `Upload` (`mode: "customAsset"`)
  - Directly below: compact inline row with `Surface Enabled` pill switch (`.switch`) + `Opacity` inline hairline slider (`0.05..1.00`) + `Rendering` (`Smooth` | `Pixelated`, shown for `bundledAsset`, `layered`, `customAsset`).

- **Mode A: `Shader (GPU)` Inspector (`surface.mode === "shader"`)**:
  1. **Shader Kind Gallery (`.shader-grid`)**:
     - `grid-template-columns: repeat(3, minmax(0, 1fr))` (`repeat(2, 1fr)` on `<= 520px`), `gap: 8px`.
     - `15` `16:10` shader tiles (9 `@paper-design/shaders`: `meshGradient`, `grainGradient`, `liquidMetal`, `godRays`, `water`, `flutedGlass`, `smokeRing`, `neuroNoise`, `warp`; plus 6 natively periodic custom GLSL scenes: `oklchAurora`, `fluidCaustics`, `rainWindow`, `starlightHorizon`, `sunlitCanopy`, `oceanHorizon`).
     - Thumbnails generated lazily via the **single shared offscreen WebGL2 context** (`renderShaderToDataUrl(presetPreviewConfig, 160, 100, 0.25)`), cached in memory by `kind + mode`.
     - Selected tile: `box-shadow: 0 0 0 2px var(--accent)`, crisp bottom-left label (`11px`, `500`, white on soft dark bottom scrim).
  2. **Color Stops (`2–6` stops) & Backdrop (`.stop-bar`)**:
     - Live horizontal gradient bar (`height: 10px`, `border-radius: var(--radius-pill)`) reflecting current `colors[]`.
     - Below it: horizontal row of `28px` circular swatch controls (click opens native color picker; hover shows subtle `x` remove button when `colors.length > 2`) + `+` circle button (disabled at 6 colors) + hairline vertical divider + `Back` (`colorBack`) swatch control with tooltip.
  3. **Shader Parameters Grid (`.slider-grid`, 2-column on `>= 420px`, 1-column on `< 420px`, `gap: 12px 14px`)**:
     - Custom thin-track hairline range sliders (`.studio-range`, `4px` track with filled progress via CSS `--pct` custom property, `12px` solid thumb that grows to `14px` on `:hover`/`:active`):
       - `Speed` (`0.05 – 2.00`, step `0.05`, unit `x`)
       - `Scale` (`0.20 – 4.00`, step `0.05`, unit `x`)
       - `Distortion` (`0.00 – 1.50`, step `0.02`)
       - `Swirl` (`0.00 – 1.50`, step `0.02`)
       - `Softness` (`0.00 – 1.00`, step `0.02`)
       - `Grain` (`0.00 – 0.35`, step `0.01`)
       - `Vignette` (`0.00 – 0.85`, step `0.02`)
       - `Reading Corridor` (`0 – 90%`, step `1%`, `params.readingCorridor` on `chat` shader surfaces) — calms central reading column while framing margins/horizons.
       - `Seed`: compact inline stepper (`input[type="number"]`, `tabular-nums`) + `Shuffle` icon button (`26x26px`) to randomize seed.
  4. **Sticky Inspector Action Footer (`.inspector-footer`)**:
     - `border-top: 1px solid var(--border-subtle)`, `padding: 12px`, `background: var(--surface-1)`.
     - Top inline row: compact `Animated Loop` vs `Static Frame` segmented toggle (`animated: true | false`) + brief helper text (`Seamless WebP -> live slot`).
     - Primary full-width CTA: **`Bake & Apply WebP`** (`btn--primary btn--lg`, calls `bake_shader_wallpaper` -> persists asset -> applies live).
     - **Baking state**: Button shows subtle inline spinner + `Baking WebP...` + `2px` hairline progress bar along top edge of footer; if backend reports missing Chrome/ffmpeg capability, shows clean inline `--status-warning` callout with exact message (no broken silent state).

- **Mode B: `Bundled WebP` Inspector (`surface.mode === "bundledAsset"`)**:
  1. **Bundled Asset Picker (`.scene-grid`)**:
     - `grid-template-columns: repeat(2, minmax(0, 1fr))`, `gap: 8px`.
     - Displays existing bundled preset `.webp` wallpapers (`assets/bundled/*-{home,chat}.webp` with `assets/bundled/thumbs/*.webp` previews) when present; hides or skips the picker cleanly when no standalone art scene files are bundled.
  2. **Scene Controls (hairline-separated rows)**:
     - `Opacity` slider (`0.05 – 1.00`)
     - `Reading Veil` toggle switch + collapsible `Center Calm Width` (`40% – 85%`) & `Veil Strength` (`0.00 – 0.90`) sliders
     - `Rendering` segmented toggle (`Auto Smooth` | `Crisp Pixel`)
     - `Weather Overlay` pill strip (`None`, `Rain`, `Snow`, `Petals`, `Embers`, `Dust`, `Fog`) + when active, inline `Density` and `Overlay Opacity` sliders (compiles lightweight optical weather layer over the scene without touching the WebP)
     - Compact WCAG Peak readout (`Peak tint #0e1118 @ 32%` + status dot).

- **Mode C: `Optical SVG` Inspector (`surface.mode === "layered"`)**:
  - **Layer Stack (`.layer-list`)**: Flat hairline rows (`height: 36px`, `padding: 0 10px`). Left: eye visibility icon toggle + layer name (`12.5px`, `500`) + subtle muted type tag (no bordered badge). Right (revealed clearly on hover/selected): Move Up, Move Down, Duplicate, Remove icon buttons. Selected row uses `--surface-active` with `2px` left `--accent` bar.
  - **Add Layer Row**: Compact inline `select` + `+ Add` button at bottom of stack.
  - **Selected Layer Properties**: Hairline-divided sections (`Transform & Style`, `Layer Properties`, `Sub-Elements`). `Responsive Breakpoints` is wrapped in a native `<details class="disclosure">` collapsed by default so common edits stay clean and scannable.

- **Mode D: `Custom SVG` Inspector (`surface.mode === "customSvg"`)**:
  - Header with `Insert Starter SVG` ghost button + live byte/XML status indicator (`Valid · 4.2 KiB / 512 KiB` or inline danger error).
  - Full-bleed recessed monospace `<textarea>` (`--surface-0`, `min-height: 220px`, `font-size: 11.5px`).

- **Mode E: `Upload Image` Inspector (`surface.mode === "customAsset"`)**:
  - Clean dashed dropzone (`border: 1.5px dashed var(--border-default)`, hover highlights `--accent`, supports click + drag-and-drop) stating exact limits (`SVG <= 512 KiB` · `PNG / WebP / JPG <= 4 MiB`).
  - When uploaded: compact horizontal file row with `48x30px` preview thumb, filename, MIME + byte size (`tabular-nums`), and `Replace` / `Remove` actions.

---

### 6.3 Tab 3: `Reactions` (Event Timeline + Pulse Stage)

**Goal**: Eliminate the 18-card form wall. Provide a crisp visual pulse playground and a scannable, Linear-style event timeline where parameters expand on demand.

#### Top Bar (`.workspace-bar`)
- Left: Theme selector + filter segmented control (`All (21)` | `Enabled`).
- Compact **Reaction Scope Banner** directly beneath header displaying current routing (`Active Session` / `Locked: <title>` / `All Sessions`) + quick toggle for Cross-Session Signals.
- Right: Primary `Test Message Ripple` button (`btn--primary btn--sm`).

#### Live Pulse Stage & Quick Showcase (`.reactions-stage`)
- Single L1 container (`--surface-1`, `border-radius: var(--radius-lg)`, `border: 1px solid var(--border-subtle)`, `overflow: hidden`).
- Top: `132px` live chat-surface preview canvas showing the animated pulse over the selected theme's backdrop + subtle floating status pill (`Last fired: Water Ripple · 2.6s`).
- Bottom (`padding: 10px 12px`, `border-top: 1px solid var(--border-subtle)`): **Quick Showcase Strip** — horizontal flex wrap of sleek pure-vector trigger pills including `Water Ripple`, `Prism Refraction`, `Ember Rise`, `Aurora Curtain`, `Sonar Ping`, `Petal Drift`, `Edge Beacon`, `Corner Flare`, `Horizon Shimmer`, `Starlight Drift`, `Chromatic Wave`, and `Liquid Caustic Edge`. Each pill has a `7px` colored accent dot and fires the pulse live immediately with tactile `:active` scale feedback (`0.98`).

#### Event Trigger Timeline (`.trigger-timeline`)
- Three clean hairline-bordered L1 sections (max-width `1080px`):
  1. `Conversation Lifecycle` (`8` triggers: `messageSent`, `firstPromptOfDay`, `sessionStart`, `chatSwitched`, `thinkingTurn`, `turnDone`, `turnError`, `turnCanceled`)
  2. `Tools & Agent Activity` (`10` triggers: `toolCall:command`, `toolCall:edit`, `toolCall:browser`, `toolCall:subagent`, `subagentFinished`, `toolError`, `burstActivity`, `longRunMilestone`, `contextHigh`, `agentCustom`)
  3. `Cross-Session Signals` (`3` peripheral triggers: `otherSessionDone` -> `edgeBeacon`, `otherSessionError` -> `cornerFlare`, `otherSessionSignal` -> `horizonShimmer`)
- **Collapsed Timeline Row (`.trigger-row`, `min-height: 44px`, `padding: 8px 12px`, separated by `1px solid var(--border-subtle)`)**:
  - Left subtle vertical timeline rail (`2px` line in `--border-subtle`) with an `8px` status node dot (muted gray when disabled; filled with trigger's `accentColor` when enabled).
  - Crisp pill switch (`.switch`, `28x16px`, `role="switch"`) toggling `cfg.enabled`.
  - Event name (`13px`, `500`) + single-line muted description (`11.5px`, `text-tertiary`, hidden inline on `<= 640px` and shown inside expanded tray).
  - Right summary cluster:
    - Animation name text (`12px`, `text-secondary`)
    - `10px` accent color dot
    - Duration readout (`2.6s`, `11.5px` mono `tabular-nums`, `text-tertiary`)
    - `Play` icon button (`26x26px`, `btn--ghost btn--icon`, fires live test without expanding row)
    - Expand chevron (`14px`, rotates `90deg` in `170ms var(--ease-out-expo)` when open)
- **Expanded Parameter Tray (`.trigger-row__tray`)**:
  - Smooth CSS grid reveal (`grid-template-rows: 0fr -> 1fr`, `220ms var(--ease-out-expo)`).
  - Recessed `--surface-0` well (`padding: 12px 14px 12px 42px` on desktop, `12px` on `<= 520px`, `border-top: 1px solid var(--border-subtle)`).
  - Clean 3-column compact grid (`2-col` on `<= 760px`, `1-col` on `<= 520px`):
    - `Animation` select (all 19 `ANIMATION_KINDS`)
    - `Accent Color` compact swatch + hex input (`Inherit` placeholder)
    - `Intensity` hairline slider (`0.10 – 1.00`)
    - `Duration (ms)` (`100 – 60000`)
    - `Auto-Return (ms)` (`optional`)
    - `Cooldown (ms)` (`optional`)
  - When `animation === "customSvgEffect"`, reveals monospace `Custom SVG Fragment` textarea spanning full width.

---

### 6.4 Tab 4: `Palette` (Semantic Swatches + Contrast Meter)

**Goal**: High-precision semantic color editing without 36 nested boxes, paired with a calm WCAG AA meter that highlights only what needs attention.

#### Top Bar (`.workspace-bar`)
- Left: Theme selector + inline editable **Theme Name** input (transparent background + subtle bottom underline on hover/focus, `13.5px`, `600`, `max-width: 220px`).
- Right: `Apply to Live Slot` (`btn--primary btn--sm`).

#### Split Layout (`.workspace-split--palette`)
- `>= 960px`: `grid-template-columns: minmax(0, 1.1fr) minmax(350px, 0.9fr); gap: 16px;` (Right column `position: sticky; top: 92px;`).
- `<= 959px`: single column; Live Preview & Contrast Meter sit neatly at the top (compact height) or immediately above the token groups.

#### Left Column: Semantic Swatch Groups (`.palette-groups`)
- Single L1 surface or clean stacked sections separated by `12px` gap. Inside each section, **zero bordered token cards** — instead use a clean 2-column grid (1-col on `<= 520px`) of flat `.swatch-row` items with `6px` hover surface (`--surface-hover`) and `1px` bottom hairlines:
  - `.swatch-row`: `display: flex; align-items: center; gap: 8px; padding: 6px 8px; border-radius: var(--radius-sm);`
  - Left: `22x22px` rounded-square color swatch button (`border-radius: 5px`, `box-shadow: inset 0 0 0 1px rgba(128,128,128,0.28)`) wrapping native `<input type="color">`.
  - Middle: Semantic token label (`12px`, `500`, `--text-primary`).
  - Right: Borderless-until-focus monospace hex input (`width: 78px`, `text-align: right`, `tabular-nums`, `--text-secondary`; shows `1px solid var(--accent)` ring on `:focus`), plus tiny `x` clear icon for optional Strong Contrast tokens.
- **4 Organized Groups**:
  1. `Core Seeds` (5 opaque tokens) — **always expanded**.
  2. `Surfaces & Accents` (9 tokens) — **always expanded**.
  3. `Strong Contrast Overrides` (4 optional tokens) — **collapsible `<details class="disclosure">`** (closed by default unless any override is set; summary shows e.g. `0 set` or `2 active`).
  4. `Syntax Tokens (18)` — **collapsible `<details class="disclosure">`** (closed by default on `<= 760px`, open or one-click expandable on desktop; includes a compact horizontal 18-dot syntax ribbon right inside the summary header so you see the full syntax spectrum at a glance!).

#### Right Column: Sticky Live Preview + WCAG AA Contrast Meter
1. **Mock IDE Preview (`.mock-ide`)**:
   - Crisp `38px` sidebar rail + live chat backdrop (`compileSvgLocal` or bundled/shader preview) + user card + assistant message + compact syntax code block (using all 18 tokens) + semantic action/status chips.
   - Zero heavy outer chrome; sits cleanly inside L1 with `1px solid var(--border-subtle)`.
2. **WCAG AA Contrast Meter (`.contrast-meter`)**:
   - **Summary Header**:
     - Left: Crisp status icon + big tabular headline (`All 18 Pass AA` in `--status-success-fg`, or `2 Below AA` in `--status-warning-fg`).
     - Right: `Auto-Fix` button (`btn--primary btn--xs` when any check fails; `btn--ghost btn--xs` when all pass).
   - **Segmented Health Bar (`.contrast-bar`, `height: 5px`, `border-radius: var(--radius-pill)`, `overflow: hidden`)**:
     - Proportional horizontal bar showing passing checks (`--status-success-fg`) vs failing checks (`--status-danger-fg`).
   - **Sub-header Controls**:
     - Left: `Chat Glow Peak` `12px` swatch dot + mono hex (`tabular-nums`).
     - Right: Inline filter toggle (`All` | `Issues Only`).
   - **Compact Pair List (`.contrast-list`, `max-height: 270px`, `overflow-y: auto`)**:
     - Flat hairline rows (`height: 32px`, zero per-row borders/boxes): `24x18px` `Aa` chip (`fg` on `bg`) + pair label (`12px`, ellipsis) + right-aligned tabular ratio (`7.42:1`) + `6px` status dot (green/red) + `FAIL` micro-label only on failing rows.

---

### 6.5 Tab 5: `Pins` (Hierarchical Scope Ladder)

**Goal**: Make precedence (`Chat > Session > Project > Global`) visually unmistakable while keeping active context, watcher controls, and dual-mode `{ dark, light }` pinning effortless.

#### 1. Compact Context & Live Watcher Strip (`.context-strip`)
- Single clean L1 block (`padding: 12px 14px`, `border-radius: var(--radius-lg)`, `border: 1px solid var(--border-subtle)`).
- **Row 1 — Active Host Context**:
  - Left: Single-line breadcrumb chips (`Project` / `Session` / `Chat`) with subtle icons and full-value tooltips (on `<= 520px`, wraps cleanly into 2 compact rows).
  - Right: Live status pill (`6px` dot + `Idle` / `Working` / `Done` / `Error` + active `Dark / Light` preset names).
- **Row 2 — Watcher Controls** (`border-top: 1px solid var(--border-subtle)`, `padding-top: 10px`, `margin-top: 10px`):
  - 3 inline `.switch` pill toggles: `Live Watcher`, `Pause Swaps`, `Transcript Triggers`.
- **Row 3 — 1-Click Quick Pin Bar**:
  - Muted prefix (`Pin "<Selected Theme>" to:`) + 3 compact buttons: `Current Project` (`btn--primary btn--xs`), `Current Chat` (`btn--xs`), `Current Session` (`btn--ghost btn--xs`). Disabled cleanly when target is unavailable.

#### 1b. Reaction Scope & Cross-Session Signals Panel
- Segmented control for `reactionScope`: `Active Session` | `Selected Session` | `All Sessions`, plus session selector dropdown (human-readable titles) when `Selected Session` is active.
- Switches for `crossSessionSignals`: `enabled`, `onDone`, `onError`, `onSubagentFinished`, `onLongRun` (peripheral pulse only — never steals the active theme or primary `baseStatus`).

#### 1c. Live & Recent Sessions List
- Flat hairline rows showing human-readable conversation titles, workspace folder badge, live status dot (`conversationStatuses`), and 1-click **Pin Theme**, **Pin Pair** (dark + light together), and **Lock Reactions** actions. Existing pinned rows display human-readable titles beside truncated IDs (full UUID in `title` attribute).

#### 2. Hierarchical Scope Ladder (`.scope-ladder`)
- Precedence legend bar right above the stack: `Precedence: Chat  >  Session  >  Project  >  Global` (`11.5px`, `--text-tertiary`, arrow SVGs).
- **4 Stacked Scope Tiers** (ordered highest-priority to lowest-priority: `Chat`, `Session`, `Project`, `Global`):
  - Each tier (`.scope-tier`) is a single L1 surface with a subtle `2px` left priority indicator (`--accent` for active/populated tiers, `--border-default` for empty tiers, muted slate for `Global` fallback).
  - **Tier Header (`padding: 10px 12px`)**:
    - Left: Tier icon + Title (`Chat Pins`, `Session Pins`, `Project Pins`, `Global Fallback`) + subtle priority tag (`#1 Highest`, `#2`, `#3`, `Fallback`) + entry count.
    - Right: `+ Add Pin` ghost button (`btn--ghost btn--xs`, hidden on `Global`) that toggles the inline composer drawer below the list.
  - **Column Sub-header** (visible on `> 640px` when rows exist): `Target` | `Dark Mode` | `Light Mode` | *(action)*.
  - **Pin Rows (`.pin-row`, flat hairline rows, NO nested bordered cards)**:
    - Desktop (`> 640px`): `grid-template-columns: minmax(140px, 1.4fr) minmax(130px, 1fr) minmax(130px, 1fr) 28px; gap: 10px; align-items: center; padding: 8px 12px; border-top: 1px solid var(--border-subtle);`
    - Mobile (`<= 640px`): Target path on line 1 with Unpin icon at top-right; Dark & Light selects side-by-side (`1fr 1fr`) on line 2.
    - Target cell: monospace target ID/path with `text-overflow: ellipsis` + full `title` tooltip.
    - Dark / Light selects: clean `.select--compact` dropdowns (`-- Inherit --` option at top for non-global scopes, mode-matched themes grouped first).
    - Action cell: `26x26px` ghost `Trash / Unpin` icon button (`:hover` shifts to `--status-danger-fg` + `--status-danger-bg`).
  - **Inline Add-Pin Composer (`.pin-composer`, shown when `+ Add Pin` clicked)**:
    - Recessed `--surface-0` bar at bottom of tier with target monospace input, Dark/Light selects, `Save Pin` primary button, and subtle clickable suggestion chips (recent workspaces / sessions / chats) directly underneath.

---

### 6.6 Tab 6: `Widgets` (Free-Positioned Live HUD & Drag-and-Drop Stage)

**Goal**: Configure local external data sources (`httpJson`, `jsonFile`, `push`) and place adaptive, theme-native SVG HUD widgets anywhere on `chatColumn` and/or `home` with tactile pointer precision.

#### Draggable Live Preview Stage
- Interactive pointer drag layer (`pointerdown` / `pointermove` / `pointerup` / `pointercancel` with `setPointerCapture` and clean `AbortController` teardown via `ctx.registerCleanup`).
- Real-time `(xPct: 0..100, yPct: 0..100)` positioning with live drag HUD coordinate readout.
- Dashed alignment guides (`50%` X/Y centerlines plus subtle outer edge margins) appear during drag with **magnetic snap** (`4%` radius) to the 9 anchor points. Holding `Alt` or toggling the `Snap` / `Free` switch disables snapping for pixel-accurate free placement.
- Subtle mock bottom **chat composer bar** rendered inside the `Chat Column` preview stage so `pinTo: "composerTop"` (`Above Composer`) positioning is visually unambiguous.

#### Position & Anchoring Inspector
- **Interactive 3x3 Anchor Snap Grid**: `TL`, `TC`, `TR`, `ML`, `C`, `MR`, `BL`, `BC`, `BR` plus quick chips for `Top Edge Bar`, `Bottom Rail`, and `Free (Custom)` (`12` placements total).
- **Pin Target (`pinTo`)**: `Column Edge` (`columnEdge`), `Below Header` (`headerBelow`), `Above Composer` (`composerTop`), `Outer Margin` (`outerMargin`).
- **Fine-Tune Numeric Controls** (NaN/clamp guarded, `tabular-nums`, 100% XSS-safe `el()` builders): `X %` (`0–100`), `Y %` (`0–100`), `Offset X` / `Offset Y` (`-400..400 px`), `Pivot X` (`Left / Center / Right`), `Pivot Y` (`Top / Center / Bottom`), and `Reset Position`.
- **14 Widget Styles (3-Group Visual Style Picker + 4 Starters)**:
  - **Bars & Strips (5):** `minimalLine`, `thinStrip`, `segmentedBar`, `dualBar`, `hairlineBar`.
  - **Compact & Rails (4):** `microDot`, `floatingText`, `verticalRail` (with 1-click right-edge snap hint), `glassPill`.
  - **Gauges & HUD (5):** `arcGauge`, `sparkStrip`, `telemetryHud`, `metricCard` (with 12-bar sparkline history), `ringGauge`.
  - 4 quick 1-click starter chips beside `+ Add Widget`: `Minimal Line`, `Dual Bars`, `Side Rail`, `Arc Gauge`.
  - Pure-vector aspect-safe SVG with hoisted `.ts-widgets-layer text` `font-family` and zero blur filters. All widget configs, headers, and pushed values stay exclusively in `${PLUGIN_DATA}/widgets.json` with request header values redacted in UI/MCP outputs.

---

## 7. Core Component CSS Class Reference

Implementation targets for `src/ui/styles.css` (Wave 2). All classes use consistent prefixes and strictly honor Section 2 tokens and Section 3 motion curves.

### 7.1 Buttons & Icon Actions

```css
.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 30px;
  padding: 0 11px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-default);
  background: var(--surface-1);
  color: var(--text-primary);
  font-size: 12px;
  font-weight: 500;
  line-height: 1;
  cursor: pointer;
  white-space: nowrap;
  user-select: none;
  transition:
    background-color var(--dur-micro) var(--ease-out-quart),
    border-color var(--dur-micro) var(--ease-out-quart),
    color var(--dur-micro) var(--ease-out-quart),
    transform 120ms var(--ease-out-expo);
}
.btn:hover:not(:disabled) { background: var(--surface-hover); border-color: var(--border-strong); }
.btn:active:not(:disabled) { transform: scale(0.98); }
.btn:disabled { opacity: 0.42; cursor: not-allowed; }

.btn--primary { background: var(--accent); border-color: transparent; color: var(--accent-fg); }
.btn--primary:hover:not(:disabled) { background: color-mix(in srgb, var(--accent) 88%, #ffffff 12%); border-color: transparent; }

.btn--subtle { background: var(--accent-soft); border-color: var(--accent-border); color: var(--status-info-fg); }
.btn--ghost { background: transparent; border-color: transparent; color: var(--text-secondary); }
.btn--ghost:hover:not(:disabled) { background: var(--surface-hover); color: var(--text-primary); border-color: transparent; }
.btn--danger { background: transparent; border-color: transparent; color: var(--status-danger-fg); }
.btn--danger:hover:not(:disabled) { background: var(--status-danger-bg); border-color: var(--status-danger-border); }

.btn--sm { height: 28px; padding: 0 10px; font-size: 12px; }
.btn--xs { height: 24px; padding: 0 8px; font-size: 11.5px; }
.btn--lg { height: 34px; padding: 0 14px; font-size: 12.5px; font-weight: 600; width: 100%; }
.btn--icon { width: 28px; height: 28px; padding: 0; }
.btn--icon-xs { width: 24px; height: 24px; padding: 0; }
```

### 7.2 Toggle Switch (`.switch`)

Replaces raw browser checkboxes for all boolean state toggles (Watcher, Surface Enabled, Reading Veil, Trigger Enabled):

```css
.switch {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  cursor: pointer;
  user-select: none;
  font-size: 12px;
  color: var(--text-primary);
}
.switch__track {
  position: relative;
  width: 28px;
  height: 16px;
  border-radius: var(--radius-pill);
  background: var(--surface-2);
  border: 1px solid var(--border-default);
  flex-shrink: 0;
  transition: background-color var(--dur-micro) var(--ease-out-quart), border-color var(--dur-micro) var(--ease-out-quart);
}
.switch__thumb {
  position: absolute;
  top: 1px;
  left: 1px;
  width: 12px;
  height: 12px;
  border-radius: var(--radius-pill);
  background: var(--text-secondary);
  transition: transform 160ms var(--ease-out-expo), background-color var(--dur-micro) var(--ease-out-quart);
}
.switch[aria-checked="true"] .switch__track { background: var(--accent); border-color: transparent; }
.switch[aria-checked="true"] .switch__thumb { transform: translateX(12px); background: #ffffff; }
```

### 7.3 Hairline Range Slider (`.studio-range`)

```css
.studio-range {
  -webkit-appearance: none;
  appearance: none;
  width: 100%;
  height: 4px;
  border-radius: var(--radius-pill);
  background: linear-gradient(
    to right,
    var(--accent) 0%,
    var(--accent) var(--pct, 50%),
    var(--surface-2) var(--pct, 50%),
    var(--surface-2) 100%
  );
  cursor: pointer;
}
.studio-range::-webkit-slider-thumb {
  -webkit-appearance: none;
  width: 12px;
  height: 12px;
  border-radius: var(--radius-pill);
  background: var(--text-primary);
  border: 2px solid var(--surface-1);
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.35);
  transition: transform 140ms var(--ease-out-expo);
}
.studio-range:hover::-webkit-slider-thumb,
.studio-range:active::-webkit-slider-thumb {
  transform: scale(1.18);
  background: var(--accent);
}
```

### 7.4 Overflow Popover Menu (`.overflow-menu`)

```css
.overflow-menu {
  position: absolute;
  top: calc(100% + 4px);
  right: 0;
  z-index: 45;
  min-width: 176px;
  padding: 4px;
  border-radius: var(--radius-md);
  background: var(--surface-1);
  border: 1px solid var(--border-default);
  box-shadow: var(--shadow-popover);
  display: flex;
  flex-direction: column;
  gap: 2px;
  transform-origin: top right;
  animation: menu-enter 160ms var(--ease-out-expo) both;
}
.overflow-menu__item {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 6px 8px;
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-primary);
  font-size: 12px;
  text-align: left;
  cursor: pointer;
  transition: background-color var(--dur-micro) var(--ease-out-quart);
}
.overflow-menu__item:hover { background: var(--surface-hover); }
.overflow-menu__item--danger { color: var(--status-danger-fg); }
.overflow-menu__item--danger:hover { background: var(--status-danger-bg); }
.overflow-menu__divider { height: 1px; background: var(--border-subtle); margin: 3px 4px; }

@keyframes menu-enter {
  from { opacity: 0; transform: translateY(-4px) scale(0.98); }
  to { opacity: 1; transform: translateY(0) scale(1); }
}
```

### 7.5 Smooth Disclosure & Accordion (`.disclosure`, `.trigger-row__tray`)

```css
.tray-collapse {
  display: grid;
  grid-template-rows: 0fr;
  opacity: 0;
  transition:
    grid-template-rows 220ms var(--ease-out-expo),
    opacity 180ms var(--ease-out-quart);
}
.tray-collapse[data-open="true"] {
  grid-template-rows: 1fr;
  opacity: 1;
}
.tray-collapse__inner {
  overflow: hidden;
  min-height: 0;
}
```

---

## 8. Accessibility & Interaction Standards

1. **Focus Visibility**: All interactive elements use `:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }`. Never suppress `:focus-visible`.
2. **ARIA Semantics**:
   - Tabs: `role="tablist"`, `role="tab"`, `aria-selected`, `aria-controls`, `role="tabpanel"`.
   - Switches: `<button type="button" role="switch" aria-checked="true|false">`.
   - Segmented Controls: `role="group"` with `aria-pressed="true|false"` buttons.
   - Overflow Menus: `aria-haspopup="menu"`, `aria-expanded`, `role="menu"`, `role="menuitem"`, click-outside + `Escape` dismissal, return focus to trigger button on close.
   - Sliders: `<input type="range">` paired with `<label>` and live tabular `<output>` / `<span>`.
   - Toast region: `aria-live="polite"`, `aria-atomic="false"`.
3. **Color Contrast**:
   - Every UI text token (`--text-primary`, `--text-secondary`, `--status-*-fg`) maintains `>= 4.5:1` against `--surface-0` and `--surface-1` in both Dark and Light modes.
   - Color swatches include `inset 0 0 0 1px rgba(128, 128, 128, 0.28)` so near-white swatches remain visible in Light mode and near-black swatches remain visible in Dark mode.
4. **WebGL2 Resource Discipline**:
   - **Maximum 2 WebGL2 contexts total** across the entire Studio app: 1 shared offscreen canvas for lazy thumbnail snapshots (`renderShaderToDataUrl`) + 1 live canvas mounted only while `Wallpapers` tab is in `shader` mode (`mountLiveShaderCanvas`). Always invoke `dispose()` on tab switch, mode switch, or `pagehide`.

---

## 9. Implementation Architecture (`src/ui/**`)

| File | Concrete v1.0.0 Deliverables |
|---|---|
| `src/ui/index.html` | Minimal semantic shell (`AGY Theme Studio Workspaces`) with compact active-chip, icon buttons, and 6-tab nav. |
| `src/ui/styles.css` | Section 2 tokens, Section 3 motion curves + `prefers-reduced-motion`, Section 4 breakpoints (`<=520px`, `<=760px`, `>=960px`), and Section 7 component primitives plus drag layer, alignment guides, mock composer bar, and 3x3 anchor grid styles. |
| `src/ui/app.ts` | `StudioContext` methods including `getAssetPreview(...)`, `bakeShaderWallpaper(...)`, and `registerCleanup(...)`; inline SVG icon helper (`icon(name)`); keyboard arrow navigation on tabs and `Escape` dismissal for open menus/drawers. |
| `src/ui/i18n.ts` | Full EN/RU localization for all 6 tabs, 15 shader kinds, 19 animations, 21 triggers, 12 widget placements, 4 `pinTo` targets, session routing controls, reading corridor, and `AGY Theme Studio` branding. |
| `src/ui/tabs/presets.ts` | `16:10` hero artwork cards with thumbnail caching (`get_asset_preview` / `renderShaderToDataUrl`), `Home/Chat` hover peek, 6-filter strip (`All / Shaders / Scenes / Dark / Light / Custom`, with 4 new GLSL scenes visible in both `Shaders` & `Scenes`), 1-click **Pin to Session** / **Pin to Chat**, `Pinned` badge, 4-dot palette strip, and `...` overflow menu. |
| `src/ui/tabs/wallpapers.ts` | Sticky live stage with `Wide / Split / Compact` toggle + `Chat Overlay` + `Reduced Motion` + single live `mountLiveShaderCanvas`; 5-mode inspector with 15 shader tiles, 2–6 color stop bar, 8 parameter sliders + `Reading Corridor` (`0..90%`), `Bake & Apply WebP` CTA, and scene picker. |
| `src/ui/tabs/reactions.ts` | Live `132px` pulse stage + Quick Showcase pills incl. 6 new pure-vector edge/perimeter effects; Reaction Scope Banner; `All (21) / Enabled` filter; hairline event timeline with `Cross-Session Signals` group. |
| `src/ui/tabs/palette.ts` | Flat hairline `.swatch-row` grid (`Core` + `Surfaces` open, `Strong` + `Syntax (18)` collapsible with 18-dot preview ribbon); sticky Mock IDE + segmented WCAG AA health bar + `All / Issues Only` filter + `Auto-Fix` CTA. |
| `src/ui/tabs/pins.ts` | Unified Context + Watcher `.switch` strip + 1-click Quick Pin ribbon; **Reaction Scope & Cross-Session Signals** panel; **Live & Recent Sessions** list (`Pin Theme`, `Pin Pair`, `Lock Reactions`, live status dots); 4-tier precedence ladder (`Chat > Session > Project > Global`). |
| `src/ui/tabs/widgets.ts` | Interactive drag-and-drop preview stage with `Snap`/`Free` (`Alt`) toggle, dashed `50%` X/Y guides, mock composer bar, 3-group Visual Style Picker (14 pure-vector styles with inline SVG silhouettes), 4 quick starter chips, `verticalRail` snap hint, 3x3 anchor snap grid, 12 placements, 4 `pinTo` targets, and numeric fine-tune controls. |
