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
[![Presets](https://img.shields.io/badge/presets-17%20(11%20WebGL2%20%2B%206%20scenic)-818cf8?style=flat-square)](#визуальная-галерея)
[![Hooks](https://img.shields.io/badge/hooks-6%20native%20lifecycle-6366f1?style=flat-square)](#6-нативных-хуков-низкозадержечный-вотчер-и-определение-сессий)
[![Effects](https://img.shields.io/badge/effects-24%20animations%20%7C%2030%20triggers%20%7C%2011%20zones-22d3ee?style=flat-square)](#маршрутизация-реакций-и-кросс-сессионные-сигналы)
[![Widgets](https://img.shields.io/badge/widgets-14%20styles%20%7C%2012%20placements-38bdf8?style=flat-square)](#виджеты-и-внешние-источники-данных)
[![Privacy](https://img.shields.io/badge/privacy-local--first%20%7C%20zero%20telemetry-0f172a?style=flat-square)](#приватность-и-безопасность)

**[English (README.md)](README.md)** · **[Русский](README.ru.md)**

Open-source визуальная студия тем, движок **прямых бесшовных WebGL2-шейдеров 1920&times;1200@20fps** и матовых фотореалистичных/живописных обоев, спокойные коридоры чтения в чате, **6 нативных хуков Antigravity**, **24 чисто векторных оптических эффекта**, **30 триггеров** в **11 зонах размещения** с маршрутизацией реакций по сессиям, валидатор контраста WCAG AA и **адаптивные живые HUD-виджеты (14 стилей, 12 позиций)** — единый самодостаточный плагин для Antigravity.

</div>

---

## Визуальная галерея

### Коллекция пресетов (11 WebGL2-шейдеров + 6 сюжетных тем)

![Галерея пресетов AGY Theme Studio](docs/assets/showcase-themes.png)

### Коридоры чтения и адаптивные виджеты (Dark и Light)

![Спокойные коридоры чтения и адаптивные виджеты в тёмной и светлой темах](docs/assets/showcase-widgets.png)

### 6-вкладочный интерфейс студии, маршрутизация реакций и drag-and-drop холст

![Интерфейс студии и drag-and-drop холст виджетов AGY Theme Studio](docs/assets/showcase-studio.png)

---

## Архитектура

```mermaid
flowchart LR
    subgraph Engine["Движок тем и графики"]
        S["WebGL2 Shader Engine (9 Paper + 2 Periodic GLSL)"]
        B["Forward-Loop бейкер и обработчик сцен (WebP)"]
        V["Векторные эффекты (24 пульса, 11 зон)"]
        C["WCAG AA валидатор и авто-фикс"]
        W["Рендер HUD-виджетов (14 стилей)"]
    end

    subgraph Runtime["Локальный MCP-рантайм"]
        M["MCP-сервер (16 публичных + 7 App-инструментов)"]
        H["6 нативных хуков (Start / Invoke / Tool / Stop)"]
        R["Маршрутизатор реакций и сессий (SQLite)"]
        UI["Студия из 6 вкладок (автономный HTML, CSP none)"]
        DS["Источники данных (httpJson / jsonFile / push)"]
    end

    subgraph Disk["Локальное хранилище и слоты хоста"]
        P["PLUGIN_DATA (рецепты, пины, widgets.json)"]
        A["assets/bundled (34 WebP @ 1920x1200)"]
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

## Ключевые возможности

- **17 курируемых встроенных пресетов (11 WebGL2-шейдеров + 6 фотореалистичных/живописных сцен):**
  - **6 сюжетных `bundledAsset`-тем** (статические матовые WebP-пары `1920x1200` с плавными **коридорами чтения** в `chat`, миниатюрами `320x200` и деликатными краевыми акцентами на `chatColumn` — без клипарта):
    - `rainy-midnight-glass` (dark) — ночное стекло в каплях дождя с мягким тёплым и индиго боке города по краям.
    - `alpine-starlight-ridge` (dark) — сумеречный альпийский хребет под Млечным Путём с отражением в озере.
    - `moonlit-coastal-tide` (dark) — тёмные океанские волны под серебряной луной и туманным горизонтом.
    - `kyoto-rain-shrine` (dark) — каменный сад храма в Киото в сумерках под дождём с мягким отблеском фонарей по краям.
    - `botanical-sunlit-glass` (light) — матовое стекло оранжереи с мягким утренним светом и силуэтами листвы по краям.
    - `sakura-evening-window` (light) — минималистичное деревянное окно с бледной сакурой на закате по краям кадра.
  - **11 прямых WebGL2-шейдерных пресетов** (анимированные `1920x1200 @ 20 fps`, 40 кадров / цикл 2.0с):
    - `deep-indigo` (dark, флагман) — `fluidCaustics` на Home, спокойный `meshGradient` + `readingCorridor` в Chat.
    - `alabaster-daylight` (light, флагман) — тёплый скандинавский `grainGradient` на Home и в Chat + `readingCorridor`.
    - `calm-space-observatory` (dark), `midnight-ridge` (dark), `pixel-dusk` (dark), `aurora-silk` (dark), `topographic-dusk` (dark), `forest-firefly-canopy` (dark), `monochrome-ink` (dark), `paper-editorial` (light) и `bioluminescent-drift` (dark).
- **Прямой бесшовный цикл (без пинг-понга):**
  - Нативно периодические GLSL-шейдеры (`oklchAurora`, `fluidCaustics`) зацикливаются по строго монотонной тороидальной фазе.
  - **9 шейдеров `@paper-design/shaders`** (`meshGradient`, `grainGradient`, `liquidMetal`, `godRays`, `water`, `flutedGlass`, `smokeRing`, `neuroNoise`, `warp`) используют **двухфазное прямое перекрёстное смешивание в линейном цветовом пространстве** (`fboA`/`fboB` со сдвигом на полцикла) — ноль откатов назад и швов.
  - Фильтрация `gl.LINEAR` во всех проходах и мягкий пространственный дизеринг (`<= 0.012`) против бэндинга.
- **Спокойный коридор чтения:**
  - Выразительный полноэкранный `home` сочетается со спокойной матовой центральной областью чтения/письма в `chat`, обрамлённой световыми полями и горизонтами (ползунок `0–90%` для шейдерных поверхностей `chat`; встроенные матовые коридоры для всех 6 сюжетных тем).
- **6 нативных хуков Antigravity и 10-категорийная классификация инструментов:**
  - Регистрирует `SessionStart`, `PreInvocation`, `PostInvocation`, `PreToolUse`, `PostToolUse` и `Stop` (`timeout: 5`), классифицируя вызовы на `command`, `edit`, `browser`, `subagent`, `search`, `mcp`, `git`, `test`, `swarmActivity` и `planReady`.
- **30 триггеров, 24 чисто векторных эффекта, 11 зон и вариативность:**
  - Базовые 19 анимаций плюс 5 новых чисто векторных (`cometTrace`, `rippleRings`, `silkVeil`, `latticePulse`, `prismSpark`) — ноль пикселизации `<feTurbulence>` / `<feDisplacementMap>`.
  - **11 зон размещения** (`auto`, `composerBottom`, `topEdge`, `leftRail`, `rightRail`, `bothRails`, `corners`, `topCorners`, `bottomCorners`, `perimeter`, `ambientWash`) с настройками `zoneMode` (`fixed` | `alternate` | `random`), `variationMode` (`fixed` | `cycle` | `random` | `escalate`), `variants` и детерминированным `hueJitterDeg` (`0..45`).
- **Маршрутизация реакций по сессиям и кросс-сессионные сигналы:**
  - Выбор источника основных реакций `reactionScope` (`active`, `lockedSession`, `all`) с опциональным `lockedSessionId` и `includeChildSessions: true`.
  - Ненавязчивые фоновые сигналы (`otherSessionDone` -> `edgeBeacon`, `otherSessionError` -> `cornerFlare`, `otherSessionSignal` -> `horizonShimmer`) дают лишь периферийный импульс и никогда не перехватывают активную тему или основной `baseStatus`.
  - Действия в 1 клик: **Pin to Session**, **Pin to Chat**, **Pin Dark+Light Pair**, **Lock Reactions** и живые индикаторы статусов на недавних сессиях.
- **Свободное позиционирование и адаптивные виджеты:**
  - Интерактивный drag-and-drop холст с пунктирными направляющими `50%` X/Y, магнитной привязкой `4%` (`Alt` или тумблер `Snap`/`Free`) и макетом нижней панели ввода (`composer`).
  - **14 чисто векторных стилей** в 3-групповом **визуальном выборе стилей** (плюс 4 стартовых пресета в 1 клик: `Minimal Line`, `Dual Bars`, `Side Rail`, `Arc Gauge`), 12 позиций (сетка 3&times;3 + `topEdgeBar`, `bottomRail`, `custom`) и 4 цели `pinTo` (`columnEdge`, `headerBelow`, `composerTop`, `outerMargin`).

---

## Сводка встроенных ассетов

| Параметр | Значение |
| :--- | :--- |
| Предзапечённые шейдерные WebP | `22` анимированных цикла (`11` шейдерных пресетов &times; `home` / `chat`, `1920x1200 @ 20 fps`, `40` кадров) |
| Сюжетные фотореалистичные/живописные WebP | `12` статических матовых ассетов (`6` сюжетных пресетов &times; `home` / `chat`, `1920x1200`, коридоры чтения) |
| Статические миниатюры | `34` файла (`320x200` WebP, `115.3 КиБ`) |
| Общий размер `assets/bundled/` | `29.58 МиБ` (`30,899,802 Б` WebP + `118,030 Б` миниатюры; макс. файл `3.74 МиБ <= 3.8 МиБ` цель / `4.0 МиБ` жёсткий лимит) |

---

## Установка

### Вариант 1: Архив из GitHub Releases (рекомендуется)

1. Скачайте `agy-theme-studio-v1.0.0.zip` со страницы релизов GitHub.
2. Распакуйте архив в каталог плагинов Antigravity так, чтобы файлы находились в:
   - Windows: `%USERPROFILE%\.gemini\config\plugins\agy-theme-studio\`
   - macOS / Linux: `~/.gemini/config/plugins/agy-theme-studio/`
3. Перезагрузите плагины (или перезапустите приложение / обновите MCP-серверы).
4. Один раз выберите **Settings > Appearance > Preset -> AGY Theme Studio** (или нажмите **Apply** на карточке плагина), чтобы начали отображаться живые обновления (`hostPresetHint`).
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

## 6 нативных хуков, низкозадержечный вотчер и определение сессий

AGY Theme Studio подключает все 6 нативных хуков жизненного цикла Antigravity в `hooks.json` (`timeout: 5`, fail-open `{}` в stdout):

- **Хуки:** `SessionStart`, `PreInvocation`, `PostInvocation`, `PreToolUse`, `PostToolUse`, `Stop`.
- **Классификация инструментов (10 категорий):** `command`, `edit`, `browser`, `subagent`, `search`, `mcp`, `git`, `test`, `swarmActivity` и `planReady`. `PostToolUse` сразу отправляет `testPassed`, `testFailed`, `toolError` и `subagentFinished` без задержки поллинга.
- **Низкие задержки и надёжность на Windows:** `minSwapGapMs: 250`, `cooldownMs: 1500`, `passiveTranscriptTriggers: true`, `includeChildSessions: true`, дебаунсы вотчера (`40ms` аннотации / `8ms` runtime), проверка `statSync` каждые `350ms` для `runtime.json` (защита от пропуска атомарного `rename` в Windows `fs.watch`) и прямое отслеживание активного `transcript.jsonl` (`60ms` дебаунс) с резервным поллингом `1500ms`.
- **Точное определение сессий:** парсинг `seconds` + `nanos` из `last_user_view_time` с точностью до миллисекунд; read-only чтение SQLite (`conversation_summaries` и `conversation_parents`, мягкий фолбэк при отсутствии); исключение субагентов из выбора верхней сессии и разрешение цепочки `sessionRootId`; разрешение совпадений времени (в пределах `2000ms`) по `lastEventAt`, `last_user_input_time` и `CASCADE_RUN_STATUS_RUNNING` вместо алфавитного порядка ID.

## Маршрутизация реакций и кросс-сессионные сигналы

Управляйте тем, какая сессия задаёт основные статусы, и получайте мягкие периферийные сигналы от фоновых диалогов:

- **Режимы (`reactionScope`):**
  - `active` *(по умолчанию)* — отслеживает строго открытый на экране диалог.
  - `lockedSession` — закрепляет основные статусы и импульсы за `lockedSessionId` даже при просмотре других чатов.
  - `all` — следует за самой свежей активной сессией.
- **Дочерние сессии (`includeChildSessions: true`):** события субагентов и swarm внутри активного `sessionRootId` (или `lockedSessionId`) относятся к этой сессии, а не превращаются в посторонние сигналы `otherSession*`.
- **Кросс-сессионные сигналы (`crossSessionSignals`):**
  - Переключатели `enabled`, `onDone` (`otherSessionDone` / `edgeBeacon`), `onError` (`otherSessionError` / `cornerFlare`), `onSubagentFinished` (`otherSessionSignal` / `horizonShimmer`) и `onLongRun`.
  - Закрепление темы **всегда** следует за активным чатом на экране — фоновая активность не меняет ваши обои и не перезаписывает `baseStatus`.
- **30 триггеров, 24 анимации, 11 зон и вариативность:**
  - Новые триггеры: `toolCall:search`, `toolCall:mcp`, `toolCall:git`, `toolCall:test`, `testPassed`, `testFailed`, `planReady`, `swarmActivity`, `checkpointCompacted`.
  - Новые чисто векторные анимации: `cometTrace`, `rippleRings`, `silkVeil`, `latticePulse`, `prismSpark`.
  - Зоны размещения (`placement`): `auto`, `composerBottom`, `topEdge`, `leftRail`, `rightRail`, `bothRails`, `corners`, `topCorners`, `bottomCorners`, `perimeter`, `ambientWash`.
  - Вариативность: `zoneMode` (`fixed` | `alternate` | `random`), `variationMode` (`fixed` | `cycle` | `random` | `escalate`), `variants` (`AnimationKind[]`) и `hueJitterDeg` (`0..45`).
- **Действия в 1 клик:** кнопки **Pin to Session**, **Pin to Chat**, **Pin Pair** (пара dark + light) и **Lock Reactions** доступны прямо во вкладках `Presets` и `Pins`.

---

## Справочник MCP-инструментов

### Публичные MCP-инструменты (16)

| Инструмент | Описание |
| :--- | :--- |
| `open_studio` | Открыть 6-вкладочную студию (`aux_pane` или `global`) с фокусом на `presets`, `palette`, `wallpapers`, `reactions`, `pins` или `widgets`. |
| `list_themes` | Получить список всех 17 пресетов, активные слоты, контекст проекта/сессии/чата, пины и статус вотчера. |
| `get_theme` | Получить полный рецепт темы, отчёт контраста WCAG AA и проверку читаемости чата. |
| `save_theme` | Создать или обновить тему полным рецептом или патчем от `baseThemeId` (`autoFixContrast`, `allowCenterChatLayers`). |
| `delete_theme` | Удалить пользовательскую тему или сбросить изменённый встроенный пресет. |
| `apply_theme` | Загрузить пресет в `live-dark` или `live-light` (опция `publishStatic: true` публикует до 30 пресетов в Appearance). |
| `pin_theme` | Закрепить пресет или пару `{ dark?, light? }` на уровне `global`, `project`, `session` или `chat`. |
| `unpin_theme` | Снять закрепление (полностью или для одного режима) на выбранном уровне. |
| `trigger_effect` | Запустить любую из 24 чисто векторных 60 FPS оптических анимаций (поддерживает опцию `placement`). |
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
- **Первичная активация в хосте (`hostPresetHint`):** один раз выберите **Settings > Appearance > Preset -> AGY Theme Studio** (или **Apply** на карточке плагина), чтобы начали отображаться живые обновления. `apply_theme` всегда возвращает `hostPresetHint`, даже если `seedsChanged === false`.
- **Требует нажатия Apply после правки палитры:** изменения базовой палитры (`seeds`) и подсветки синтаксиса (`syntax`) пишутся в `themes/live-dark.json` / `themes/live-light.json` сразу и применяются после нажатия **Apply** на **AGY Theme Studio** в настройках Appearance (`seedsChanged: true`).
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
