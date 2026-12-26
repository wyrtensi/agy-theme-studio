import {
  ANIMATION_KINDS,
  EFFECT_PLACEMENTS,
  TRIGGER_KEYS,
  VARIATION_MODES,
  ZONE_MODES,
  type AnimationKind,
  type EffectPlacement,
  type EffectPulse,
  type ThemeRecipe,
  type TriggerConfig,
  type TriggerKey,
  type VariationMode,
  type ZoneMode,
} from "../../shared/types.ts";
import {
  compileSvgLocal,
  createSwitch,
  el,
  icon,
  normalizePickerHex,
  svgToDataUrl,
  syncRangeTrack,
  type StudioContext,
} from "../app.ts";
import type { I18nKey } from "../i18n.ts";

const CONVERSATION_TRIGGERS: readonly TriggerKey[] = [
  "messageSent",
  "firstPromptOfDay",
  "sessionStart",
  "chatSwitched",
  "thinkingTurn",
  "turnDone",
  "turnError",
  "turnCanceled",
];

const TOOL_TEST_TRIGGERS: readonly TriggerKey[] = [
  "toolCall:command",
  "toolCall:edit",
  "toolCall:browser",
  "toolCall:subagent",
  "toolCall:search",
  "toolCall:mcp",
  "toolCall:git",
  "toolCall:test",
  "testPassed",
  "testFailed",
  "toolError",
];

const SESSION_SWARM_TRIGGERS: readonly TriggerKey[] = [
  "subagentFinished",
  "planReady",
  "swarmActivity",
  "checkpointCompacted",
  "burstActivity",
  "longRunMilestone",
  "contextHigh",
  "agentCustom",
];

const CROSS_SESSION_TRIGGERS: readonly TriggerKey[] = [
  "otherSessionDone",
  "otherSessionError",
  "otherSessionSignal",
];

const VARIANT_POOL: readonly AnimationKind[] = ANIMATION_KINDS.filter(
  (k) => k !== "none" && k !== "customSvgEffect",
);

const QUICK_SHOWCASE_EFFECTS: readonly AnimationKind[] = [
  "waterRippleUp",
  "prismRefraction",
  "emberRise",
  "auroraCurtain",
  "sonarPing",
  "petalDrift",
  "edgeBeacon",
  "cornerFlare",
  "horizonShimmer",
  "starlightDrift",
  "chromaticWave",
  "liquidCausticEdge",
  "cometTrace",
  "rippleRings",
  "silkVeil",
  "latticePulse",
  "prismSpark",
];

function defaultTriggerConfig(key: TriggerKey, recipe: ThemeRecipe): TriggerConfig {
  switch (key) {
    case "messageSent":
      return { enabled: true, accentColor: recipe.seeds.primary, animation: "waterRippleUp", intensity: 0.36, durationMs: 2600 };
    case "firstPromptOfDay":
      return { enabled: false, accentColor: recipe.seeds.primary, animation: "auroraCurtain", intensity: 0.36, durationMs: 3400 };
    case "sessionStart":
      return { enabled: false, accentColor: recipe.seeds.link, animation: "crossfade", intensity: 0.28, durationMs: 2200 };
    case "chatSwitched":
      return { enabled: false, accentColor: recipe.seeds.link, animation: "petalDrift", intensity: 0.28, durationMs: 2400 };
    case "thinkingTurn":
      return { enabled: true, accentColor: recipe.seeds.primary, animation: "breathe", intensity: 0.3, durationMs: 4200 };
    case "turnDone":
      return { enabled: true, accentColor: recipe.seeds.success, animation: "sweep", intensity: 0.34, durationMs: 2500, autoReturnMs: 8000 };
    case "turnError":
      return { enabled: true, accentColor: recipe.seeds.error, animation: "halo", intensity: 0.4, durationMs: 3000 };
    case "turnCanceled":
      return { enabled: false, accentColor: recipe.seeds.warning, animation: "crossfade", intensity: 0.28, durationMs: 2000 };
    case "toolCall:command":
      return { enabled: false, accentColor: recipe.seeds.link, animation: "sonarPing", intensity: 0.26, durationMs: 2000 };
    case "toolCall:edit":
      return { enabled: false, accentColor: recipe.seeds.primary, animation: "prismRefraction", intensity: 0.28, durationMs: 2200 };
    case "toolCall:browser":
      return { enabled: false, accentColor: recipe.seeds.link, animation: "sweep", intensity: 0.26, durationMs: 2200 };
    case "toolCall:subagent":
      return { enabled: false, accentColor: recipe.seeds.primary, animation: "dualPulse", intensity: 0.28, durationMs: 2200 };
    case "toolCall:search":
      return { enabled: false, accentColor: recipe.seeds.link, animation: "prismSpark", intensity: 0.26, durationMs: 2000 };
    case "toolCall:mcp":
      return { enabled: false, accentColor: recipe.seeds.link, animation: "sonarPing", intensity: 0.26, durationMs: 2000 };
    case "toolCall:git":
      return { enabled: false, accentColor: recipe.seeds.primary, animation: "cometTrace", intensity: 0.28, durationMs: 2200 };
    case "toolCall:test":
      return { enabled: false, accentColor: recipe.seeds.primary, animation: "rippleRings", intensity: 0.28, durationMs: 2200 };
    case "testPassed":
      return { enabled: false, accentColor: recipe.seeds.success, animation: "prismSpark", intensity: 0.34, durationMs: 2400 };
    case "testFailed":
      return { enabled: false, accentColor: recipe.seeds.error, animation: "dualPulse", intensity: 0.38, durationMs: 2400 };
    case "planReady":
      return { enabled: false, accentColor: recipe.seeds.link, animation: "silkVeil", intensity: 0.32, durationMs: 2600 };
    case "swarmActivity":
      return { enabled: false, accentColor: recipe.seeds.primary, animation: "latticePulse", intensity: 0.3, durationMs: 2400 };
    case "checkpointCompacted":
      return { enabled: false, accentColor: recipe.seeds.warning, animation: "halo", intensity: 0.28, durationMs: 2200 };
    case "subagentFinished":
      return { enabled: false, accentColor: recipe.seeds.success, animation: "sonarPing", intensity: 0.34, durationMs: 2400 };
    case "toolError":
      return { enabled: false, accentColor: recipe.seeds.error, animation: "dualPulse", intensity: 0.35, durationMs: 2200 };
    case "burstActivity":
      return { enabled: false, accentColor: recipe.seeds.warning, animation: "emberRise", intensity: 0.32, durationMs: 2600, cooldownMs: 30000 };
    case "longRunMilestone":
      return { enabled: false, accentColor: recipe.seeds.link, animation: "sweep", intensity: 0.26, durationMs: 2400 };
    case "contextHigh":
      return { enabled: false, accentColor: recipe.seeds.warning, animation: "halo", intensity: 0.3, durationMs: 2600 };
    case "agentCustom":
      return { enabled: false, accentColor: recipe.seeds.primary, animation: "halo", intensity: 0.34, durationMs: 2600 };
    case "otherSessionDone":
      return { enabled: true, accentColor: recipe.seeds.success, animation: "edgeBeacon", intensity: 0.3, durationMs: 2200 };
    case "otherSessionError":
      return { enabled: true, accentColor: recipe.seeds.error, animation: "cornerFlare", intensity: 0.34, durationMs: 2400 };
    case "otherSessionSignal":
      return { enabled: true, accentColor: recipe.seeds.link, animation: "horizonShimmer", intensity: 0.28, durationMs: 2200 };
  }
}

function mapTriggerToEffectName(key: TriggerKey): string {
  switch (key) {
    case "messageSent":
      return "waterRippleUp";
    case "firstPromptOfDay":
      return "auroraCurtain";
    case "sessionStart":
      return "focus";
    case "chatSwitched":
      return "petalDrift";
    case "thinkingTurn":
      return "working";
    case "turnDone":
      return "done";
    case "turnError":
      return "error";
    case "turnCanceled":
    case "contextHigh":
      return "warning";
    case "toolCall:command":
    case "subagentFinished":
      return "sonarPing";
    case "toolCall:edit":
      return "prismRefraction";
    case "toolCall:browser":
      return "focus";
    case "toolCall:subagent":
      return "custom";
    case "toolCall:search":
      return "prismSpark";
    case "toolCall:mcp":
      return "sonarPing";
    case "toolCall:git":
      return "cometTrace";
    case "toolCall:test":
      return "rippleRings";
    case "testPassed":
      return "prismSpark";
    case "testFailed":
      return "error";
    case "planReady":
      return "silkVeil";
    case "swarmActivity":
      return "latticePulse";
    case "checkpointCompacted":
      return "warning";
    case "toolError":
      return "error";
    case "burstActivity":
      return "emberRise";
    case "longRunMilestone":
      return "celebrate";
    case "agentCustom":
      return "custom";
    case "otherSessionDone":
      return "edgeBeacon";
    case "otherSessionError":
      return "cornerFlare";
    case "otherSessionSignal":
      return "horizonShimmer";
  }
}

function showcaseAccentColor(animation: AnimationKind, recipe: ThemeRecipe): string {
  switch (animation) {
    case "waterRippleUp":
      return recipe.seeds.primary;
    case "prismRefraction":
      return recipe.seeds.link;
    case "emberRise":
      return recipe.seeds.warning;
    case "auroraCurtain":
      return recipe.seeds.success;
    case "sonarPing":
      return recipe.seeds.primary;
    case "petalDrift":
      return recipe.seeds.link;
    case "edgeBeacon":
      return recipe.seeds.success;
    case "cornerFlare":
      return recipe.seeds.error;
    case "horizonShimmer":
      return recipe.seeds.link;
    case "starlightDrift":
      return recipe.seeds.primary;
    case "chromaticWave":
      return recipe.seeds.link;
    case "liquidCausticEdge":
      return recipe.seeds.primary;
    default:
      return recipe.seeds.primary;
  }
}

function clampInt(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(value)));
}

function fallbackAccentColor(key: TriggerKey, current: ThemeRecipe): string {
  return defaultTriggerConfig(key, current).accentColor ?? current.seeds.primary;
}

type TriggerCat = "all" | "lifecycle" | "tools" | "swarm" | "crossSession";

let previewPulse: EffectPulse | null = null;
let lastFiredLabel: string | null = null;
let triggerFilter: "all" | "enabled" = "all";
let triggerCat: TriggerCat = "all";
const expandedTriggers = new Set<TriggerKey>();

export function renderReactionsTab(
  container: HTMLElement,
  ctx: StudioContext,
): void {
  const recipe = ctx.getSelectedTheme();
  const root = el("div", { className: "readable-measure" });
  container.appendChild(root);

  const enabledCount = TRIGGER_KEYS.filter(
    (k) => (recipe.triggers[k] ?? defaultTriggerConfig(k, recipe)).enabled,
  ).length;

  // 1. Top Workspace Bar
  const themeSelect = el("select", { className: "select select--compact", attrs: { style: "max-width: 210px;" } });
  for (const th of ctx.state.themes) {
    const opt = el("option", {
      text: `${th.name} (${ctx.tr(th.mode === "dark" ? "app.mode.dark" : "app.mode.light")})`,
      attrs: { value: th.id },
    });
    if (th.id === recipe.id) opt.selected = true;
    themeSelect.appendChild(opt);
  }
  themeSelect.addEventListener("change", () => {
    ctx.selectTheme(themeSelect.value);
  });

  const filterSeg = el("div", { className: "segmented", attrs: { role: "group" } });
  const allBtn = el("button", {
    className: "segmented__btn tabular",
    text: ctx.tr("reactions.filterAll", { count: TRIGGER_KEYS.length }),
    attrs: { type: "button", "aria-pressed": String(triggerFilter === "all") },
  });
  const enabledBtn = el("button", {
    className: "segmented__btn tabular",
    text: ctx.tr("reactions.filterEnabled", { count: enabledCount }),
    attrs: { type: "button", "aria-pressed": String(triggerFilter === "enabled") },
  });
  allBtn.addEventListener("click", () => {
    triggerFilter = "all";
    ctx.render();
  });
  enabledBtn.addEventListener("click", () => {
    triggerFilter = "enabled";
    ctx.render();
  });
  filterSeg.append(allBtn, enabledBtn);

  const testRippleBtn = el(
    "button",
    { className: "btn btn--primary btn--sm", attrs: { type: "button" } },
    icon("play", 12),
    el("span", { text: ctx.tr("reactions.testRipple") }),
  );
  testRippleBtn.addEventListener("click", () => {
    const current = ctx.getSelectedTheme();
    const cfg = current.triggers.messageSent ?? defaultTriggerConfig("messageSent", current);
    fireLiveTest("messageSent", cfg);
  });

  root.appendChild(
    el(
      "div",
      { className: "workspace-bar" },
      el("div", { className: "workspace-bar__group" }, themeSelect, filterSeg),
      el("div", { className: "workspace-bar__group" }, testRippleBtn),
    ),
  );

  // 1b. Compact Reaction Scope Banner (enriched session info + 1-click lock/pin)
  const rs = ctx.state.settings.reactionScope;
  const cs = ctx.state.settings.crossSessionSignals;
  const activeCtx = ctx.state.activeContext;
  const lockedId = ctx.state.settings.lockedSessionId;
  const lockedMatch = lockedId
    ? ctx.state.recentConversations.find(
        (c) => c.sessionRootId === lockedId || c.conversationId === lockedId,
      )
    : undefined;
  const focusConv = rs === "lockedSession" ? lockedMatch ?? activeCtx : activeCtx;
  const scopeText =
    rs === "lockedSession"
      ? ctx.tr("reactions.scope.lockedPrefix", {
          name: lockedMatch?.title || (lockedId ? lockedId.slice(0, 12) : ctx.tr("pins.unknown")),
        })
      : ctx.tr(`reactions.scope.${rs}` as I18nKey);
  const focusDot = el("span", { className: "status-chip__dot" });
  focusDot.style.backgroundColor = focusConv?.isRunning
    ? "var(--status-info-fg)"
    : focusConv?.status?.includes("ERROR")
      ? "var(--status-danger-fg)"
      : "var(--text-tertiary)";
  const focusTargetId = focusConv?.sessionRootId ?? focusConv?.conversationId ?? null;
  const lockQuickBtn = el("button", {
    className: rs === "lockedSession" ? "btn btn--subtle btn--xs" : "btn btn--ghost btn--xs",
    text: ctx.tr(rs === "lockedSession" ? "pins.sessions.locked" : "pins.sessions.lockReactions"),
    attrs: { type: "button" },
  });
  lockQuickBtn.disabled = !focusTargetId;
  lockQuickBtn.addEventListener("click", () => {
    if (rs === "lockedSession") {
      void ctx.updateSettings({ reactionScope: "active", lockedSessionId: null });
    } else if (focusTargetId) {
      void ctx.updateSettings({ reactionScope: "lockedSession", lockedSessionId: focusTargetId });
    }
  });
  const pinQuickBtn = el("button", {
    className: "btn btn--ghost btn--xs",
    text: ctx.tr("pins.sessions.pinTheme"),
    attrs: { type: "button" },
  });
  pinQuickBtn.disabled = !focusTargetId;
  pinQuickBtn.addEventListener("click", () => {
    if (!focusTargetId) return;
    void ctx.pinTheme({
      scope: focusConv?.sessionRootId ? "session" : "chat",
      targetId: focusTargetId,
      presetId: recipe.id,
    });
  });
  root.appendChild(
    el(
      "div",
      { className: "scope-banner" },
      el(
        "div",
        { className: "workspace-bar__group" },
        focusDot,
        el("span", { className: "muted", text: `${ctx.tr("reactions.scope.label")}:` }),
        el("strong", { text: scopeText }),
        focusConv?.modelName ? el("span", { className: "w-chip", text: focusConv.modelName }) : null,
        focusConv?.childCount && focusConv.childCount > 0
          ? el("span", { className: "w-chip tabular", text: ctx.tr("pins.sessions.children", { n: focusConv.childCount }) })
          : null,
      ),
      el(
        "div",
        { className: "workspace-bar__group" },
        pinQuickBtn,
        lockQuickBtn,
        createSwitch({
          label: ctx.tr("reactions.cross.toggle"),
          checked: cs.enabled,
          onChange: (checked) => {
            void ctx.updateSettings({ crossSessionSignals: { ...cs, enabled: checked } });
          },
        }),
        cs.enabled
          ? createSwitch({
              label: ctx.tr("reactions.cross.allowThemeSwitch"),
              checked: cs.allowThemeSwitch === true,
              onChange: (checked) => {
                void ctx.updateSettings({ crossSessionSignals: { ...cs, allowThemeSwitch: checked } });
              },
            })
          : null,
      ),
    ),
  );

  // 1c. Compact Latency & Detection controls
  const st = ctx.state.settings;
  const numSetting = (labelKey: I18nKey, val: number, min: number, max: number, step: number, onSave: (n: number) => void): HTMLElement => {
    const inp = el("input", {
      className: "input input--mono",
      attrs: { type: "number", min: String(min), max: String(max), step: String(step), value: String(val) },
    });
    inp.addEventListener("change", () => {
      const n = Number(inp.value);
      if (!Number.isFinite(n)) return;
      const c = clampInt(n, min, max);
      inp.value = String(c);
      onSave(c);
    });
    return el("label", { className: "rx-num" }, el("span", { text: ctx.tr(labelKey) }), inp);
  };
  const chatMode = st.chatStageMode ?? "matte";
  const bgPct = Math.round((st.chatBackdropOpacity ?? 0.96) * 100);
  const scrimPct = Math.round((st.chatScrimOpacity ?? 0.56) * 100);
  const widthPct = st.chatScrimWidthPct ?? 72;
  const featherPct = st.chatScrimFeatherPct ?? 12;
  const boostPct = Math.round((st.chatEffectBoost ?? 1.45) * 100);
  const modeBtn = (m: "matte" | "vividScrim", key: I18nKey) => {
    const b = el("button", {
      className: `btn btn--sm ${chatMode === m ? "btn--primary" : "btn--ghost"}`,
      text: ctx.tr(key),
      attrs: { type: "button", "aria-pressed": String(chatMode === m) },
    });
    b.addEventListener("click", () => {
      if (chatMode !== m) void ctx.updateSettings({ chatStageMode: m });
    });
    return b;
  };
  const chatStageBar = el(
    "div",
    { className: "rx-bar" },
    el("span", { className: "field__label", text: ctx.tr("reactions.chatStage.title") }),
    modeBtn("matte", "reactions.chatStage.matte"),
    modeBtn("vividScrim", "reactions.chatStage.vividScrim"),
  );
  if (chatMode === "vividScrim") {
    chatStageBar.append(
      numSetting("reactions.chatStage.backdrop", bgPct, 35, 100, 5, (n) => {
        void ctx.updateSettings({ chatBackdropOpacity: Number((n / 100).toFixed(2)) });
      }),
      numSetting("reactions.chatStage.scrim", scrimPct, 0, 90, 5, (n) => {
        void ctx.updateSettings({ chatScrimOpacity: Number((n / 100).toFixed(2)) });
      }),
      numSetting("reactions.chatStage.width", widthPct, 40, 100, 4, (n) => {
        void ctx.updateSettings({ chatScrimWidthPct: n });
      }),
      numSetting("reactions.chatStage.feather", featherPct, 2, 30, 2, (n) => {
        void ctx.updateSettings({ chatScrimFeatherPct: n });
      }),
      numSetting("reactions.chatStage.boost", boostPct, 100, 220, 10, (n) => {
        void ctx.updateSettings({ chatEffectBoost: Number((n / 100).toFixed(2)) });
      }),
    );
  }
  root.appendChild(chatStageBar);

  root.appendChild(
    el(
      "div",
      { className: "rx-bar" },
      el("span", { className: "field__label", text: ctx.tr("reactions.latency.title") }),
      numSetting("reactions.latency.swapGap", st.minSwapGapMs, 0, 10000, 50, (n) => {
        void ctx.updateSettings({ minSwapGapMs: n });
      }),
      numSetting("reactions.latency.cooldown", st.cooldownMs, 0, 60000, 100, (n) => {
        void ctx.updateSettings({ cooldownMs: n });
      }),
      createSwitch({
        label: ctx.tr("pins.passiveToggle"),
        checked: st.passiveTranscriptTriggers,
        onChange: (checked) => {
          void ctx.updateSettings({ passiveTranscriptTriggers: checked });
        },
      }),
      createSwitch({
        label: ctx.tr("reactions.latency.childSessions"),
        checked: st.includeChildSessions !== false,
        onChange: (checked) => {
          void ctx.updateSettings({ includeChildSessions: checked });
        },
      }),
    ),
  );

  // 2. Live Pulse Stage + Quick Showcase
  const previewImg = el("img", {
    className: "reactions-stage__img",
    attrs: { alt: "Live reaction effect preview" },
  });
  const stagePill = el("span", {
    className: "reactions-stage__pill tabular",
    text: lastFiredLabel ?? ctx.tr("reactions.idleStage"),
  });
  const stageCanvas = el(
    "div",
    { className: "reactions-stage__canvas" },
    previewImg,
    stagePill,
  );
  stageCanvas.style.backgroundColor = recipe.seeds.background;

  function renderPreviewPulse(): void {
    const current = ctx.getSelectedTheme();
    const compiled = compileSvgLocal(current, "chat", {
      baseStatus: "idle",
      pulse: previewPulse,
      chatStage: {
        mode: ctx.state.settings.chatStageMode ?? "matte",
        backdropOpacity: ctx.state.settings.chatBackdropOpacity ?? 0.96,
        scrimOpacity: ctx.state.settings.chatScrimOpacity ?? 0.56,
        scrimWidthPct: ctx.state.settings.chatScrimWidthPct ?? 72,
        scrimFeatherPct: ctx.state.settings.chatScrimFeatherPct ?? 12,
        effectBoost: ctx.state.settings.chatEffectBoost ?? 1.45,
      },
    });
    previewImg.src = svgToDataUrl(compiled.svg);
    stagePill.textContent = lastFiredLabel ?? ctx.tr("reactions.idleStage");
  }

  function fireLiveTest(key: TriggerKey, cfg: TriggerConfig): void {
    const current = ctx.getSelectedTheme();
    const now = Date.now();
    const resolvedAnim: AnimationKind =
      cfg.animation === "none" ? "waterRippleUp" : cfg.animation;
    const resolvedColor = cfg.accentColor ?? fallbackAccentColor(key, current);
    const durationMs = clampInt(cfg.durationMs, 100, 60000);
    const autoReturnMs =
      cfg.autoReturnMs !== undefined
        ? clampInt(cfg.autoReturnMs, 0, 600000)
        : undefined;
    const customSvgFragment =
      resolvedAnim === "customSvgEffect" && cfg.customSvgFragment?.trim()
        ? cfg.customSvgFragment
        : undefined;
    previewPulse = {
      nonce: `ui-${now}`,
      trigger: key,
      color: resolvedColor,
      animation: resolvedAnim,
      ...(cfg.placement ? { placement: cfg.placement } : {}),
      ...(cfg.zoneMode ? { zoneMode: cfg.zoneMode } : {}),
      ...(cfg.hueJitterDeg !== undefined ? { hueJitterDeg: cfg.hueJitterDeg } : {}),
      intensity: cfg.intensity,
      durationMs,
      createdAt: now,
      expiresAt: now + durationMs,
      customSvgFragment,
    };
    lastFiredLabel = ctx.tr("reactions.lastFired", {
      name: ctx.tr(`anim.${resolvedAnim}` as I18nKey),
      sec: (durationMs / 1000).toFixed(1),
    });
    renderPreviewPulse();
    void ctx.triggerEffect({
      effect: mapTriggerToEffectName(key),
      color: resolvedColor,
      animation: resolvedAnim,
      ...(cfg.placement ? { placement: cfg.placement } : {}),
      durationMs,
      autoReturnMs,
      intensity: cfg.intensity,
      ...(customSvgFragment !== undefined ? { customSvgFragment } : {}),
    });
  }

  function fireShowcaseTest(animation: AnimationKind): void {
    const current = ctx.getSelectedTheme();
    const now = Date.now();
    const color = showcaseAccentColor(animation, current);
    const durationMs = 2800;
    const intensity = 0.4;
    previewPulse = {
      nonce: `ui-showcase-${now}`,
      trigger: animation === "waterRippleUp" ? "messageSent" : "agentCustom",
      color,
      animation,
      intensity,
      durationMs,
      createdAt: now,
      expiresAt: now + durationMs,
    };
    lastFiredLabel = ctx.tr("reactions.lastFired", {
      name: ctx.tr(`anim.${animation}` as I18nKey),
      sec: (durationMs / 1000).toFixed(1),
    });
    renderPreviewPulse();
    void ctx.triggerEffect({
      effect: animation,
      color,
      animation,
      durationMs,
      intensity,
    });
  }

  renderPreviewPulse();

  const showcaseStrip = el(
    "div",
    { className: "reactions-stage__showcase" },
    el("span", { className: "field__label", text: ctx.tr("reactions.quickTest") }),
  );
  for (const animKind of QUICK_SHOWCASE_EFFECTS) {
    const dot = el("span", { className: "showcase-pill__dot" });
    dot.style.backgroundColor = showcaseAccentColor(animKind, recipe);
    const pill = el(
      "button",
      {
        className: "showcase-pill",
        attrs: { type: "button", "data-showcase-effect": animKind },
      },
      dot,
      el("span", { text: ctx.tr(`anim.${animKind}` as I18nKey) }),
    );
    pill.addEventListener("click", () => {
      fireShowcaseTest(animKind);
    });
    showcaseStrip.appendChild(pill);
  }

  root.appendChild(
    el("section", { className: "reactions-stage" }, stageCanvas, showcaseStrip),
  );

  function mutateTrigger(
    key: TriggerKey,
    fn: (cfg: TriggerConfig) => void,
    rerender = false,
  ): void {
    void ctx.mutateSelectedTheme(
      (draft) => {
        const existing = draft.triggers[key] ?? defaultTriggerConfig(key, draft);
        const next = structuredClone(existing);
        fn(next);
        draft.triggers[key] = next;
      },
      { rerender },
    );
  }

  function buildTimelineItem(key: TriggerKey): HTMLElement {
    const cfg = recipe.triggers[key] ?? defaultTriggerConfig(key, recipe);
    const isOpen = expandedTriggers.has(key);
    const resolvedColor = cfg.accentColor ?? fallbackAccentColor(key, recipe);

    const item = el("div", {
      className: "trigger-item",
      attrs: { "data-open": String(isOpen) },
    });

    const nodeDot = el("span", { className: "trigger-row__node" });
    if (cfg.enabled) {
      nodeDot.style.backgroundColor = resolvedColor;
    }

    const animLabelEl = el("span", {
      className: "trigger-row__anim",
      text: ctx.tr(`anim.${cfg.animation}` as I18nKey),
    });
    const colorDotEl = el("span", { className: "trigger-row__dot" });
    colorDotEl.style.backgroundColor = resolvedColor;
    const durLabelEl = el("span", {
      className: "trigger-row__dur",
      text: `${(cfg.durationMs / 1000).toFixed(1)}s`,
    });

    const toggleSwitch = createSwitch({
      checked: cfg.enabled,
      ariaLabel: ctx.tr(`trigger.${key}` as I18nKey),
      onChange: (checked) => {
        nodeDot.style.backgroundColor = checked ? resolvedColor : "";
        mutateTrigger(
          key,
          (d) => {
            d.enabled = checked;
          },
          triggerFilter === "enabled",
        );
      },
    });

    const playBtn = el(
      "button",
      {
        className: "btn btn--ghost btn--icon-xs",
        attrs: {
          type: "button",
          title: ctx.tr("reactions.testLive"),
          "aria-label": `${ctx.tr("reactions.testLive")}: ${ctx.tr(`trigger.${key}` as I18nKey)}`,
        },
      },
      icon("play", 12),
    );
    playBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      const liveCfg = ctx.getSelectedTheme().triggers[key] ?? cfg;
      fireLiveTest(key, liveCfg);
    });

    const trayWrap = el("div", {
      className: "tray-collapse",
      attrs: { "data-open": String(isOpen) },
    });

    const row = el(
      "div",
      { className: "trigger-row" },
      el(
        "div",
        { className: "trigger-row__left" },
        nodeDot,
        toggleSwitch,
        el(
          "div",
          { className: "trigger-row__text" },
          el("span", {
            className: "trigger-row__name",
            text: ctx.tr(`trigger.${key}` as I18nKey),
          }),
          el("span", {
            className: "trigger-row__desc",
            text: ctx.tr(`trigger.${key}.desc` as I18nKey),
            attrs: { title: ctx.tr(`trigger.${key}.desc` as I18nKey) },
          }),
        ),
      ),
      el(
        "div",
        { className: "trigger-row__right" },
        animLabelEl,
        colorDotEl,
        durLabelEl,
        playBtn,
        icon("chevronRight", 14, "trigger-row__chev"),
      ),
    );

    row.addEventListener("click", () => {
      const nextOpen = !expandedTriggers.has(key);
      if (nextOpen) expandedTriggers.add(key);
      else expandedTriggers.delete(key);
      item.setAttribute("data-open", String(nextOpen));
      trayWrap.setAttribute("data-open", String(nextOpen));
    });

    // Parameter tray contents
    const animSelect = el("select", { className: "select select--compact" });
    for (const kind of ANIMATION_KINDS) {
      const opt = el("option", {
        text: ctx.tr(`anim.${kind}` as I18nKey),
        attrs: { value: kind },
      });
      if (kind === cfg.animation) opt.selected = true;
      animSelect.appendChild(opt);
    }

    const customFragWrap = el("div");
    const renderCustomFrag = (anim: AnimationKind): void => {
      customFragWrap.replaceChildren();
      if (anim !== "customSvgEffect") return;
      const fragArea = el("textarea", {
        className: "textarea textarea--mono",
        attrs: { rows: "3" },
      });
      fragArea.value = (ctx.getSelectedTheme().triggers[key] ?? cfg).customSvgFragment ?? "";
      fragArea.addEventListener("input", () => {
        mutateTrigger(key, (d) => {
          d.customSvgFragment = fragArea.value;
        });
      });
      customFragWrap.appendChild(
        el(
          "label",
          { className: "field" },
          el("span", { className: "field__label", text: ctx.tr("reactions.customFragment") }),
          fragArea,
        ),
      );
    };
    renderCustomFrag(cfg.animation);

    animSelect.addEventListener("change", () => {
      const nextAnim = animSelect.value as AnimationKind;
      animLabelEl.textContent = ctx.tr(`anim.${nextAnim}` as I18nKey);
      mutateTrigger(key, (d) => {
        d.animation = nextAnim;
      });
      renderCustomFrag(nextAnim);
    });

    const colorPicker = el("input", {
      className: "swatch-picker",
      attrs: {
        type: "color",
        value: normalizePickerHex(resolvedColor),
        "aria-label": ctx.tr("reactions.accentColor"),
      },
    });
    const colorHex = el("input", {
      className: "input input--mono",
      attrs: {
        type: "text",
        value: cfg.accentColor ?? "",
        placeholder: ctx.tr("app.inherit"),
      },
    });
    colorPicker.addEventListener("input", () => {
      const hex = colorPicker.value.toLowerCase();
      colorHex.value = hex;
      colorDotEl.style.backgroundColor = hex;
      if (cfg.enabled) nodeDot.style.backgroundColor = hex;
      mutateTrigger(key, (d) => {
        d.accentColor = hex;
      });
    });
    colorHex.addEventListener("change", () => {
      const val = colorHex.value.trim();
      if (!val) {
        const fb = fallbackAccentColor(key, ctx.getSelectedTheme());
        colorDotEl.style.backgroundColor = fb;
        mutateTrigger(key, (d) => {
          delete d.accentColor;
        });
        return;
      }
      if (/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(val)) {
        colorPicker.value = normalizePickerHex(val);
        colorDotEl.style.backgroundColor = val;
        mutateTrigger(key, (d) => {
          d.accentColor = val;
        });
      }
    });

    const intensityVal = el("span", {
      className: "field__value",
      text: cfg.intensity.toFixed(2),
    });
    const intensityRange = el("input", {
      className: "studio-range",
      attrs: {
        type: "range",
        min: "0.1",
        max: "1",
        step: "0.02",
        value: String(cfg.intensity),
      },
    });
    syncRangeTrack(intensityRange);
    intensityRange.addEventListener("input", () => {
      const n = Number(intensityRange.value);
      syncRangeTrack(intensityRange);
      intensityVal.textContent = n.toFixed(2);
      mutateTrigger(key, (d) => {
        d.intensity = n;
      });
    });

    const durationInput = el("input", {
      className: "input input--mono",
      attrs: { type: "number", min: "100", max: "60000", step: "100", value: String(cfg.durationMs) },
    });
    durationInput.addEventListener("input", () => {
      const n = Number(durationInput.value);
      if (Number.isFinite(n) && n >= 100) {
        const clamped = clampInt(n, 100, 60000);
        durLabelEl.textContent = `${(clamped / 1000).toFixed(1)}s`;
        mutateTrigger(key, (d) => {
          d.durationMs = clamped;
        });
      }
    });
    durationInput.addEventListener("change", () => {
      const n = Number(durationInput.value);
      if (Number.isFinite(n)) {
        const clamped = clampInt(n, 100, 60000);
        durationInput.value = String(clamped);
        durLabelEl.textContent = `${(clamped / 1000).toFixed(1)}s`;
        mutateTrigger(key, (d) => {
          d.durationMs = clamped;
        });
      }
    });

    const autoReturnInput = el("input", {
      className: "input input--mono",
      attrs: {
        type: "number",
        min: "0",
        max: "600000",
        step: "500",
        value: cfg.autoReturnMs !== undefined ? String(cfg.autoReturnMs) : "",
        placeholder: ctx.tr("app.none"),
      },
    });
    autoReturnInput.addEventListener("input", () => {
      const raw = autoReturnInput.value.trim();
      if (raw === "") {
        mutateTrigger(key, (d) => {
          delete d.autoReturnMs;
        });
        return;
      }
      const n = Number(raw);
      if (Number.isFinite(n) && n >= 0) {
        mutateTrigger(key, (d) => {
          d.autoReturnMs = clampInt(n, 0, 600000);
        });
      }
    });

    const cooldownInput = el("input", {
      className: "input input--mono",
      attrs: {
        type: "number",
        min: "0",
        max: "60000",
        step: "250",
        value: cfg.cooldownMs !== undefined ? String(cfg.cooldownMs) : "",
        placeholder: ctx.tr("app.inherit"),
      },
    });
    cooldownInput.addEventListener("input", () => {
      const raw = cooldownInput.value.trim();
      if (raw === "") {
        mutateTrigger(key, (d) => {
          delete d.cooldownMs;
        });
        return;
      }
      const n = Number(raw);
      if (Number.isFinite(n) && n >= 0) {
        mutateTrigger(key, (d) => {
          d.cooldownMs = clampInt(n, 0, 60000);
        });
      }
    });

    const makeSel = <T extends string>(curVal: T, vals: readonly T[], prefix: string, onPick: (v: T) => void): HTMLSelectElement => {
      const s = el("select", { className: "select select--compact" });
      for (const v of vals) {
        const o = el("option", { text: ctx.tr(`${prefix}.${v}` as I18nKey), attrs: { value: v } });
        if (v === curVal) o.selected = true;
        s.appendChild(o);
      }
      s.addEventListener("change", () => onPick(s.value as T));
      return s;
    };

    const placementSel = makeSel<EffectPlacement>(cfg.placement ?? "auto", EFFECT_PLACEMENTS, "reactions.zone", (v) => {
      mutateTrigger(key, (d) => { d.placement = v; });
    });
    const zoneModeSel = makeSel<ZoneMode>(cfg.zoneMode ?? "fixed", ZONE_MODES, "reactions.mode", (v) => {
      mutateTrigger(key, (d) => { d.zoneMode = v; });
    });
    const varModeSel = makeSel<VariationMode>(cfg.variationMode ?? "fixed", VARIATION_MODES, "reactions.mode", (v) => {
      mutateTrigger(key, (d) => { d.variationMode = v; });
    });

    const jitterVal = el("span", { className: "field__value", text: `${Math.round(cfg.hueJitterDeg ?? 0)}°` });
    const jitterRange = el("input", {
      className: "studio-range",
      attrs: { type: "range", min: "0", max: "45", step: "1", value: String(Math.round(cfg.hueJitterDeg ?? 0)) },
    });
    syncRangeTrack(jitterRange);
    jitterRange.addEventListener("input", () => {
      const n = clampInt(Number(jitterRange.value), 0, 45);
      syncRangeTrack(jitterRange);
      jitterVal.textContent = `${n}°`;
      mutateTrigger(key, (d) => { d.hueJitterDeg = n; });
    });

    const chosenVariants = new Set<AnimationKind>(cfg.variants ?? []);
    const variantsWrap = el("div", { className: "rx-chips" });
    for (const vAnim of VARIANT_POOL) {
      const chip = el("button", {
        className: "rx-chip",
        text: ctx.tr(`anim.${vAnim}` as I18nKey),
        attrs: { type: "button", "aria-pressed": String(chosenVariants.has(vAnim)) },
      });
      chip.addEventListener("click", () => {
        if (chosenVariants.has(vAnim)) chosenVariants.delete(vAnim);
        else chosenVariants.add(vAnim);
        chip.setAttribute("aria-pressed", String(chosenVariants.has(vAnim)));
        const nextList = Array.from(chosenVariants);
        mutateTrigger(key, (d) => {
          if (nextList.length > 0) d.variants = nextList;
          else delete d.variants;
        });
      });
      variantsWrap.appendChild(chip);
    }

    const tray = el(
      "div",
      { className: "trigger-tray" },
      el("p", {
        className: "trigger-tray__desc",
        text: ctx.tr(`trigger.${key}.desc` as I18nKey),
      }),
      el(
        "div",
        { className: "trigger-tray__grid" },
        el(
          "label",
          { className: "field" },
          el("span", { className: "field__label", text: ctx.tr("reactions.animation") }),
          animSelect,
        ),
        el(
          "div",
          { className: "field" },
          el("span", { className: "field__label", text: ctx.tr("reactions.accentColor") }),
          el("div", { className: "seed-row" }, colorPicker, colorHex),
        ),
        el(
          "label",
          { className: "field" },
          el("span", { className: "field__label" }, el("span", { text: ctx.tr("reactions.intensity") }), intensityVal),
          intensityRange,
        ),
        el(
          "label",
          { className: "field" },
          el("span", { className: "field__label", text: ctx.tr("reactions.durationMs") }),
          durationInput,
        ),
        el(
          "label",
          { className: "field" },
          el("span", { className: "field__label", text: ctx.tr("reactions.autoReturnMs") }),
          autoReturnInput,
        ),
        el(
          "label",
          { className: "field" },
          el("span", { className: "field__label", text: ctx.tr("reactions.cooldownMs") }),
          cooldownInput,
        ),
        el("label", { className: "field" }, el("span", { className: "field__label", text: ctx.tr("reactions.placement") }), placementSel),
        el("label", { className: "field" }, el("span", { className: "field__label", text: ctx.tr("reactions.zoneMode") }), zoneModeSel),
        el("label", { className: "field" }, el("span", { className: "field__label", text: ctx.tr("reactions.variationMode") }), varModeSel),
        el("label", { className: "field" }, el("span", { className: "field__label" }, el("span", { text: ctx.tr("reactions.hueJitter") }), jitterVal), jitterRange),
      ),
      el("div", { className: "field" }, el("span", { className: "field__label", text: ctx.tr("reactions.variants") }), variantsWrap),
      customFragWrap,
    );

    trayWrap.appendChild(el("div", { className: "tray-collapse__inner" }, tray));
    item.append(row, trayWrap);
    return item;
  }

  function renderGroup(titleKey: I18nKey, keys: readonly TriggerKey[]): HTMLElement | null {
    const visibleKeys =
      triggerFilter === "enabled"
        ? keys.filter((k) => (recipe.triggers[k] ?? defaultTriggerConfig(k, recipe)).enabled)
        : keys;

    if (visibleKeys.length === 0) return null;

    const list = el("div");
    for (const k of visibleKeys) {
      list.appendChild(buildTimelineItem(k));
    }

    return el(
      "section",
      { className: "trigger-group" },
      el(
        "div",
        { className: "trigger-group__head" },
        el("h3", { className: "trigger-group__title", text: ctx.tr(titleKey) }),
        el("span", { className: "trigger-group__count tabular", text: String(visibleKeys.length) }),
      ),
      list,
    );
  }

  // Category filter tabs for the 30 triggers
  const catSeg = el("div", { className: "segmented rx-cats", attrs: { role: "group" } });
  for (const c of [
    { id: "all" as const, key: "reactions.cat.all" as I18nKey },
    { id: "lifecycle" as const, key: "reactions.group.lifecycle" as I18nKey },
    { id: "tools" as const, key: "reactions.group.tools" as I18nKey },
    { id: "swarm" as const, key: "reactions.group.swarm" as I18nKey },
    { id: "crossSession" as const, key: "reactions.group.crossSession" as I18nKey },
  ]) {
    const b = el("button", {
      className: "segmented__btn",
      text: ctx.tr(c.key),
      attrs: { type: "button", "aria-pressed": String(triggerCat === c.id) },
    });
    b.addEventListener("click", () => {
      triggerCat = c.id;
      ctx.render();
    });
    catSeg.appendChild(b);
  }
  root.appendChild(catSeg);

  const groups: Array<[TriggerCat, I18nKey, readonly TriggerKey[]]> = [
    ["lifecycle", "reactions.group.lifecycle", CONVERSATION_TRIGGERS],
    ["tools", "reactions.group.tools", TOOL_TEST_TRIGGERS],
    ["swarm", "reactions.group.swarm", SESSION_SWARM_TRIGGERS],
    ["crossSession", "reactions.group.crossSession", CROSS_SESSION_TRIGGERS],
  ];
  let rendered = 0;
  for (const [cid, titleKey, keys] of groups) {
    if (triggerCat !== "all" && triggerCat !== cid) continue;
    const g = renderGroup(titleKey, keys);
    if (g) {
      root.appendChild(g);
      rendered += 1;
    }
  }
  if (rendered === 0) {
    root.appendChild(
      el("div", { className: "empty-state", text: ctx.tr("reactions.emptyEnabled") }),
    );
  }
}
