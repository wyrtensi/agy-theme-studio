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
[![Presets](https://img.shields.io/badge/presets-21%20(15%20WebGL2%20%2B%206%20SVG)-818cf8?style=flat-square)](#визуальная-галерея)
[![Effects](https://img.shields.io/badge/effects-19%20animations%20%7C%2021%20triggers-22d3ee?style=flat-square)](#маршрутизация-реакций-и-кросс-сессионные-сигналы)
[![Widgets](https://img.shields.io/badge/widgets-14%20styles%20%7C%2012%20placements-38bdf8?style=flat-square)](#виджеты-и-внешние-источники-данных)
[![Privacy](https://img.shields.io/badge/privacy-local--first%20%7C%20zero%20telemetry-0f172a?style=flat-square)](#приватность-и-безопасность)

**[English (README.md)](README.md)** · **[Русский](README.ru.md)**

Open-source визуальная студия тем, движок **прямых бесшовных WebGL2-шейдеров 1920&times;1200@20fps** и анимированных SVG-обоев, спокойные коридоры чтения в чате, **19 чисто векторных оптических эффектов**, маршрутизация реакций по сессиям (**21 триггер**), валидатор контраста WCAG AA и **адаптивные живые HUD-виджеты (12 позиций)** — единый самодостаточный плагин для Antigravity.

</div>

---

## Визуальная галерея

### Коллекция пресетов (15 WebGL2-шейдеров + 6 сюжетных векторных тем)

![Галерея 21 встроенного пресета AGY Theme Studio](docs/assets/showcase-themes.png)

### Коридоры чтения и адаптивные виджеты (Dark и Light)

![Спокойные коридоры чтения и адаптивные виджеты в тёмной и светлой темах](docs/assets/showcase-widgets.png)

### 6-вкладочный интерфейс студии, маршрутизация реакций и drag-and-drop холст

![Интерфейс студии и drag-and-drop холст виджетов AGY Theme Studio](docs/assets/showcase-studio.png)

---

## Архитектура

```mermaid
flowchart LR
    subgraph Engine["Движок тем и графики"]
        S["WebGL2 Shader Engine (9 Paper + 6 Periodic GLSL)"]
        B["Forward-Loop бейкер (Chrome + ffmpeg libwebp_anim)"]
        V["Векторные эффекты (19 пульсов 60fps)"]
        C["WCAG AA валидатор и авто-фикс"]
        W["Рендер HUD-виджетов (12 позиций)"]
    end

    subgraph Runtime["Локальный MCP-рантайм"]
        M["MCP-сервер (16 публичных + 7 App-инструментов)"]
        H["Lifecycle Hook (SessionStart / PreInvocation / Stop)"]
        R["Маршрутизатор реакций (active / lockedSession / all)"]
        UI["Студия из 6 вкладок (автономный HTML, CSP none)"]
        DS["Источники данных (httpJson / jsonFile / push)"]
    end

    subgraph Disk["Локальное хранилище и слоты хоста"]
        P["PLUGIN_DATA (рецепты, пины, widgets.json)"]
        A["assets/bundled (30 WebP @ 1920x1200 / 20fps)"]
        L["themes/live-dark.json и live-light.json"]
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

## Ключевые возможности (v1.0.0)

- **21 курируемый встроенный пресет (15 прямых WebGL2-шейдеров + 6 сюжетных векторных):**
  - **4 новых неабстрактных процедурных WebGL2-сцены** (выразительный `home` и спокойный коридор чтения `chat`):
    - `rainy-midnight-glass` (dark, `rainWindow`) — непрерывные капли и струи дождя по ночному стеклу с мягким городским боке.
    - `alpine-starlight-ridge` (dark, `starlightHorizon`) — Млечный Путь, мерцающие звёзды, 3 альпийских хребта и отражение в озере.
    - `botanical-sunlit-glass` (light, `sunlitCanopy`) — золотые утренние лучи, солнечное боке и мягко колышущаяся листва.
    - `moonlit-coastal-tide` (dark, `oceanHorizon`) — лунные океанские волны, блик на горизонте, звёзды и далёкий луч маяка.
  - **11 абстрактных и атмосферных шейдерных пресетов:**
    - `deep-indigo` (dark, флагман) — `fluidCaustics` на Home, спокойный `meshGradient` + `readingCorridor` в Chat.
    - `alabaster-daylight` (light, флагман) — тёплый скандинавский `grainGradient` на Home и в Chat + `readingCorridor`.
    - `calm-space-observatory` (dark), `midnight-ridge` (dark), `pixel-dusk` (dark), `aurora-silk` (dark), `topographic-dusk` (dark), `forest-firefly-canopy` (dark), `monochrome-ink` (dark), `paper-editorial` (light) и `bioluminescent-drift` (dark).
  - **6 сюжетных архитектурных и погодных пресетов (слоёный SVG):**
    - `kyoto-rain-shrine`, `lighthouse-storm-coast`, `sunlit-greenhouse`, `neon-rain-alley`, `sakura-evening-window` и `hearth-observatory`.
- **Прямой бесшовный цикл (без пинг-понга):**
  - **6 нативно периодических GLSL-шейдеров** (`oklchAurora`, `fluidCaustics`, `rainWindow`, `starlightHorizon`, `sunlitCanopy`, `oceanHorizon`) зацикливаются по строго монотонной тороидальной фазе.
  - **9 шейдеров `@paper-design/shaders`** (`meshGradient`, `grainGradient`, `liquidMetal`, `godRays`, `water`, `flutedGlass`, `smokeRing`, `neuroNoise`, `warp`) используют **двухфазное прямое перекрёстное смешивание в линейном цветовом пространстве** (`fboA`/`fboB` со сдвигом на полцикла) — ноль откатов назад и швов!
  - Фильтрация `gl.LINEAR` во всех проходах и мягкий пространственный дизеринг (`<= 0.012`) против бэндинга.
- **Спокойный коридор чтения (`readingCorridor`):**
  - Выразительный полноэкранный `home` сочетается со спокойной матовой центральной областью чтения/письма в `chat`, обрамлённой световыми полями и горизонтами (ползунок `0–90%` во вкладке `Wallpapers`).
- **19 чисто векторных оптических анимаций и 21 триггер:**
  - Базовые 13 (`none`, `waterRippleUp`, `sweep`, `halo`, `breathe`, `crossfade`, `dualPulse`, `customSvgEffect`, `prismRefraction`, `emberRise`, `auroraCurtain`, `sonarPing`, `petalDrift`) плюс **6 периферийных эффектов** (`edgeBeacon`, `cornerFlare`, `horizonShimmer`, `starlightDrift`, `chromaticWave`, `liquidCausticEdge`).
  - Построены на многослойной HiDPI-геометрии кривых Безье и градиентах — ноль пикселизации `<feTurbulence>` / `<feDisplacementMap>`.
- **Маршрутизация реакций по сессиям и кросс-сессионные сигналы:**
  - Выбор источника основных реакций `reactionScope` (`active`, `lockedSession`, `all`) с опциональным `lockedSessionId`.
  - Ненавязчивые фоновые сигналы (`otherSessionDone` -> `edgeBeacon`, `otherSessionError` -> `cornerFlare`, `otherSessionSignal` -> `horizonShimmer`) дают лишь периферийный импульс и никогда не перехватывают активную тему или основной `baseStatus`.
  - Действия в 1 клик: **Pin to Session**, **Pin to Chat**, **Pin Dark+Light Pair**, **Lock Reactions** и живые индикаторы статусов на недавних сессиях.
- **Свободное позиционирование и адаптивные виджеты:**
  - Интерактивный drag-and-drop холст с пунктирными направляющими `50%` X/Y, магнитной привязкой `4%` (`Alt` или тумблер `Snap`/`Free`) и макетом нижней панели ввода (`composer`).
  - **14 чисто векторных стилей** в 3-групповом **визуальном выборе стилей** (плюс 4 стартовых пресета в 1 клик: `Minimal Line`, `Dual Bars`, `Side Rail`, `Arc Gauge`), 12 позиций (сетка 3&times;3 + `topEdgeBar`, `bottomRail`, `custom`) и 4 цели `pinTo` (`columnEdge`, `headerBelow`, `composerTop`, `outerMargin`).

---

## Сводка встроенных ассетов

| Параметр | Значение |
| :--- | :--- |
| Предзапечённые шейдерные WebP | `30` анимированных циклов (`15` пресетов &times; `home` / `chat`) |
| Разрешение и частота кадров | Все `30` в `1920x1200 @ 20 fps`, `40` кадров (`2.0с` прямой бесшовный цикл) |
| Статические миниатюры | `30` файлов (`320x200` WebP, `81.8 КиБ`) |
| Общий размер `assets/bundled/` | `36.07 МиБ` (максимальный файл `3.74 МиБ <= 3.8 МиБ` цель / `4.0 МиБ` жёсткий лимит) |

---

## Установка

### Вариант 1: Архив из GitHub Releases (рекомендуется)

1. Скачайте `agy-theme-studio-v1.0.0.zip` со страницы релизов GitHub.
2. Распакуйте архив в каталог плагинов Antigravity так, чтобы файлы находились в:
   - Windows: `%USERPROFILE%\.gemini\config\plugins\agy-theme-studio\`
   - macOS / Linux: `~/.gemini/config/plugins/agy-theme-studio/`
3. Перезагрузите плагины (или перезапустите приложение / обновите MCP-серверы).
4. В настройках **Appearance** выберите **AGY Theme Studio** и один раз нажмите **Apply** для активации живой пары Dark/Light.
5. Откройте студию из боковой панели или через MCP-инструмент `open_studio`.

### Вариант 2: Сборка и установка из исходников

```bash
git clone https://github.com/wyrtensi/agy-theme-studio.git
cd agy-theme-studio
npm ci
npm run build
npm run install:local
```

Скрипт `npm run install:local` копирует только чистые дистрибутивные файлы плагина (`plugin.json`, `mcp_config.json`, `hooks.json`, `LICENSE`, `README.md`, `README.ru.md`, `dist/`, `skills/`, `assets/logo.svg`, `assets/bundled/` и стартовую `themes/`, если она есть) без `node_modules` и `.git` и не затрагивает `${PLUGIN_DATA}`.

Полезные команды для разработки:

```bash
npm run typecheck         # Проверка типов TypeScript
npm run build             # Сборка сервера, хука и автономного UI
npm test                  # Полный прогон тестов и проверки приватности
npm run package           # Сборка release/agy-theme-studio-v1.0.0.zip
node scripts/bake-shaders.mjs
```

---

## Маршрутизация реакций и кросс-сессионные сигналы

Управляйте тем, какая сессия задаёт основные статусы, и получайте мягкие периферийные сигналы от фоновых диалогов:

- **Режимы (`reactionScope`):**
  - `active` *(по умолчанию)* — отслеживает строго открытый на экране диалог.
  - `lockedSession` — закрепляет основные статусы и импульсы за `lockedSessionId` даже при просмотре других чатов.
  - `all` — следует за самой свежей активной сессией.
- **Кросс-сессионные сигналы (`crossSessionSignals`):**
  - Переключатели `enabled`, `onDone` (`otherSessionDone` / `edgeBeacon`), `onError` (`otherSessionError` / `cornerFlare`), `onSubagentFinished` (`otherSessionSignal` / `horizonShimmer`) и `onLongRun`.
  - Закрепление темы **всегда** следует за активным чатом на экране — фоновая активность не меняет ваши обои и не перезаписывает `baseStatus`.
- **Действия в 1 клик:** кнопки **Pin to Session**, **Pin to Chat**, **Pin Pair** (пара dark + light) и **Lock Reactions** доступны прямо во вкладках `Presets` и `Pins`.

---

## Справочник MCP-инструментов

### Публичные MCP-инструменты (16)

| Инструмент | Описание |
| :--- | :--- |
| `open_studio` | Открыть 6-вкладочную студию (`aux_pane` или `global`) с фокусом на `presets`, `palette`, `wallpapers`, `reactions`, `pins` или `widgets`. |
| `list_themes` | Получить список всех 21 пресетов, активные слоты, контекст проекта/сессии/чата, пины и статус вотчера. |
| `get_theme` | Получить полный рецепт темы, отчёт контраста WCAG AA и проверку читаемости чата. |
| `save_theme` | Создать или обновить тему полным рецептом или патчем от `baseThemeId` (`autoFixContrast`, `allowCenterChatLayers`). |
| `delete_theme` | Удалить пользовательскую тему или сбросить изменённый встроенный пресет. |
| `apply_theme` | Загрузить пресет в `live-dark` или `live-light` (опция `publishStatic: true` публикует до 30 пресетов в Appearance). |
| `pin_theme` | Закрепить пресет или пару `{ dark?, light? }` на уровне `global`, `project`, `session` или `chat`. |
| `unpin_theme` | Снять закрепление (полностью или для одного режима) на выбранном уровне. |
| `trigger_effect` | Запустить любую из 19 чисто векторных 60 FPS оптических анимаций. |
| `export_theme` | Экспортировать переносимый JSON-бандл темы (inline <= `700 КиБ` бандл / `<= 512 КиБ` на ассет; иначе путь к файлу для растров до `4 МиБ`). |
| `import_theme` | Импортировать и строго проверить JSON-бандл темы. |
| `import_local_plugins` | Импортировать установленные локальные плагины тем как редактируемые рецепты. |
| `list_widgets` | Показать источники данных (заголовки маскированы), виджеты, глобальный статус и последние метрики. |
| `manage_data_source` | Создать, обновить, удалить, проверить или обновить вручную источник `httpJson`, `jsonFile` или `push`. |
| `manage_widget` | Создать, обновить или удалить виджет либо переключить глобальное отображение (`set_global`). |
| `push_widget_data` | Отправить свежие значения метрик для источника `push` (скользящая история из 12 точек). |

### Внутренние App-инструменты студии (7)

`app_get_state` (включая `conversationStatuses`), `app_update_settings` (поддерживает `reactionScope`, `lockedSessionId` и частичный `crossSessionSignals`), `app_preview_svg`, `app_check_contrast`, `app_upload_asset`, `get_asset_preview` и `bake_shader_wallpaper`.

---

## Виджеты и внешние источники данных

Виджеты отрисовываются поверх `chatColumn` и/или `home`, не затрагивая анимированные `.webp`-обои `chat`. Во вкладке **Widgets** доступен 3-групповой **визуальный выбор стилей** (с SVG-силуэтами) и **4 стартовых виджета в 1 клик** (`Minimal Line`, `Dual Bars`, `Side Rail`, `Arc Gauge`).

### 14 чисто векторных стилей виджетов

| Группа | Стили | Описание |
| :--- | :--- | :--- |
| **Bars & Strips (5)** | `minimalLine`, `thinStrip`, `segmentedBar`, `dualBar`, `hairlineBar` | Тонкие линии без рамок, узкие полоски, 10-сегментные индикаторы, двойные бары и тонкая панель над вводом. |
| **Compact & Rails (4)** | `microDot`, `floatingText`, `verticalRail`, `glassPill` | Компактные точки, текст с контурным ореолом, вертикальные боковые рейлы и матовые стеклянные пилюли. |
| **Gauges & HUD (5)** | `arcGauge`, `sparkStrip`, `telemetryHud`, `metricCard`, `ringGauge` | Дуговые шкалы 180°, полосы со спарклайном, HUD с угловыми скобами, карточки метрик и кольцевые индикаторы. |

- **Сетка 3&times;3:** `topLeft`, `topCenter`, `topRight`, `middleLeft`, `center`, `middleRight`, `bottomLeft`, `bottomCenter`, `bottomRight`
- **Полосы у краёв:** `topEdgeBar`, `bottomRail`
- **Свободное размещение:** `custom` с объектом `position: { xPct, yPct, anchorX, anchorY, offsetX, offsetY, pinTo }`
- **Цели привязки (`pinTo`):** `columnEdge`, `headerBelow`, `composerTop`, `outerMargin`

### Пример локального источника (`httpJson`)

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

> **Примечание:** источники `httpJson` по умолчанию ограничены loopback-хостами (`127.0.0.1`, `localhost`, `::1`, `[::1]`), пока явно не указано `allowRemote: true`.

---

## Прозрачное поведение платформы

- **Обновляется сразу (без Apply):** обои (SVG и предзапечённые/пользовательские анимированные WebP), переключение атмосферы между проектами/сессиями/чатами, чисто векторные 60 FPS пульсы, кросс-сессионные сигналы и живые виджеты.
- **Требует нажатия Apply один раз:** изменения базовой палитры (`seeds`) и подсветки синтаксиса (`syntax`) пишутся в `themes/live-dark.json` / `themes/live-light.json` сразу и применяются после нажатия **Apply** на **AGY Theme Studio** в настройках Appearance (`seedsChanged: true`).
- **Задержка вотчера (~1–2 с):** платформа объединяет частые записи файлов с шагом ~1–2 с. Поэтому плагин делает ровно одну атомарную A/B-подмену слота на переход, а вся плавная 60 FPS анимация работает нативно внутри WebP-циклов и SVG.
- **Требования к Node.js:** рекомендуется Node `>= 22.5` для встроенного read-only `node:sqlite` (на Node `>= 20.19` работает мягкий фолбэк по файлам метаданных). Локальные Chrome/Chromium и `ffmpeg` (`libwebp_anim`) нужны только при ручном перезапекании пользовательских шейдеров через `bake_shader_wallpaper` или `scripts/bake-shaders.mjs`.

---

## Приватность и безопасность

- **Только локальные метаданные:** читаются лишь пути воркспейсов и метаданные диалогов для определения активного контекста. Содержимое чатов никогда не логируется, не экспортируется и не отправляется в сеть.
- **Нулевая телеметрия:** UI собран в единый файл со строгой CSP `default-src 'none'` и без внешних загрузок скриптов, стилей или шрифтов.
- **Маскированные и изолированные источники данных:** настройки виджетов хранятся только в `${PLUGIN_DATA}/widgets.json`, не попадают в экспорт тем, всегда маскируют заголовки запросов в ответах UI/MCP, блокируют ключи prototype pollution, ограничивают ответы и файлы `2 МиБ` и не запускают shell-команды.
- **Строгая санитизация ассетов:** отклоняются `<!DOCTYPE>`, `<!ENTITY>`, `<script>`, обработчики `on*=`, `<foreignObject>`, внешние `http(s)://`/`file://` ссылки, SVG сверх `512 КиБ`, GIF и невалидные/подменённые растры (`> 4 МиБ`).
- **Защита путей и атомарная запись:** блокируются path traversal и выход по симлинкам; запись выполняется через временный файл и атомарный `rename`.

---

## Атрибуция и лицензия

- **Код плагина:** MIT License — см. [LICENSE](LICENSE).
- **Встроенные GLSL-шейдеры** (`meshGradient`, `grainGradient`, `liquidMetal`, `godRays`, `water`, `flutedGlass`, `smokeRing`, `neuroNoise`, `warp`): `@paper-design/shaders` (Paper Shaders, Copyright 2026 Paper), лицензия **Apache License, Version 2.0**.
