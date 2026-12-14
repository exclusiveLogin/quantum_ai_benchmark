---
title: "План внедрения Armory Specs (armory-overlay) в quantum_ai_benchmark"
status: "implemented"
branch: "canon/armory-overlay"
base: "origin/main (7432ef7)"
scope: "doc/, schema/, tools/, .agents/skills/, .cursor/, .claude/, sandboxes/"
---

# План внедрения и обкатки Armory Specs в `quantum_ai_benchmark`

Этот документ фиксирует подробную архитектуру и пошаговый план обкатки методологии **Armory Specs** на полигоне `quantum_ai_benchmark` (ветка `canon/armory-overlay`), с последующей упаковкой в отдельный переносимый инструмент (подобно OpenSpec) и синхронизацией документации/слайдов в `armory_specs`.

---

## 1. Ключевые принципы и разделение контуров

### 1.1. Первичность требований (BDD + TDD + оптика внимания)

- **Источник детерминизма — требование (`Feature -> DoD -> Probe`), а не код продукта.**
- Код для Armory — это **`scope` реализации фичи** (место в репозитории, где требование должно выполняться и куда бьют пробы-щупы).
- **`Baseline`** — это живой слой принятых `DoD` и их проб-щупов (не сам код и не замороженный слепок).
- **`Orphan`** — работающий код или неформализованное требование без `DoD` и проб. В зоне `Orphan` идёт классическая разработка вне детерминизма Armory, но любой кусок можно по запросу **«заземлить»** в `Baseline` (описать как `Feature -> DoD -> Probe`).
- **Механика боли (`probe_fail`) ≠ конфликт требований (`DoD vs DoD`):** упавшая проба (например, поехавший тайпинг, сломавший рантайм) — это сигнал щупа, а не паника «рухнул канон». Боль спокойно локализует: `FAIL -> Probe -> scope -> DoD -> Feature`.

### 1.2. Жёсткая изоляция базового QNC от Armory-оверлея (A/B чистота)

Два контура входа **не смешиваются**:

| Контур | Вход и скиллы | `meta.json.skills` | Поведение хуков и тикера |
|---|---|---|---|
| **QNC Baseline** (чистый бенчмарк) | `AGENTS.md` + `RUN.md` + `bench-dev` | `[]` | Полный pass-through (нулевое вмешательство, если нет активной Armory-сессии и триггера) |
| **Armory Overlay** (обкатка и A/B) | `ARMORY.md` + 3 уровня скиллов `armory-*` | `["armory"]` | Активный тикер, ролевой ACL, `failures.json`, `armory_spec/` + `.armory/` |

### 1.3. Переносимое ядро Armory vs QNC-адаптер

- **Переносимое ядро Armory** знает только про `armory_spec/`, `.armory/`, `src/` и контракт запуска пробы (`exit 0` при `PASS` или `!== 0` + сигнал боли при `FAIL`). Оно **не знает** про `audit/`, `runs/` и метрики стенда.
- **QNC-адаптер** (специфика этого репозитория) отвечает за запрет чтения `audit/`, изоляцию `runs/`, а также за мост трансляции событий в `.factory/journal.jsonl` для `tools/metrics.mjs` и `tools/verify.mjs`. В `armory_specs` и будущий пакет QNC-специфика не переносится.

---

## 2. Три уровня артефактов и файловая раскладка

### 2.1. Уровень 1 — Шаримый персистентный слой проекта `armory_spec/` (в Git)

Коммитится наравне с кодом и документацией (как в корне стенда, так и внутри прогона, использующего Armory):

```text
armory_spec/
├── config.json                 # defaultProfile, defaultGates, override, requireDevPlan, slamDefault
├── roles.json                  # Role Merge: слияние проектных ролей в роли Armory + externalRoles
├── canon/
│   └── rules.json              # Инварианты CANON-* со scope (<globs> | "global") и ссылками на docs
├── features/
│   └── <F-ID>.json             # Merkle-файлы фич (canonRefs, dodIds, codeRefs[].fileHash, hash)
├── graph/
│   ├── triad.json              # Лёгкий индекс Триады (без массивов nodes/edges): hashes, stats, features{}, domains{}
│   ├── nodes.jsonl             # Плоский JSONL-список всех узлов графа для rg/Grep
│   ├── edges.jsonl             # Плоский JSONL-список всех активных рёбер графа (source: triad|manual) для rg/Grep
│   ├── sources.json            # SHA-256 снимки размеченных исходников/доков/ролей + маркер coherenceState
│   └── domains/<domain>.json   # Доменные шарды (nodes[], edges[], hash)
├── baseline/
│   ├── index.json              # Живой реестр принятых Feature + DoD (coverage: full|partial|manual, reviewScope)
│   └── probes/                 # Автономные пробы принятых DoD
├── tasks/
│   ├── <taskId>/
│   │   ├── meta.json           # phase, readiness, paused, slice/board, scope, canonRefs, blastRadius, hitl
│   │   ├── dod.json            # Feature -> DoD критерии этой задачи
│   │   ├── handoffs.jsonl      # Процессная межролевая коммуникация (matrix style)
│   │   ├── decisions.md        # Живые договорённости на время работы задачи
│   │   └── probes/             # Пробы нового слоя (дельта до слияния в baseline/)
│   └── archive/                # Архив завершённых карточек задач
├── goals/
│   └── <taskId>.md             # Сжатый HLD-итог после promote (вместо таскания сырого чата дальше)
├── history/                    # Вытесненные/затенённые пробы + adopted-runs.jsonl (телеметрия L3)
└── codemode/                   # Шаримый RSI-тулинг для шаримых артефактов (с кроссплатформенной дописью рядом)
```

### 2.2. Уровень 2 — Индивидуальный runtime / движок `.armory/` (в `.gitignore`)

```text
.armory/
├── sessions/
│   └── <sessionId>.json        # Сессия окна/воркера (role, taskId, phase, strict, gates, activeSkill, tickCount)
├── state/
│   └── <taskId>/
│       ├── failures.json       # Система боли: только FAIL + обратная трассировка к scope и DoD
│       └── active-set.json     # Срез активных и затенённых проверок
├── bus/
│   └── <workerId>.jsonl        # Оперативные события параллельных агентов (считывается тикером без WS-демона)
├── rsi/                        # Локальный RSI-тулинг под локальные/индивидуальные артефакты (не шарится по умолчанию)
└── tick/
    └── events.jsonl            # Машинописный след действий модели (пульс, контроль компактизации и журнала)
```

### 2.3. Уровень 3 — Журнал метрик стенда `.factory/` (QNC-мост)

`tools/factory-log.mjs` остаётся единственным писателем `.factory/journal.jsonl` для `tools/metrics.mjs` и `tools/verify.mjs`. Команды `tools/armory.mjs` дублируют ключевые переходы ролей и фаз в `.factory/journal.jsonl` (события `armory.phase`, `armory.pain`, `armory.diffuse`, `armory.canon_block`, `armory.compact`, `armory.comms`), не ломая старые прогоны и расчёт `rework`.

### 2.4. Резолв корней (`engineRoot` vs `armoryRoot`)

- `engineRoot`: определяется относительно `import.meta.url` скрипта (`tools/armory*.mjs`) — позволяет вызывать один движок из любого `cwd`.
- `armoryRoot`: ищется вверх от `cwd` (или передаётся флагом `--dir`) по ближайшему каталогу с `armory_spec/` или `.armory/` — критично для изолированных прогонов (включая OpenCode со своим `git init` внутри `runs/...`).

---

## 3. Контракты данных и Zod-схемы (`schema/armory.mjs`)

- **`CanonRule`:**
  - `id` (`CANON-*`), `title`, `statement`, `protected: true`, `docs: string[]`;
  - `scope`: массив glob-паттернов/путей модулей или `["global"]` для неизмеримых общесистемных инвариантов (подгружаются в модель при `propose` и перед сдачей фичи);
  - `probeRef` (опционально — технический `DoD` с пробой).
- **`DoDCriterion`:**
  - `id` (`DOD-*`), `featureId`, `statement`;
  - `coverage`: `"full" | "partial" | "manual"` (проба может покрывать принцип лишь частично);
  - `reviewScope`: список путей/символов «куда смотреть» при ручном/аудиторском согласовании;
  - `scope`: пути кода, реализующие требование.
- **`TaskMeta`:**
  - `id`, `title`, `phase`: `"propose" | "implement" | "diffuse" | "baseline" | "archived"`;
  - `readiness`: `"cold" | "warm" | "hot"`, `paused: boolean`, `dropped: boolean`;
  - `slices`: подзадачи (`id`, `title`, `scope`, `dodIds`, `parallelizable`, `dependsOn`, `status`) — из этого строится проекция `board`;
  - `featureRefs`, `dodIds`, `scope`, `canonRefs`, `blastRadius`, `hitlDecisions`, `shadowedReport`.
- **`ArmorySession`:**
  - `sessionId` (по `ARMORY_SESSION_ID` / `ORCA_TERMINAL_HANDLE` / `HERDR_PANE_ID` / `--session` / `"default"`, чтобы параллельные воркеры не перезатирали друг друга);
  - `harness`: `"cursor" | "opencode" | "claude" | "cli"`;
  - `role`: `"coordinator" | "explorer" | "proposer" | "dev" | "diffuser" | "architect" | "auditor"`;
  - `taskId`, `phase`, `strict: boolean`, `gates: "confirm" | "auto"`, `activeSkill`, `tickCount`, `editsSinceLastRun`, `lastCheckAt`, `lastJournalAt`.
- **`TriadGraph` (`armory_spec/graph/triad.json` + `nodes.jsonl` + `edges.jsonl`):**
  - `triad.json` хранит только лёгкий индекс (`rootHash`, `nodesHash`, `featuresHash`, `edgesHash`, `sourcesRootHash`, `coherenceState`, `stats{}`, `features{}`, `domains{}`), а контент узлов и рёбер вынесен в `nodes.jsonl` и `edges.jsonl` (для `rg`/`armory query`);
  - три ациклических среза (`features_dod`, `tasks`, `code_scope`) + перекрёстные двусторонние рёбра с `Canon`;
  - явный статус узлов: `baseline` | `orphan` | `debt` (`specs > code`) | `void` (`specs < code`).
- **`FailuresReport` (`failures.json`):**
  - `taskId`, `checkedAt`, `passed`, `failed`;
  - `failures[]`: `{ testId, probe, signalKind: "probe_fail" | "conflict", scope, dodId, featureId, reviewScope, expected, actual }`.
- **Контракт пробы-щупа:** автономный `.mjs`-скрипт или команда раннера проекта, принимающая `--root <armoryRoot>`; выход `0` = `PASS`, выход `!== 0` (+ компактный JSON/строка ошибки) = `FAIL` (`probe_fail`).

---

## 4. Сквозной цикл и CLI-фасад (`tools/armory.mjs`)

Поддерживаются простые команды в стиле OpenSpec и детальные подкоманды:

1. **`armory init [--dir <path>]`** — разворачивает каркас `armory_spec/` (shared) и `.armory/` (runtime).
2. **`armory discover [--scope <module>]`** (роль `explorer`) — обход проекта целиком или помодульно (одним агентом или сабагентами):
   - строит и связывает узлы `TriadGraph`;
   - выявляет **`debt`** (`specs > code`) и **`voids`** (`specs < code` -> кандидаты в `Orphan`);
   - оформляет очевидное в `armory_spec/baseline/` (`Feature -> DoD`) и предлагает кандидатов в `armory_spec/canon/`.
3. **`armory ground --scope <paths> --feature <name>`** — «заземление» выбранного куска `Orphan` (где шла классическая разработка) в `Feature -> DoD -> Probe` и перевод в `Baseline`.
4. **`armory new <task>` / `armory propose <task>`** (роли `coordinator` / `proposer`):
   - `cold -> warm -> hot`: формулирует `Feature -> DoD`, привязывает `scope`, прогоняет `impact` (обратный обход `file -> scope -> Feature/DoD -> Canon` + загрузка `Canon` с `scope: "global"` и `reviewScope`).
   - В любой момент можно отложить или отменить: **`armory pause <task>`** / **`armory drop <task>`** (обновляет `meta.json` и сбрасывает runtime-сессию: роль и режим).
5. **`armory run <task>`** — старт реализации из `hot`:
   - **Шаг 1 (`slice -> board`):** модель нарезает таску на параллельные/последовательные блоки подзадач с сохранением смысла `DoD` (проекция `armory board`);
   - **Шаг 2 (нарезка проб):** по `DoD` создаются пробы дельты в `armory_spec/tasks/<id>/probes/`;
   - **Шаг 3 (переключение в `armory-dev`):** `DoD` и пробы дельты блокируются ACL; модель идёт по классическому TDD от боли (`armory pain` / `failures.json`), правя только код в `scope`.
6. **`armory diffuse <task>`** — обязательный двухтактный шаг перед слиянием:
   - **Такт 1 (быстрый сигнал проб):** прогон старых проб `baseline/` поверх нового кода. Падение пробы ведёт модель по цепочке `FAIL -> Probe -> scope -> DoD -> Feature` (отличая технический сбой `probe_fail` от конфликта `DoD vs DoD` / `Canon`).
   - **Такт 2 (целевая перепроверка при зелёных пробах):** подтягиваются только не покрываемые пробами участки — все `Canon` с `scope: "global"`, задетые локальные `Canon` и `reviewScope` частично покрытых `DoD` (`partial`/`manual`).
   - **Разрешение пересечений:** авто-адаптация реализации или расщепление/сдвиг пробы; **техническое ослепление нижнего теста ровно на верхний** допустимо только если это не бьёт ни по новому `DoD`, ни по `baseline DoD`, и с обязательным явным отчётом пользователю (`shadowedReport`); реальный конфликт `DoD vs DoD` или касание `Canon` уходит в `HITL`.
7. **`armory archive <task>` (`promote`)** — перенос принятых `DoD` и проб в `armory_spec/baseline/`, вытесненных — в `armory_spec/history/`, сжатие договорённостей таски в `HLD` в `armory_spec/goals/<task>.md`, архивация карточки таски.
8. **`armory graph export --obsidian | --mermaid`** — односторонний экспорт файлового графа в Markdown с `[[wikilinks]]` или Mermaid для визуального просмотра (без превращения Obsidian/Neo4j в источник правды).

---

## 5. Ролевые пермишены, тикер-мониторинг и сигналы `<armory>`

### 5.1. Матрица прав (`tools/armory-policy.mjs`)

| Роль | Что может писать | Что строго запрещено |
|---|---|---|
| `coordinator` | `armory_spec/tasks/<id>/meta.json` (slice/board), `handoffs.jsonl`, `.armory/sessions/*` | боевой код `src/`, `armory_spec/canon/*`, `audit/` |
| `explorer` | `armory_spec/graph/*`, `armory_spec/baseline/*` (discovery), предложения в `canon` | боевой код `src/`, перезапись `Canon`, `audit/` |
| `proposer` | `armory_spec/tasks/<id>/{meta.json,dod.json,decisions.md,probes/*}`, `armory_spec/graph/*` | `src/`/`front/`/`back/`, `baseline/*`, `canon/*`, `audit/` |
| `dev` (`armory-dev`) | код в пределах `task.scope` (`src/`/`front/`/`back/`) и локальный `.armory/rsi/` | `tasks/<id>/{meta.json,dod.json,probes/*}` (`assert`), `baseline/*`, `canon/*`, `audit/` |
| `diffuser` | сведение `tasks/<id>/*`, `baseline/*`, `history/*`, `goals/*`, фиксация `HITL` | `canon/*`, `audit/` |
| `architect` | **единственный**, кому разрешена нисходящая мутация `armory_spec/canon/*` | `audit/` (в контуре прогона) |

### 5.2. Жёсткий `fail-closed` на `Canon` и тикер-мониторинг (`tools/armory-hook.mjs`)

- **`fail-closed` для `Canon`:** при любой попытке правки файлов `Canon` (`armory_spec/canon/*`, а в QNC-стенде и защищённых правил `Canon`) проверяется роль в сессии. **Если `role !== "architect"`, тулинг обрушивает операцию** (`exit !== 0` / deny payload + `<armory kind="block" severity="fatal">`).
- **Задача тикера — держать руку на пульсе, а не наказывать по мелочи:**
  - ведёт машинописный след в `.armory/tick/events.jsonl`, считает такты между проверками;
  - отслеживает **компактизацию контекста (`pre-compact` / `session.compacted`)** и `stop`: сверяет, держит ли модель регламент, и мягко возвращает якорь контекста (роль, таску, вектор боли `failures.json`, непрочитанные сообщения из `.armory/bus/` и недостающие записи в журнал).
- **Сигнальный XML-формат для RL-моделей:**
  все инъекции хуков и CLI выводятся в строгих тегах, чтобы модель отличала сигнал среды от диалога:
  `<armory kind="bootstrap|tick|pain|compact|block|global|comms" role="..." task="..." phase="...">...</armory>`.

### 5.3. Автоматика по простому промпту (`prompt-submit` + `confirm-gates`)

- **Простой вход:** если пользователь пишет в запросе *«используй армори»* / *«через armory»*, `prompt-submit` хук поднимает `.armory/sessions/<sessionId>.json` с ролью `coordinator` и впрыскивает `<armory kind="bootstrap">` (читай `ARMORY.md` и скилл `armory-coordinator`).
- **Автопереключение ролей с подтверждением:**
  - при попытке править `src/` до готовности `hot` (`DoD` + пробы) -> блок и возврат в `propose`;
  - когда `hot` готов -> в режиме `gates: "confirm"` (интерактив) запрашивается короткое подтверждение перехода в `armory-dev`; в режиме `gates: "auto"` (CLI/субагент) переход происходит автоматически;
  - на `stop` при непустом `failures.json` завершение блокируется с выдачей `<armory kind="pain">`; при зелёных пробах модель направляется в `diffuser` (`diffuse -> archive`).

### 5.4. Адаптеры для трёх харнесов

Перед записью конфигов каждого харнеса сверяется актуальная схема hook-событий:
- **Cursor:** `.cursor/hooks.json` (`beforeSubmitPrompt`, `preToolUse`/`beforeShellExecution`, `afterFileEdit`, `stop`) + `sandboxes/cursor/`.
- **Claude Code:** `.claude/settings.json` (`UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `PreCompact`, `Stop`) + `sandboxes/claude/`.
- **OpenCode:** плагин-адаптер в `sandboxes/opencode/` (`chat.message`, `tool.execute.before`, `tool.execute.after`, `session.compacted`, `session.idle`).

---

## 6. Три уровня JIT-скиллов и тонкий роутер `ARMORY.md`

`ARMORY.md` (~40 строк) содержит только старт сессии, протокол чтения `<armory>`-сигналов и таблицу JIT-вызова. Детальные регламенты грузятся **только в нужный момент** из `.agents/skills/` (и зеркала `.cursor/skills/`):

1. **Уровень 1 — Роли (смена ролей и границ):**
   - `armory-coordinator` (в `description` триггер только на явный запрос `armory`/`армори`, чтобы чистый QNC не срабатывал) — роутинг, вычитка, `slice -> board`, переключение ролей с подтверждением;
   - `armory-explorer` — discovery (`debt` / `voids` / `Baseline` / кандидаты в `Canon`);
   - `armory-dev` — имплементация конкретной задачи по TDD от `failures.json` в пределах `scope`;
   - `armory-architect` — нисходящая работа с `Canon` (`CANON-*` + `scope`).
2. **Уровень 2 — Скиллы ведения воркфлоу (регламент JIT):**
   - `armory-discover`, `armory-task-create`, `armory-canon-create`, `armory-ground`, `armory-diffuse`.
3. **Уровень 3 — Пласт утилит, валидаторов и тикеров:**
   - `armory-coherence`, `armory-pain`, `armory-rsi`, тикер `armory-tick`.

---

## 7. Четырёхслойная коммуникация агентов (уроки `Hermes + Pi fleet`)

1. **Единый append-only `journal.jsonl`** (в QNC через `tools/factory-log.mjs`) — расширен типами событий Armory.
2. **Процессные межролевые передачи (`handoffs.jsonl`, matrix style)** — CLI `armory handoff --done ... --need ... --to <role>` вместо ручной правки `.md` (исключает поломку разметки слабыми моделями).
3. **Оперативные события при параллельной работе (`.armory/bus/<workerId>.jsonl` + нативная почта Orca/Herdr)** — **без самописного WS-демона и фоновых поллеров** (которые рвут пробуждение координатора и держат дескрипторы на Windows). Тикер на каждом такте считывает непрочитанные сообщения из `.armory/bus/` и инжектит их в `<armory kind="comms">`.
4. **Сжатие договорённостей в `goals/` (`HLD`)** — сырые обсуждения живут рядом с задачей только до сдачи; при `archive`/`promote` выжимаются в `armory_spec/goals/<id>.md` (и `.factory/goals/` в QNC) и перестают грузиться в контекст следующих задач.
5. **Единый `board`** — автоматическая проекция (`armory board`) из `tasks/*/meta.json`, без ручного редактирования.

---

## 8. `Codemode` и `RSI` (самоуправляемый тулинг без хрупких схем)

- **Зеркальная видимость с артефактом:** инструмент к локальному артефакту (`.armory/`) живёт в `.armory/rsi/` (не шарится по умолчанию; промоут только вручную или по запросу); инструмент к шаримому артефакту (`armory_spec/`) живёт в `armory_spec/codemode/` и шарится с проектом.
- **Кроссплатформенная допись рядом:** если расшаренный скрипт не подошёл на другой ОС/среде, вторая модель не перезаписывает его, а кладёт адаптацию рядом (`<name>.<platform>.mjs`) под единый контракт входа/выхода.
- **Когеренция вместо хрупкой меты:** `spec-coherence` / `armory coherence` проверяет живую привязку `тулинг <-> артефакт` и правило зеркальной видимости.

---

## 9. Дорожная карта по этапам (статус выполнения)

1. **[x] Этап 0:** изолированный worktree `../quantum_ai_benchmark-wt-armory-overlay` и ветка `canon/armory-overlay` от `origin/main` + `doc/armory-implementation-plan.md` (коммит `5423cd7`).
2. **[x] Этап 1:** `.gitignore`, `schema/armory.mjs`, каркас `armory_spec/` + `.armory/`, `tools/armory-core.mjs`, `tools/armory.mjs`, QNC-мост в `tools/factory-log.mjs`.
3. **[x] Этап 2:** реестр `Canon` (`scope` + `global`), `TriadGraph`, `discover`, `ground`, `impact`, `graph export`, когеренция (`tools/armory-graph.mjs` + секция 17 в `audit/checks/spec-coherence.mjs`).
4. **[x] Этап 2.5:** `codemode` / `RSI` (`tool register|promote|check`) и кроссплатформенная защита в `tools/armory-graph.mjs`.
5. **[x] Этап 3:** слои `baseline/tasks/history`, система боли `failures.json` (в т.ч. `verify.mjs --failures`), двухтактная `diffuse` и `archive` с сжатием в `goals/` (`tools/armory-diffuse.mjs`).
6. **[x] Этап 4:** `tools/armory-policy.mjs`, тик-движок `tools/armory-hook.mjs` (`<armory>`-теги, `fail-closed` на `Canon`, `prompt-submit`, `confirm-gates`, компактизация) и адаптеры (`.cursor/hooks.json`, `.claude/settings.json`, `sandboxes/opencode/armory-plugin.mjs`, `sandboxes/{cursor,claude,opencode}/README.md`).
7. **[x] Этап 5:** изолированный `ARMORY.md`, 3 уровня скиллов (13 скиллов в `.agents/skills/armory-*` и `.cursor/skills/armory-*`), обновление `doc/run-meta.md` (`"skills": ["armory"]` vs `[]`).
8. **[x] Этап 6:** сквозной `strict`-пилот `tools/armory-selftest.mjs`, интеграция в `tools/selftest.mjs`, проверка `npm run verify:fast` и `node tools/selftest.mjs` (`SELFTEST — PASS: 5 проверок`).
9. **[x] Этап 7:** отдельное обновление документации (`README.md`, `docs/{ARCHITECTURE,WORKFLOW,SKILLS,CONTEXT-AND-TOKENS}.md`) и 3 новых SVG-слайда в `../armory_specs/docs/assets/`.
10. **[x] Этап 8 (3-уровневое усыновление, Role Merge и маркеры когеренции):**
    - `Role Merge` (`armory_spec/roles.json`, `armory roles merge`) — вливание недостающих ограничений проектных ролей во внутренние роли Armory с принудительным переключателем воркфлоу на Armory в `<armory kind="bootstrap|jit|tick">` до `exit` и сохранением внешних ролей (`auditor`, `judge`);
    - **Merkle-фичи и JSONL-рёбра:** `armory_spec/features/<F-ID>.json` (`armory feature add|show|list`) + append-only журнал связей `armory_spec/graph/edges.jsonl` (`armory feature link`);
    - **Маркеры когеренции и хеши исходников:** `armory_spec/graph/sources.json` (SHA-256 всех размеченных файлов/доков/ролей, `coherenceState: clean|drifted|stale`, автопроверка в `coherence` и пересъём `--rehash-sources`);
    - **3-уровневое усыновление (`armory adopt --level 1|2|3|all`):** L1 (Canon + Role Merge), L2 (Features + DoD + Edges + SourcesHash), L3 (Telemetry -> `armory_spec/history/adopted-runs.jsonl` с соблюдением `CANON-AUDIT-ISOLATION`). QNC усыновлён в 5 Merkle-фич (`F-QNC-*`), `voids_orphan_files=0`, `sources=clean`.
