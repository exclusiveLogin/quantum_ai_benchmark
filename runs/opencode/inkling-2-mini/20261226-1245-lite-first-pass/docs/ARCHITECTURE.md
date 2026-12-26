# ARCHITECTURE.md — контракт архитектуры прогона «Quantum Neural Core» (режим `lite`)

Этот файл — договор по каркасу: зоны, сетка, модули, типы, поток данных. Исполнитель строит ровно
этот скелет, а законы поведения берёт из ТЗ: `spec/PROMPT.md` (каркас продукта), `spec/MATH.md`
(законы сцены, реакций, приборов, топологий), `spec/DESIGN.md` (вид и роли цвета), `spec/CLICK-MAP.md`
(что меняется после клика), `spec/ACCEPTANCE.md` (приёмка), `spec/settings.json` (данные).
При расхождении прав тот файл ТЗ, которому принадлежит уровень. ТЗ не правим.

Вид, токены тем, подписи и `data-testid` — в [`UI-CONTRACT.md`](UI-CONTRACT.md). Здесь — структура.

---

## 1. Экран: 5 зон, сетка 3×3

Одна страница HUD из **пяти зон**. Окно приёмки — **1280×900**. Страница целиком не скроллится;
прокрутка только внутри лога и инспектора. Зоны не перекрываются; на узком окне сжимаются или
перестраиваются, но контролы остаются доступны.

```
┌──────────────────────────────────────────────────────────────────────┐
│ ЗОНА 1 · ШАПКА (вся ширина, высота по содержимому)                   │
│   слева: точка + QUANTUM NEURAL CORE + подпись «монитор нейро-ядра   │
│   и телеметрии»; справа: выпадашка акцента + точка акцента, UPTIME,  │
│   CORE ONLINE (зелёный), кнопка темы ☀ light / ☾ dark                │
├───────────────┬───────────────────────────────────┬──────────────────┤
│ ЗОНА 2 ·      │ ЗОНА 3 · СЦЕНА                    │ ЗОНА 4 ·         │
│ ИНСПЕКТОР     │ canvas 2D: частицы, связи, свечение,│ ТЕЛЕМЕТРИЯ      │
│ строки узлов  │ вращение X/Y/Z + перспектива,     │ 4 панели сверху  │
│ + карточки    │ реакция на курсор, клик-волна     │ вниз: терминал,  │
│ топологий     │ (самая широкая колонка)           │ осциллограф,     │
│               │                                   │ эквалайзер, локус│
├───────────────┴───────────────────────────────────┴──────────────────┤
│ ЗОНА 5 · ДОК (вся ширина): 4 слайдера · ПРЕСЕТЫ (4 кнопки) · ♪ Звук  │
└──────────────────────────────────────────────────────────────────────┘
```

Сетка — CSS Grid, именованные области, 3 ряда × 3 колонки:

```
grid-template-areas:
  "header  header  header"
  "inspector scene telemetry"
  "dock    dock    dock";
grid-template-rows: auto 1fr auto;
grid-template-columns: minmax(232px, 24%) 1fr minmax(264px, 26%);
```

- Сцена — `1fr`, всегда шире любой боковой колонки. Зазор между зонами (`gap` ≈ 12–16 px) обязателен.
- **Правая колонка (ТЕЛЕМЕТРИЯ)** — `display:flex; flex-direction:column; gap` — ровно 4 панели,
  каждая во всю ширину колонки, порядок сверху вниз фиксирован:
  1. `ТЕЛЕМЕТРИЯ • TERMINAL` — лог: `flex: 1 1 26%`, `min-height: 88px` (компактный);
  2. `ОСЦИЛЛОГРАФ` — фиксированная высота ≈ 88 px (ниже приборов);
  3. `ЭКВАЛАЙЗЕР-СПЕКТРОГРАФ` — `flex: 1 1 0`, канвас ≥ 84 px по высоте;
  4. `ЛОКУС РАСПРЕДЕЛЕНИЯ ЭНЕРГИИ` — `flex: 1 1 0`, канвас ≥ 84 px.
  Эквалайзер и локус стоят **друг под другом**, каждый во всю ширину колонки. Делить ширину
  пополам нельзя (прибор вытягивается в «сосиску» — дефект). Эквалайзер + локус вместе —
  самый крупный блок колонки, крупнее осциллографа и лога.
- **ИНСПЕКТОР** — сверху 8 строк узлов, ниже `СПЕЦИФИКАЦИЯ ЯДРА` (карточки-кнопки топологий).
  Оба блока видны; при нехватке высоты карточки скроллятся внутри инспектора, без наложения
  на сцену и док.
- **ДОК** — 4 слайдера с подписями и текущими значениями, 4 кнопки пресетов с точкой акцента,
  кнопка `♪ Звук`. На 1280×900 всё видно без наложения.

---

## 2. Каркас команд и сборки

- Один корневой `package.json` в корне прогона. Двери: `npm run lite` (одна команда: ставит
  зависимости при необходимости, собирает, раздаёт статику + `data.json`, без сервера),
  `npm run build` (явная пересборка), `npm run verify` (каскад приёмки, артефакты `.verify/`).
- `vite.config`: **`base: './'`** — пути к ресурсам относительные; сборка открывается из вложенного
  пути (`runs/<…>/dist/`), ноль 404 на `assets/*`. `dist/` и `node_modules/` в git не кладём.
- Стек: React 18 + TypeScript (**strict**) + Vite + npm. Отрисовка — только Canvas 2D и Web Audio.
  Запрещены: Three.js, MUI, AntD, аудиофайлы, заглушки (`TODO`/`FIXME`/пустые тела).
- Источник данных отделён от кода: в `lite` значения приходят из `src/data/*.json` (ленивая загрузка
  динамическим `import()` с **литеральным** путём + состояние загрузки); корневой `data.json` —
  собранный слепок тех же данных для двери `lite`. Значения сцены не вшиваются в разметку.
- Комментарии — JSDoc по делу (смысл и причина, не пересказ кода). У экспортируемых функций,
  классов и типов есть описание.
- В мете прогона зафиксировано `"modes": ["lite"]`; режим `full` — другой тест, здесь его нет.

---

## 3. Карта модулей

Единственное направление зависимостей: **presentation → application → domain**.
`src/data` — данные, читаемые лоадером приложения. Обратных стрелок нет: domain не знает про React,
DOM и JSON-файлы; presentation не импортирует JSON напрямую и не держит значений сцены.

```
src/
├── data/                        # ЗНАЧЕНИЯ (единственный источник, не код)
│   ├── nodes.json               # 8 узлов: id, имя, канал, напряжение, нагрузка, hue, hex
│   ├── presets.json             # 4 пресета: акцент, топология(и), speed, linkDensity, pulseHz, logMood
│   ├── accents.json             # 7 акцентов: id, label, hex (первый — 'auto')
│   ├── topologies.json          # 14 топологий: id, label, family, camera, links, plane/jagged/recursionDepth
│   ├── channels.json            # 2 канала осциллографа: CH1 «импульсы», CH2 «энергия ядра»
│   ├── specs.json               # карточки «Спецификация ядра»: заголовок + 1–2 строки описания
│   ├── logs.json                # пул 12 сообщений лога: уровень (BOOT/INFO/PULSE/WARN/DRIFT) + текст
│   └── loader.ts                # loadAll(): Promise<DataBundle> — динамический import() с литеральными
│                                #   путями, агрегация, состояние загрузки; без фолбэков-констант
│
├── domain/                      # ТИПЫ И МАТЕМАТИКА (чистый TS, без React/DOM)
│   ├── types.ts                 # словарь типов (см. §4) — единственный, все слои импортируют отсюда
│   ├── cluster.ts               # закон кластеров: k = floor(i * nodeCount / particleCount),
│   │                            #   сплошной блок индексов на узел (не i % nodeCount)
│   ├── topology/
│   │   ├── index.ts             # реестр генераторов по TopologyId
│   │   └── <14 файлов>.ts       # sphere, torus, disc, helix, bundle, bundle-broken, fractal-tree,
│   │                            #   fractal-shell, fractal-snowflake, fractal-tetra, shard-field,
│   │                            #   vortex, lattice-cube, nebula — чистые функции
│   │                            #   (particleCount, seed) → Vec3[]; точки идут СПЛОШНЫМИ БЛОКАМИ
│   │                            #   по узлам (иначе кластеры перемешиваются); фракталы — рекурсия
│   │                            #   по глубине, torus/disc — в плоскости XZ
│   ├── links.ts                 # связи только между близкими: maxPerNode 5, cutoff 0.42,
│   │                            #   прореживание РАВНОМЕРНОЕ (uniform-stride, не отрезок массива),
│   │                            #   градиент прозрачности (ярче у концов), медленное мерцание
│   ├── scene.ts                 # глубина (дальше — мельче и слабее, монотонно), вращение вокруг Y +
│   │                            #   управляемый наклон, отталкивание от курсора (сила монотонно
│   │                            #   падает к границе радиуса), пружина возврата с затуханием,
│   │                            #   ударная волна (~1 с, затухает), пульс яркости по pulseHz
│   ├── morph.ts                 # морфинг раскладок топологий ~850 мс (ease-in-out) + плавный
│   │                            #   доворот камеры к «своему» наклону топологии
│   ├── oscilloscope.ts          # CH1 частые пики / CH2 медленная волна, скользящее окно,
│   │                            #   градиентный шлейф затухания за лучом, сетка
│   ├── instruments/
│   │   ├── eq.ts                # clusterDepthHistograms(bins=6): по узлу — распределение ЕГО частиц
│   │   │                        #   по глубине (бин 0 — ближние), peak-hold, живое вращение/наклон/
│   │   │                        #   морфинг; НЕ управляется частотой импульсов, НЕ берёт каналы
│   │   └── locus.ts             # clusterStats(): centroid, rms, covariance → эллипс 1σ;
│   │   │                        #   energy = load × voltage × размер кластера, size = sqrt(energy);
│   │   │                        #   масштаб ЕДИНЫЙ по обеим осям (шар остаётся шаром)
│   │   └── log.ts               # генератор строк лога: время от старта сессии, источник
│   │                            #   (CORE / NX-0N), уровень по тону пресета, hex-код, значение
│   │                            #   с единицей из данных узлов/каналов (не константа)
│   └── audio.ts? нет            # (звук живёт в application: нужен жест пользователя)
│
├── application/                 # СОСТОЯНИЕ И ОРКЕСТРАЦИЯ
│   ├── store.ts                 # AppState + AppActions (см. §4): единый источник правды;
│   │                            #   подписка компонентов; мультивыбор узлов общий для сцены,
│   │                            #   инспектора и приборов; пресет узлы НЕ выбирает
│   ├── engine.ts                # ОДИН rAF-цикл на страницу: физика сцены → проекция → отрисовка
│   │                            #   сцены → расчёт приборов из текущего кадра → тик осциллографа;
│   │                            #   DPR-aware, ResizeObserver, канвасы получают контексты из
│   │                            #   presentation; сцена не замирает между кадрами и НЕ пересоздаётся
│   │                            #   при снятии выбора/смене акцента/темы
│   ├── persistence.ts           # тема запоминается (localStorage) и восстанавливается при старте
│   ├── logFeed.ts               # планировщик лога: темп и тон от pulseHz и logMood пресета,
│   │                            #   история ≤ 240 строк, стабильные ключи строк
│   └── sound.ts                 # процедурный Web Audio (дрон + короткие отклики), включается
│                                #   только жестом, по умолчанию ВЫКЛ, без аудиофайлов
│
└── presentation/                # REACT-СЛОЙ (только вид)
    ├── App.tsx                  # каркас сетки 3×3 (§1), wiring темы/акцента, состояние загрузки
    ├── tokens.css               # токены из UI-CONTRACT.md (dark/light, акцент, скроллбары)
    ├── components/
    │   ├── Header.tsx           # шапка: бренд, акцент-выпадашка + точка, UPTIME, CORE ONLINE, тема
    │   ├── Inspector.tsx        # 8 строк узлов (выбор/снятие) + карточки «Спецификация ядра»
    │   ├── SceneStage.tsx       # хост canvas сцены, обработчики указателя (отталкивание, волна)
    │   ├── Telemetry.tsx        # правая колонка: Terminal, Oscilloscope, Equalizer, Locus
    │   └── Dock.tsx             # 4 слайдера + 4 пресета + ♪ Звук
    └── ui/                      # примитивы: Panel, ZoneTitle, Slider, PillButton (hover/active/focus)
```

Правила слоёв:

- **domain** — чистые функции и классы без побочных эффектов; импорт только `types.ts` и Math.
- **application** — знает domain и лоадер; не содержит разметки; единственный владелец rAF-цикла,
  таймеров и аудио.
- **presentation** — читает состояние через store, диспачит действия; все тексты, токены и
  `data-testid` — из UI-CONTRACT.md; значений сцены в компонентах нет.
- Canvas-канвасы рисует только engine (один writer на канвас). Реакт не перерисовывает канвасы
  волной обновлений состояния.
- Лог: всплывает только новая строка (анимация ≈ 240 мс, стабильные ключи, не индекс), остальные
  съезжают плавным сдвигом; прокрутка плавная (≈ 180 мс); лог прижат к низу, пока пользователь
  не отлистал вверх; история ≤ 240 строк.
- UPTIME — живой счётчик от старта сессии (интервал 1 с, формат `ММ:СС`).

---

## 4. Контракт типов TypeScript

Файл `src/domain/types.ts` — единственный словарь типов. strict TS, без `any`. Значения — в JSON
(`src/data/`), типы фиксируют форму.

```ts
/** Единственный словарь типов приложения. strict TS. */

export type ThemeId = 'dark' | 'light';
export type AccentId = 'auto' | 'cyan' | 'magenta' | 'blue' | 'amber' | 'green' | 'violet';
export type LogLevel = 'BOOT' | 'INFO' | 'PULSE' | 'WARN' | 'DRIFT';
export type LogMood = 'calm' | 'warn' | 'info' | 'pulse';
export type DataStatus = 'loading' | 'ready' | 'error';

export type TopologyId =
  | 'sphere' | 'torus' | 'disc' | 'helix' | 'bundle' | 'bundle-broken'
  | 'fractal-tree' | 'fractal-shell' | 'fractal-snowflake' | 'fractal-tetra'
  | 'shard-field' | 'vortex' | 'lattice-cube' | 'nebula';

export type PresetId = 'neuronal-calm' | 'synaptic-storm' | 'quantum-drift' | 'core-overclock';

export interface Vec3 { x: number; y: number; z: number; }

/** Акцент: 7 штук, первый — 'auto' (hex пустой: акцент берётся у активного пресета). */
export interface AccentDef { id: AccentId; label: string; hex: string; }

/** Узел: идентичность (оттенок) живёт в данных и не меняется акцентом. */
export interface NodeRecord {
  id: string;       // 'NX-01' … 'NX-08'
  name: string;     // 'Cortex Alpha' … 'Coherence Pool'
  channel: string;  // 'QCH-01' … 'QCH-08'
  voltage: number;  // вольты, из данных
  load: number;     // 0..1, из данных
  hue: number;      // градус оттенка, из данных
  hex: string;      // '#4cc5f0' …, из данных
}

/** Топология: карточка в инспекторе = кнопка этой топологии. */
export interface TopologyDef {
  id: TopologyId;
  label: string;           // подпись карточки, из данных
  family: string;
  camera: string;          // ключ целевого наклона камеры
  links: string;           // ключ рисунка связей
  plane?: 'XZ';            // torus и disc строятся в плоскости XZ
  jagged?: boolean;        // bundle-broken: сегменты с оси, на стыках «искры»
  litNodes?: boolean;      // метка топологии, в отрисовке инертна
  recursionDepth?: number; // фракталы: tree 5, shell/snowflake/tetra 4
}

export interface PresetDef {
  id: PresetId;
  label: string;           // 'Neuronal Calm' | 'Synaptic Storm' | 'Quantum Drift' | 'Core Overclock'
  accent: string;          // hex акцента пресета — используется в режиме 'auto'
  topology: TopologyId;
  topologyAlt?: TopologyId;// запасная топология (storm: 'bundle-broken', drift: 'helix')
  speed: number;           // множитель скорости вращения (подпись '1.00x')
  linkDensity: number;     // 0..1 (подпись '55%')
  pulseHz: number;         // частота импульсов (подпись '1.2 Hz')
  logMood: LogMood;
}

export interface ChannelDef { id: 'CH1' | 'CH2'; label: string; role: 'ch1' | 'ch2'; }

/** Карточка «Спецификация ядра»: заголовок + короткое описание мелким кеглем. */
export interface SpecCard { topology: TopologyId; title: string; description: string; }

/** Пул сообщений лога (12 штук): уровень связан с текстом. */
export interface LogMessageDef { level: LogLevel; source: 'CORE' | 'NX'; text: string; }

/** Строка лога: стабильный ключ (не индекс), время от старта сессии. */
export interface LogLine {
  key: string;      // уникальный стабильный ключ для React-списка
  t: number;        // мс от старта сессии
  source: string;   // 'CORE' | 'NX-01' … 'NX-08'
  level: LogLevel;
  code: string;     // hex-код вида '0x6D5961'
  value: number;    // значение, связанное с данными узлов/каналов
  unit: string;     // 'V' и др.
  text: string;     // текст из пула
}

/** Пакет данных: ровно то, что грузит loader. */
export interface DataBundle {
  nodes: NodeRecord[];          // ровно 8
  presets: PresetDef[];         // ровно 4
  accents: AccentDef[];         // ровно 7, первый 'auto'
  topologies: TopologyDef[];    // ровно 14
  channels: ChannelDef[];       // ровно 2
  specs: SpecCard[];            // карточки по топологиям
  logMessages: LogMessageDef[]; // пул 12
  particleCountDefault: number; // 150
}

/** Состояние приложения — единственный источник правды (store). */
export interface AppState {
  dataStatus: DataStatus;
  offline: boolean;          // lite: явное состояние «офлайн» (плашка в шапке, не перекрывает UI)
  theme: ThemeId;
  accentId: AccentId;        // 'auto' => акцент активного пресета; ручной перебивает до 'auto'
  presetId: PresetId;
  topologyId: TopologyId;    // текущая топология (ручной выбор может отличаться от пресетной)
  particleCount: number;     // 60..400, шаг 10, старт 150 — параметр данных, не константа
  speed: number;
  linkDensity: number;       // 0..1
  pulseHz: number;
  selection: string[];       // NodeId[] — МУЛЬТИвыбор, на старте [], пресет узлы не выбирает
  soundOn: boolean;          // старт false
}

/** Действия над состоянием. */
export interface AppActions {
  ready(bundle: DataBundle): void;
  setTheme(theme: ThemeId): void;
  setAccent(id: AccentId): void;
  applyPreset(id: PresetId): void;      // меняет акцент (в 'auto'), топологию, темп, плотность,
                                        //   частоту и тон лога СРАЗУ; узлы не выбирает
  setTopology(id: TopologyId): void;    // плавный морфинг ~850 мс + доворот камеры
  setParticleCount(n: number): void;    // 60..400 шаг 10; форма читается, приборы согласованы
  setSpeed(v: number): void;
  setLinkDensity(v: number): void;
  setPulseHz(v: number): void;          // гоняет осциллограф и пульс, НЕ приборы
  toggleNode(id: string): void;         // мультивыбор: клик выбирает, повторный снимает
  clearSelection(): void;
  toggleSound(): void;
}

/** Генератор топологии: чистая функция; точки идут СПЛОШНЫМИ БЛОКАМИ по узлам. */
export type TopologyGenerator = (particleCount: number, seed: number) => Vec3[];

/** Кадр эквалайзера: группы = узлы, полос на узел = 6, бин 0 — ближние к камере. */
export interface EqGroup { nodeId: string; levels: number[]; peaks: number[]; } // длиной 6
export interface EqFrame { groups: EqGroup[]; selected: string[]; }

/** Кадр локуса: эллипс 1σ облака частиц узла + энергия из данных узла. */
export interface LocusPoint {
  nodeId: string; cx: number; cy: number; rx: number; ry: number; // rx/ry в одном масштабе
  angle: number; energy: number; selected: boolean;
}
export interface LocusFrame { points: LocusPoint[]; totalEnergy: number; }
```

Инварианты, которые проверяются приёмкой (не забыть при реализации):

- кластеры узлов — **сплошные блоки индексов**: `k = floor(i * nodeCount / particleCount)`
  (формула `i % nodeCount` запрещена: центроиды совпадают, локус схлопывается);
- при любом `particleCount` из 60…400 форма читается, полос эквалайзера всегда `узлов × 6` (48),
  точек локуса всегда по числу узлов (8), число выбранных узлов не меняется;
- число частиц — параметр данных: старт `150`, диапазон `60…400`, шаг `10`.

---

## 5. Значения канона (кратко; канон — в `spec/settings.json` и `spec/MATH.md`)

- **Узлы (8):** NX-01 Cortex Alpha QCH-01 0.84 V / 0.41 · NX-02 Cortex Beta QCH-02 0.77 / 0.35 ·
  NX-03 Synapse Ring QCH-03 1.12 / 0.72 · NX-04 Axon Bridge QCH-04 0.65 / 0.28 ·
  NX-05 Dendrite Halo QCH-05 0.93 / 0.55 · NX-06 Myelin Lattice QCH-06 0.58 / 0.22 ·
  NX-07 Quantum Gate QCH-07 1.26 / 0.88 · NX-08 Coherence Pool QCH-08 0.71 / 0.33.
  Оттенки узлов (`hue`/`hex`) — из `settings.json`.
- **Пресеты (4):** `Neuronal Calm` — циан `#00f0ff`, sphere, 1.00x / 55% / 1.2 Hz, лог ровный;
  `Synaptic Storm` — магента `#ff0055`, bundle (alt bundle-broken), 2.40x / 85% / 3.2 Hz, WARN;
  `Quantum Drift` — синий `#0066ff`, vortex (alt helix), 1.80x / 70% / 2.2 Hz, INFO/DRIFT;
  `Core Overclock` — янтарь `#ff8a00`, torus (плоскость XZ), 3.00x / 100% / 4.5 Hz, PULSE.
- **Топологии (14):** `sphere`, `torus`, `disc`, `helix`, `bundle`, `bundle-broken`,
  `fractal-tree` (глубина 5), `fractal-shell`, `fractal-snowflake`, `fractal-tetra` (по 4),
  `shard-field`, `vortex`, `lattice-cube`, `nebula` — полный морфологический минимум в `MATH.md` §6.
- **Связи:** `maxPerNode 5`, `cutoff 0.42`, ширина 0.8 px, градиент прозрачности, мерцание;
  связь выбранного узла — альфа 0.15–0.42, пульс, пунктир 6/7, ширина 1.25 px, слабое свечение.
- **Лог:** уровни `BOOT/INFO/PULSE/WARN/DRIFT`, пул 12 сообщений, история 240 строк.
- **Порядок стадий работ** (PROMPT): каркас → данные → сцена → телеметрия → док → звук → связка
  (топологии + мультивыбор + пресеты). Принятое не ломаем на следующих стадиях.

---

## 6. Запреты (проверяется приёмкой)

- Никаких Three.js / MUI / AntD / аудиофайлов; только Canvas 2D и Web Audio.
- Никаких значений сцены, вшитых в разметку или компоненты: только `src/data/*.json` / `data.json`.
- Никаких `TODO` / `FIXME` / «not implemented» / пустых тел; заглушек в поведении нет.
- Никаких обводок-колец вокруг частиц (ни выбранных, ни покоя); выделение — оттенок узла,
  яркость, мягкое свечение.
- Страница не скроллится целиком; зоны не перекрываются; правая колонка — ровно 4 панели.
- Пути к ресурсам относительные (`base: './'`); `dist/` и `node_modules/` не коммитим.
- ТЗ (`spec/`) не правим; минимальные требования `MATH.md` выполняются целиком.

## 7. Готовность

Готовность проверяет `spec/ACCEPTANCE.md` (прокликивание в браузере, 1280×900) и каскад
`npm run verify` из корня прогона. Самоотчёт — `verdict.md` в корне прогона.
