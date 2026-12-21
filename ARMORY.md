# ARMORY.md — Тонкий JIT-роутер оверлея Armory Specs

> Этот файл **изолирован** от базового контура `AGENTS.md` / `RUN.md`.
> Обычный чистый прогон QNC (`"skills": []`) этот файл не читает и хуками Armory не ограничивается.
> Если прогон запущен под оверлеем Armory Specs, в `meta.json` обязательно пишется `"skills": ["armory"]`.
> Эволюция оверлея (инварианты, «немых блокировок нет», профили `strict / normal`, итерации 0–8) —
> [ADR 0011](doc/adr/0011-armory-evolyuciya-overleya.md) и [дорожная карта](doc/armory-roadmap.md). Пока
> итерация не реализована, действует поведение, описанное ниже.

## Точка входа, правило живой сессии и выход

- **Правило живой сессии (главный переключатель):** воркфлоу Armory действует **ТОЛЬКО пока существует активная сессия** (`.armory/sessions/<id>.json`, проверь через `node tools/armory.mjs status`). Если сессия закрыта (`<armory kind="exit" active="false">`) или отсутствует — **даже если правила Armory уже прочитаны в этом чате, НЕ следуй воркфлоу Armory** (`new/propose/slice/diffuse`), работай как обычный агент. Если сессию удалили вручную без `session end`, система выдаст `<armory kind="coherence_warn">` — обязательно предупреди пользователя о риске нарушения когеренции.
- Триггер входа (`используй армори` / `armory`) поднимает каркас `armory_spec/` (шаримый в Git) и `.armory/` (локальный runtime) в текущем корне проекта (`ARMORY_ROOT`).
- **Вложенный `armory scope`.** Каждая папка с `armory_spec/` или `.armory/` — самостоятельный скоуп, как ближайший `package.json` / `tsconfig.json`. Скоуп CLI и хука берётся по аффекту: файл операции или последний путь shell → обход вверх до ближайшего `armory_spec/`. `--dir` и cwd только если аффекта нет. `status` показывает живые сессии дочерних скоупов. Родитель автоматически исключает дочерние скоупы из оптики, графа документов, грязного дерева и git-дельты; явный `include` в `traversal.md` сильнее. Границы: `node tools/armory.mjs scope [--dir <path>]`. Новый вложенный скоуп: `node tools/armory.mjs init --nested` (из подпапки или с `--dir`). Как пользоваться скоупами, `config.json`, `docs.include`, доской и шиной — [`doc/armory-scopes.md`](doc/armory-scopes.md).
- **`init` — сериализатор, не классификатор.** Повтор не создаёт вторые копии. Разошедшийся хеш не останавливает команду: файл доки попадает драфтом в `armory_spec/drafts/features.jsonl`, файл кода — в `drafts/design.jsonl`. Что из этого фича, задача или сирота, решает модель. Уже закрытый драфт с тем же хешем пропускается; заново — `draft add --force`. **Prune:** открытая строка init, расхождения которой нет в свежей сверке, закрывается как `done` с причиной `prune: …`. Так бывает после rehash, когда файл выпал из `codeRefs`, удалено правило Canon или сменился конфиг. Строки модели init не трогает. Новые файлы вне `codeRefs` init не видит: сирот ищет модель.
- Триггер выхода (`выключи/отключи армори` / `выйди из армори` / `armory-exit`) вызывает `session end`, снимает сессию и отключает воркфлоу Armory для этого окна (задачи на диске сохраняются).
- **Единый CLI:** `node tools/armory.mjs <команда>` (мост в `.factory/journal.jsonl` срабатывает автоматически, если прогон ведётся в QNC).
- **Три понятия и три действия.** Обещание — фича с критериями. Проверка — проба, линтер или вычитка. Baseline — уже принятые обещания. Наружу: `armory init`, `armory task "<описание>"`, `armory accept`. `armory check` — рабочий прогон между ними. `accept` останавливается на первом гейте и с того же отпечатка продолжает. Атомарные команды остаются для тонкой работы.
- **Усыновление проекта (3 уровня), `Role Merge` и принудительный воркфлоу:**
  - **L1 (Канон + `Role Merge`):** вычитка HLD/ТЗ и ролей проекта → `armory_spec/canon/rules.json` + `armory_spec/roles.json` (`node tools/armory.mjs roles merge`). Недостающие ограничения проектных ролей вливаются во внутренние роли Armory (`coordinator`, `explorer`, `proposer`, `dev`, `diffuser`, `architect`), внешние роли приёмки/суда (`auditor`, `judge`) остаются нетронутыми. Пока сессия Armory активна, **действует только воркфлоу Armory** (инжектируется в `<armory kind="bootstrap|jit|tick">`); при выходе (`<armory kind="exit">`) управление возвращается штатному воркфлоу и ролям проекта.
  - **L2 (`Features + DoD`):** какая фича существует и какие файлы к ней относятся по доке и ADR, решает модель. Скрипт этого не выводит. После решения модели `feature add|link` пишет Merkle-файл `armory_spec/features/<F-ID>.json` и рёбра в `armory_spec/graph/edges.jsonl`, затем печать путей — по одной строке в `armory_spec/graph/sources.jsonl`. Короткий индекс `sources.json` хранит только корни (`sourcesRootHash`, `coherenceState`) и не дублирует список. Новый sha256 — diff между проверками по цепочке фичи (канон тоже фича): подсветка мутации, не приговор. `coherence` печатает `<armory kind="drift">` и сам печать не пишет. Срез выравнивает `coherence --align --task <id>`. Печать фичи вне задачи — `coherence --align --feature <F-ID>` после строки оператора `armory: принимаю печать <F-ID>` (ниже, HITL). Весь каталог без сверки цепочки — `coherence --rehash-sources` (в выводе помечен как риск).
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
| `armory_spec/graph/sources.jsonl` | Текущая печать, одна строка на путь (`path`, `sha256`, `kind`, `refs`). Правка переписывает строку, журнал событий не ведётся | `rg "<path>" armory_spec/graph/sources.jsonl` или `coherence --task <id> --phase warm\|implement\|diffuse` |
| `armory_spec/graph/sources.json` | Короткий индекс печати: `sourcesRootHash`, `featuresRootHash`, `edgesHash`, `roleMergeHash`, `coherenceState`. Списка файлов нет | Читать целиком. Пишет только `--align` (срез задачи или фича по решению оператора) или `--rehash-sources` (весь каталог, риск) |
| `armory_spec/canon/rules.json` | Верхние инварианты (`CANON-*`, `scope`, `docs`, `rootHash`) | `armory impact --file <path>` |
| `armory_spec/baseline/index.json` | Принятые критерии `DoD` (`id`, `featureId`, `scope`, `probeRef`) | `armory query --file <path>` |
| `armory_spec/roles.json` | `Role Merge`: `mergedRoles`, `externalRoles`, `workflowOwner`, `sourceDocs[{path,sha256}]` | `node tools/armory.mjs roles show` |
| `schema/armory.mjs` | **Zod-схемы всех файлов** (`FeatureFile`, `EdgeRecord`, `SourcesIndex`, `TriadGraph`, `RoleMergeFile`) | Читай перед генерацией своих тулзов (`armory-rsi`) |
| `armory_spec/overrides/` | Правила команды: `workflow.md`, `roles/<role>.md`, `traces/<skill>.md`, `traversal.md` (оптика); уровни ниже — `overrides/domains/<d>/`, `tasks/<id>/overrides/` | `node tools/armory.mjs trace show <skill>`, `trace list`, `trace check` |
| `armory_spec/history/prune.jsonl` | След prune: что убрано из карты и почему (`kind`, `target`, `reason`, `data`) | `rg "<ID\|file>" armory_spec/history/prune.jsonl` |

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
  - Заблокированная сессия сама блок не снимает (`unblock`, `block`, `resume --force` — отказ): снимает другая сессия или человек. `archive` и `drop` снимают задачу со всех сессий на ней. Откуда берётся id сессии и как живут несколько сессий — [`doc/armory-scopes.md`](doc/armory-scopes.md), раздел 8.
- **Профили строгости и проектный конфиг (`armory_spec/config.json`):**
  > Регламент ведения задачи **единый для всех моделей** (`new → propose → slice → ready → implement → diffuse → archive`). Профили не отменяют этапы (нарезку `slices`, `DoD` и вычитку перед `archive`), а определяют шлагбаумы на `Edit` и возможность пакетного прохождения этапов:
  - **Приоритет выбора профиля:**
    1. Если в `armory_spec/config.json` выставлено `"override": true` — активна жёсткая блокировка (`defaultProfile` и `defaultGates` из конфига нельзя перекрыть ни просьбой в чате, ни `--profile`, ни `session profile --to ...`, а правка `armory_spec/config.json` и `armory config set` из активной сессии запрещены). Предназначено для слабых моделей.
    2. Если `"override": false` (по умолчанию) — конфиг `armory_spec/config.json` **перебивает дефолты хуков**, но **явная просьба пользователя** (при старте по триггеру, командой «переключи режим на …» или через `session profile --to ...`) **перебивает конфиг**.
  - **Профилей два: `normal` и `strict`.** `balanced` и `relaxed` — старые имена, читаются как `normal`.
  - **`normal` (дефолт — для умных моделей):** единый регламент, но без «тыканья» по мелким шлагбаумам — допускает параллельную пакетную постановку (`new ... --scope ... --dod ... --slice ... --impact --ready --go`), при смене роли или касании смежного файла вне `scope` выдаёт `warn`, а перед `archive` всё так же требует зелёные пробы, подтверждённые `DoD` и закрытые в `done` слайсы.
  - **`strict` (предохранитель от катастрофы для слабых/длинных задач):** тот же регламент, но с жёстким `deny` до `hot`, строгим `scope guard`, запретом `dev` править `probes/tests` и запретом `diffuser` править `src/` в обход `armory reject`.
  - Управление: `node tools/armory.mjs config show`, `node tools/armory.mjs config set --profile strict --override true` (до старта или из роли `architect` при `override=false`), переключение при `override=false`: `node tools/armory.mjs session profile --to <strict|normal>`.
- **Решения человека (HITL):** копятся в `hitlDecisions` меты задачи и в журнале `.factory` (`armory.hitl`). Поле `source` говорит, кто записал: `agent` — флаги CLI (`investigate --answer`, `--hitl-approve` в `diffuse` и `ground --wild`), `operator` — хук промпта по тексту сообщения человека.
  - **Вопрос Армори — человек отвечает «да».** Где нужно решение оператора, движок сам заводит вопрос в сессии (`hitlAsks`, номер `#N`) с фактами и рисками. Агент показывает его дословно и заканчивает ход. Ответ человек пишет **обычным сообщением в чат**: кнопка формы проходит мимо хука, и решение не отличить от слов агента. Варианты: `1` — да, `2` — нет, `3` — подробности (дифф или коммиты; вопрос остаётся открытым). На несколько вопросов — блиц по порядку номеров: `1 1`, `3 1`. Работают и «да» / «нет» / «да N». Вопрос живёт одно сообщение: любой другой текст его снимает; неразобранный ответ («да» или одна цифра при нескольких вопросах) ничего не решает и вопросы не снимает. «Нет» пишется как `decision=decline`.
  - **`git push` в активной сессии** проходит только по решению оператора. Закрытый push сам заводит вопрос «разрешить push этих веток до конца сессии?» (коммиты поверх origin, чужие коммиты на origin). Явная строка `armory: разрешаю push <ветка>[, <ветка>…]` с начала строки тоже работает. Решение пишется в сессию (и в мету текущей задачи) и действует на названные ветки до `session end`. Голый `git push`, `--all`, `--mirror`, `--tags`, удаление, `--force`/`+refspec` не разрешаются и вопроса не открывают. Файл сессии агент не правит: его пишут только хуки и CLI.
  - **Сверка фичи вне задачи** (новая печать — хеши её файлов) — только по решению оператора. `coherence --align --feature <F-ID>` без решения сам заводит вопрос «файлы фичи изменились с последней сверки — отметить как сверенные?»: пути, ±строк от коммита прошлой сверки, задетый Canon, пробы фичи. На «да» хук пишет `seal_accept` с уликой — sha256 путей из вопроса; повтор той же команды выравнивает ровно эти хеши, путь, изменённый после ответа, отбивает всю команду. Явная строка: `armory: принимаю сверку <F-ID>[, <F-ID>…]`. Пропавшее звено сверкой не лечится — `feature unref` или `feature remove`.

## Правила команды, оптика, prune и визуализатор

- **Оверрайды трасс (merge по умолчанию).** Команда дописывает md-файлы, а каждый скилл на шаге 0 (`trace show <skill>`) получает итоговую трассу: встроенные шаги из маркеров `<!-- step: <id> [locked] -->` плюс вставки команды. Хук кладёт короткую выжимку в бриф строкой `overrides: …`, а после правки файлов один раз сигналит `overrides_updated`.
  - **Каскад:** проект (`armory_spec/overrides/`) → домен (`overrides/domains/<d>/`) → задача (`armory_spec/tasks/<id>/overrides/`). Внутри уровня порядок такой: `workflow.md` → `roles/<role>.md` → `traces/<skill>.md`.
  - **Формат:** текст без заголовка — общее правило. Блок `## after|before|replace|remove: <step>` встаёт рядом с шагом. `mode: replace` во frontmatter отбрасывает слои того же типа уровнем выше.
  - **Locked-шаги** (ворота FSM, пробы, review, архив, Canon) `replace`/`remove` не принимают: ошибку покажут `trace check` и `coherence`.
  - Из живой сессии `armory_spec/overrides/**` и `tasks/*/overrides/**` правит только `architect`.
- **Оптика траверса.** Карта строится только по файлам, прошедшим оптику.
  - **Встроенный дефолт:** скрытые сегменты пути, `node_modules`/`dist`/`build`/`coverage`/`vendor`, `.gitignore` (через `git ls-files`), сам движок Armory (`tools/armory*.mjs`, `schema/armory.mjs`, `armory_spec/**`, `ARMORY.md`).
  - **Команда задаёт оптику в `armory_spec/overrides/traversal.md`:** `exclude`/`include` (глобы, `include` сильнее всего) и текст — что в проекте домен и что генерируется.
  - **Дочерний скоуп** (вложенный `armory_spec/` или `.armory/`) родитель в оптику не берёт, пока путь не вернули через `include`.
  - **Где действует:** в Триаде, `sources.jsonl` и `discover`. `feature add --file` на файл вне оптики отбивается.
- **Детерминированный граф.** У рёбер `source: triad` нет `ts`, сортировка стабильная, `updatedAt` и шарды меняются только при смене хеша. Повторная пересборка даёт нулевой diff. `ts` хранят только ручные рёбра (`graph link`).
- **Prune в конце каждой пересборки.** Запускается в `init`, `coherence --rehash-sources`, `graph init`, `feature add|unref|remove`, `canon add`, `ground`, `archive`; вручную — `prune [--dry-run]`.
  - **Механический мусор уходит с записью в `armory_spec/history/prune.jsonl`:** `codeRefs` на файлы вне оптики, ручные рёбра с мёртвым концом, закрытые драфты (в `history/drafts.jsonl`), runtime-состояние закрытых задач.
  - **Смысловые хвосты встают драфтами `origin: prune`:** DoD без фичи, проба без DoD, Canon без файлов, фича без кода и доки.
  - **Ошибочно нарезанная фича:** `feature remove --id <F-ID>` снимает её вместе с DoD и ручными рёбрами. Лишний файл фичи снимает `feature unref --id <F-ID> --file <path>`: DoD и история фичи остаются.
- **Визуализатор:** `node tools/armory.mjs graph serve [--port 7420] [--open]`. Read-only сервер на `127.0.0.1` (cytoscape + fcose с CDN): фильтры по срезу и домену, поиск, карточка узла (рёбра, артефакт, драфты, prune), подсветка соседей на 1 шаг (Shift — на 2). Перерисовывается сам при смене `rootHash`.

## 3-уровневая сетка скиллов (JIT)

Подгружай скиллы строго по текущей фазе и роли (`.agents/skills/armory-*/SKILL.md`, зеркало `.cursor/skills/`):

| Уровень | Скилл | Когда подключать |
|---|---|---|
| **1. Роль** | `armory-coordinator` | Старт (`armory`), выбор задачи, нарезка, ворота, координация воркеров |
| **1. Роль** | `armory-explorer` | Разведка кода, поиск долгов/пустот (`discover`), привязка `Orphan -> Baseline` |
| **1. Роль** | `armory-dev` | Реализация в `scope` горячей задачи (`readiness: hot`), пробы, `pain`, фикс |
| **1. Роль** | `armory-architect` | Правка `armory_spec/canon/rules.json` (единственная роль с доступом к Canon) |
| **2. Воркфлоу** | `armory-init` | `init` → ландшафт глазами модели → драфты `design|features|tasks` → разбор → `coherence --rehash-sources` |
| **2. Воркфлоу** | `armory-discover` | Инвентаризация Триады, `debt`, `voids` и 3-уровневое усыновление (`adopt`, `roles merge`, `feature`) |
| **2. Воркфлоу** | `armory-task-create` | `new [--from-draft]` → задача в `cold`, оверлей задачи; пакетно сразу в `hot` |
| **2. Воркфлоу** | `armory-task-warm` | `warm` → `propose` → `impact` → `slice` → `slice plan` → `ready`; `reopen` архивной задачи |
| **2. Воркфлоу** | `armory-canon-create` | Создание/редактирование `CANON-*` (локальный `scope` или `global`) |
| **2. Воркфлоу** | `armory-ground` | Приземление `Orphan`-узлов и пробелов в `Baseline` или задачу |
| **2. Воркфлоу** | `armory-diffuse` | Двухтактная `diffuse` (пробы baseline → Canon/reviewScope) → `archive` в `goals/` |
| **3. Утилита** | `armory-coherence` | Проверка связности артефактов, проб и реестра тулинга (`coherence`) |
| **3. Утилита** | `armory-pain` | Чтение только сбоев из `.armory/state/<task>/failures.json` (`pain`) |
| **3. Утилита** | `armory-rsi` | Регистрация/промоут кроссплатформенного тулинга (`tool register|promote|check`) |
| **3. Утилита** | `armory-tick` | Мониторинг пульса, шины `.armory/bus/` и якоря после компактизации |
| **3. Утилита** | `armory-exit` | Штатный выход из режима Armory в рамках одной сессии (`pause` + `session end`) |

## Полный цикл производства (трассы скиллов + FSM задачи)

![Полный цикл производства](https://raw.githubusercontent.com/exclusiveLogin/armory_specs/main/docs/assets/production-cycle-traces.svg)

**Трасса = регламент скилла.** Каждое атомарное действие идёт по трассе своего скилла: порядок шагов и формат артефактов модель не придумывает. Решения (что фича, что задача, где якорь) принимает модель; CLI только сериализует и охраняет переходы.

```mermaid
flowchart LR
  init["armory-init: init + ландшафт"] --> drafts["drafts: design, features, tasks"]
  drafts -->|design| ground["armory-ground"]
  drafts -->|features| feat["feature add"]
  drafts -->|tasks| create["armory-task-create: new --from-draft"]
  create --> cold[cold]
  cold -->|"armory-task-warm: warm"| warm[warm]
  warm -->|"ready (гейт)"| hot[hot]
  hot -->|handoff| impl["armory-dev: implement"]
  impl -->|"слайсы review"| diff["armory-diffuse"]
  diff -->|reject| impl
  diff -->|archive| arch["archived: baseline + goals"]
  arch -->|reopen| cold
  impl -->|"pause / warm"| impl
```

| Шаг | Трасса | CLI | Артефакт |
|---|---|---|---|
| Каркас и сверка хешей | `armory-init` | `init [--force] [--nested]`, `scope`, `coherence` | `armory_spec/`, `drafts/*.jsonl` |
| Ландшафт | `armory-init` (+ `armory-rsi`) | `query`, `discover`, свой codemode в `.armory/tools/` | — (чтение) |
| Драфты по срезам | `armory-init` | `draft add --slice design|features|tasks`, `draft list|done` | `drafts/{design,features,tasks}.jsonl` |
| Разбор | `armory-ground`, `feature add`, `armory-task-create` | `ground`, `feature add|link`, `new --from-draft` | `features/*.json`, `edges.jsonl`, `tasks/<id>/` |
| Бэклог | `armory-task-create` | `new` | задача `propose/cold` |
| Прогрев | `armory-task-warm` | `warm`, `investigate`, `propose`, `impact`, `slice`, `slice plan`, `ready` | `dod.json`, `slices/*.md`, `probes/` |
| Реализация | `armory-dev` (+ `armory-pain`) | `slice status`, `run`, `pain` | код в `scope`, `failures.json` |
| Диффузия | `armory-diffuse` | `diffuse [--confirm-review]`, `reject` | `dod.json` verified |
| Архив | `armory-diffuse` | `archive` | `baseline/`, `goals/<id>.md`, `tasks/archive/<id>/` |
| Доработка | `armory-task-warm` | `reopen <id>` | `<id>.rN` (`parentTask`) |

**FSM задачи.** Все смены `phase`/`readiness` проходят через таблицу [`tools/armory-fsm.mjs`](tools/armory-fsm.mjs); нелегальный переход CLI отбивает с подсказкой скилла. Таблица: `node tools/armory.mjs task fsm`. Следующий ход по каждой задаче — строка `next:` в `board`, в `warm` и в тике хука.

**Оверлей задачи** — её рабочее пространство до `archive`: `armory_spec/tasks/<id>/` (`meta.json`, `dod.json`, `probes/`, `slices/<S>.md`, `decisions.md`, `handoffs.jsonl`) + runtime `.armory/state/<id>/failures.json`. Раскладка и кто что пишет — в `armory-task-create`.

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
6. **Armory не размечает сам себя:** файлы движка, скрытое и генерируемое вне карты; вернуть файл можно только явным `include` в `traversal.md`.
7. **Prune не теряет следов:** всё, что убрано из карты, лежит в `armory_spec/history/prune.jsonl` (или `history/drafts.jsonl`), смысловое — в драфтах.
