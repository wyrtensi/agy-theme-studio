import { evaluateThemeContrast } from "../../shared/contrast.ts";
import type { SurfaceRecipe, ThemeRecipe } from "../../shared/types.ts";
import {
  compileSvgLocal,
  el,
  icon,
  requestShaderThumbnail,
  svgToDataUrl,
  type StudioContext,
} from "../app.ts";
import type { I18nKey } from "../i18n.ts";

type PresetFilter = "all" | "shaders" | "scenes" | "dark" | "light" | "custom";

const SCENE_LAYER_TYPES = new Set([
  "scenicLandscape",
  "architecturalScene",
  "pixelArtScene",
  "waterSurface",
]);

const SCENE_TAGS = new Set(["scenic", "pixel-art", "particles", "art-scene"]);

const SCENE_SHADER_KINDS = new Set([
  "rainWindow",
  "starlightHorizon",
  "sunlitCanopy",
  "oceanHorizon",
]);

export function isShaderPreset(theme: ThemeRecipe): boolean {
  if (
    theme.surfaces.home.mode === "shader" ||
    theme.surfaces.chat.mode === "shader"
  ) {
    return true;
  }
  return theme.tags.some((tag) => tag.trim().toLowerCase() === "shader");
}

export function isScenePreset(theme: ThemeRecipe): boolean {
  if (
    theme.surfaces.home.mode === "bundledAsset" ||
    theme.surfaces.chat.mode === "bundledAsset"
  ) {
    return true;
  }
  if (
    (theme.surfaces.home.shader && SCENE_SHADER_KINDS.has(theme.surfaces.home.shader.kind)) ||
    (theme.surfaces.chat.shader && SCENE_SHADER_KINDS.has(theme.surfaces.chat.shader.kind))
  ) {
    return true;
  }
  if (
    theme.surfaces.home.layers.some((layer) =>
      SCENE_LAYER_TYPES.has(layer.type),
    )
  ) {
    return true;
  }
  return theme.tags.some((tag) => SCENE_TAGS.has(tag.trim().toLowerCase()));
}

let activeFilter: PresetFilter = "all";
let searchQuery = "";
let importDrawerOpen = false;
let exportDrawer: { themeName: string; json: string; note?: string } | null = null;

function makeUniqueCopyId(baseId: string, existingIds: Set<string>): string {
  const stem = `${baseId}-copy`.replace(/[^a-zA-Z0-9._-]/g, "-").slice(0, 60);
  if (!existingIds.has(stem)) return stem;
  for (let i = 2; i < 1000; i += 1) {
    const candidate = `${stem}-${i}`;
    if (!existingIds.has(candidate)) return candidate;
  }
  return `${stem}-${Date.now()}`;
}

function makeUniqueCopyName(baseName: string, existingNames: Set<string>): string {
  let candidate = `${baseName} Copy`;
  if (!existingNames.has(candidate.toLowerCase())) return candidate;
  for (let i = 2; i < 1000; i += 1) {
    candidate = `${baseName} Copy ${i}`;
    if (!existingNames.has(candidate.toLowerCase())) return candidate;
  }
  return `${baseName} ${Date.now()}`;
}

function seedFallbackGradient(recipe: ThemeRecipe): string {
  const { background, primary, link, card } = recipe.seeds;
  return `radial-gradient(ellipse at 22% 24%, ${primary}38, transparent 58%), radial-gradient(ellipse at 80% 78%, ${link}2e, transparent 60%), linear-gradient(145deg, ${background}, ${card})`;
}

async function resolveSurfacePreviewUrl(
  ctx: StudioContext,
  recipe: ThemeRecipe,
  surfaceKey: "home" | "chat",
): Promise<string | null> {
  const surface: SurfaceRecipe = recipe.surfaces[surfaceKey];
  if (!surface.enabled) return null;

  if (surface.mode === "bundledAsset" && surface.bundledAsset?.file) {
    const thumb = await ctx.getAssetPreview({
      bundledFile: surface.bundledAsset.file,
      thumb: true,
    });
    if (thumb) return thumb;
    if (surface.layers.length > 0) {
      return svgToDataUrl(compileSvgLocal(recipe, surfaceKey).svg);
    }
    return null;
  }

  if (surface.mode === "customAsset" && surface.customAsset) {
    const dataUrl = await ctx.getAssetPreview({
      customAsset: {
        assetId: surface.customAsset.assetId,
        ext: surface.customAsset.ext,
      },
    });
    if (dataUrl) return dataUrl;
    return null;
  }

  if (surface.mode === "shader") {
    // Prefer bundled thumb when available to avoid unnecessary GPU snapshots
    if (surface.bundledAsset?.file) {
      const thumb = await ctx.getAssetPreview({
        bundledFile: surface.bundledAsset.file,
        thumb: true,
      });
      if (thumb) return thumb;
    }
    if (surface.shader) {
      const snap = await requestShaderThumbnail(surface.shader, 320, 200, 0.25);
      if (snap) return snap;
    }
    if (surface.layers.length > 0) {
      return svgToDataUrl(compileSvgLocal(recipe, surfaceKey).svg);
    }
    return null;
  }

  const compiled = compileSvgLocal(recipe, surfaceKey);
  return svgToDataUrl(compiled.svg);
}

function surfaceTypeLabel(theme: ThemeRecipe, ctx: StudioContext): string {
  if (isShaderPreset(theme)) return ctx.tr("presets.type.shader");
  if (isScenePreset(theme)) return ctx.tr("presets.type.scene");
  return ctx.tr("presets.type.optical");
}

export function renderPresetsTab(
  container: HTMLElement,
  ctx: StudioContext,
): void {
  const { state } = ctx;
  let openMenuEl: HTMLElement | null = null;
  let openMenuTrigger: HTMLButtonElement | null = null;
  let openMenuCard: HTMLElement | null = null;

  function closeOpenMenu(restoreFocus = false): void {
    if (openMenuEl) {
      openMenuEl.remove();
      openMenuEl = null;
    }
    if (openMenuCard) {
      openMenuCard.classList.remove("preset-card--menu-open");
      openMenuCard = null;
    }
    if (openMenuTrigger) {
      openMenuTrigger.setAttribute("aria-expanded", "false");
      const toFocus = openMenuTrigger;
      openMenuTrigger = null;
      if (restoreFocus) toFocus.focus();
    }
  }

  const onDocClick = (event: MouseEvent): void => {
    if (!openMenuEl) return;
    const target = event.target as Node | null;
    if (
      target &&
      (openMenuEl.contains(target) || openMenuTrigger?.contains(target))
    ) {
      return;
    }
    closeOpenMenu(false);
  };

  const onDocKeydown = (event: KeyboardEvent): void => {
    if (event.key !== "Escape") return;
    if (openMenuEl) {
      event.preventDefault();
      closeOpenMenu(true);
      return;
    }
    if (importDrawerOpen || exportDrawer) {
      event.preventDefault();
      importDrawerOpen = false;
      exportDrawer = null;
      ctx.render();
    }
  };

  document.addEventListener("click", onDocClick);
  document.addEventListener("keydown", onDocKeydown);
  ctx.registerCleanup(() => {
    closeOpenMenu(false);
    document.removeEventListener("click", onDocClick);
    document.removeEventListener("keydown", onDocKeydown);
  });

  // 1. Toolbar: 6 Filter Pills + Search + Single Import Dropdown
  const filterGroup = el("div", {
    className: "segmented",
    attrs: { role: "group", "aria-label": "Filter presets" },
  });
  const filters: PresetFilter[] = ["all", "shaders", "scenes", "dark", "light", "custom"];
  for (const f of filters) {
    const btn = el("button", {
      className: "segmented__btn",
      text: ctx.tr(`presets.filter.${f}` as I18nKey),
      attrs: {
        type: "button",
        "aria-pressed": String(activeFilter === f),
      },
    });
    btn.addEventListener("click", () => {
      activeFilter = f;
      ctx.render();
    });
    filterGroup.appendChild(btn);
  }

  const searchInput = el("input", {
    className: "input search-box__input",
    attrs: {
      type: "search",
      placeholder: ctx.tr("presets.searchPlaceholder"),
      value: searchQuery,
      "aria-label": ctx.tr("presets.searchPlaceholder"),
    },
  });
  const clearSearchBtn = el(
    "button",
    {
      className: "search-box__clear",
      attrs: { type: "button", "aria-label": ctx.tr("app.close") },
    },
    icon("x", 12),
  );
  clearSearchBtn.hidden = searchQuery.length === 0;
  clearSearchBtn.addEventListener("click", () => {
    searchQuery = "";
    searchInput.value = "";
    clearSearchBtn.hidden = true;
    searchInput.focus();
    renderGridOnly();
  });
  searchInput.addEventListener("input", () => {
    searchQuery = searchInput.value;
    clearSearchBtn.hidden = searchQuery.length === 0;
    renderGridOnly();
  });
  const searchBox = el(
    "div",
    { className: "search-box" },
    icon("search", 13, "search-box__icon"),
    searchInput,
    clearSearchBtn,
  );

  // Single Import dropdown trigger
  const importAnchor = el("div", { className: "menu-anchor" });
  const importBtn = el(
    "button",
    {
      className: "btn btn--sm",
      attrs: {
        type: "button",
        "aria-haspopup": "menu",
        "aria-expanded": "false",
      },
    },
    icon("upload", 13),
    el("span", { text: ctx.tr("app.import") }),
    icon("chevronDown", 12),
  );
  importBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    if (openMenuTrigger === importBtn) {
      closeOpenMenu(false);
      return;
    }
    closeOpenMenu(false);

    const jsonItem = el(
      "button",
      { className: "overflow-menu__item", attrs: { type: "button", role: "menuitem" } },
      icon("upload", 13),
      el("span", { text: ctx.tr("presets.importJson") }),
    );
    jsonItem.addEventListener("click", () => {
      closeOpenMenu(false);
      importDrawerOpen = !importDrawerOpen;
      exportDrawer = null;
      ctx.render();
    });

    const localItem = el(
      "button",
      { className: "overflow-menu__item", attrs: { type: "button", role: "menuitem" } },
      icon("folder", 13),
      el("span", { text: ctx.tr("presets.importLocal") }),
    );
    localItem.addEventListener("click", () => {
      closeOpenMenu(false);
      void ctx.importLocalPlugins();
    });

    const menu = el(
      "div",
      { className: "overflow-menu", attrs: { role: "menu" } },
      jsonItem,
      localItem,
    );
    importAnchor.appendChild(menu);
    importBtn.setAttribute("aria-expanded", "true");
    openMenuEl = menu;
    openMenuTrigger = importBtn;
  });
  importAnchor.appendChild(importBtn);

  container.appendChild(
    el(
      "div",
      { className: "presets-toolbar" },
      el("div", { className: "presets-toolbar__filters" }, filterGroup),
      el("div", { className: "presets-toolbar__right" }, searchBox, importAnchor),
    ),
  );

  // Active preset 1-click session/chat pin bar
  const selectedTheme = ctx.getSelectedTheme();
  const activeCtx = state.activeContext;
  const pinSessionBtn = el(
    "button",
    { className: "btn btn--xs", attrs: { type: "button" } },
    icon("layers", 12),
    el("span", { text: ctx.tr("presets.pinSession") }),
  );
  pinSessionBtn.disabled = !activeCtx?.sessionRootId;
  pinSessionBtn.addEventListener("click", () => {
    void ctx.pinTheme({
      scope: "session",
      targetId: activeCtx?.sessionRootId ?? undefined,
      presetId: selectedTheme.id,
    });
  });

  const pinChatBtn = el(
    "button",
    { className: "btn btn--xs", attrs: { type: "button" } },
    icon("chat", 12),
    el("span", { text: ctx.tr("presets.pinChat") }),
  );
  pinChatBtn.disabled = !activeCtx?.conversationId;
  pinChatBtn.addEventListener("click", () => {
    void ctx.pinTheme({
      scope: "chat",
      targetId: activeCtx?.conversationId,
      presetId: selectedTheme.id,
    });
  });

  const publishBtn = el(
    "button",
    { className: "btn btn--ghost btn--xs", attrs: { type: "button" } },
    icon("globe", 12),
    el("span", { text: ctx.tr("app.publishStatic") }),
  );
  publishBtn.addEventListener("click", () => {
    void ctx.applyTheme(selectedTheme.id, true);
  });

  container.appendChild(
    el(
      "div",
      { className: "preset-active-bar" },
      el(
        "span",
        { className: "muted" },
        `${ctx.tr("app.editingTheme")}: `,
        el("strong", { text: selectedTheme.name }),
      ),
      el("div", { className: "workspace-bar__group" }, pinSessionBtn, pinChatBtn, publishBtn),
    ),
  );

  // 2. Collapsible Import JSON Drawer
  if (importDrawerOpen) {
    const textarea = el("textarea", {
      className: "textarea textarea--mono",
      attrs: {
        placeholder: ctx.tr("presets.importPlaceholder"),
        rows: "6",
      },
    });
    const fileInput = el("input", {
      attrs: { type: "file", accept: ".json,application/json", hidden: "true" },
    });
    fileInput.addEventListener("change", () => {
      const file = fileInput.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        textarea.value = typeof reader.result === "string" ? reader.result : "";
      };
      reader.readAsText(file);
    });

    const loadFileBtn = el(
      "button",
      { className: "btn btn--sm", attrs: { type: "button" } },
      icon("folder", 13),
      el("span", { text: ctx.tr("presets.importFile") }),
    );
    loadFileBtn.addEventListener("click", () => fileInput.click());

    const submitBtn = el("button", {
      className: "btn btn--primary btn--sm",
      text: ctx.tr("presets.importSubmit"),
      attrs: { type: "button" },
    });
    submitBtn.addEventListener("click", () => {
      if (!textarea.value.trim()) return;
      void ctx.importTheme(textarea.value.trim()).then((imported) => {
        if (imported) {
          importDrawerOpen = false;
          ctx.render();
        }
      });
    });

    const closeBtn = el(
      "button",
      {
        className: "btn btn--ghost btn--icon-xs",
        attrs: { type: "button", "aria-label": ctx.tr("app.close") },
      },
      icon("x", 14),
    );
    closeBtn.addEventListener("click", () => {
      importDrawerOpen = false;
      ctx.render();
    });

    container.appendChild(
      el(
        "section",
        { className: "drawer" },
        el(
          "div",
          { className: "drawer__head" },
          el("h2", { className: "surface-card__title", text: ctx.tr("presets.importDrawerTitle") }),
          closeBtn,
        ),
        textarea,
        fileInput,
        el("div", { className: "workspace-bar__group" }, loadFileBtn, submitBtn),
      ),
    );
  }

  // 3. Collapsible Export JSON Drawer
  if (exportDrawer) {
    const currentExport = exportDrawer;
    const textarea = el("textarea", {
      className: "textarea textarea--mono",
      attrs: { readonly: "true", rows: "7" },
    });
    textarea.value = currentExport.json;

    const copyBtn = el(
      "button",
      { className: "btn btn--primary btn--sm", attrs: { type: "button" } },
      icon("copy", 13),
      el("span", { text: ctx.tr("app.copy") }),
    );
    copyBtn.addEventListener("click", () => {
      void navigator.clipboard?.writeText(currentExport.json).then(
        () => ctx.notify(ctx.tr("app.copied"), "success"),
        () => {
          textarea.select();
          document.execCommand("copy");
          ctx.notify(ctx.tr("app.copied"), "success");
        },
      );
    });

    const downloadBtn = el(
      "button",
      { className: "btn btn--sm", attrs: { type: "button" } },
      icon("download", 13),
      el("span", { text: ctx.tr("app.download") }),
    );
    downloadBtn.addEventListener("click", () => {
      const blob = new Blob([currentExport.json], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = el("a", {
        attrs: {
          href: url,
          download: `${currentExport.themeName.toLowerCase().replace(/[^a-z0-9-]+/g, "-")}.agy-theme-studio.json`,
        },
      });
      a.click();
      URL.revokeObjectURL(url);
    });

    const closeBtn = el(
      "button",
      {
        className: "btn btn--ghost btn--icon-xs",
        attrs: { type: "button", "aria-label": ctx.tr("app.close") },
      },
      icon("x", 14),
    );
    closeBtn.addEventListener("click", () => {
      exportDrawer = null;
      ctx.render();
    });

    container.appendChild(
      el(
        "section",
        { className: "drawer" },
        el(
          "div",
          { className: "drawer__head" },
          el("h2", {
            className: "surface-card__title",
            text: `${ctx.tr("presets.exportDrawerTitle")}: ${currentExport.themeName}`,
          }),
          closeBtn,
        ),
        currentExport.note
          ? el("div", { className: "muted", text: currentExport.note })
          : null,
        textarea,
        el("div", { className: "workspace-bar__group" }, copyBtn, downloadBtn),
      ),
    );
  }

  // 4. Gallery Grid
  const gridHost = el("div");
  container.appendChild(gridHost);

  let renderEpoch = 0;

  function renderGridOnly(): void {
    renderEpoch += 1;
    const myEpoch = renderEpoch;
    closeOpenMenu(false);
    gridHost.replaceChildren();

    const q = searchQuery.trim().toLowerCase();
    const filtered = state.themes.filter((theme) => {
      if (activeFilter === "shaders" && !isShaderPreset(theme)) return false;
      if (activeFilter === "scenes" && !isScenePreset(theme)) return false;
      if (activeFilter === "dark" && theme.mode !== "dark") return false;
      if (activeFilter === "light" && theme.mode !== "light") return false;
      if (activeFilter === "custom" && theme.builtIn) return false;
      if (q) {
        const hay = `${theme.name} ${theme.id} ${theme.description} ${theme.tags.join(" ")}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (filtered.length === 0) {
      gridHost.appendChild(
        el("div", { className: "empty-state", text: ctx.tr("presets.empty") }),
      );
      return;
    }

    const grid = el("div", { className: "presets-grid" });

    for (const theme of filtered) {
      const isSelected = theme.id === state.selectedThemeId;
      const isLive =
        (theme.mode === "dark" && state.liveState.darkPresetId === theme.id) ||
        (theme.mode === "light" && state.liveState.lightPresetId === theme.id);
      const isPublished =
        theme.publishedStatic === true ||
        state.publishedStaticIds.includes(theme.id);
      const contrast = evaluateThemeContrast(theme);

      let peekSurface: "home" | "chat" = "home";

      const hero = el("div", { className: "preset-card__hero" });
      hero.style.background = seedFallbackGradient(theme);

      const heroImg = el("img", {
        className: "preset-card__img",
        attrs: {
          alt: `${theme.name} preview`,
          loading: "lazy",
          decoding: "async",
        },
      });
      heroImg.hidden = true;
      hero.appendChild(heroImg);

      const loadHeroSurface = (surf: "home" | "chat"): void => {
        const spec = theme.surfaces[surf];
        heroImg.style.opacity = String(spec.opacity);
        heroImg.style.imageRendering = spec.rendering === "pixelated" ? "pixelated" : "auto";
        void resolveSurfacePreviewUrl(ctx, theme, surf).then((url) => {
          if (myEpoch !== renderEpoch || peekSurface !== surf) return;
          if (url) {
            heroImg.src = url;
            heroImg.hidden = false;
          } else {
            heroImg.hidden = true;
          }
        });
      };

      loadHeroSurface("home");

      if (isLive) {
        hero.appendChild(
          el(
            "span",
            { className: "preset-card__live-pill" },
            el("span", { className: "preset-card__live-dot" }),
            el("span", { text: ctx.tr("app.live") }),
          ),
        );
      }

      const activeSessPin = activeCtx?.sessionRootId
        ? state.pins.sessions[activeCtx.sessionRootId]
        : undefined;
      const activeChatPin = activeCtx?.conversationId
        ? state.pins.chats[activeCtx.conversationId]
        : undefined;
      const isPinnedActive =
        activeSessPin?.[theme.mode] === theme.id ||
        activeChatPin?.[theme.mode] === theme.id;
      if (isPinnedActive) {
        hero.appendChild(
          el(
            "span",
            { className: "preset-card__pin-pill" },
            icon("layers", 10),
            el("span", { text: ctx.tr("presets.pinnedBadge") }),
          ),
        );
      }

      hero.appendChild(
        el(
          "span",
          { className: "preset-card__type-pill" },
          icon(theme.mode === "dark" ? "moon" : "sun", 11),
          el("span", { text: surfaceTypeLabel(theme, ctx) }),
        ),
      );

      // Hover Home | Chat peek toggle
      const homePeekBtn = el("button", {
        className: "preset-card__peek-btn",
        text: ctx.tr("presets.homeLabel"),
        attrs: { type: "button", "aria-pressed": "true" },
      });
      const chatPeekBtn = el("button", {
        className: "preset-card__peek-btn",
        text: ctx.tr("presets.chatLabel"),
        attrs: { type: "button", "aria-pressed": "false" },
      });
      const setPeek = (next: "home" | "chat"): void => {
        if (peekSurface === next) return;
        peekSurface = next;
        homePeekBtn.setAttribute("aria-pressed", String(next === "home"));
        chatPeekBtn.setAttribute("aria-pressed", String(next === "chat"));
        loadHeroSurface(next);
      };
      homePeekBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        setPeek("home");
      });
      chatPeekBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        setPeek("chat");
      });
      hero.appendChild(
        el("div", { className: "preset-card__peek", attrs: { role: "group" } }, homePeekBtn, chatPeekBtn),
      );

      // 4-dot overlapping palette strip
      const paletteDots = el("div", { className: "palette-dots" });
      for (const hex of [
        theme.seeds.background,
        theme.seeds.card,
        theme.seeds.foreground,
        theme.seeds.primary,
      ]) {
        const d = el("span", { className: "palette-dots__dot", attrs: { title: hex } });
        d.style.backgroundColor = hex;
        paletteDots.appendChild(d);
      }

      const metaRight = el(
        "div",
        { className: "preset-card__meta-right" },
        !contrast.pass
          ? el(
              "span",
              {
                className: "aa-warn-tag",
                attrs: { title: ctx.tr("presets.wcagWarn") },
              },
              icon("warning", 10),
              el("span", { text: "AA" }),
            )
          : null,
        paletteDots,
      );

      // Concise actions: Apply + Edit + Overflow (...)
      const isOtherHostMode =
        state.settings.activeHostMode !== null &&
        state.settings.activeHostMode !== theme.mode;

      const applyBtn = el(
        "button",
        {
          className: `btn ${isOtherHostMode ? "btn--subtle" : isLive ? "btn--subtle" : "btn--primary"} btn--sm preset-card__apply`,
          attrs: { type: "button" },
        },
        isLive && !isOtherHostMode ? icon("check", 13) : null,
        el("span", {
          text: isOtherHostMode
            ? ctx.tr("app.applyLiveMode", {
                mode: ctx.tr(theme.mode === "dark" ? "app.mode.dark" : "app.mode.light"),
              })
            : isLive
              ? ctx.tr("app.active")
              : ctx.tr("app.apply"),
        }),
      );
      applyBtn.addEventListener("click", () => {
        void ctx.applyTheme(theme.id);
      });

      const editBtn = el("button", {
        className: "btn btn--ghost btn--sm",
        text: ctx.tr("app.edit"),
        attrs: { type: "button" },
      });
      editBtn.addEventListener("click", () => {
        ctx.selectTheme(theme.id, "wallpapers");
      });

      const card = el("article", {
        className: `preset-card${isSelected ? " preset-card--selected" : ""}`,
      });

      const menuAnchor = el("div", { className: "menu-anchor" });
      const moreBtn = el(
        "button",
        {
          className: "btn btn--ghost btn--icon",
          attrs: {
            type: "button",
            "aria-haspopup": "menu",
            "aria-expanded": "false",
            "aria-label": ctx.tr("app.moreActions"),
            title: ctx.tr("app.moreActions"),
          },
        },
        icon("more", 15),
      );
      moreBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        if (openMenuTrigger === moreBtn) {
          closeOpenMenu(false);
          return;
        }
        closeOpenMenu(false);

        const mkItem = (
          ic: Parameters<typeof icon>[0],
          label: string,
          onClick: () => void,
          danger = false,
        ): HTMLButtonElement => {
          const item = el(
            "button",
            {
              className: `overflow-menu__item${danger ? " overflow-menu__item--danger" : ""}`,
              attrs: { type: "button", role: "menuitem" },
            },
            icon(ic, 13),
            el("span", { text: label }),
          );
          item.addEventListener("click", () => {
            closeOpenMenu(false);
            onClick();
          });
          return item;
        };

        const menu = el(
          "div",
          { className: "overflow-menu", attrs: { role: "menu" } },
          mkItem("palette", ctx.tr("app.editPalette"), () => {
            ctx.selectTheme(theme.id, "palette");
          }),
          mkItem("image", ctx.tr("app.editWallpapers"), () => {
            ctx.selectTheme(theme.id, "wallpapers");
          }),
          mkItem(
            isPublished ? "check" : "globe",
            isPublished ? `${ctx.tr("app.published")}` : ctx.tr("app.publishStatic"),
            () => {
              void ctx.applyTheme(theme.id, !isPublished);
            },
          ),
          mkItem("copy", ctx.tr("app.duplicate"), () => {
            const existingIds = new Set(state.themes.map((item) => item.id));
            const existingNames = new Set(state.themes.map((item) => item.name.toLowerCase()));
            const copy = structuredClone(theme);
            copy.id = makeUniqueCopyId(theme.id, existingIds);
            copy.name = makeUniqueCopyName(theme.name, existingNames);
            copy.builtIn = false;
            copy.publishedStatic = false;
            copy.revision = 1;
            copy.createdAt = new Date().toISOString();
            copy.updatedAt = copy.createdAt;
            void ctx.saveTheme(copy).then((saved) => {
              if (saved) {
                ctx.selectTheme(saved.id);
                ctx.notify(
                  ctx.tr("presets.toast.duplicated", { name: saved.name }),
                  "success",
                );
              }
            });
          }),
          mkItem("download", ctx.tr("app.export"), () => {
            void ctx.exportTheme(theme.id).then((exported) => {
              if (exported) {
                importDrawerOpen = false;
                exportDrawer = {
                  themeName: theme.name,
                  json: exported.bundleJson,
                  note: exported.note,
                };
                ctx.render();
              }
            });
          }),
          el("div", { className: "overflow-menu__divider", attrs: { role: "separator" } }),
          mkItem(
            theme.builtIn ? "refresh" : "trash",
            ctx.tr(theme.builtIn ? "app.resetDefault" : "app.deleteTheme"),
            () => {
              void ctx.deleteOrResetTheme(theme.id);
            },
            !theme.builtIn,
          ),
        );

        menuAnchor.appendChild(menu);
        card.classList.add("preset-card--menu-open");
        moreBtn.setAttribute("aria-expanded", "true");
        openMenuEl = menu;
        openMenuTrigger = moreBtn;
        openMenuCard = card;
      });
      menuAnchor.appendChild(moreBtn);

      card.append(
        hero,
        el(
          "div",
          { className: "preset-card__body" },
          el(
            "div",
            { className: "preset-card__head" },
            el("h3", { className: "preset-card__name", text: theme.name, attrs: { title: theme.name } }),
            metaRight,
          ),
          el("p", { className: "preset-card__desc", text: theme.description }),
          el(
            "div",
            { className: "preset-card__actions" },
            applyBtn,
            editBtn,
            menuAnchor,
          ),
        ),
      );
      grid.appendChild(card);
    }

    gridHost.appendChild(grid);
  }

  renderGridOnly();
}
