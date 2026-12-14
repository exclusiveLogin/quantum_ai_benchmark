# ARMORY.md — Тонкий JIT-роутер оверлея Armory Specs

> Этот файл **изолирован** от базового контура `AGENTS.md` / `RUN.md`.
> Обычный чистый прогон QNC (`"skills": []`) этот файл не читает и хуками Armory не ограничивается.
> Если прогон запущен под оверлеем Armory Specs, в `meta.json` обязательно пишется `"skills": ["armory"]`.

## Точка входа, правило живой сессии и выход

- **Правило живой сессии (главный переключатель):** воркфлоу Armory действует **ТОЛЬКО пока существует активная сессия** (`.armory/sessions/<id>.json`, проверь через `node tools/armory.mjs status`). Если сессия закрыта (`<armory kind="exit" active="false">`) или отсутствует — **даже если правила Armory уже прочитаны в этом чате, НЕ следуй воркфлоу Armory** (`new/propose/slice/diffuse`), работай как обычный агент. Если сессию удалили вручную без `session end`, система выдаст `<armory kind="coherence_warn">` — обязательно предупреди пользователя о риске нарушения когеренции.
- Триггер входа (`используй армори` / `armory`) поднимает каркас `armory_spec/` (шаримый в Git) и `.armory/` (локальный runtime) в текущем корне проекта (`ARMORY_ROOT`).
- Триггер выхода (`выключи/отключи армори` / `выйди из армори` / `armory-exit`) вызывает `session end`, снимает сессию и отключает воркфлоу Armory для этого окна (задачи на диске сохраняются).
- **Единый CLI:** `node tools/armory.mjs <команда>` (мост в `.factory/journal.jsonl` срабатывает автоматически, если прогон ведётся в QNC).
- **Усыновление проекта (3 уровня), `Role Merge` и принудительный воркфлоу:**
  - **L1 (Канон + `Role Merge`):** вычитка HLD/ТЗ и ролей проекта → `armory_spec/canon/rules.json` + `armory_spec/roles.json` (`node tools/armory.mjs roles merge`). Недостающие ограничения проектных ролей вливаются во внутренние роли Armory (`coordinator`, `explorer`, `proposer`, `dev`, `diffuser`, `architect`), внешние роли приёмки/суда (`auditor`, `judge`) остаются нетронутыми. Пока сессия Armory активна, **действует только воркфлоу Armory** (инжектируется в `<armory kind="bootstrap|jit|tick">`); при выходе (`<armory kind="exit">`) управление возвращается штатному воркфлоу и ролям проекта.
  - **L2 (`Features + DoD` как Merkle-файлы + `JSONL`-рёбра + SHA-256 исходников):** каждая фича хранится отдельным Merkle-файлом `armory_spec/features/<F-ID>.json` (`node tools/armory.mjs feature add|link`), связи ведутся в append-only журнале `armory_spec/graph/edges.jsonl`, а после разметки с привязанных файлов снимаются SHA-256 хеши в `armory_spec/graph/sources.json` с маркером когеренции (`coherenceState: clean | drifted | stale`). При изменении размеченного исходника вне цикла `coherence` фиксирует дрейф до проверки и пересъёма (`--rehash-sources`).
  - **L3 (Телеметрия и мета):** журналы/отчёты/чаты усыновляются в `armory_spec/history/adopted-runs.jsonl` (`node tools/armory.mjs adopt --level all`) с соблюдением изоляции (`CANON-AUDIT-ISOLATION` в QNC).

## Карта артефактов и навигация по Триаде (что где лежит и как искать)

> **Не читай весь репозиторий и весь `triad.json` целиком.** Используй короткий CLI-поиск или точечное чтение по карте ниже.

| Путь | Что внутри и ключевые поля | Как искать / читать |
|---|---|---|
| `armory_spec/graph/triad.json` | **Лёгкий индекс Триады** (без дублей `nodes`/`edges`): `stats`, `rootHash`, `nodesHash`, `featuresHash`, `edgesHash`, `coherenceState`, `features{}`, `domains{}` | `Read` целиком (<2 КБ) или `node tools/armory.mjs query` |
| `armory_spec/graph/nodes.jsonl` | Контент всех узлов графа (`1 строка = 1 узел`: `id`, `slice`, `status`, `domain`, `title`, `scope`) | `rg "<текст\|ID>" armory_spec/graph/nodes.jsonl` |
| `armory_spec/graph/edges.jsonl` | Контент всех связей графа (`1 строка = 1 ребро`: `from`, `to`, `kind`, `source`) | `rg "<ID\|file>" armory_spec/graph/edges.jsonl` или `query` |
| `armory_spec/graph/domains/<domain>.json` | Узлы и рёбра одного домена (`nodes[]`, `edges[]`, `hash`) | `node tools/armory.mjs query --domain <name>` |
| `armory_spec/features/<F-ID>.json` | Merkle-фича: `canonRefs`, `dodIds`, `codeRefs[{file,fileHash}]`, `dependsOn`, `hash` | `node tools/armory.mjs feature show --id <F-ID>` |
| `armory_spec/graph/sources.json` | SHA-256 снимки всех размеченных файлов (`files{sha256,kind,refs}`, `coherenceState`, `driftedFiles`) | Проверка: `coherence`; обновление: `coherence --rehash-sources` |
| `armory_spec/canon/rules.json` | Верхние инварианты (`CANON-*`, `scope`, `docs`, `rootHash`) | `armory impact --file <path>` |
| `armory_spec/baseline/index.json` | Принятые критерии `DoD` (`id`, `featureId`, `scope`, `probeRef`) | `armory query --file <path>` |
| `armory_spec/roles.json` | `Role Merge`: `mergedRoles`, `externalRoles`, `workflowOwner`, `sourceDocs[{path,sha256}]` | `node tools/armory.mjs roles show` |
| `schema/armory.mjs` | **Zod-схемы всех файлов** (`FeatureFile`, `EdgeRecord`, `SourcesIndex`, `TriadGraph`, `RoleMergeFile`) | Читай перед генерацией своих тулзов (`armory-rsi`) |

**Быстрый поиск перед правкой или анализом:**
1. По файлу: `node tools/armory.mjs query --file <path>` → сразу выдаст фичу, `DoD`, `Canon`, домен, `fileHash` и рёбра.
2. По узлу / домену / тексту: `node tools/armory.mjs query --id <F-ID|CANON-*|DOD-*>` или `--domain <d>` или `--edge-kind depends_on --grep <text>`.
3. Потребовался кастомный анализатор графа/логов — подключи скилл `armory-rsi` и сгенерируй скрипт в `.armory/rsi/` (или `armory_spec/codemode/`), опираясь на схемы из `schema/armory.mjs`.
- Системные сигналы среды приходят в тегах `<armory kind="..." look="...">`:
  - **Тикер** в штатном ходе **молчит** и привлекает внимание только по реальному событию (`bootstrap`, `exit`, `coherence_warn`, рост `seq`, новый `canon.rootHash`, новые сообщения в `.armory/bus/`, `recovery` после компактизации, незакрытые хвосты на `stop`), указывая в `look` куда смотреть.
  - **Гейты (`policy`/`blocked`)** жёстко пресекают нарушения с объяснением причины и того, что нужно уточнить/разрулить.
- **Статусы сессий (`busy` | `stopped` | `blocked`):**
  - `busy` — идёт работа; `stopped` — штатная остановка (`session stop` или чистый `stop`); `blocked` — принудительный стоп-кран сверху (`session block` / `msg --block` / `canon_lock`).
  - Вход в `architect` и правка `armory_spec/canon/**` запрещены, пока есть чужие `busy`-сессии; при осознанном переключении `--lock-sessions` ставит их в `blocked`, а выход `--unlock-sessions` или `session unblock --canon-lock` возвращает в работу.
- **Профили строгости и проектный конфиг (`armory_spec/config.json`):**
  > Регламент ведения задачи **единый для всех моделей** (`new → propose → slice → ready → implement → diffuse → archive`). Профили не отменяют этапы (нарезку `slices`, `DoD` и вычитку перед `archive`), а определяют шлагбаумы на `Edit` и возможность пакетного прохождения этапов:
  - **Приоритет выбора профиля:**
    1. Если в `armory_spec/config.json` выставлено `"override": true` — активна жёсткая блокировка (`defaultProfile` и `defaultGates` из конфига нельзя перекрыть ни просьбой в чате, ни `--profile`, ни `session profile --to ...`, а правка `armory_spec/config.json` и `armory config set` из активной сессии запрещены). Предназначено для слабых моделей.
    2. Если `"override": false` (по умолчанию) — конфиг `armory_spec/config.json` **перебивает дефолты хуков**, но **явная просьба пользователя** (при старте по триггеру, командой «переключи режим на …» или через `session profile --to ...`) **перебивает конфиг**.
  - **`balanced` (дефолт — для умных моделей):** единый регламент, но без «тыканья» по мелким шлагбаумам — допускает параллельную пакетную постановку (`new ... --scope ... --dod ... --slice ... --impact --ready --go`), при смене роли или касании смежного файла вне `scope` выдаёт `warn`, а перед `archive` всё так же требует зелёные пробы, подтверждённые `DoD` и закрытые в `done` слайсы.
  - **`strict` (предохранитель от катастрофы для слабых/длинных задач):** тот же регламент, но с жёстким `deny` до `hot`, строгим `scope guard`, запретом `dev` править `probes/tests` и запретом `diffuser` править `src/` в обход `armory reject`.
  - **`relaxed` (быстрый эксперимент):** только защита `Canon`, `failures.json` (`pain`) и пробы Такта 1 перед `archive`.
  - Управление: `node tools/armory.mjs config show`, `node tools/armory.mjs config set --profile strict --override true` (до старта или из роли `architect` при `override=false`), переключение при `override=false`: `node tools/armory.mjs session profile --to <strict|balanced|relaxed>`.

## 3-уровневая сетка скиллов (JIT)

Подгружай скиллы строго по текущей фазе и роли (`.agents/skills/armory-*/SKILL.md`, зеркало `.cursor/skills/`):

| Уровень | Скилл | Когда подключать |
|---|---|---|
| **1. Роль** | `armory-coordinator` | Старт (`armory`), выбор задачи, нарезка, ворота, координация воркеров |
| **1. Роль** | `armory-explorer` | Разведка кода, поиск долгов/пустот (`discover`), привязка `Orphan -> Baseline` |
| **1. Роль** | `armory-dev` | Реализация в `scope` горячей задачи (`readiness: hot`), пробы, `pain`, фикс |
| **1. Роль** | `armory-architect` | Правка `armory_spec/canon/rules.json` (единственная роль с доступом к Canon) |
| **2. Воркфлоу** | `armory-discover` | Инвентаризация Триады, `debt`, `voids` и 3-уровневое усыновление (`adopt`, `roles merge`, `feature`) |
| **2. Воркфлоу** | `armory-task-create` | `new` → `propose` (`--scope`, `--dod`, `global` Canon) → `slice` → `ready` |
| **2. Воркфлоу** | `armory-canon-create` | Создание/редактирование `CANON-*` (локальный `scope` или `global`) |
| **2. Воркфлоу** | `armory-ground` | Приземление `Orphan`-узлов и пробелов в `Baseline` или задачу |
| **2. Воркфлоу** | `armory-diffuse` | Двухтактная `diffuse` (пробы baseline → Canon/reviewScope) → `archive` в `goals/` |
| **3. Утилита** | `armory-coherence` | Проверка связности артефактов, проб и реестра тулинга (`coherence`) |
| **3. Утилита** | `armory-pain` | Чтение только сбоев из `.armory/state/<task>/failures.json` (`pain`) |
| **3. Утилита** | `armory-rsi` | Регистрация/промоут кроссплатформенного тулинга (`tool register|promote|check`) |
| **3. Утилита** | `armory-tick` | Мониторинг пульса, шины `.armory/bus/` и якоря после компактизации |
| **3. Утилита** | `armory-exit` | Штатный выход из режима Armory в рамках одной сессии (`pause` + `session end`) |

## Эстафета ролей и цикл задачи

> Внутри Armory роль — это «шапка» (один контур переключения через `session role` + `handoff`). Не путать внутреннего приёмщика `diffuser` с внешним `bench-auditor` из `doc/roles.md`, который проверяет уже сданный прогон QNC целиком.

1. **`coordinator`** — разведка (`discover`), создание задачи (`new`), оценка `impact`, нарезка на слайсы с картой делегируемости субагентам (`slice`: `parallel`/`seq` + `dependsOn`) и **обязательная инженерная разлиновка для `dev` (`slice plan`) до старта реализации (`ready`/`doing`) — и для субагентов, и при работе в одном окне** (как защита от компакции), чтобы исполнитель не переизобретал архитектуру с нуля и имел явные контракты + точные якоря (`goal`, `anchors`, `contracts`, `pitfalls`, `steps` → `armory_spec/tasks/<id>/slices/<S1>.md`, видно на `board`). Запрещено уносить детальный план задач в сторонний `plan.md`, оставляя слайсы или `.factory/tasks/` в статусе `план: ПУСТО`. Затем проверка ворот `ready`.
2. **`proposer`** (или `coordinator` через `armory-task-create`) — фиксация контракта `DoD`, связка с `global` Canon и автопроб (`propose`).
3. **`dev`** — реализация `hot`-задачи строго внутри `scope` по готовому самодостаточному брифу (`slice brief --task <id> --slice <S1>`). Независимые слайсы (`субагент: ДА`, где есть и `parallel`, и готовый план лида) можно отдавать fresh субагентам; по завершении каждого слайса статус переводится в `review` (`slice status --status review`) и гоняются пробы (`run`, при падении — только `pain`).
4. **`diffuser` / `coordinator`** — приёмка по всем `DoD` в два такта (`diffuse`):
   - **Такт 1:** автопробы (`task` + `baseline`). `coverage=full` при `PASS` отмечаются `verified: true (probe)`.
   - **Такт 2:** обязательная вычитка по **всем** `DoD` (особенно `partial/manual`), `Canon` и слайсам. Если всё сошлось — подтверждение (`diffuse --confirm-review` или `--verify-dod`) переводит слайсы в `done` и открывает `archive`. Если найдено расхождение — `armory reject --task <id> --reason "..."` возвращает слайс `review -> doing` (в `failures.json` и в `.factory/` как `rework`) и отдаёт шапку обратно `dev`.

## Жёсткие инварианты

1. **Canon fail-closed + окно архитектора:** `armory_spec/canon/**` правит только `architect` и только при отсутствии чужих `busy`-сессий (либо осознанно поставив их в `blocked` через `--lock-sessions`).
2. **Один цикл — одна задача:** на паузе (`pause`) или при отмене (`drop`) сессия возвращается в `coordinator`.
3. **Пробы и сброс отчёта:** `task probes` (`coverage=full` / `probeRef`) проверяются на диске перед `hot`; любая правка кода сбрасывает отчёт (`stale: true`) — перед `diffuse` и `archive` нужен свежий зелёный прогон обоих слоёв (`task` + `baseline`). При падении читать `armory pain --task <id>`.
4. **Двухтактная диффузия и вычитка по всем DoD:** `diffuse` сначала гоняет все пробы `baseline/` (Такт 1), затем проверяет полный чеклист `DoD`, `Canon (global + touched)` и `reviewScope` (Такт 2). Закрытие в `done` и `archive` защищены барьерными гейтами: слайсов не может быть 0, все `DoD` при `ready` должны быть распределены по слайсам, перед `--confirm-review` слайсы должны дойти до `review` (`slice status --slice all --status review`), а в `archive` пускаются только задачи, где **каждый** слайс дошёл до `done` и каждый `DoD` подтверждён.
5. **Чистое сжатие:** `archive` переносит принятые `DoD` в `baseline/`, сжимает итог в `armory_spec/goals/<task>.md` и убирает сырую таску в `tasks/archive/`.
