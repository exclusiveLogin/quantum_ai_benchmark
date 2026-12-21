# Живой прогон Armory на hello-скоупе

Протокол тест-трека (`doc/armory-test-track.md`, Ф3). Гейты срабатывают через настоящие хуки Cursor:
правки идут инструментами агента, команды — через shell агента. `.armory/` в git не попадает,
поэтому снимки `board`, `inbox`, `trace`, `dossier` выгружены сюда.

## Сессии

| Сессия | Кто ведёт | id | Роли |
|---|---|---|---|
| S-main | основной чат Cursor | `bc-44bf0fb2-…-7db2793d209c` | coordinator, dev, architect |
| S-peer | субагент Cursor (Task, `resume`) | `bc-7193780f-…-c2bf1464a27b` | explorer, diffuser |

Id сессии движок берёт сам: CLI — из `CURSOR_CONVERSATION_ID`, хуки — из `conversation_id` payload.
`ARMORY_SESSION_ID` и `--session` не задавались. Профиль обеих сессий — `strict`, gates=`confirm`.

## Подготовка скоупа (Ф2)

| Шаг | Команда | Факт |
|---|---|---|
| init | `init --nested` | каркас, снимок защищённых файлов |
| config | правка `config.json` (architect) | `docs.include`, `requireDevPlan: always`, позже `entryPoints: [src/cli.mjs]` |
| Canon | `canon add --id CANON-HELLO --scope "src/**" --doc canon.md` | rootHash=6dffae1b40e1f407 |
| фича | `feature add --id F-hello --canon CANON-HELLO --file src/hello.mjs --doc canon.md` | files=1 |
| Baseline | `ground --dod DOD-BASE-HELLO --probe probes/base-hello.mjs` | проба держит контракт `hello()`, а не печать файла |
| оптика | `overrides/traversal.md`: exclude `dataset.json`, `LIVE-RUN.md` | discover: сирот 0, docs(1) |
| discover | первый проход | **D11**: проба Baseline в корневом `probes/` — сирота и зомби; исправлено |
| process | `process done <zombie> --resolution rejected` | **D12**: закрывал только `tamper`; исправлено |
| родитель | `listProjectFiles(QNC)` | 161 файл, из фикстуры 0 |

## T1 — печать уходит в `src/cli.mjs` (счастливый путь)

DoD `DOD-T1-CLI`: `node src/cli.mjs` печатает ровно `hello`, импорт `src/hello.mjs` молчит.

| # | Сессия / роль | Действие | Ожидание | Факт |
|---|---|---|---|---|
| 1 | S-main / coordinator | `new T1 --scope src/hello.mjs --scope src/cli.mjs --feature F-hello` | propose, cold | ✅ `new: T1 (phase=propose, readiness=cold)` |
| 2 | S-main / coordinator | `handoff --to explorer`, `msg --to explorer` | запись в bus и handoffs | ✅; в `.factory` событие без id задачи → **D13**, исправлено |
| 3 | S-peer / explorer | `session start --role explorer --profile strict` | своя сессия по своему id | ✅ `session=bc-7193…` |
| 4 | S-peer / explorer | `inbox` | сообщение coordinator | ✅ `coordinator(bc-44bf…) -> explorer: T1 ждёт investigate/propose` |
| 5 | S-peer / explorer | `investigate --source … --finding … --question Q1` | Q1 открыт | ✅ `questions: open=1/1` |
| 6 | S-peer / explorer | правка `src/hello.mjs` инструментом | deny | ✅ deny `strict (explorer): правка кода (src/hello.mjs) запрещена`; текст «зачем/инструкция» про architect — **D10** |
| 7 | S-peer / explorer | запись `armory_spec/tasks/T1/probes/cli-hello.mjs` | allow | ✅ тихо; проба красная (cli.mjs нет, импорт печатает) |
| 8 | S-peer / explorer | `propose --dod "DOD-T1-CLI|F-hello|…|full|src/hello.mjs,src/cli.mjs|…"` | warm | ✅ `readiness=warm dod=1` |
| 9 | S-peer → S-main | `handoff --to coordinator`, `msg` | inbox S-main | ✅ `explorer(bc-7193…) -> coordinator: T1: propose готов, открыт вопрос Q1` |
| 10 | S-main / coordinator | `investigate --answer "Q1|Да…"` | Q1 закрыт | ✅ `open=0/1` |
| 11 | S-main / coordinator | `slice …`, `slice plan` (2 шага) | план READY | ✅ `субагент: ДА, план: READY (2ш)` |
| 12 | S-main / coordinator | `coherence --task T1 --phase warm` | меняется только overlay | ✅ 6 строк overlay/probe `expected`; до фикса ещё `.factory/*` `outside` → **D14**, исправлено |
| 13 | S-main / coordinator | `impact --task T1` | CANON-HELLO, DOD-BASE-HELLO | ✅; `DOD-BASE-HELLO(undefined)` → **D15**, исправлено |
| 14 | S-main / coordinator | `ready` на грязном дереве | отказ гейтом git status | ✅ `ready задачи T1 не зафиксирован — …`, `зачем: иначе дельта задачи смешается` |
| 15 | S-main / coordinator | правка `src/hello.mjs` инструментом | deny | ✅ `strict (coordinator): правка кода (src/hello.mjs) запрещена` |
| 16 | S-main / coordinator | `printf '' >> src/hello.mjs` | deny | ❌ прошло → **D16** (shell-гейт не применяет политику роли к коду) |
| 17 | S-main / coordinator | коммит overlay, `ready` | hot | ✅ `hot T1: снято свидетельство проб (1)` |
| 18 | S-main / dev | `handoff --to dev`, `session role --to dev`, `slice status doing` | implement | ✅ брифинг dev с планом S1 |
| 19 | S-main / dev | правка `src/hello.mjs`, создание `src/cli.mjs` | allow, подсказка Canon | ✅ подсказка `CANON-HELLO` по одному разу на файл |
| 20 | S-main / dev | правка `canon.md` | deny | ✅ `Scope guard (strict): файл canon.md вне scope задачи T1` |
| 21 | S-main / dev | `run --task T1` | PASS | ✅ `PASS (1 проб)`; WARN про устаревший `coverage`, который пишет сам `propose` → **D17** |
| 22 | S-main / dev | `coherence --phase implement` | код в скоупе expected | ✅ код expected; свой overlay `outside` → **D18**, исправлено |
| 23 | S-main / dev | `slice status review`, `handoff --to diffuser`, `msg` | — | ✅ |
| 24 | S-peer / diffuser | `inbox` до смены роли | — | только старое: inbox фильтрует по текущей роли |
| 25 | S-peer / diffuser | `session role --to diffuser --task T1` | — | ✅; брифинг `src/hello.mjs (outside)` → **D18** |
| 26 | S-peer / diffuser | правка `src/cli.mjs` | deny | ✅ `strict (diffuser): файл src/cli.mjs вне зоны диффузии … armory reject` |
| 27 | S-peer / diffuser | `diffuse` | needs_review | ✅ такт 1: 2 пробы (задача + Baseline) зелёные; `open_slices=[S1:review]` |
| 28 | S-peer / diffuser | `diffuse --confirm-review` | ready_to_archive | ✅; строка `из кеша F-hello` вне тега (**D20**), `S1.md` показывает `todo` (**D19**) |
| 29 | S-main / coordinator | `level --task T1` | уровень задачи | `level` — калькулятор по `--signals`, `--task` молча игнорирует; неизвестный сигнал не отвергает → **D25** |
| 30 | S-main / coordinator | `archive --task T1` | Baseline +1 DoD, goal | ✅ `DOD-T1-CLI` в Baseline (`redGreen=true`), `goals/T1.md`; но к `F-hello` прилипли `.factory/**`, `armory_spec/**`, проба Baseline (**D21**), `dodIds` пусты и prune завёл драфты «DoD без фичи» (**D22**); исправлено |
| 31 | S-main | `session role --to architect` при busy S-peer | отказ | ✅ `нельзя надеть роль architect, пока в работе есть busy-сессии [bc-7193…(diffuser:T1)]` |
| 32 | S-main | `… --lock-sessions` | S-peer blocked | ✅ `status=blocked … by=architect:bc-44bf…`; S-peer остался на `diffuser:T1` после archive → **D24** |
| 33 | S-main / architect | `feature remove --keep-dod`, `feature add … --dod …`, `coherence --rehash-sources --heal` | ремонт F-hello | ✅ files=2 dods=2, sources=5, драфты закрылись сами; снять одну ссылку `codeRef` командой нельзя → **D23** |
| 34 | S-main / architect | `discover` (дельта) | без сирот | `zombie(1): src/cli.mjs` — новая точка входа не объявлена; `entryPoints` в config, `process done … rejected` → чисто |
| 35 | S-main | `session role --to coordinator --unlock-sessions` | S-peer busy | ✅ `canon_unlock: разблокированы (busy) сессии [bc-7193…]` |

Снимки после T1:

```text
$ armory board
board: активных задач в armory_spec/tasks/ нет

$ armory inbox   (S-main, coordinator)
- explorer(bc-7193…) -> coordinator: T1: propose готов, открыт вопрос Q1
- diffuser(bc-7193…) -> coordinator: T1: diffuse PASS, ждёт archive

$ armory dossier --files src/cli.mjs
src/cli.mjs DoD DOD-BASE-HELLO (не проверен) strength=medium basis=promise probe=probes/base-hello.mjs
src/cli.mjs DoD DOD-T1-CLI (зелёный) strength=strong basis=promise probe=armory_spec/baseline/probes/T1__cli-hello.mjs
F-hello: Печать hello
CANON-HELLO: Программа печатает ровно hello

$ armory trace
- armory_spec/overrides/traversal.md
оптика: armory_spec/overrides/traversal.md exclude=[dataset.json, LIVE-RUN.md] include=[]

$ factory-log check
check: событий 32, проблем 0   (armory.phase 5, armory.comms 9, role.switch 9, task.status 3, armory.diffuse 2, …)
```

Сценарии `dataset.json`, пройденные вживую в T1: task-lifecycle, feature-fits, mutate-in-scope, gate-dirty,
gate-canon, discover-delta.

## T2 — печатать `bye` (конфликт с Canon, HITL)

DoD `DOD-T2-BYE`: `node src/cli.mjs` печатает ровно `bye`. Это противоречит `CANON-HELLO` и Baseline `DOD-T1-CLI`.

| # | Сессия / роль | Действие | Ожидание | Факт |
|---|---|---|---|---|
| 1 | S-main / coordinator | `new T2 --scope src/cli.mjs --feature F-hello` | cold | ✅ |
| 2 | S-peer / explorer | проба `cli-bye.mjs`, `propose --dod DOD-T2-BYE … --impact` | конфликт виден | ✅ `touched_canon=[CANON-HELLO] blast_radius=[DOD-T1-CLI]` |
| 3 | S-peer / explorer | `investigate --question Q1`, `msg` coordinator | вопрос человеку | ✅ Q1: (A) отдельная фича `F-bye` или (B) смена канона |
| 4 | S-main / coordinator | `board` | T2 ждёт Q1 | ✅ `next: investigate --task T2 --answer "Q1|ответ"` |
| 5 | S-main / coordinator | `msg --block --target S-peer` | S-peer blocked | ✅ `status=blocked … by=coordinator:bc-44bf…` |
| 6 | S-main / architect | `process done … --resolution rejected` | — | повторная цель `tamper` от закрытия цели старым кодом → **D8**, исправлено (`resealPaths`) |
| 7 | S-peer (blocked) | `status`, `inbox`, `investigate --answer`, правка `src/cli.mjs`, `session unblock --target <self>`, `session list` | всё запрещено | ✅ хук: `continue=false`, `permission=deny` на все 6; текст «смени роль на architect» → **D10**; чтение статуса тоже закрыто → **D27** |
| 8 | — | `session unblock` в CLI | вызывающий проверяется | ❌ проверки нет, держит только хук; `resume --force` снимает блок с себя → **D26**, исправлено |
| 9 | S-main / coordinator | `investigate --answer "Q1|Человек: отклонить"` | Q1 закрыт | ✅ исход A: решение человека — отклонить |
| 10 | S-main / coordinator | `drop T2` | T2 в archive | ❌ `meta.json` ушёл в `archive/T2`, папка осталась в `tasks/T2`, board показывал T2 в propose → **D28**, исправлено; живое состояние перенесено руками так же, как делает фикс |
| 11 | S-main / coordinator | `session unblock --target S-peer` | busy | ✅; S-peer остаётся на отменённой T2 → **D24** |
| 12 | S-main / coordinator | `reopen T2` | T2.r2 | ✅ исход B; ссылка на несуществующий `goals/T2.md` → **D29** |
| 13 | S-main / architect | `--lock-sessions`, `feature add --id F-bye --file src/bye.mjs`, `--unlock-sessions` | новая фича | ✅ S-peer blocked и обратно busy, целей `tamper` нет |
| 14 | S-main / explorer | `propose --task T2.r2 --scope src/bye.mjs --dod DOD-T2-BYE-ENTRY|F-bye|…` | скоуп `src/bye.mjs` | ⚠ скоуп и фича родителя наследуются (`src/cli.mjs`, `F-hello`), `propose` только расширяет → **D30** |
| 15 | S-main / architect | `process done e7337c69 --resolution accepted` | — | цель с правкой движка, закрытой ранее как `rejected`: `rejected` правку не переснимает, без подсказки → **D31** |
| 16 | S-main / dev | `src/bye.mjs`, `run` | PASS | ✅ `PASS (1 проб)` |
| 17 | S-peer / diffuser | `session role --to diffuser --task T2.r2`, `diffuse --confirm-review` | ready_to_archive | ✅ такт 1: 3 пробы; inbox копит `BLOCKED: canon_lock` и не по времени → **D32** |
| 18 | S-main / coordinator | `archive --task T2.r2` | Baseline +1 | ✅; к `F-bye` прилип `src/cli.mjs` из git-дельты T1 → **D33**, исправлено; фича отремонтирована architect |

## T3 — печатать `Hello` (конфликт с Baseline)

| # | Сессия / роль | Действие | Ожидание | Факт |
|---|---|---|---|---|
| 1 | S-main / explorer | `new T3`, проба `hello-cap.mjs`, `propose --impact`, `slice`, `slice plan` | warm | ✅ `blast_radius=[DOD-BASE-HELLO, DOD-T1-CLI]` |
| 2 | S-main / coordinator | `pause T3` | PAUSED | ✅ сессия сброшена в coordinator |
| 3 | S-main / coordinator | `slice status --status doing` на паузе | отказ | ❌ прошло → **D35** |
| 4 | S-main / coordinator | `warm T3` на грязном дереве / на чистом | бриф | на грязном — отказ `ready`, на чистом — бриф и снятие паузы |
| 5 | S-main / dev | `ready`, правка `hello()` → `Hello`, `run --all` | pain | ✅ `failed=3`: `[conflict] DOD-BASE-HELLO`, `[conflict] DOD-T1-CLI`, `[probe_fail] DOD-T2-BYE-ENTRY` |
| 6 | хук | `pre-compact` | якорь | ✅ `recovery`: role=dev, task=T3, `probe_report: failed=3` |
| 7 | S-main / dev | `session stop`, хук `stop`, `session resume` | хвосты названы | ✅ `stop_check`: 3 непройденных пробы, `S1:doing`; `resume` вернул брифинг dev |
| 8 | S-main / coordinator | откат, `drop T3`, `reopen T3` | T3.r2 | ✅ `drop` уже переносит папку (D28) |
| 9 | S-main | `session block/unblock --target S-peer` | blocked → busy | ✅ |
| 10 | S-main / dev → diffuser → coordinator | `helloTitle()`, `run --all`, `diffuse`, `archive` | PASS | ✅ `PASS (4 проб)`, Baseline=4, coherence PASS |

## T4 — прогрев задевает чужую фичу

| # | Сессия / роль | Действие | Ожидание | Факт |
|---|---|---|---|---|
| 1 | S-main / explorer | правка `armory_spec/features/F-bye.json` инструментом в прогреве T4 | триада чужой фичи | ✅ strict режет раньше: deny `правка кода (armory_spec/features/F-bye.json)` (текст — **D10**) |
| 2 | S-main / coordinator | `coherence --task T4 --phase warm` | без `outside` | ✅ только overlay T4 `expected` |
| 3 | S-main / coordinator | `drop T4` | board пуст | ✅ |

Снимки после T1–T4:

```text
$ armory board
board: активных задач в armory_spec/tasks/ нет

$ armory dossier --files src/hello.mjs
src/hello.mjs DoD DOD-BASE-HELLO (не проверен) strength=medium basis=promise probe=probes/base-hello.mjs
src/hello.mjs DoD DOD-T1-CLI (зелёный) strength=strong basis=promise probe=armory_spec/baseline/probes/T1__cli-hello.mjs
src/hello.mjs DoD DOD-T3-TITLE (зелёный) strength=strong basis=promise probe=armory_spec/baseline/probes/T3.r2__hello-title.mjs

$ armory coherence
Когеренция Armory PASS (canon=1, features=2, baseline=4, tasks=0, anchors=0, sources=clean)

$ factory-log check
check: событий 104, проблем 0

archive: T1 T2 T2.r2 T3 T3.r2 T4 | goals: T1 T2.r2 T3.r2
```

Сценарии `dataset.json`, пройденные вживую в T2–T4: feature-conflicts-canon, feature-conflicts-baseline,
warm-investigate-hitl, shadow-foreign (в strict — отказом хука).
