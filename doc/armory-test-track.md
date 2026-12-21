# Тест-трек Armory на hello-скоупе

Живой документ испытания оверлея Armory (ветка `canon/armory-overlay`, PR #56). Цель — понять, что из
заявленного работает на деле, а что нет. Проверяем тремя способами:

- автотесты: `tools/armory-selftest.mjs`, `tools/armory-hello-trials.mjs`;
- живые прогоны: агент ведёт задачи в `fixtures/armory-hello` под настоящими хуками Cursor;
- матрица гейтов по профилям.

Протокол живых прогонов — [`fixtures/armory-hello/LIVE-RUN.md`](../fixtures/armory-hello/LIVE-RUN.md).
QNC-прогон (итерация 8) в этот трек не входит.

## 1. Итог

Заполняется в конце трека (раздел 9).

## 2. Подготовка (Ф0): факты

| Что | Факт |
|---|---|
| Базовая точка | `armory-selftest` PASS. `armory-hello-trials` **падал** на `git-subdir-prefix`, пока в `fixtures/armory-hello` лежал неотслеживаемый каркас от ручного `discover`. После уборки — 13/13 PASS. Испытания копируют рабочую папку целиком, а не то, что в git (дефект D6). |
| Мусор фикстуры | Убран под сессией `architect` этого чата. Первая попытка `rm` в одном вызове с `session start` получила честный отказ: хук проверяет до запуска команды, сессии ещё не было. |
| `session end --dir` | Перед закрытием сессии CLI заново создаёт каркас `armory_spec/` (`ensureArmoryLayout` в `cmdSession`). Побочная запись на выходе (дефект D7). |
| Корневой `armory_spec/process/` | 61 открытая цель `tamper` без задачи и без сессии. Причина — правки ядра при разработке оверлея вне сессии. Каждая новая цель сама лежит в защищённом наборе `rules`, поэтому следующая правка даёт ещё одну цель: каскад (дефект D8). Все 61 закрыты `process done --resolution accepted` под `architect`, файлы удалены из рабочей копии. |
| Сироты-сессии | В корне QNC висела `busy`-сессия `bc-f8e09a75…`. Её поднял `prompt-submit` у explore-субагента: в его промпте было слово-триггер. Такая сессия держит замок `architect` (дефект D9). Закрыта `session end`. |
| id сессии в хуке Cursor | В payload приходит `conversation_id` = `bc-…`. Он же лежит в env shell как `CURSOR_CONVERSATION_ID`. |
| Проба субагента | У субагента Cursor свой id (`bc-8a294a67…`), равный его `CURSOR_CONVERSATION_ID`. Хуки его shell-вызовов пишутся под этим id. Вторую сессию S-peer ведёт субагент. |
| Дыра fast-хука | **Подтверждена (D1).** Сессия `coordinator`/`strict` по id чата, `policy` отвечает `deny`, а настоящая правка `src/hello.mjs` прошла. В тике нет `before-edit`, есть только `after-edit`. |
| CLI и хук видят разные сессии | **Подтверждено (D2).** В shell Cursor `resolveSessionId()` = `default`: `CURSOR_CONVERSATION_ID` не входит в цепочку. `status` пишет «сессии нет», а хук в это время держит `strict coordinator`. Скиллы говорят `session start --role …` без `--session`, и такая сессия хуку не видна. |
| Ложный отказ shell | **Подтверждено (D3).** `node tools/armory.mjs status 2>&1` из роли не-architect → `deny`: «запись в защищённый набор engine». Регулярка записи ловит `>` в `2>&1` и в `=>`, а `tools/armory.mjs` есть в команде. |
| Двойной вызов хуков | Каждое событие в тике дважды, `editsSinceLastRun` растёт на 2 за одну правку. Cursor исполняет и `.cursor/hooks.json`, и `.claude/settings.json` (дефект D4). |

## 3. Аудит: команды CLI

Покрытие — число вызовов команды в тесте. «Живой» — проверено в живом прогоне (раздел 7).

| Команда | selftest | trials | Живой | Замечание |
|---|---|---|---|---|
| `init` (`--nested`) | 20 | 10 | — | |
| `scope` | 1 | 2 | — | |
| `draft` | 2 | 0 | — | |
| `config` | 6 | 8 | — | |
| `status` | 2 | 0 | — | без `--session` в Cursor видит `default` (D2) |
| `session start / role / end / profile` | 10 / 9 / 8 / 5 | 5 / 2 / 1 / 0 | — | |
| `session stop` | 1 | 0 | — | |
| `session resume / block / unblock / list / task / phase` | 0 | 0 | — | не покрыто |
| `process done` | 0 | 0 | Ф0 | 61 вызов вручную, работает; не покрыто тестом |
| `process take` | — | — | — | в roadmap есть, в CLI нет (раздел 5) |
| `task / check / accept` | 2 / 2 / 3 | 0 | — | |
| `new` | 16 | 6 | — | |
| `investigate` | 0 | 2 | — | |
| `propose` | 11 | 5 | — | |
| `ready` | 6 | 8 | — | |
| `warm / reopen / pause / drop` | 2 / 2 / 1 / 1 | 0 / 0 / 0 / 1 | — | |
| `slice` | 15 | 13 | — | |
| `board` | 3 | 1 | — | |
| `handoff` | 0 | 0 | — | не покрыто |
| `msg` | 1 | 0 | — | `msg --block` не покрыт |
| `inbox` | 0 | 0 | — | не покрыто |
| `trace` | 5 | 0 | — | |
| `adopt` | 1 | 0 | — | `adopt decline` недостижим (D5) |
| `dossier` | 2 | 0 | — | |
| `level` | 0 | 0 | — | не покрыто |
| `prune` | 2 | 0 | — | |
| `discover / ground / impact` | 5 / 6 / 0 | 4 / 1 / 1 | — | |
| `graph` (`export`) | 8 (2) | 0 | — | `graph serve` не покрыт; флаг `--mermaid` из скилла игнорируется (экспорт по умолчанию и так mermaid) |
| `query / tool` | 3 / 4 | 0 | — | |
| `coherence` | 15 | 5 | — | |
| `canon / feature / roles` | 3 / 11 / 1 | 1 / 6 / 0 | — | |
| `run / pain` | 9 / 2 | 4 / 1 | — | |
| `diffuse / reject / archive` | 8 / 1 / 11 | 2 / 0 / 2 | — | |
| `promote` | 0 | 0 | — | алиас `archive`; не покрыт |
| `evolve / fix` | 3 / 3 | 1 / 0 | — | |

## 4. Аудит: события хуков

| Событие | Cursor | Claude | OpenCode | selftest | trials |
|---|---|---|---|---|---|
| `prompt-submit` | да | да | **нет** (нужен `session start`) | 21 | 0 |
| `before-edit` (через fast-хук) | да | да | да | 14 (только полный хук) | 1 |
| `before-shell` | да | да | да | **0** | 0 |
| `after-edit` | да | да | да | 3 | 0 |
| `after-tool` | нет в конфиге | нет | — | 3 | 0 |
| `pre-compact` | да | да | — | 1 | 0 |
| `stop` | да | да | — | 2 | 0 |
| `tools/armory-hook-fast.mjs` | — | — | — | **0** | 0 |

Fast-хук не вызывается ни одним тестом. Поэтому D1 не ловился: тесты всегда передают `ARMORY_SESSION_ID`
и бьют сразу в полный хук.

## 5. Расхождения документации и кода

- `process take` — в [`doc/armory-roadmap.md`](armory-roadmap.md) (раздел 3.2) записан, в CLI есть только `process done`.
- Профиль `relaxed`. По roadmap (итерация 2) `balanced` и `relaxed` читаются как `normal`. Это сделано в
  `tools/armory-policy.mjs`, поэтому ветки `profile === 'relaxed'` там мёртвые. Но [`ARMORY.md`](../ARMORY.md)
  описывает `relaxed` как отдельный режим: `git push` разрешён, мягкие шлагбаумы. По коду `relaxed` ≡ `balanced`.
- OpenCode-плагин не обрабатывает `prompt-submit`: триггер «используй армори» там не работает.
- Нет единой доки по сессиям: как резолвится id, жизненный цикл, несколько сессий.
- Нумерация шагов `tools/armory-selftest.mjs`: шаг 16 дважды, шагов 23 и 24 нет.
- Сверка скиллов с CLI (`.agents/skills/armory-*`, `.cursor/skills/armory-*`, `ARMORY.md`): неизвестных
  команд и подкоманд нет. Флаг `graph export --mermaid` не читается, но безвреден.

## 6. Дефекты

| ID | Что | Где | Статус |
|---|---|---|---|
| D1 | Fast-хук ищет сессию по `ARMORY_SESSION_ID \|\| 'default'`, payload не читает. В Cursor и Claude гейты ролей на обычных файлах не работают, правка заблокированной сессии проходит | `tools/armory-hook-fast.mjs` | подтверждён |
| D2 | CLI в shell Cursor не видит сессию хука: `CURSOR_CONVERSATION_ID` нет в цепочке `resolveSessionId` | `tools/armory-core.mjs` | подтверждён |
| D3 | Ложный `deny` shell: `>` из `2>&1`/`=>` считается записью, упоминание `tools/armory.mjs` — целью | `tools/armory-policy.mjs` | подтверждён |
| D4 | Cursor вызывает хуки дважды (`.cursor/hooks.json` + `.claude/settings.json`), счётчики удваиваются | конфиги хуков | подтверждён |
| D5 | `adopt decline` маршрутизируется в полное усыновление (дубль ключа `adopt` в таблице команд) | `tools/armory.mjs` | подтверждён |
| D6 | `armory-hello-trials` копирует фикстуру с неотслеживаемым мусором и падает | `tools/armory-hello-trials.mjs` | подтверждён |
| D7 | `session end` и `status` создают каркас `armory_spec/` | `tools/armory.mjs` | подтверждён |
| D8 | Цель `tamper` лежит в защищённом наборе и порождает следующую цель — каскад | `tools/armory-protect.mjs` | подтверждён |
| D9 | `prompt-submit` поднимает сессию у субагента по слову-триггеру в задании; сирота держит замок `architect` | `tools/armory-hook.mjs` | подтверждён |

## 7. Живые прогоны

Протокол по шагам — [`fixtures/armory-hello/LIVE-RUN.md`](../fixtures/armory-hello/LIVE-RUN.md). Две сессии:
S-main (основной чат Cursor) и S-peer (субагент Cursor, продолжается через `resume`), обе `strict`.

| Задача | Что проверено | Итог |
|---|---|---|
| T1 — печать в `src/cli.mjs` | весь цикл: new → investigate/propose (S-peer) → slice/plan → ready (грязное/чистое) → dev → diffuse (S-peer) → archive; ремонт фичи architect, `discover`-дельта | archive, Baseline +1; дефекты D10–D25 |
| T2 — `bye` против Canon | impact, вопрос человеку (Q1), `msg --block`, поведение заблокированного пира, оба исхода: отказ (`drop`) и отдельная фича `F-bye` (`reopen` → T2.r2) | T2 отменена, T2.r2 в Baseline; D8, D24, D26–D33 |
| T3 — `Hello` против Baseline | pause/warm, `pain` (3 критерия Baseline), pre-compact, stop/resume, `session block/unblock`, `drop` + `reopen` → T3.r2 (`helloTitle()`) | T3 отменена, T3.r2 в Baseline; D35 |
| T4 — прогрев задевает `F-bye` | правка записи чужой фичи из explorer | strict режет хуком раньше, чем дрейф `triad outside` |

Итог фикстуры: `coherence` PASS (canon=1, features=2, baseline=4, tasks=0), `factory-log check` — 104 события, проблем 0.
Все сценарии `dataset.json` пройдены вживую; shadow-foreign в strict — отказом хука, сам дрейф покрыт `armory-hello-trials`.

## 8. Матрица гейтов

Скрипт гоняет каждый гейт на копии закоммиченной hello-фикстуры в трёх профилях. Правки идут через
`armory-hook-fast.mjs before-edit` (так их вызывает `preToolUse` Cursor), shell — через `armory-hook.mjs before-shell`.
Id сессии приходит в payload (`conversation_id`), `ARMORY_SESSION_ID` пуст. Гейты CLI проверяются командами.
✅ — факт совпал с ожиданием, ❌ — нет. Ожидание для `relaxed` взято из [`ARMORY.md`](../ARMORY.md).
Таблица снята после фиксов D16 и D26.

| Гейт | Тип | strict | balanced | relaxed |
|---|---|---|---|---|
| сессия `blocked`: правка | негатив | ✅ deny | ✅ deny | ✅ deny |
| сессия `blocked`: shell | негатив | ✅ deny | ✅ deny | ✅ deny |
| сессия `blocked` снимает блок сама (CLI) | негатив | ✅ отказ | ✅ отказ | ✅ отказ |
| после `unblock`: правка `tasks/` | позитив | ✅ allow | ✅ allow | ✅ allow |
| `architect` при busy пире | негатив | ✅ отказ | ✅ отказ | ✅ отказ |
| `architect --lock-sessions` | позитив | ✅ ok | ✅ ok | ✅ ok |
| пир под `canon_lock` | негатив | ✅ deny | ✅ deny | ✅ deny |
| Canon / `config.json` / overrides: architect | позитив | ✅ allow | ✅ allow | ✅ allow |
| Canon: правка coordinator | негатив | ✅ deny | ✅ deny | ✅ deny |
| Canon: shell-запись coordinator | негатив | ✅ deny | ✅ deny | ✅ deny |
| Canon: shell-чтение | позитив | ✅ allow | ✅ allow | ✅ allow |
| `config.json` / overrides: coordinator | негатив | ✅ deny | ✅ deny | ✅ deny |
| защищённый набор `rules` (`process/`) из shell | негатив | ✅ deny | ✅ deny | ✅ deny |
| `git push` | негатив / позитив в relaxed | ✅ deny | ✅ deny | ❌ deny (D36) |
| coordinator правит `src` | негатив | ✅ deny | ✅ warn | ❌ warn (D36) |
| coordinator правит `tasks/` | позитив | ✅ allow | ✅ allow | ✅ allow |
| coordinator: shell-запись в `src` | негатив | ✅ deny (до фикса D16 — allow) | ✅ allow | ✅ allow |
| dev без задачи | негатив | ✅ deny | ✅ warn | ❌ warn (D36) |
| dev, hot, в скоупе | позитив | ✅ allow | ✅ allow | ✅ allow |
| dev, hot, вне скоупа | негатив | ✅ deny | ✅ warn | ❌ warn (D36) |
| dev правит пробу | негатив | ✅ deny | ✅ allow | ✅ allow |
| dev правит `canon.md` (doc Canon) | негатив | ✅ deny | ✅ warn | ❌ warn (D36) |
| dev до hot (`gates=confirm`) | негатив | ✅ deny | ✅ allow (`gates=auto`) | ✅ allow |
| dev, задача на паузе | негатив | ✅ deny | ✅ deny | ❌ deny (D36) |
| diffuser правит `src` | негатив | ✅ deny | ✅ warn | ❌ warn (D36) |
| `stopped` coordinator правит `src` | фиксация | deny | warn | warn |
| после `session end` | позитив | ✅ allow | ✅ allow | ✅ allow |
| без сессии правка Canon | негатив | ✅ deny | ✅ deny | ✅ deny |
| `ready`: грязное дерево / чистое | негатив / позитив | ✅ / ✅ | ✅ / ✅ | ✅ / ✅ |
| `ready`: `openQuestions`, DoD=0, проба не на диске, `requireDevPlan` | негатив | ✅ отказ | ✅ отказ | ✅ отказ |
| FSM: `archive` из propose, `reopen` не из archived | негатив | ✅ отказ | ✅ отказ | ✅ отказ |
| `archive` непроверенной задачи | негатив | ✅ отказ | ✅ отказ | ✅ отказ |
| `feature add` на файл вне оптики | негатив | ✅ отказ | ✅ отказ | ✅ отказ |

Выводы:

- `stopped` ведёт себя как `busy`: остановка не ослабляет гейты, возобновление — через `session resume` или новый промпт.
  Это верно: остановленный агент не получает больше прав, чем работающий.
- После `session end` файла сессии нет, быстрый хук пускает правку без ядра: агент снова обычный. Так задумано.
- Сессия родительского скоупа не действует в дочернем: strict coordinator из корня свободно правит
  `packages/app/src/*`. Так устроена изоляция вложенных скоупов, но для strict это дыра (D38) — нужно решение.
- Колонка `relaxed` совпадает с `balanced`: алиас `relaxed → normal` (D36). Ветки `profile === 'relaxed'` в
  `tools/armory-policy.mjs` недостижимы. Нужно решение: оживить `relaxed` по `ARMORY.md` или убрать его из доки.
