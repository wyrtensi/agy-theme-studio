import type {
  ModePairPin,
  PinScope,
  ReactionScope,
  ThemeMode,
} from "../../shared/types.ts";
import { createSwitch, el, icon, type IconName, type StudioContext } from "../app.ts";
import type { I18nKey } from "../i18n.ts";

const openComposers = new Set<Exclude<PinScope, "global">>();

function buildThemeSelect(
  ctx: StudioContext,
  mode: ThemeMode,
  selectedId: string | undefined,
  allowInherit: boolean,
  onChange: (nextId: string | undefined) => void,
): HTMLSelectElement {
  const select = el("select", { className: "select select--compact" });
  if (allowInherit) {
    const inheritOpt = el("option", {
      text: `-- ${ctx.tr("app.inherit")} --`,
      attrs: { value: "" },
    });
    if (!selectedId) inheritOpt.selected = true;
    select.appendChild(inheritOpt);
  }

  const modeThemes = ctx.state.themes.filter((th) => th.mode === mode);
  const otherThemes = ctx.state.themes.filter((th) => th.mode !== mode);
  for (const th of [...modeThemes, ...otherThemes]) {
    const opt = el("option", {
      text: th.mode === mode ? th.name : `${th.name} (${th.mode})`,
      attrs: { value: th.id },
    });
    if (th.id === selectedId) opt.selected = true;
    select.appendChild(opt);
  }

  select.addEventListener("change", () => {
    onChange(select.value || undefined);
  });
  return select;
}

function statusDotColor(status: string): string {
  switch (status) {
    case "error":
      return "var(--status-danger-fg)";
    case "working":
      return "var(--status-info-fg)";
    case "done":
      return "var(--status-success-fg)";
    case "canceled":
      return "var(--status-warning-fg)";
    default:
      return "var(--text-tertiary)";
  }
}

export function renderPinsTab(
  container: HTMLElement,
  ctx: StudioContext,
): void {
  const { state } = ctx;
  const activeCtx = state.activeContext;
  const currentTheme = ctx.getSelectedTheme();
  const root = el("div", { className: "readable-measure" });
  container.appendChild(root);

  // 1. Unified Context & Watcher Strip + 1-Click Quick Pins
  const projectLabel = activeCtx?.workspacePath
    ? activeCtx.workspacePath.split(/[\\/]/).filter(Boolean).pop() ?? activeCtx.workspacePath
    : ctx.tr("pins.unknown");
  const sessionLabel = activeCtx?.sessionRootId
    ? activeCtx.sessionRootId.slice(0, 14)
    : ctx.tr("pins.unknown");
  const chatLabel = activeCtx
    ? activeCtx.title || activeCtx.conversationId.slice(0, 14)
    : ctx.tr("pins.unknown");

  const statusLabel = ctx.tr(`pins.status.${state.liveState.baseStatus}` as I18nKey);
  const statusDot = el("span", { className: "status-chip__dot" });
  const activeIsRunning = activeCtx?.isRunning === true || state.liveState.baseStatus === "working";
  statusDot.style.backgroundColor = statusDotColor(activeIsRunning ? "working" : state.liveState.baseStatus);

  const darkLiveName =
    state.themes.find((th) => th.id === state.liveState.darkPresetId)?.name ??
    state.liveState.darkPresetId ??
    "-";
  const lightLiveName =
    state.themes.find((th) => th.id === state.liveState.lightPresetId)?.name ??
    state.liveState.lightPresetId ??
    "-";

  const makeBreadcrumb = (ic: IconName, label: string, val: string, fullTitle: string): HTMLElement =>
    el(
      "span",
      { className: "context-chip", attrs: { title: `${label}: ${fullTitle}` } },
      icon(ic, 12),
      el("span", { text: `${label}:` }),
      el("span", { className: "context-chip__val", text: val }),
    );

  const watcherSwitch = createSwitch({
    label: ctx.tr("pins.watcherToggle"),
    checked: state.settings.watcherEnabled,
    onChange: (checked) => {
      void ctx.updateSettings({ watcherEnabled: checked });
      ctx.notify(ctx.tr("pins.toast.settingsSaved"), "success");
    },
  });

  const pauseSwitch = createSwitch({
    label: ctx.tr("pins.pauseToggle"),
    checked: state.settings.paused,
    onChange: (checked) => {
      void ctx.updateSettings({ paused: checked });
      ctx.notify(ctx.tr("pins.toast.settingsSaved"), "success");
    },
  });

  const passiveSwitch = createSwitch({
    label: ctx.tr("pins.passiveToggle"),
    checked: state.settings.passiveTranscriptTriggers,
    onChange: (checked) => {
      void ctx.updateSettings({ passiveTranscriptTriggers: checked });
      ctx.notify(ctx.tr("pins.toast.settingsSaved"), "success");
    },
  });

  const quickPinProjectBtn = el("button", {
    className: "btn btn--primary btn--xs",
    text: ctx.tr("pins.quickPinProject"),
    attrs: { type: "button" },
  });
  quickPinProjectBtn.disabled = !activeCtx?.workspacePath;
  quickPinProjectBtn.addEventListener("click", () => {
    void ctx.pinTheme({
      scope: "project",
      targetId: activeCtx?.workspacePath ?? undefined,
      presetId: currentTheme.id,
    });
  });

  const quickPinChatBtn = el("button", {
    className: "btn btn--xs",
    text: ctx.tr("pins.quickPinChat"),
    attrs: { type: "button" },
  });
  quickPinChatBtn.disabled = !activeCtx?.conversationId;
  quickPinChatBtn.addEventListener("click", () => {
    void ctx.pinTheme({
      scope: "chat",
      targetId: activeCtx?.conversationId,
      presetId: currentTheme.id,
    });
  });

  const quickPinSessionBtn = el("button", {
    className: "btn btn--ghost btn--xs",
    text: ctx.tr("pins.quickPinSession"),
    attrs: { type: "button" },
  });
  quickPinSessionBtn.disabled = !activeCtx?.sessionRootId;
  quickPinSessionBtn.addEventListener("click", () => {
    void ctx.pinTheme({
      scope: "session",
      targetId: activeCtx?.sessionRootId ?? undefined,
      presetId: currentTheme.id,
    });
  });

  root.appendChild(
    el(
      "section",
      { className: "context-strip" },
      el(
        "div",
        { className: "context-strip__top" },
        el(
          "div",
          { className: "context-breadcrumbs" },
          makeBreadcrumb("folder", ctx.tr("pins.project"), projectLabel, activeCtx?.workspacePath ?? projectLabel),
          makeBreadcrumb("layers", ctx.tr("pins.session"), sessionLabel, activeCtx?.sessionRootId ?? sessionLabel),
          makeBreadcrumb("chat", ctx.tr("pins.chat"), chatLabel, activeCtx?.conversationId ?? chatLabel),
          activeCtx?.modelName ? el("span", { className: "w-chip", text: activeCtx.modelName }) : null,
          activeCtx?.childCount && activeCtx.childCount > 0
            ? el("span", { className: "w-chip tabular", text: ctx.tr("pins.sessions.children", { n: activeCtx.childCount }) })
            : null,
        ),
        el(
          "span",
          { className: "status-chip" },
          statusDot,
          el("span", { text: statusLabel }),
          el("span", { className: "status-chip__meta", text: `· ${darkLiveName} / ${lightLiveName}` }),
        ),
      ),
      el(
        "div",
        { className: "context-strip__switches" },
        watcherSwitch,
        pauseSwitch,
        passiveSwitch,
      ),
      el(
        "div",
        { className: "context-strip__quick" },
        el("span", {
          className: "muted",
          text: ctx.tr("pins.quickPinPrefix", { name: currentTheme.name }),
        }),
        quickPinProjectBtn,
        quickPinChatBtn,
        quickPinSessionBtn,
      ),
    ),
  );

  // 2. Reaction Scope & Cross-Session Signals Routing Panel
  const cs = state.settings.crossSessionSignals;
  const resolveHumanTitle = (id: string): string | null => {
    if (activeCtx?.conversationId === id && activeCtx.title) return activeCtx.title;
    const match = state.recentConversations.find(
      (c) => c.conversationId === id || c.sessionRootId === id,
    );
    return match?.title ?? null;
  };

  const scopeSeg = el("div", { className: "segmented", attrs: { role: "group" } });
  const scopeOptions: ReadonlyArray<{ val: ReactionScope; key: I18nKey }> = [
    { val: "active", key: "reactions.scope.active" },
    { val: "lockedSession", key: "reactions.scope.lockedSession" },
    { val: "all", key: "reactions.scope.all" },
  ];
  for (const opt of scopeOptions) {
    const btn = el("button", {
      className: "segmented__btn",
      text: ctx.tr(opt.key),
      attrs: { type: "button", "aria-pressed": String(state.settings.reactionScope === opt.val) },
    });
    btn.addEventListener("click", () => {
      const nextLocked =
        opt.val === "lockedSession"
          ? state.settings.lockedSessionId ??
            activeCtx?.sessionRootId ??
            activeCtx?.conversationId ??
            state.recentConversations[0]?.conversationId ??
            null
          : state.settings.lockedSessionId;
      void ctx.updateSettings({ reactionScope: opt.val, lockedSessionId: nextLocked });
    });
    scopeSeg.appendChild(btn);
  }

  const routingBody = el("div", { className: "routing-body" }, scopeSeg);

  if (state.settings.reactionScope === "lockedSession") {
    const sessionOptsMap = new Map<string, string>();
    if (activeCtx?.sessionRootId) {
      sessionOptsMap.set(activeCtx.sessionRootId, activeCtx.title || activeCtx.sessionRootId.slice(0, 14));
    } else if (activeCtx?.conversationId) {
      sessionOptsMap.set(activeCtx.conversationId, activeCtx.title || activeCtx.conversationId.slice(0, 14));
    }
    for (const c of state.recentConversations) {
      const sid = c.sessionRootId || c.conversationId;
      if (!sessionOptsMap.has(sid)) {
        sessionOptsMap.set(sid, c.title || sid.slice(0, 14));
      }
    }
    const sel = el("select", { className: "select select--compact" });
    if (sessionOptsMap.size === 0) {
      sel.appendChild(el("option", { text: ctx.tr("pins.routing.noSessions"), attrs: { value: "" } }));
    } else {
      for (const [sid, label] of sessionOptsMap.entries()) {
        const o = el("option", { text: label, attrs: { value: sid } });
        if (sid === state.settings.lockedSessionId) o.selected = true;
        sel.appendChild(o);
      }
    }
    sel.addEventListener("change", () => {
      void ctx.updateSettings({ lockedSessionId: sel.value || null });
    });
    routingBody.appendChild(
      el(
        "label",
        { className: "field", attrs: { style: "max-width: 340px;" } },
        el("span", { className: "field__label", text: ctx.tr("pins.routing.selectSession") }),
        sel,
      ),
    );
  }

  routingBody.appendChild(
    el(
      "div",
      { className: "routing-switches" },
      createSwitch({
        label: ctx.tr("reactions.cross.toggle"),
        checked: cs.enabled,
        onChange: (checked) => {
          void ctx.updateSettings({ crossSessionSignals: { ...cs, enabled: checked } });
        },
      }),
      createSwitch({
        label: ctx.tr("reactions.cross.onDone"),
        checked: cs.onDone,
        onChange: (checked) => {
          void ctx.updateSettings({ crossSessionSignals: { ...cs, onDone: checked } });
        },
      }),
      createSwitch({
        label: ctx.tr("reactions.cross.onError"),
        checked: cs.onError,
        onChange: (checked) => {
          void ctx.updateSettings({ crossSessionSignals: { ...cs, onError: checked } });
        },
      }),
      createSwitch({
        label: ctx.tr("reactions.cross.onSubagent"),
        checked: cs.onSubagentFinished,
        onChange: (checked) => {
          void ctx.updateSettings({ crossSessionSignals: { ...cs, onSubagentFinished: checked } });
        },
      }),
      createSwitch({
        label: ctx.tr("reactions.cross.onLongRun"),
        checked: cs.onLongRun,
        onChange: (checked) => {
          void ctx.updateSettings({ crossSessionSignals: { ...cs, onLongRun: checked } });
        },
      }),
      createSwitch({
        label: ctx.tr("reactions.cross.allowThemeSwitch"),
        checked: cs.allowThemeSwitch === true,
        onChange: (checked) => {
          void ctx.updateSettings({ crossSessionSignals: { ...cs, allowThemeSwitch: checked } });
        },
      }),
    ),
  );

  root.appendChild(
    el(
      "section",
      { className: "scope-tier scope-tier--populated", attrs: { style: "margin-bottom: 12px;" } },
      el(
        "div",
        { className: "scope-tier__head" },
        el(
          "div",
          { className: "scope-tier__lead" },
          icon("activity", 14),
          el("h4", { className: "scope-tier__title", text: ctx.tr("pins.routing.title") }),
        ),
      ),
      routingBody,
    ),
  );

  // 2b. Live & Recent Sessions quick actions
  const sessionsTier = el(
    "section",
    { className: "scope-tier scope-tier--populated", attrs: { style: "margin-bottom: 12px;" } },
    el(
      "div",
      { className: "scope-tier__head" },
      el(
        "div",
        { className: "scope-tier__lead" },
        icon("layers", 14),
        el("h4", { className: "scope-tier__title", text: ctx.tr("pins.sessions.title") }),
        el("span", { className: "scope-tier__count", text: `(${state.recentConversations.length})` }),
      ),
    ),
  );

  if (state.recentConversations.length === 0) {
    sessionsTier.appendChild(el("div", { className: "pin-empty", text: ctx.tr("pins.sessions.empty") }));
  } else {
    for (const conv of state.recentConversations) {
      const targetScope: Exclude<PinScope, "global"> = conv.sessionRootId ? "session" : "chat";
      const targetId = conv.sessionRootId || conv.conversationId;
      const label = conv.title || conv.conversationId.slice(0, 14);
      const folder = conv.workspacePath
        ? conv.workspacePath.split(/[\\/]/).filter(Boolean).pop() ?? ""
        : "";
      const stInfo =
        state.conversationStatuses[conv.conversationId] ??
        (conv.sessionRootId ? state.conversationStatuses[conv.sessionRootId] : undefined);
      const liveStatus = conv.isRunning
        ? "working"
        : stInfo?.baseStatus ??
          (conv.status?.includes("ERROR") ? "error" : conv.status?.includes("RUNNING") ? "working" : "idle");
      const stDot = el("span", {
        className: "status-chip__dot",
        attrs: { title: conv.status || ctx.tr(`pins.status.${liveStatus}` as I18nKey) },
      });
      stDot.style.backgroundColor = statusDotColor(liveStatus);

      const scopeBucket =
        targetScope === "session" ? state.pins.sessions : state.pins.chats;
      const existingPin = scopeBucket[targetId];
      const activePinnedId = existingPin?.dark ?? existingPin?.light ?? "";

      const presetSel = el("select", {
        className: "select select--compact",
        attrs: {
          "aria-label": ctx.tr("pins.sessions.pinTheme"),
          style: "max-width: 170px;",
        },
      });
      presetSel.appendChild(
        el("option", {
          text: `— ${ctx.tr("reactions.zone.auto")} —`,
          attrs: { value: "" },
        }),
      );
      for (const th of state.themes) {
        const opt = el("option", {
          text: `${th.name} (${th.mode === "dark" ? "D" : "L"})`,
          attrs: { value: th.id },
        });
        if (th.id === activePinnedId) opt.selected = true;
        presetSel.appendChild(opt);
      }
      presetSel.addEventListener("change", () => {
        const val = presetSel.value;
        if (!val) {
          void ctx.unpinTheme({ scope: targetScope, targetId });
        } else {
          void ctx.pinTheme({ scope: targetScope, targetId, presetId: val });
        }
      });

      const pinPairBtn = el("button", {
        className: "btn btn--xs",
        text: ctx.tr("pins.sessions.pinPair"),
        attrs: { type: "button" },
      });
      pinPairBtn.addEventListener("click", () => {
        const pair: ModePairPin = {};
        if (state.liveState.darkPresetId) pair.dark = state.liveState.darkPresetId;
        if (state.liveState.lightPresetId) pair.light = state.liveState.lightPresetId;
        if (!pair.dark && !pair.light) pair[currentTheme.mode] = currentTheme.id;
        void ctx.pinTheme({ scope: targetScope, targetId, pair });
      });

      const isLocked =
        state.settings.reactionScope === "lockedSession" &&
        (state.settings.lockedSessionId === targetId ||
          state.settings.lockedSessionId === conv.conversationId);
      const lockBtn = el("button", {
        className: isLocked ? "btn btn--subtle btn--xs" : "btn btn--ghost btn--xs",
        text: ctx.tr(isLocked ? "pins.sessions.locked" : "pins.sessions.lockReactions"),
        attrs: { type: "button", "aria-pressed": String(isLocked) },
      });
      lockBtn.addEventListener("click", () => {
        if (isLocked) {
          void ctx.updateSettings({ reactionScope: "active", lockedSessionId: null });
        } else {
          void ctx.updateSettings({ reactionScope: "lockedSession", lockedSessionId: targetId });
        }
      });

      sessionsTier.appendChild(
        el(
          "div",
          { className: "session-row" },
          el(
            "div",
            { className: "session-row__main" },
            stDot,
            el("span", { className: "session-row__title", text: label, attrs: { title: targetId } }),
            folder ? el("span", { className: "w-chip", text: folder }) : null,
            conv.modelName ? el("span", { className: "w-chip", text: conv.modelName }) : null,
            conv.childCount && conv.childCount > 0
              ? el("span", { className: "w-chip tabular", text: ctx.tr("pins.sessions.children", { n: conv.childCount }) })
              : null,
          ),
          el("div", { className: "session-row__actions" }, presetSel, pinPairBtn, lockBtn),
        ),
      );
    }
  }
  root.appendChild(sessionsTier);

  // 3. Precedence Legend
  root.appendChild(
    el(
      "div",
      { className: "precedence-bar" },
      el("span", { text: ctx.tr("pins.precedence") }),
      el("span", { className: "precedence-bar__step", text: ctx.tr("pins.chat") }),
      icon("chevronRight", 12),
      el("span", { className: "precedence-bar__step", text: ctx.tr("pins.session") }),
      icon("chevronRight", 12),
      el("span", { className: "precedence-bar__step", text: ctx.tr("pins.project") }),
      icon("chevronRight", 12),
      el("span", { className: "precedence-bar__step", text: "Global" }),
    ),
  );

  // 3. Hierarchical Scope Ladder: Chat (#1) -> Session (#2) -> Project (#3) -> Global (Fallback)
  const ladder = el("div", { className: "scope-ladder" });

  function renderKeyedTier(opts: {
    scope: Exclude<PinScope, "global">;
    iconName: IconName;
    entries: Record<string, ModePairPin>;
    defaultTarget: string;
    suggestions: Array<{ value: string; label: string }>;
  }): HTMLElement {
    const keys = Object.keys(opts.entries).sort();
    const isComposerOpen = openComposers.has(opts.scope);

    const toggleAddBtn = el(
      "button",
      { className: "btn btn--ghost btn--xs", attrs: { type: "button" } },
      icon(isComposerOpen ? "x" : "plus", 12),
      el("span", { text: isComposerOpen ? ctx.tr("app.close") : ctx.tr("pins.addPin") }),
    );
    toggleAddBtn.addEventListener("click", () => {
      if (openComposers.has(opts.scope)) openComposers.delete(opts.scope);
      else openComposers.add(opts.scope);
      ctx.render();
    });

    const tier = el(
      "section",
      { className: `scope-tier${keys.length > 0 ? " scope-tier--populated" : ""}` },
      el(
        "div",
        { className: "scope-tier__head" },
        el(
          "div",
          { className: "scope-tier__lead" },
          icon(opts.iconName, 14),
          el("h4", { className: "scope-tier__title", text: ctx.tr(`pins.scope.${opts.scope}` as I18nKey) }),
          el("span", { className: "scope-tier__prio", text: ctx.tr(`pins.priority.${opts.scope}` as I18nKey) }),
          el("span", { className: "scope-tier__count", text: `(${keys.length})` }),
        ),
        toggleAddBtn,
      ),
    );

    if (keys.length === 0) {
      tier.appendChild(el("div", { className: "pin-empty", text: ctx.tr("pins.noPins") }));
    } else {
      tier.appendChild(
        el(
          "div",
          { className: "pin-columns" },
          el("span", { text: ctx.tr("pins.colTarget") }),
          el("span", { text: ctx.tr("pins.colDark") }),
          el("span", { text: ctx.tr("pins.colLight") }),
          el("span"),
        ),
      );

      for (const targetKey of keys) {
        const pair = opts.entries[targetKey];
        const unpinBtn = el(
          "button",
          {
            className: "btn btn--danger btn--icon-xs pin-row__unpin",
            attrs: {
              type: "button",
              title: ctx.tr("pins.unpin"),
              "aria-label": `${ctx.tr("pins.unpin")} ${targetKey}`,
            },
          },
          icon("trash", 13),
        );
        unpinBtn.addEventListener("click", () => {
          void ctx.unpinTheme({ scope: opts.scope, targetId: targetKey });
        });

        const humanTitle =
          opts.scope === "chat" || opts.scope === "session"
            ? resolveHumanTitle(targetKey)
            : null;
        const targetNode = humanTitle
          ? el(
              "span",
              { className: "pin-row__target", attrs: { title: targetKey } },
              el("span", { className: "pin-row__title", text: humanTitle }),
              el("span", { className: "pin-row__id", text: targetKey.slice(0, 10) }),
            )
          : el("span", {
              className: "pin-row__target",
              text: targetKey,
              attrs: { title: targetKey },
            });

        tier.appendChild(
          el(
            "div",
            { className: "pin-row" },
            targetNode,
            el(
              "div",
              {},
              el("div", { className: "pin-row__mode-label", text: ctx.tr("pins.colDark") }),
              buildThemeSelect(ctx, "dark", pair.dark, true, (nextId) => {
                if (nextId) {
                  void ctx.pinTheme({ scope: opts.scope, targetId: targetKey, pair: { dark: nextId } });
                } else {
                  void ctx.unpinTheme({ scope: opts.scope, targetId: targetKey, mode: "dark" });
                }
              }),
            ),
            el(
              "div",
              {},
              el("div", { className: "pin-row__mode-label", text: ctx.tr("pins.colLight") }),
              buildThemeSelect(ctx, "light", pair.light, true, (nextId) => {
                if (nextId) {
                  void ctx.pinTheme({ scope: opts.scope, targetId: targetKey, pair: { light: nextId } });
                } else {
                  void ctx.unpinTheme({ scope: opts.scope, targetId: targetKey, mode: "light" });
                }
              }),
            ),
            unpinBtn,
          ),
        );
      }
    }

    if (isComposerOpen) {
      const targetInput = el("input", {
        className: "input input--mono",
        attrs: {
          type: "text",
          value: opts.defaultTarget,
          placeholder: ctx.tr("pins.addTargetPlaceholder"),
        },
      });
      let newDarkId: string | undefined =
        currentTheme.mode === "dark" ? currentTheme.id : undefined;
      let newLightId: string | undefined =
        currentTheme.mode === "light" ? currentTheme.id : undefined;

      const darkSelect = buildThemeSelect(ctx, "dark", newDarkId, true, (v) => {
        newDarkId = v;
      });
      const lightSelect = buildThemeSelect(ctx, "light", newLightId, true, (v) => {
        newLightId = v;
      });

      const saveBtn = el("button", {
        className: "btn btn--primary btn--sm",
        text: ctx.tr("pins.savePin"),
        attrs: { type: "button" },
      });
      saveBtn.addEventListener("click", () => {
        const targetId = targetInput.value.trim();
        if (!targetId) return;
        const pair: ModePairPin = {};
        if (newDarkId) pair.dark = newDarkId;
        if (newLightId) pair.light = newLightId;
        if (!pair.dark && !pair.light) {
          pair[currentTheme.mode] = currentTheme.id;
        }
        openComposers.delete(opts.scope);
        void ctx.pinTheme({ scope: opts.scope, targetId, pair });
      });

      const composer = el(
        "div",
        { className: "pin-composer" },
        el("div", { className: "pin-composer__grid" }, targetInput, darkSelect, lightSelect, saveBtn),
      );

      if (opts.suggestions.length > 0) {
        const sugRow = el("div", { className: "pin-suggestions" });
        for (const s of opts.suggestions.slice(0, 5)) {
          const chip = el("button", {
            className: "btn btn--ghost btn--xs",
            text: s.label,
            attrs: { type: "button", title: s.value },
          });
          chip.addEventListener("click", () => {
            targetInput.value = s.value;
          });
          sugRow.appendChild(chip);
        }
        composer.appendChild(sugRow);
      }

      tier.appendChild(composer);
    }

    return tier;
  }

  const projectSuggestions = Array.from(
    new Set(
      [
        activeCtx?.workspacePath,
        ...state.recentConversations.map((c) => c.workspacePath),
      ].filter((v): v is string => typeof v === "string" && v.length > 0),
    ),
  ).map((p) => ({ value: p, label: p.split(/[\\/]/).filter(Boolean).pop() || p }));

  const sessionSuggestions = Array.from(
    new Set(
      [
        activeCtx?.sessionRootId,
        ...state.recentConversations.map((c) => c.sessionRootId),
      ].filter((v): v is string => typeof v === "string" && v.length > 0),
    ),
  ).map((id) => ({ value: id, label: id.slice(0, 14) }));

  const chatSuggestions = state.recentConversations.map((c) => ({
    value: c.conversationId,
    label: c.title ? c.title.slice(0, 22) : c.conversationId.slice(0, 14),
  }));

  ladder.append(
    renderKeyedTier({
      scope: "chat",
      iconName: "chat",
      entries: state.pins.chats,
      defaultTarget: activeCtx?.conversationId ?? "",
      suggestions: chatSuggestions,
    }),
    renderKeyedTier({
      scope: "session",
      iconName: "layers",
      entries: state.pins.sessions,
      defaultTarget: activeCtx?.sessionRootId ?? "",
      suggestions: sessionSuggestions,
    }),
    renderKeyedTier({
      scope: "project",
      iconName: "folder",
      entries: state.pins.projects,
      defaultTarget: activeCtx?.workspacePath ?? "",
      suggestions: projectSuggestions,
    }),
  );

  // Global Fallback Tier (#4)
  const resetGlobalBtn = el(
    "button",
    {
      className: "btn btn--ghost btn--icon-xs pin-row__unpin",
      attrs: {
        type: "button",
        title: ctx.tr("pins.unpin"),
        "aria-label": ctx.tr("pins.unpin"),
      },
    },
    icon("trash", 13),
  );
  resetGlobalBtn.addEventListener("click", () => {
    void ctx.unpinTheme({ scope: "global" });
  });

  ladder.appendChild(
    el(
      "section",
      { className: "scope-tier scope-tier--populated" },
      el(
        "div",
        { className: "scope-tier__head" },
        el(
          "div",
          { className: "scope-tier__lead" },
          icon("globe", 14),
          el("h4", { className: "scope-tier__title", text: ctx.tr("pins.scope.global") }),
          el("span", { className: "scope-tier__prio", text: ctx.tr("pins.priority.global") }),
        ),
      ),
      el(
        "div",
        { className: "pin-columns" },
        el("span", { text: ctx.tr("pins.colTarget") }),
        el("span", { text: ctx.tr("pins.colDark") }),
        el("span", { text: ctx.tr("pins.colLight") }),
        el("span"),
      ),
      el(
        "div",
        { className: "pin-row" },
        el("span", { className: "pin-row__target", text: "global" }),
        el(
          "div",
          {},
          el("div", { className: "pin-row__mode-label", text: ctx.tr("pins.colDark") }),
          buildThemeSelect(ctx, "dark", state.pins.global.dark, true, (nextId) => {
            if (nextId) {
              void ctx.pinTheme({ scope: "global", pair: { dark: nextId } });
            } else {
              void ctx.unpinTheme({ scope: "global", mode: "dark" });
            }
          }),
        ),
        el(
          "div",
          {},
          el("div", { className: "pin-row__mode-label", text: ctx.tr("pins.colLight") }),
          buildThemeSelect(ctx, "light", state.pins.global.light, true, (nextId) => {
            if (nextId) {
              void ctx.pinTheme({ scope: "global", pair: { light: nextId } });
            } else {
              void ctx.unpinTheme({ scope: "global", mode: "light" });
            }
          }),
        ),
        resetGlobalBtn,
      ),
    ),
  );

  root.appendChild(ladder);
}
