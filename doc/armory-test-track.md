# Тест-трек Armory на hello-скоупе

Живой документ испытания оверлея Armory (ветка `canon/armory-overlay`, PR #56). Цель — понять, что из
заявленного работает на деле, а что нет. Проверяем тремя способами:

- автотесты: `tools/armory-selftest.mjs`, `tools/armory-hello-trials.mjs`;
- живые прогоны: агент ведёт задачи в `fixtures/armory-hello` под настоящими хуками Cursor;
- матрица гейтов по профилям.

Протокол живых прогонов — [`fixtures/armory-hello/LIVE-RUN.md`](../fixtures/armory-hello/LIVE-RUN.md).
QNC-прогон (итерация 8) в этот трек не входит.

## 1. Итог

- Оверлей работает на hello-скоупе от `new` до `archive` под настоящими хуками Cursor в двух сессиях: четыре
  задачи (T1–T4), конфликты с Canon и Baseline, пауза, отмена, блокировки, компактизация, stop/resume.
  Фикстура после трека: `coherence` PASS, `factory-log check` — 104 события без проблем.
- Найдено 39 дефектов. 37 исправлены с регрессиями, D36 и D38 решены документацией. Хук без session id
  отдаёт событие под строжайшую политику; push в сессии — по строке оператора в промпте (раздел 6.1).
  Самые тяжёлые были в гейтах: быстрый хук не видел сессию (D1), shell-запись обходила роли (D16),
  заблокированная сессия снимала блок сама (D26). Все три закрыты.
- Матрица гейтов (раздел 8): strict и balanced ведут себя по `ARMORY.md`; `relaxed` совпадает с `balanced` (D36).
- Тесты: `armory-selftest` — 28 шагов PASS (27 — сверка фичи по решению оператора, 28 — вопрос Армори с ответом «да»), `armory-hello-trials` — 14 проверок PASS. Оба идут в CI PR.
- Рекомендация по PR #56 — раздел 9.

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

Покрытие — число вызовов команды в тесте на старте трека. «Живой» — проверено в живом прогоне (раздел 7).
Колонка «Замечание» показывает итог после Ф5: что добавлено в тесты и что исправлено.

| Команда | selftest | trials | Живой | Замечание |
|---|---|---|---|---|
| `init` (`--nested`) | 20 | 10 | — | |
| `scope` | 1 | 2 | — | |
| `draft` | 2 | 0 | — | |
| `config` | 6 | 8 | — | |
| `status` | 2 | 0 | T1–T3 | без `--session` в Cursor видел `default` (D2, исправлено) |
| `session start / role / end / profile` | 10 / 9 / 8 / 5 | 5 / 2 / 1 / 0 | — | |
| `session stop` | 1 | 0 | — | |
| `session resume / block / unblock / list / task / phase` | 0 | 0 | T2, T3 | `block / unblock / resume` — selftest шаг 26 |
| `process done` | 0 | 0 | Ф0, T2 | `rejected` / `accepted` — selftest шаг 18 |
| `process take` | — | — | — | в roadmap есть, в CLI нет (раздел 5) |
| `task / check / accept` | 2 / 2 / 3 | 0 | — | |
| `new` | 16 | 6 | — | |
| `investigate` | 0 | 2 | — | |
| `propose` | 11 | 5 | — | |
| `ready` | 6 | 8 | — | |
| `warm / reopen / pause / drop` | 2 / 2 / 1 / 1 | 0 / 0 / 0 / 1 | T2, T3 | |
| `slice` | 15 | 13 | — | |
| `board` | 3 | 1 | — | |
| `handoff` | 0 | 0 | T1 | selftest шаг 15 |
| `msg` | 1 | 0 | T1, T2 | `msg --block` — selftest шаг 26 |
| `inbox` | 0 | 0 | T2 | адресат и порядок — selftest шаг 26 |
| `trace` | 5 | 0 | — | |
| `adopt` | 1 | 0 | — | `adopt decline` был недостижим (D5, исправлено, шаг 26) |
| `dossier` | 2 | 0 | — | |
| `level` | 0 | 0 | T1 | словарь сигналов и `--task` — selftest шаг 26 (D25) |
| `prune` | 2 | 0 | — | |
| `discover / ground / impact` | 5 / 6 / 0 | 4 / 1 / 1 | — | |
| `graph` (`export`) | 8 (2) | 0 | — | `graph serve` — selftest шаг 16; флаг `--mermaid` из скилла игнорируется (экспорт по умолчанию и так mermaid) |
| `query / tool` | 3 / 4 | 0 | — | |
| `coherence` | 15 | 5 | — | |
| `canon / feature / roles` | 3 / 11 / 1 | 1 / 6 / 0 | — | |
| `run / pain` | 9 / 2 | 4 / 1 | — | |
| `diffuse / reject / archive` | 8 / 1 / 11 | 2 / 0 / 2 | — | |
| `promote` | 0 | 0 | — | алиас `archive`, тот же FSM — selftest шаг 15 |
| `evolve / fix` | 3 / 3 | 1 / 0 | — | |

## 4. Аудит: события хуков

| Событие | Cursor | Claude | OpenCode | selftest | trials |
|---|---|---|---|---|---|
| `prompt-submit` | да | да | **нет** (нужен `session start`) | 21 | 0 |
| `before-edit` (через fast-хук) | да | да | да | 14 (только полный хук) | 1 |
| `before-shell` | да | да | да | шаг 25 (после Ф5) | 0 |
| `after-edit` | да | да | да | 3 | 0 |
| `after-tool` | нет в конфиге | нет | — | 3 | 0 |
| `pre-compact` | да | да | — | 1 | 0 |
| `stop` | да | да | — | 2 | 0 |
| `tools/armory-hook-fast.mjs` | — | — | — | шаг 25 (после Ф5) | 0 |

На старте трека fast-хук не вызывался ни одним тестом. Поэтому D1 не ловился: тесты всегда передавали
`ARMORY_SESSION_ID` и били сразу в полный хук. Теперь шаг 25 гоняет fast-хук с id сессии из payload.

## 5. Расхождения документации и кода

- `process take` — в [`doc/armory-roadmap.md`](armory-roadmap.md) (раздел 3.2) записан, в CLI есть только `process done`.
- Профиль `relaxed`. По roadmap (итерация 2) `balanced` и `relaxed` читаются как `normal`. Это сделано в
  `tools/armory-policy.mjs`, поэтому ветки `profile === 'relaxed'` там мёртвые. Но [`ARMORY.md`](../ARMORY.md)
  описывает `relaxed` как отдельный режим: `git push` разрешён, мягкие шлагбаумы. По коду `relaxed` ≡ `balanced`.
- OpenCode-плагин не обрабатывает `prompt-submit`: триггер «используй армори» там не работает.
- Нет единой доки по сессиям: как резолвится id, жизненный цикл, несколько сессий.
- Нумерация шагов `tools/armory-selftest.mjs`: шаг 16 был дважды, шагов 23 и 24 не было. Исправлено: шаги 1–26 подряд.
- Сверка скиллов с CLI (`.agents/skills/armory-*`, `.cursor/skills/armory-*`, `ARMORY.md`): неизвестных
  команд и подкоманд нет. Флаг `graph export --mermaid` не читается, но безвреден.

## 6. Дефекты

Статус: **исправлено** — фикс и регрессия в `armory-selftest` или `armory-hello-trials`; **решение** —
развилка, вариант выбирает человек (раздел 6.1).

| ID | Что | Где | Статус |
|---|---|---|---|
| D1 | Fast-хук искал сессию по `ARMORY_SESSION_ID \|\| 'default'`, payload не читал: гейты ролей в Cursor и Claude не работали | `tools/armory-hook-fast.mjs` | исправлено |
| D2 | CLI в shell Cursor не видел сессию хука: `CURSOR_CONVERSATION_ID` не было в `resolveSessionId` | `tools/armory-core.mjs` | исправлено |
| D3 | Ложный `deny` shell: `>` из `2>&1`/`=>` считался записью, упоминание `tools/armory.mjs` — целью | `tools/armory-policy.mjs` | исправлено |
| D4 | Cursor вызывает хуки дважды (`.cursor/hooks.json` + `.claude/settings.json`), счётчики удваивались | `tools/armory-hook*.mjs` | исправлено |
| D5 | `adopt decline` уходил в полное усыновление (дубль ключа `adopt`), `--file` не читался | `tools/armory.mjs` | исправлено |
| D6 | `armory-hello-trials` копировал фикстуру с неотслеживаемым мусором | `tools/armory-hello-trials.mjs` | исправлено (копия из HEAD) |
| D7 | `session end` и `session status` создавали каркас `armory_spec/` | `tools/armory.mjs` | исправлено |
| D8 | Цель `tamper` лежит в защищённом наборе и порождала следующую цель — каскад | `tools/armory-protect.mjs` | исправлено |
| D9 | `prompt-submit` поднимает сессию у субагента по слову-триггеру; сирота держит замок `architect` | `tools/armory-hook.mjs` | исправлено: сессия без активности дольше 30 минут замок не держит, `--lock-sessions` блокирует и её |
| D10 | Отказ хука любой роли советовал «переключись в architect» | `tools/armory-core.mjs` | исправлено |
| D11 | Проба Baseline в корневом `probes/` считалась сиротой и зомби | `tools/armory-graph.mjs` | исправлено |
| D12 | `process done` закрывал только `tamper`, не `zombie` и `doc-drift` | `tools/armory.mjs` | исправлено |
| D13 | Событие handoff в `.factory` без id задачи | `tools/armory-core.mjs` | исправлено |
| D14 | Журнал моста `.factory/*` попадал в дрейф как `outside` | `tools/armory-graph.mjs` | исправлено |
| D15 | `impact` печатал `DOD-…(undefined)` вместо покрытия | `tools/armory-graph.mjs` | исправлено |
| D16 | Shell-запись в файл обходила матрицу ролей (coordinator strict писал `src` через `>>`, `sed -i`) | `tools/armory-policy.mjs` | исправлено |
| D17 | `run` предупреждал об устаревшем `coverage`, которое пишет сам `propose` | `tools/armory-honesty.mjs` | исправлено (WARN только на ручной `partial`) |
| D18 | Собственный overlay задачи и её код на implement/diffuse помечались `outside` | `tools/armory-graph.mjs` | исправлено |
| D19 | `slices/S1.md` не перепроецировался при смене статуса слайса | `tools/armory.mjs` | исправлено |
| D20 | «из кеша F-…» печаталось строкой вне тега сигнала | `tools/armory-diffuse.mjs` | исправлено (атрибут `cached`) |
| D21 | Archive вешал на фичу `.factory/**`, `armory_spec/**` и пробы Baseline | `tools/armory-diffuse.mjs` | исправлено |
| D22 | `dodIds` фичи пусты после archive, prune заводил драфты «DoD без фичи» | `tools/armory-diffuse.mjs` | исправлено |
| D23 | Нет команды снять один `codeRef` с фичи; ремонт — `feature remove --keep-dod` + `feature add` | `tools/armory-graph.mjs` | исправлено: `feature unref --id <F> --file <path>` |
| D24 | Чужая сессия оставалась на архивированной или отменённой задаче | `tools/armory-core.mjs` | исправлено (сброс всех сессий + сообщение на шину) |
| D25 | `level` молча игнорировал `--task` и считал любое слово сигналом | `tools/armory.mjs` | исправлено |
| D26 | Заблокированная сессия снимала блок сама (`unblock`, `resume --force`, `block`) | `tools/armory.mjs` | исправлено |
| D27 | Заблокированная сессия не может прочитать `status`/`inbox`: хук закрывает и чтение | `tools/armory-hook.mjs` | исправлено: одиночные `status`, `session status`, `inbox`, `board` пропускаются |
| D28 | `drop` оставлял активную копию `meta.json`, она перекрывала архивную | `tools/armory.mjs` | исправлено |
| D29 | `warm`/`reopen` ссылались на `goals/<parent>.md`, которого нет у отменённой задачи | `tools/armory.mjs` | исправлено (ссылка на архив) |
| D30 | `reopen` наследует скоуп и фичу родителя, а `propose` умеет только расширять | `tools/armory.mjs` | исправлено: `reopen --scope` заменяет скоуп родителя |
| D31 | `process done --resolution rejected` молчал, что правка осталась в дереве и цель откроется снова | `tools/armory.mjs` | исправлено (подсказка) |
| D32 | Адресное сообщение (`--target`) видели все; `inbox` не сортировал по времени | `tools/armory-core.mjs` | исправлено; накопление старых BLOCKED не трогал |
| D33 | Archive вешал на фичу все файлы скоупа, а не дельту задачи | `tools/armory-diffuse.mjs` | исправлено |
| D34 | `--scope a,b` не делился по запятой в `new` | `tools/armory.mjs` | исправлено |
| D35 | `slice status doing` проходил у задачи на паузе | `tools/armory.mjs` | исправлено; «до hot» не трогал — в balanced это штатно |
| D36 | `relaxed` ≡ `balanced` (алиас `→ normal`), а `ARMORY.md` описывает `relaxed` отдельно | `tools/armory-policy.mjs`, `ARMORY.md` | решено: два профиля, `ARMORY.md` исправлен |
| D37 | Гейт push срабатывал на текст команды (`rg`, сообщение коммита) | `tools/armory-policy.mjs` | исправлено (команда в начале сегмента; обёртки `bash -c`, `eval`, `env`, `sudo`, `xargs` снимаются) |
| D38 | Сессия родительского скоупа не действует в дочернем: strict coordinator правит `packages/app/src/*` | `tools/armory-hook*.mjs` | решено: изоляция, описана в `doc/armory-scopes.md` |
| D39 | Гейт push требует «явного решения пользователя», но канала для решения нет: проверка обходится только профилем `relaxed`, а он читается как `normal` | `tools/armory-policy.mjs` | исправлено: строка оператора `armory: разрешаю push <ветка>` в промпте; решение в сессии, мете и журнале; файл сессии агент не правит |

Наблюдения без номера: `warm` на грязном дереве даёт отказ `ready` (так задумано); счётчики `ticks` в `status`
не двигаются между ходами; проба T2.r2 проверяет и `cli.mjs` (следствие D30). Гейт push по-прежнему
fail-closed: текст в обратных кавычках внутри heredoc считается отдельной командой и получает отказ.

### 6.1. Развилки и решения

Решение человека от 2026-12-21: по всем развилкам — первый вариант. Документация (D36, D38, `process take`)
приведена в PR #56, код (хук без id, D9, D27, D30, D23, D39) — в ветке `cursor/armory-decisions-209c` поверх него,
с регрессиями в `armory-selftest` (шаги 15, 25, 26).

| Тема | Варианты | Цена |
|---|---|---|
| Хук без session id (сейчас фолбэк на `default`) | 1) при активной Armory событие без id идёт под строжайшую политику (strict coordinator); 2) оставить `default`; 3) без id — allow без гейтов | 1) клиент без id не обходит гейты, ему нужен `ARMORY_SESSION_ID`; 2) все клиенты без id делят одну сессию; 3) дыра |
| D9 сирота-субагент | 1) замок `architect` не считает сессию без событий дольше N минут; 2) `prompt-submit` поднимает сессию только при пустом `.armory/sessions/`; 3) только ручная уборка `session end` | 1) нужен порог; 2) второй чат не поднимется по триггеру; 3) как сейчас |
| D27 чтение заблокированной сессии | 1) пустить `status`, `inbox`, `board` (CLI без записи); 2) оставить полный запрет | 1) агент видит причину и снятие блока; 2) узнаёт только на следующем ходу |
| D30 сузить скоуп итерации | 1) `reopen --scope` заменяет скоуп родителя; 2) `propose --scope-reset`; 3) новая задача вместо `reopen` | 1)–2) новый флаг; 3) теряется связь `parentTask` |
| D23 снять `codeRef` | 1) `feature unref --file`; 2) оставить пересоздание фичи | 1) новая команда; 2) теряется история фичи |
| D36 `relaxed` | 1) убрать `relaxed` из `ARMORY.md` и скиллов, оставить алиас; 2) оживить: push разрешён, мягкие шлагбаумы | 1) только дока; 2) третий профиль в политике и тестах |
| D38 родитель в дочернем скоупе | 1) оставить изоляцию и описать её в `doc/armory-scopes.md`; 2) strict-сессия родителя действует и в дочернем скоупе | 1) strict родителя не защищает детей; 2) ломает независимость вложенных скоупов |
| `process take` | 1) убрать из roadmap: цели закрывает `architect` через `process done`; 2) сделать `process take <uuid>` — цель закрепляется за сессией | 1) только дока; 2) новая команда и поле владельца |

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
  `packages/app/src/*`. Так устроена изоляция вложенных скоупов (D38); решено оставить и описать.
- Колонка `relaxed` совпадает с `balanced`: алиас `relaxed → normal` (D36). Решено: профилей два, `ARMORY.md`
  исправлен. Ветки `profile === 'relaxed'` в коде недостижимы.

## 9. Рекомендация по PR #56

**Вливать после зелёного CI на последнем коммите трека.** Решения из раздела 6.1 — отдельными PR.

Почему так:

- Дефекты, которые ломали обещания оверлея (гейты ролей, блокировки, каскад tamper, дельта фичи), закрыты, и у
  каждого есть регрессия в CI.
- Шесть открытых пунктов — это выбор поведения, а не поломки. Кроме одного, они не ослабляют гейты сверх того,
  что описано: `relaxed` строже обещанного, D9/D27/D23/D30 — неудобство, а не дыра.
- Хук без session id: такие события идут под строжайшую политику. Код — в PR поверх #56. Для QNC
  это не критично: харнессы стенда (Cursor, Claude Code, OpenCode, терминал с `ARMORY_SESSION_ID`) id приносят.
- D39: push в активной сессии разрешает оператор строкой `armory: разрешаю push <ветка>` в сообщении. Код — в PR
  поверх #56. Граница: промпт субагента проходит тот же хук, след остаётся в журнале.
- Вопрос Армори (поверх D39): закрытый push и `coherence --align --feature` сами заводят вопрос с фактами и
  рисками, человек отвечает «да» следующим сообщением. Опыт: ответ кнопкой формы Cursor в хук `beforeSubmitPrompt`
  не приходит (нет `prompt-tick`), поэтому «да» — только текстом. Субагент со своим «да» попадает в свою сессию,
  где вопросов нет.

Что вливание не затрагивает: QNC-прогоны без триггера Armory (selftest, шаг 1: без сессии хук отвечает allow и
не создаёт `.armory/`). Итерация 8 QNC в трек не входила.
