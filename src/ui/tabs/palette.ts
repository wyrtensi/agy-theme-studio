import {
  autoFixThemeContrast,
  evaluateThemeContrast,
} from "../../shared/contrast.ts";
import {
  CORE_SEED_KEYS,
  STANDARD_EXTRA_SEED_KEYS,
  STRONG_EXTRA_SEED_KEYS,
  SYNTAX_KEYS,
  type ContrastReport,
  type SyntaxKey,
  type ThemeRecipe,
} from "../../shared/types.ts";
import {
  compileSvgLocal,
  el,
  icon,
  normalizePickerHex,
  svgToDataUrl,
  type StudioContext,
} from "../app.ts";
import type { I18nKey } from "../i18n.ts";

const OPAQUE_HEX_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
const ALPHA_HEX_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

let contrastFilter: "all" | "issues" = "all";

function buildMockPreview(recipe: ThemeRecipe, ctx: StudioContext): HTMLElement {
  const { seeds, syntax } = recipe;

  const sidebar = el("div", { className: "mock-ide__sidebar" });
  sidebar.style.backgroundColor = seeds.sidebar;
  sidebar.style.borderRightColor = seeds.border;
  for (let i = 0; i < 4; i += 1) {
    const dot = el("div", { className: "mock-ide__dot" });
    dot.style.backgroundColor = i === 0 ? seeds.primary : seeds.border;
    sidebar.appendChild(dot);
  }

  const chat = el("div", { className: "mock-ide__chat" });
  chat.style.backgroundColor = seeds.background;
  chat.style.color = seeds.foreground;

  if (recipe.surfaces.chat.enabled) {
    const compiled = compileSvgLocal(recipe, "chat");
    const bgImg = el("img", {
      className: "mock-ide__bg",
      attrs: { src: svgToDataUrl(compiled.svg), alt: "" },
    });
    if (recipe.surfaces.chat.rendering === "pixelated") {
      bgImg.style.imageRendering = "pixelated";
    }
    chat.appendChild(bgImg);
  }

  const userMsg = el("div", {
    className: "mock-msg",
    text: ctx.tr("palette.previewUserMsg"),
  });
  userMsg.style.backgroundColor = seeds.card;
  userMsg.style.borderColor = seeds.cardBorder;
  userMsg.style.color = seeds.foreground;

  const assistantMsg = el("div", { className: "mock-msg" });
  assistantMsg.style.backgroundColor = "transparent";
  assistantMsg.style.borderColor = seeds.border;
  assistantMsg.style.color = seeds.foreground;
  assistantMsg.appendChild(
    el("div", { text: ctx.tr("palette.previewAssistantMsg") }),
  );

  const linkSpan = el("span", { text: ctx.tr("palette.previewLink") });
  linkSpan.style.color = seeds.link;
  linkSpan.style.textDecoration = "underline";
  linkSpan.style.fontSize = "11px";

  const actionChip = el("span", {
    className: "mock-pill",
    text: ctx.tr("palette.previewAction"),
  });
  actionChip.style.backgroundColor = seeds.primary;
  actionChip.style.color = seeds.primaryForeground;

  const successPill = el("span", { className: "mock-pill", text: "AA OK" });
  successPill.style.color = seeds.success;
  successPill.style.border = `1px solid ${seeds.border}`;

  const warnPill = el("span", { className: "mock-pill", text: "Warn" });
  warnPill.style.color = seeds.warning;
  warnPill.style.border = `1px solid ${seeds.border}`;

  const errPill = el("span", { className: "mock-pill", text: "Err" });
  errPill.style.color = seeds.error;
  errPill.style.border = `1px solid ${seeds.border}`;

  const statusRow = el(
    "div",
    { className: "mock-status-row" },
    actionChip,
    successPill,
    warnPill,
    errPill,
    linkSpan,
  );

  const tok = (text: string, color: string): HTMLElement => {
    const s = el("span", { text });
    s.style.color = color;
    return s;
  };

  const pre = el("pre", { className: "mock-code" });
  pre.style.backgroundColor = seeds.card;
  pre.style.borderColor = seeds.cardBorder;
  pre.style.color = seeds.codeForeground;

  const code = el("code");
  code.append(
    tok("// WCAG AA contrast check across surfaces\n", syntax.comment),
    tok("export ", syntax.keyword),
    tok("class ", syntax.keyword),
    tok("ThemeEngine", syntax.className),
    tok(" {\n  ", syntax.punctuation),
    tok("readonly ", syntax.keyword),
    tok("minRatio", syntax.property),
    tok(" = ", syntax.operator),
    tok("4.5", syntax.number),
    tok(";\n  ", syntax.punctuation),
    tok("verify", syntax.function),
    tok("(", syntax.punctuation),
    tok("hex", syntax.variable),
    tok(": ", syntax.punctuation),
    tok("string", syntax.builtin),
    tok(") {\n    ", syntax.punctuation),
    tok("const ", syntax.keyword),
    tok("RE", syntax.constant),
    tok(" = ", syntax.operator),
    tok("/^#[0-9a-f]{6}$/i", syntax.regex),
    tok(";\n    ", syntax.punctuation),
    tok("return ", syntax.keyword),
    tok("<Badge ", syntax.tag),
    tok("tone", syntax.attrName),
    tok("=", syntax.operator),
    tok("\"ok\"", syntax.attrValue),
    tok(">", syntax.tag),
    tok("`pass`", syntax.string),
    tok("</Badge>", syntax.tag),
    tok("; ", syntax.punctuation),
    tok("+1 ", syntax.inserted),
    tok("-0", syntax.deleted),
    tok("\n  }\n}", syntax.punctuation),
  );
  pre.appendChild(code);

  const content = el(
    "div",
    { className: "mock-ide__content" },
    userMsg,
    assistantMsg,
    pre,
    statusRow,
  );
  chat.appendChild(content);

  return el("div", { className: "mock-ide" }, sidebar, chat);
}

function buildContrastMeter(
  report: ContrastReport,
  ctx: StudioContext,
  onAutoFix: () => void,
  onFilterChange: () => void,
): HTMLElement {
  const total = report.checks.length;
  const failed = report.checks.filter((c) => !c.pass).length;
  const passed = total - failed;
  const passPct = total > 0 ? (passed / total) * 100 : 100;
  const failPct = 100 - passPct;

  const headline = el(
    "div",
    {
      className: `contrast-meter__headline tabular ${report.pass ? "contrast-meter__headline--pass" : "contrast-meter__headline--warn"}`,
    },
    icon(report.pass ? "check" : "warning", 14),
    el("span", {
      text: report.pass
        ? ctx.tr("palette.wcagPassAll", { count: total })
        : ctx.tr("palette.wcagFailCount", { failed, count: total }),
    }),
  );

  const autoFixBtn = el("button", {
    className: `btn ${report.pass ? "btn--ghost" : "btn--primary"} btn--xs`,
    text: ctx.tr("palette.autoFix"),
    attrs: { type: "button" },
  });
  autoFixBtn.addEventListener("click", onAutoFix);

  const passBar = el("div", { className: "contrast-bar__pass" });
  passBar.style.width = `${passPct}%`;
  const failBar = el("div", { className: "contrast-bar__fail" });
  failBar.style.width = `${failPct}%`;

  const glowDot = el("span", { className: "glow-peak__dot" });
  glowDot.style.backgroundColor = report.glowPeakBg;
  const glowPeak = el(
    "div",
    { className: "glow-peak tabular" },
    glowDot,
    el("span", { text: `${ctx.tr("palette.glowPeak")}: ${report.glowPeakBg}` }),
  );

  const filterSeg = el("div", { className: "segmented", attrs: { role: "group" } });
  const allBtn = el("button", {
    className: "segmented__btn",
    text: ctx.tr("palette.filterAll"),
    attrs: { type: "button", "aria-pressed": String(contrastFilter === "all") },
  });
  const issuesBtn = el("button", {
    className: "segmented__btn",
    text: ctx.tr("palette.filterIssues"),
    attrs: { type: "button", "aria-pressed": String(contrastFilter === "issues") },
  });
  allBtn.addEventListener("click", () => {
    contrastFilter = "all";
    onFilterChange();
  });
  issuesBtn.addEventListener("click", () => {
    contrastFilter = "issues";
    onFilterChange();
  });
  filterSeg.append(allBtn, issuesBtn);

  const visibleChecks =
    contrastFilter === "issues"
      ? report.checks.filter((c) => !c.pass)
      : report.checks;

  const list = el("div", { className: "contrast-list" });
  if (visibleChecks.length === 0) {
    list.appendChild(
      el("div", {
        className: "pin-empty",
        text: ctx.tr("palette.noIssues"),
      }),
    );
  } else {
    for (const check of visibleChecks) {
      const chip = el("span", { className: "contrast-chip", text: "Aa" });
      chip.style.color = check.fgColor;
      chip.style.backgroundColor = check.bgColor;

      list.appendChild(
        el(
          "div",
          { className: "contrast-row" },
          el(
            "div",
            { className: "contrast-row__left" },
            chip,
            el("span", {
              className: "contrast-row__label",
              text: check.label,
              attrs: { title: `${check.fgKey} on ${check.bgKey} (min ${check.minRatio.toFixed(1)}:1)` },
            }),
          ),
          el(
            "div",
            { className: "contrast-row__right" },
            el("span", {
              className: "contrast-ratio",
              text: `${check.ratio.toFixed(2)}:1`,
            }),
            el("span", {
              className: `contrast-dot ${check.pass ? "contrast-dot--pass" : "contrast-dot--fail"}`,
            }),
            !check.pass
              ? el("span", { className: "contrast-fail-tag", text: ctx.tr("palette.fail") })
              : null,
          ),
        ),
      );
    }
  }

  return el(
    "section",
    { className: "contrast-meter" },
    el("div", { className: "contrast-meter__head" }, headline, autoFixBtn),
    el("div", { className: "contrast-bar" }, passBar, failBar),
    el("div", { className: "contrast-meter__sub" }, glowPeak, filterSeg),
    list,
  );
}

export function renderPaletteTab(
  container: HTMLElement,
  ctx: StudioContext,
): void {
  const recipe = ctx.getSelectedTheme();
  let liveReport = evaluateThemeContrast(recipe);

  // Top Workspace Bar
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

  const nameInput = el("input", {
    className: "inline-name-input",
    attrs: {
      type: "text",
      value: recipe.name,
      placeholder: ctx.tr("palette.themeName"),
      "aria-label": ctx.tr("palette.themeName"),
    },
  });
  nameInput.addEventListener("change", () => {
    const nextName = nameInput.value.trim();
    if (!nextName) return;
    void ctx.mutateSelectedTheme((draft) => {
      draft.name = nextName;
    });
  });

  const applyBtn = el("button", {
    className: "btn btn--primary btn--sm",
    text: ctx.tr("app.applyLive"),
    attrs: { type: "button" },
  });
  applyBtn.addEventListener("click", () => {
    void ctx.applyTheme(recipe.id);
  });

  container.appendChild(
    el(
      "div",
      { className: "workspace-bar" },
      el("div", { className: "workspace-bar__group" }, themeSelect, nameInput),
      el("div", { className: "workspace-bar__group" }, applyBtn),
    ),
  );

  // Sticky Right Column: Live Mock IDE + WCAG AA Contrast Meter
  const previewCard = el("section", { className: "surface-card" });
  const contrastSlot = el("div");
  const syntaxRibbonEl = el("span", { className: "syntax-ribbon" });

  function updateSyntaxRibbon(current: ThemeRecipe): void {
    syntaxRibbonEl.replaceChildren();
    for (const key of SYNTAX_KEYS) {
      const dot = el("span", { className: "syntax-ribbon__dot", attrs: { title: `${key}: ${current.syntax[key]}` } });
      dot.style.backgroundColor = current.syntax[key];
      syntaxRibbonEl.appendChild(dot);
    }
  }

  function renderContrastOnly(): void {
    contrastSlot.replaceChildren(
      buildContrastMeter(liveReport, ctx, handleAutoFix, renderContrastOnly),
    );
  }

  function refreshRightColumn(): void {
    const current = ctx.getSelectedTheme();
    updateSyntaxRibbon(current);
    previewCard.replaceChildren(
      el(
        "div",
        { className: "surface-card__head" },
        el("h3", { className: "surface-card__title", text: ctx.tr("palette.previewTitle") }),
      ),
      el("div", { className: "surface-card__body" }, buildMockPreview(current, ctx)),
    );

    liveReport = evaluateThemeContrast(current);
    renderContrastOnly();
  }

  function handleAutoFix(): void {
    const current = ctx.getSelectedTheme();
    const { recipe: fixed, adjustments } = autoFixThemeContrast(current);
    if (adjustments.length === 0) {
      ctx.notify(ctx.tr("palette.autoFixNone"), "info");
      return;
    }
    void ctx.mutateSelectedTheme(
      (draft) => {
        draft.seeds = fixed.seeds;
        draft.syntax = fixed.syntax;
        draft.surfaces.chat = fixed.surfaces.chat;
      },
      { immediate: true, rerender: true, autoFixContrast: true },
    );
    ctx.notify(
      ctx.tr("palette.autoFixDone", { count: adjustments.length }),
      "success",
    );
  }

  if (ctx.state.connected) {
    void ctx.checkContrast(recipe).then((serverReport) => {
      if (ctx.getSelectedTheme().id === recipe.id) {
        liveReport = serverReport;
        renderContrastOnly();
      }
    });
  }

  function buildSwatchRow(opts: {
    label: string;
    value: string | undefined;
    opaqueOnly: boolean;
    optional?: boolean;
    onChange: (nextHex: string | undefined) => void;
  }): HTMLElement {
    const fallbackColor = opts.value ? normalizePickerHex(opts.value) : "#6c8cff";
    const picker = el("input", {
      className: "swatch-picker",
      attrs: { type: "color", value: fallbackColor, "aria-label": opts.label },
    });
    const hexInput = el("input", {
      className: "swatch-row__hex",
      attrs: {
        type: "text",
        value: opts.value ?? "",
        placeholder: opts.optional ? ctx.tr("app.none") : "#000000",
        "aria-label": `${opts.label} hex`,
      },
    });

    picker.addEventListener("input", () => {
      const existing = hexInput.value.trim();
      let nextVal = picker.value.toLowerCase();
      if (!opts.opaqueOnly && /^#[0-9a-fA-F]{8}$/.test(existing)) {
        nextVal = `${nextVal}${existing.slice(7).toLowerCase()}`;
      }
      hexInput.value = nextVal;
      opts.onChange(nextVal);
      refreshRightColumn();
    });

    hexInput.addEventListener("change", () => {
      const val = hexInput.value.trim();
      if (opts.optional && val === "") {
        opts.onChange(undefined);
        refreshRightColumn();
        return;
      }
      const re = opts.opaqueOnly ? OPAQUE_HEX_RE : ALPHA_HEX_RE;
      if (!re.test(val)) {
        hexInput.value = opts.value ?? "";
        return;
      }
      picker.value = normalizePickerHex(val);
      opts.onChange(val);
      refreshRightColumn();
    });

    const row = el(
      "div",
      { className: "swatch-row" },
      picker,
      el("span", { className: "swatch-row__label", text: opts.label, attrs: { title: opts.label } }),
      hexInput,
    );

    if (opts.optional) {
      const clearBtn = el(
        "button",
        {
          className: "btn btn--ghost btn--icon-xs",
          attrs: {
            type: "button",
            title: ctx.tr("palette.clearOptional"),
            "aria-label": ctx.tr("palette.clearOptional"),
          },
        },
        icon("x", 11),
      );
      clearBtn.addEventListener("click", () => {
        hexInput.value = "";
        opts.onChange(undefined);
        refreshRightColumn();
      });
      row.appendChild(clearBtn);
    }

    return row;
  }

  // Group 1: Core Seeds (5)
  const coreGrid = el("div", { className: "swatch-grid" });
  for (const key of CORE_SEED_KEYS) {
    coreGrid.appendChild(
      buildSwatchRow({
        label: ctx.tr(`palette.seed.${key}` as I18nKey),
        value: recipe.seeds[key],
        opaqueOnly: true,
        onChange: (val) => {
          if (!val) return;
          void ctx.mutateSelectedTheme(
            (draft) => {
              draft.seeds[key] = val;
            },
            { rerender: false },
          );
        },
      }),
    );
  }

  // Group 2: Surfaces & Accents (9)
  const extraGrid = el("div", { className: "swatch-grid" });
  for (const key of STANDARD_EXTRA_SEED_KEYS) {
    extraGrid.appendChild(
      buildSwatchRow({
        label: ctx.tr(`palette.seed.${key}` as I18nKey),
        value: recipe.seeds[key],
        opaqueOnly: false,
        onChange: (val) => {
          if (!val) return;
          void ctx.mutateSelectedTheme(
            (draft) => {
              draft.seeds[key] = val;
            },
            { rerender: false },
          );
        },
      }),
    );
  }

  // Group 3: Strong Contrast Overrides (4, collapsible)
  const strongSetCount = STRONG_EXTRA_SEED_KEYS.filter((k) => Boolean(recipe.seeds[k])).length;
  const strongCountMeta = el("span", {
    text:
      strongSetCount > 0
        ? ctx.tr("palette.strongCount", { count: strongSetCount })
        : ctx.tr("palette.strongEmpty"),
  });
  const strongGrid = el("div", { className: "swatch-grid" });
  for (const key of STRONG_EXTRA_SEED_KEYS) {
    strongGrid.appendChild(
      buildSwatchRow({
        label: ctx.tr(`palette.seed.${key}` as I18nKey),
        value: recipe.seeds[key],
        opaqueOnly: false,
        optional: true,
        onChange: (val) => {
          void ctx.mutateSelectedTheme(
            (draft) => {
              if (val) draft.seeds[key] = val;
              else delete draft.seeds[key];
            },
            { rerender: false },
          );
          const countNow = STRONG_EXTRA_SEED_KEYS.filter((k) =>
            Boolean(ctx.getSelectedTheme().seeds[k]),
          ).length;
          strongCountMeta.textContent =
            countNow > 0
              ? ctx.tr("palette.strongCount", { count: countNow })
              : ctx.tr("palette.strongEmpty");
        },
      }),
    );
  }
  const strongDetails = el(
    "details",
    { className: "disclosure" },
    el(
      "summary",
      { className: "disclosure__summary" },
      el(
        "span",
        { className: "disclosure__lead" },
        icon("chevronRight", 13, "disclosure__chev"),
        el("span", { text: ctx.tr("palette.group.strong") }),
      ),
      el("span", { className: "disclosure__meta" }, strongCountMeta),
    ),
    el("div", { className: "disclosure__body" }, strongGrid),
  );
  if (strongSetCount > 0) strongDetails.open = true;

  // Group 4: Syntax Tokens (18, collapsible with 18-dot ribbon)
  const syntaxGrid = el("div", { className: "swatch-grid" });
  for (const key of SYNTAX_KEYS) {
    syntaxGrid.appendChild(
      buildSwatchRow({
        label: key,
        value: recipe.syntax[key as SyntaxKey],
        opaqueOnly: false,
        onChange: (val) => {
          if (!val) return;
          void ctx.mutateSelectedTheme(
            (draft) => {
              draft.syntax[key as SyntaxKey] = val;
            },
            { rerender: false },
          );
        },
      }),
    );
  }
  const syntaxDetails = el(
    "details",
    { className: "disclosure" },
    el(
      "summary",
      { className: "disclosure__summary" },
      el(
        "span",
        { className: "disclosure__lead" },
        icon("chevronRight", 13, "disclosure__chev"),
        el("span", { text: ctx.tr("palette.group.syntax") }),
      ),
      el("span", { className: "disclosure__meta" }, syntaxRibbonEl),
    ),
    el("div", { className: "disclosure__body" }, syntaxGrid),
  );
  if (typeof window !== "undefined" && window.innerWidth >= 960) {
    syntaxDetails.open = true;
  }

  const leftCard = el(
    "div",
    { className: "palette-card" },
    el(
      "section",
      { className: "palette-group" },
      el("div", { className: "palette-group__head" }, el("h3", { className: "palette-group__title", text: ctx.tr("palette.group.core") })),
      coreGrid,
    ),
    el(
      "section",
      { className: "palette-group" },
      el("div", { className: "palette-group__head" }, el("h3", { className: "palette-group__title", text: ctx.tr("palette.group.extra") })),
      extraGrid,
    ),
    strongDetails,
    syntaxDetails,
  );

  const rightCol = el(
    "div",
    { className: "stack sticky-col" },
    previewCard,
    contrastSlot,
  );

  refreshRightColumn();

  container.appendChild(
    el("div", { className: "workspace-split workspace-split--palette" }, leftCard, rightCol),
  );
}
