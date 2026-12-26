# ARCHITECTURE — карта модулей и контракты типов (qnc)

Договор для задач T2–T7: имена файлов, зоны, поток данных и сигнатуры типов зафиксированы
поимённо. Слабая модель ничего не досочиняет: что не разрешено — запрещено, что не названо —
не существует. Вид, токены, подписи и data-testid — в [`UI-CONTRACT.md`](UI-CONTRACT.md).
Законы сцены и приборов — в `spec/MATH.md`. Данные — в `spec/settings.json` (hex, пресеты,
топологии, узлы).

- Стек: React 18 + TypeScript (strict) + Vite + npm. Отрисовка — только Canvas 2D и Web Audio.
- Запрещено: three.js, MUI, AntD, аудиофайлы, заглушки (`TODO`/`FIXME`/пустые тела), хардкод
  значений данных в разметке (цвета, числа сцены приходят из JSON).
- Сборка: `vite.config` с `base: './'` (открытие из вложенного пути `runs/<...>/dist/`, иначе 404).
- Окно приёмки: 1280×900 (`spec/settings.json → viewport`).

---

## 1. Пять зон экрана (CSS Grid 3×3)

Каркас — один CSS Grid на корневом элементе `<App/>`. Пять зон: шапка, инспектор, сцена,
телеметрия, док. Страница целиком не скроллится; прокрутка только внутри лога и инспектора.

```
┌────────────────────────────────────────────────────────────────────────────┐
│ РЯД 1 · ШАПКА (на всю ширину)                                              │
│   ◉ QUANTUM NEURAL CORE · монитор нейро-ядра и телеметрии                  │
│   справа: выпадашка акцента · UPTIME · CORE ONLINE · кнопка темы           │
├──────────────┬─────────────────────────────────────┬───────────────────────┤
│ РЯД 2 ·      │ РЯД 2 · СЦЕНА (canvas 2D)           │ РЯД 2 · ТЕЛЕМЕТРИЯ    │
│ ИНСПЕКТОР    │   частицы, связи, свечение          │   1 · TERMINAL (лог)  │
│ 8 строк узлов│   вращение X/Y/Z + перспектива      │   2 · ОСЦИЛЛОГРАФ     │
│ СПЕЦИФИКАЦИЯ │   реакция на курсор                 │   3 · ЭКВАЛАЙЗЕР      │
│ ЯДРА:        │   клик → ударная волна              │   4 · ЛОКУС           │
│ карточки-    │                                     │   (все — вся ширина   │
│ топологии    │                                     │    колонки, сверху)   │
├──────────────┴─────────────────────────────────────┴───────────────────────┤
│ РЯД 3 · ДОК (на всю ширину)                                                │
│   4 слайдера · ПРЕСЕТЫ (4 кнопки) · ♪ Звук                                 │
└────────────────────────────────────────────────────────────────────────────┘
```

### 1.1. Сетка (обязательные значения)

```css
/* каркас <App/> */
display: grid;
grid-template-columns: minmax(232px, 18%) minmax(0, 1fr) minmax(252px, 24%);
grid-template-rows: auto minmax(0, 1fr) auto;
grid-template-areas:
  "header    header  header"
  "inspector scene   telemetry"
  "dock      dock    dock";
column-gap: 12px;
row-gap: 12px;
padding: 12px;
height: 100vh;          /* окно приёмки 1280×900, без скролла страницы */
overflow: hidden;
```

- Имена грид-областей: `header`, `inspector`, `scene`, `telemetry`, `dock` — по одному
  DOM-узлу `<section data-testid="<имя зоны>">` на область (testid — в UI-CONTRACT).
- Сцена — самая широкая колонка (`1fr` против 18 %/24 % боковых); боковые колонки видны
  целиком по ширине.
- Зоны не перекрываются; на окне уже 1280 зоны сжимаются/перестраиваются (`minmax` выше),
  все контролы остаются доступны.
- Служебные плашки (офлайн и пр.) — либо сверху в потоке (вытесняют сетку вниз, не накладываясь),
  либо сворачиваемая плашка с явным возвратом. Наложение на шапку/док/зоны — дефект.

### 1.2. Внутренняя раскладка телеметрии (правая колонка)

Четыре панели сверху вниз, каждая во всю ширину колонки, одна под другой:

| # | Панель | Высота |
|---|--------|--------|
| 1 | TERMINAL (лог) | `flex: 1 1 26%; min-height: 88px` (компактная) |
| 2 | ОСЦИЛЛОГРАФ | фиксированные `88px` |
| 3 | ЭКВАЛАЙЗЕР-СПЕКТРОГРАФ | `flex: 1 1 0; min-height: 84px` (канвас ≥ 84px) |
| 4 | ЛОКУС РАСПРЕДЕЛЕНИЯ ЭНЕРГИИ | `flex: 1 1 0; min-height: 84px` (канвас ≥ 84px) |

Эквалайзер и локус стоят друг под другом и вместе — самый крупный блок колонки. Делить их
ширину пополам запрещено (прибор вытягивается в вертикальную «сосиску» — дефект компоновки).
Внутри инспектора: сверху блок строк узлов, ниже блок карточек «СПЕЦИФИКАЦИЯ ЯДРА»; при
нехватке высоты скроллится внутренность инспектора, без наложения на сцену и док.

---

## 2. Карта модулей

Единственный корень прогона — папка прогона (корень с `package.json`). Всё стартует из неё:
`npm run lite` (статика + `data.json`, без сервера), `npm run build` (явная пересборка),
`npm run verify` (каскад приёмки). `dist/` и `node_modules/` в git не идут.

```
<корень прогона>/
├─ package.json            T2: двери build/lite (+verify у T7), deps: react, react-dom; devDeps: vite, typescript, @types/*
├─ index.html              T2: единственный html, <div id="root">, <title>Quantum Neural Core</title>
├─ vite.config.ts          T2: base './', build.outDir 'dist'
├─ tsconfig.json           T2: strict: true, jsx: react-jsx, target ES2020, moduleResolution bundler
├─ scripts/lite-door.mjs   T2: каноническая дверь (ставит deps → собирает → раздаёт статику + data.json)
├─ data.json               T2: композит данных в корне прогона — дверь lite вшивает его в сборку
└─ src/
   ├─ main.tsx             T2: вход — createRoot(<App/>); ставит data-theme/data-accent на <html>
   ├─ App.tsx              T2: каркас сетки 3×3, пять зон по grid-template-areas, скелеты зон
   ├─ types.ts             T2: ВСЕ типы контракта из §4 (импортируют все слои; второй копии типов нет)
   ├─ styles/
   │   ├─ tokens.css       T2: все переменные из UI-CONTRACT §1–§3 (тема, акцент, скроллбар)
   │   └─ app.css          T2: сетка §1, зоны, состояния компонентов из UI-CONTRACT §5
   ├─ data/                T2 (структура) — единственный источник значений
   │   ├─ data.json        композит: объединение пяти файлов ниже; ключи из §4.7
   │   ├─ nodes.json       8 узлов (id, label, channel, voltage, load, hue, hex)
   │   ├─ presets.json     4 пресета (акцент, топология, speed, linkDensity, pulseHz, logMood)
   │   ├─ topologies.json  14 топологий (id, label, caption, family, camera, links, …)
   │   ├─ widgets.json     2 прибора (id, label, kind, caption, bandsPerNode…)
   │   ├─ log-messages.json пул 12 сообщений (level, source, text) — тексты в UI-CONTRACT §6
   │   └─ index.ts         типизированные загрузчики: динамический import() с литеральным путём,
   │                       кэш, состояние 'loading'|'ready'|'error'; экспорт loadAppData()
   ├─ domain/              T3 — законы сцены: чистые функции + класс SceneEngine, без React и DOM
   │   ├─ topologies.ts    14 сборщиков фигур: buildTopology(id, particleCount) → {positions, lit}
   │   ├─ clusters.ts      кластеры узлов: k = floor(i * nodeCount / particleCount) — НЕ i % nodeCount
   │   ├─ links.ts         связи: buildLinks(positions, cutoff, maxPerNode) + decimateLinks(density)
   │   │                   (прореживание равномерное по структуре, не отрезка массива)
   │   ├─ engine.ts        SceneEngine: вращение, пульс, курсор (отталкивание+пружина), волна,
   │   │                   морфинг топологий (850 мс), focus; API из §5.1
   │   ├─ stats.ts         приборы: clusterDepthHistograms(bins=6), clusterStats() → моменты облака
   │   │                   (centroid, rms, covariance, 1σ-эллипс, энергия) — §5.2
   │   └─ log.ts           терминал: makeLogLine(now, pool, tone), история ≤ 240 строк, стабильные ключи
   ├─ application/         T6 (store — T2 каркас + все задачи доклеивают действия)
   │   ├─ store.ts         AppStore: единый источник состояния UI + действия из §5.3
   │   └─ audio.ts         процедурный Web Audio: дрон-эмбиент + клики на hover/press, по жесту,
   │                       без аудиофайлов; startAudio()/stopAudio()/audioClick(kind)
   └─ presentation/        React-компоненты: только рендер + вызовы store/engine, без законов
       ├─ Header.tsx       T6: шапка — бренд, выпадашка акцента, UPTIME, CORE ONLINE, кнопка темы
       ├─ Inspector.tsx    T2 каркас + T6 поведение выбора: 8 строк узлов + карточки топологий
       ├─ Scene.tsx        T4: <canvas> сцены; каждый кадр читает engine, рисует частицы/связи/
       │                   волну/кольцо курсора в цвете из UI-CONTRACT; resize по devicePixelRatio
       ├─ Telemetry.tsx    T5: правая колонка — 4 слота по §1.2
       ├─ telemetry/
       │   ├─ Terminal.tsx      T5: лог (анимация только новой строки, прижат к низу до ручной прокрутки)
       │   ├─ Oscilloscope.tsx  T5: CH1 «импульсы» + CH2 «энергия ядра», шлейф затухания, сетка
       │   ├─ Equalizer.tsx     T5: полосы группами по узлам (6 на узел), пик-холд, от engine.stats
       │   └─ Locus.tsx         T5: эллипсы-локусы по узлам, единый масштаб осей, энергия из данных
       └─ Dock.tsx         T6: 4 слайдера + ПРЕСЕТЫ (4 кнопки) + ♪ Звук
```

Правила владения (кто кого читает):
- `presentation` читает `store` (UI-состояние) и `engine` (сцена). Пишет только в store-действия.
- `domain` не импортирует React/DOM и ничего не знает о темах/акцентах; цвета приходят параметрами.
- `data` — единственный источник значений: узлы, пресеты, топологии, акценты, виджеты, сообщения.
  В коде сцены/разметке значений данных не существует.
- `engine` — единственный владелец частиц/связей/времени сцены; компоненты не пересоздают
  canvas и не пересчитывают фигуры сами. Сцена не пересоздаётся при выборе узла, смене пресета
  и смене числа частиц — переиспользуются существующие буферы.

---

## 3. Поток данных и состояний

```
JSON (src/data/*.json) ──import()──► loadAppData() ──► store.data (AppData)
                                                          │
   UI-события (клики, слайдеры) ──► store-действия ───────┤
                                                          ▼
                              AppState { theme, accentId, presetId, topologyId,
                                         focus: NodeId[], sliders, soundOn, dataStatus }
                                                          │
              ┌───────────────────────────────────────────┼──────────────┐
              ▼                                           ▼              ▼
        Header / Inspector / Dock                  SceneEngine          Telemetry
        (хром, подписи, testid)              (частицы, связи, волна,   (лог, осциллограф,
              │                               морфинг, фокус)          эквалайзер, локус)
              │                                           │              │
              └────────────── rAF-цикл Scene.tsx: engine.tick(dt) → отрисовка ┘
```

- Один rAF-цикл на приложение: `Scene.tsx` зовёт `engine.tick(dt)` и рисует кадр; телеметрия
  читает `engine.stats` из того же кадра. Отдельные таймеры на приборы запрещены — рассинхрон.
- Выбор узлов (`focus`) живёт в store; engine получает его через `setFocus` и в кадре; строка
  инспектора, кластер сцены, полосы эквалайзера и точки локуса показывают ОДНО и то же число
  выбранных. Мультивыбор, при старте пусто, повторный клик снимает, пресет узлы не выбирает.
- Тема (`data-theme="dark|light"` на `<html>`) и акцент (`data-accent`, `--accent`) — на
  корне документа; компоненты читают переменные, цветов в разметке нет. Выбор темы
  запоминается (localStorage), кнопка темы совпадает с фактом экрана.
- Офлайн-режим `lite`: явная плашка «офлайн» (не перекрывает UI), данные — из `data.json`.

---

## 4. Контракты типов (src/types.ts, точные сигнатуры)

Все экспорты — из одного файла `src/types.ts`. Поля переименовывать нельзя; лишних полей нет.

### 4.1. Идентификаторы

```ts
export type ThemeId = 'dark' | 'light';

export type AccentId =
  | 'auto' | 'cyan' | 'magenta' | 'blue' | 'amber' | 'green' | 'violet';   // 7 пунктов выпадашки

export type NodeId = 'NX-01' | 'NX-02' | 'NX-03' | 'NX-04'
  | 'NX-05' | 'NX-06' | 'NX-07' | 'NX-08';                                  // ровно 8 узлов

export type LogLevel = 'BOOT' | 'INFO' | 'PULSE' | 'WARN' | 'DRIFT';        // 5 уровней

export type TopologyId =
  | 'sphere' | 'torus' | 'disc' | 'helix' | 'bundle' | 'bundle-broken'
  | 'fractal-tree' | 'fractal-shell' | 'fractal-snowflake' | 'fractal-tetra'
  | 'shard-field' | 'vortex' | 'lattice-cube' | 'nebula';                   // ровно 14, из settings.json

export type PresetId =
  | 'neuronal-calm' | 'synaptic-storm' | 'quantum-drift' | 'core-overclock'; // ровно 4

export type SoundState = 'off' | 'on';
export type DataStatus = 'loading' | 'ready' | 'error';
```

### 4.2. Данные (форма JSON-файлов)

```ts
export interface Vec3 { x: number; y: number; z: number }

/** Узел: идентичность = оттенок из данных; акцент его не меняет. */
export interface NodeIdentity {
  id: NodeId;          // 'NX-01'…'NX-08'
  label: string;       // 'Cortex Alpha' … 'Coherence Pool' (8 имён — UI-CONTRACT §6.2)
  channel: string;     // 'QCH-01'…'QCH-08'
  voltage: number;     // вольты, 2 знака в подписи: '0.84'
  load: number;        // 0…1
  hue: number;         // 4…340 — идентичность узла
  hex: string;         // '#4cc5f0' … '#f0574c' — из settings.json
}

/** Пресет: числа — из settings.json, менять нельзя. */
export interface Preset {
  id: PresetId;
  label: string;              // 'Neuronal Calm' … 'Core Overclock'
  accent: string;             // hex акцента пресета
  topology: TopologyId;       // основная топология
  topologyAlt?: TopologyId;   // альтернатива (storm: bundle-broken; drift: helix)
  speed: number;              // множитель вращения: 1.0 / 2.4 / 1.8 / 3.0
  linkDensity: number;        // 0…1: 0.55 / 0.85 / 0.7 / 1.0
  pulseHz: number;            // 1.2 / 3.2 / 2.2 / 4.5
  logMood: LogLevel[];        // тон лога: ['BOOT','INFO'] / ['INFO','WARN'] / ['INFO','DRIFT'] / ['PULSE']
}

/** Топология библиотеки; морфология — spec/MATH.md §6, поля-флаги из settings.json. */
export interface Topology {
  id: TopologyId;
  label: string;              // 'Fibonacci sphere', 'Torus', … — из settings.json
  caption: string;            // подпись карточки — UI-CONTRACT §6.3
  family: 'base' | 'ring' | 'spiral' | 'bundle' | 'fractal' | 'cluster' | 'lattice' | 'cloud';
  camera: string;             // целевой наклон камеры, напр. 'above-ring'
  links: string;              // рисунок связей, напр. 'ring-and-cross'
  plane?: 'XZ';               // torus и disc строятся в плоскости XZ
  recursionDepth?: number;    // фракталы: 5 / 4 / 4 / 4 — настоящая рекурсия
  litNodes?: boolean;         // метка lit — на отрисовку НЕ влияет
  jagged?: boolean;           // bundle-broken: сегменты смещены с оси, «искры» на стыках
}

/** Пункт выпадашки акцента; 'auto' → hex активного пресета. */
export interface AccentOption { id: AccentId; label: string; hex: string }

/** Сообщение пула лога: уровень связан с текстом и тоном пресета. */
export interface LogMessage { level: LogLevel; source: 'CORE' | NodeId; text: string }

/** Параметры сцены — значения из settings.json. */
export interface SceneConfig {
  particleCount: { default: 150; min: 60; max: 400; step: 10 };  // параметр данных, не константа
  morphMs: 850;                  // морфинг топологий
  maxPerNode: 5;                 // связей на частицу максимум
  cutoff: 0.42;                  // порог «близости» для связи
  linkWidth: 0.8;                // толщина линии покоя, доли px…1px
  focusLink: { alpha: [0.15, 0.42]; pulse: true; dashFlow: [6, 7]; lineWidth: 1.25 };
  waveMs: 1000;                  // жизнь ударной волны
  logHistoryLimit: 240;
}

/** Приборы: полосы = узлы × 6 по глубине; локус = моменты облака; НЕ от частоты импульсов. */
export interface WidgetConfig {
  id: 'eq-spectrograph' | 'energy-locus';
  label: string;                 // 'ЭКВАЛАЙЗЕР-СПЕКТРОГРАФ' / 'ЛОКУС РАСПРЕДЕЛЕНИЯ ЭНЕРГИИ'
  kind: 'equalizer' | 'locus';
  caption: string;               // шаблон подписи — UI-CONTRACT §6.4
  bandsPerNode?: 6;              // только equalizer
}

/** Композит src/data/data.json — ключи фиксированы, порядок полей не важен. */
export interface AppData {
  project: 'Quantum Neural Core';
  nodes: NodeIdentity[];            // ровно 8
  presets: Preset[];                // ровно 4
  topologies: Topology[];           // ровно 14
  accents: AccentOption[];          // ровно 7, первая 'auto'
  logMessages: LogMessage[];        // ровно 12
  widgets: WidgetConfig[];          // ровно 2
  scene: SceneConfig;
  themes: ['dark', 'light'];
}
```

### 4.3. Домен сцены

```ts
/** Фигура: позиции xyz×P (P = число частиц) и метки lit; форма вписана в куб ≈ единичного размера. */
export interface TopologyShape { positions: Float32Array; lit: boolean[] }

/** Связь «только между близкими»: индексы частиц. */
export interface Link { a: number; b: number }

/** Момент облака частиц узла — из clusterStats(). */
export interface ClusterStat {
  node: NodeId;
  centroid: Vec3;              // центр облака
  rms: number;                 // разброс
  covariance: [number, number, number]; // 3 собственных значения ковариации
  ellipse: { major: number; minor: number; angle: number }; // 1σ-эллипс
  energy: number;              // из данных узла: load × voltage × размер кластера (растёт от обоих)
}

/** Гистограмма глубин кластера узла: bins=6, бин 0 — ближайшие к камере. */
export type DepthHistograms = { node: NodeId; bins: Float32Array /* length 6 */ }[];
```

### 4.4. Лог

```ts
/** Строка терминала: время от начала сессии до мс, источник, уровень, hex-код, значение+единица. */
export interface LogLine {
  key: string;        // стабильный ключ (НЕ индекс массива!) — иначе React перемонтирует весь список
  timeMs: number;     // от начала сессии
  time: string;       // '[00:00:07.882]' — формат в UI-CONTRACT §6.4
  source: 'CORE' | NodeId;
  level: LogLevel;
  code: string;       // '0x6D5961' — hex-код события
  value: number;      // связано с данными узлов/каналов, не константа
  unit: 'V';          // единица значения
  text: string;       // текст из пула сообщений
}
```

### 4.5. Состояние приложения и действия

```ts
export interface SliderState {
  speed: number;        // 0.20…3.00, шаг 0.05, формат подписи '1.00x'
  linkDensity: number;  // 20…100, шаг 5, формат '55%'
  pulseHz: number;      // 0.4…4.5, шаг 0.1, формат '1.2 Hz'
  particles: number;    // 60…400, шаг 10, формат '150'
}

export interface AppState {
  dataStatus: DataStatus;
  theme: ThemeId;               // запоминается между перезапусками
  accentId: AccentId;           // 'auto' → hex активного пресета; ручной выбор перебивает до 'auto'
  presetId: PresetId;
  topologyId: TopologyId;
  focus: NodeId[];              // мультивыбор, при старте [], пресет узлы не выбирает
  sliders: SliderState;
  sound: SoundState;            // по умолчанию 'off', включается только по жесту
  bootTime: number;             // Date.now() старта сессии — для UPTIME
}

/** Действия store (полный список; других нет). */
export type AppAction =
  | { type: 'data/loaded'; data: AppData }
  | { type: 'data/failed'; error: string }
  | { type: 'theme/set'; theme: ThemeId }
  | { type: 'accent/set'; accent: AccentId }
  | { type: 'preset/apply'; preset: PresetId }     // меняет акцент(если auto), топологию, слайдеры, тон лога; НЕ выбирает узлы
  | { type: 'topology/set'; topology: TopologyId } // морфинг ~850 мс + доворот камеры; НЕ выбирает узлы
  | { type: 'focus/toggle'; node: NodeId }         // добавляет/снимает узел; сцена не пересоздаётся
  | { type: 'focus/clear' }
  | { type: 'slider/set'; key: keyof SliderState; value: number }
  | { type: 'sound/toggle' };
```

---

## 5. Контракты API

### 5.1. SceneEngine (src/domain/engine.ts)

```ts
export class SceneEngine {
  constructor(data: AppData);
  /** Кадр: вращение, пульс, курсор, волна, морфинг; dt — секунды от прошлого кадра. */
  tick(dt: number): void;

  // конфигурация (store вызывает; эффект виден сразу или морфингом)
  setTopology(id: TopologyId, morphMs: number): void;   // плавный морфинг, не подмена кадра
  setParticleCount(n: number): void;                    // 60…400: форма сохраняется, связи и приборы согласованы
  setSpeed(mult: number): void;                         // темп вращения
  setLinkDensity(d: number): void;                      // равномерное прореживание, форма не перекошена
  setPulseHz(hz: number): void;                         // гоняет пульс сцены/осциллограф, НЕ приборы
  setFocus(ids: NodeId[]): void;                        // мультивыбор; сцена не пересоздаётся

  // реакции
  cursorAt(x: number, y: number): void;   // экранные координаты 0…1: отталкивание, кольцо-подсказка
  leaveCursor(): void;                    // пружина: частицы возвращаются, колебания затухают
  applyWave(x: number, y: number): void;  // ударная волна ~1000 мс; узлы НЕ выбирает

  // чтение для отрисовки и приборов
  positions(): Float32Array;              // xyz×P текущего кадра
  links(): Link[];
  isMorphing(): boolean;
  clusterDepthHistograms(bins?: 6): DepthHistograms;  // полосы эквалайзера: узлы × 6
  clusterStats(): ClusterStat[];                      // точки локуса: по числу узлов
}
```

### 5.2. Загрузка данных (src/data/index.ts)

```ts
/** Загружает 5 JSON литеральными динамическими import(), кэширует результат. */
export async function loadAppData(): Promise<AppData>;      // бросает при ошибке → dataStatus 'error'
/** Композит для двери lite: собирается из пяти файлов, ключи §4.2. */
export function buildComposite(data: Omit<AppData, 'project' | 'themes'>): AppData;
```

### 5.3. Store (src/application/store.ts)

```ts
export function createStore(data: AppData): {
  getState(): AppState;
  dispatch(action: AppAction): void;          // после preset/apply синхронизирует sliders и topologyId
  subscribe(fn: () => void): () => void;      // для React-привязки (useSyncExternalStore)
};
export const StoreContext: React.Context<Store>;  // провайдер в <App/>, потребление хуками
```

### 5.4. Звук (src/application/audio.ts)

```ts
/** Процедурный эмбиент + отклики; создаётся только по жесту пользователя. Без аудиофайлов. */
export function startAudio(): void;           // дрон + привязка кликов UI
export function stopAudio(): void;            // полный стоп, узлы графа закрываются
export function audioClick(kind: 'hover' | 'press'): void;  // мягкие короткие отклики
export function isAudioOn(): boolean;
```

---

## 6. Соответствие «зона → модули → задача»

| Зона | Модули | Задача | Проверка DoD |
|---|---|---|---|
| Шапка | `Header.tsx`, `store.ts` (theme/accent/uptime), `audio.ts` | T6 | темы, выпадашка акцента, живой UPTIME, статус |
| Инспектор | `Inspector.tsx`, `types.ts`, `data/nodes.json` | T2/T6 | 8 строк + карточки, мультивыбор |
| Сцена | `Scene.tsx`, `domain/*` | T3/T4 | частицы, связи, перспектива, курсор, волна |
| Телеметрия | `Telemetry.tsx`, `telemetry/*`, `domain/stats.ts`, `domain/log.ts` | T3/T5 | терминал, CH1/CH2, эквалайзер, локус |
| Док | `Dock.tsx`, `store.ts` (sliders/preset/sound) | T6 | 4 слайдера, 4 пресета, звук по жесту |
| Данные | `src/data/*`, `data.json` | T2 | `npm run lite` открывается, data.json несёт всё |
| Приёмка | `acceptance/`, `scripts/verify*` | T7 | `npm run verify` → 0, скриншоты |

Каждая задача правит ТОЛЬКО файлы своей строки; чужие файлы — не трогать. `docs/` и `spec/` —
не код: изменения туда не вносятся.
