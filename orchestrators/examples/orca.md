# example: Orca

Правила из `../rules.md` на инструменте Orca. Мы этим оркестратором пользуемся, но как пример.

## Два контура Orca: `terminal` против `orchestration`

| примитив | когда использовать | что делает |
|---|---|---|
| `orca terminal` (`terminal create/send/read`) | детерминированные команды: `npm install`, `npm run build`, `npm run verify`, `git`, `factory-log`, докер/пробы | открывает shell-терминал в нужном каталоге (через `Set-Location` внутри `--command`) без ИИ-прослойки |
| `orca orchestration` (`worker-start`, `worker-list`, `worker-stop`) | изолированные ИИ-задачи и параллельные ветки (например, прогон в отдельном worktree или ревью другим агентом) | поднимает дочернего агента в изолированном worktree; дождаться по `worker-list` / файлу результата, а не поллить `tui-idle` |

- Дочерние агенты идут **только через хост**; новые окна ОС плодить нельзя.
- Ждать завершения **по сигналу** (файл сессии/выход процесса), а не поллингом в цикле.
- Локальные модели — по одной; при параллельных облачных воркерах следя, чтобы они не били
  по одному и тому же каталогу результата.
- Работа воркера = артефакт в его worktree + запись в `runs/<sandbox>/<model>/...`.

## Как хост себя опознаёт

Признак — переменные, которые Orca сама прокидывает в создаваемые терминалы:

```
ORCA_TERMINAL_HANDLE        handle этого терминала
ORCA_WORKSPACE_ID           рабочее пространство
ORCA_WORKTREE_ID            ворктри
ORCA_PANE_KEY, ORCA_TAB_ID  место в UI
ORCA_AGENT_HOOK_ENDPOINT / _TOKEN / _VERSION   хук статуса и разрешений
ORCA_RUNTIME_SOURCE_ID / _INCARNATION / _PROFILE_PATH, ORCA_IMAGE_PROTOCOL, ORCA_USER_DATA_PATH
```

Порядок определения — `../rules.md` §7 (Herdr важнее, если заданы оба).

**Прокидывать `ORCA_*` руками не нужно** — Orca делает это сама. Проверить одной командой:

```
orca terminal create --worktree active --title TEST-env --shell powershell.exe \
  --command "Get-ChildItem env: | Where-Object {\$_.Name -like 'ORCA*'} | ForEach-Object { \$_.Name + '=' + \$_.Value }" --json
orca terminal read --terminal <handle> --json      # экран в result.terminal.tail
```

**Не верь самооценке агента.** Локальная модель легко пишет «I'm not in an Orca environment (no
ORCA_ env vars)» и уходит в субагента, хотя переменные на месте. Проверяй env сам.

## Грабли запуска, которые ломают прогон

- **CLI не выводит ворктри из cwd.** `cd` в проект перед `orca terminal create` ничего не меняет:
  терминал всё равно откроется в ворктри координатора. Нужный каталог задаётся `Set-Location`
  **внутри** `--command`.
- **`--worktree path:<dir>` годится только для зарегистрированных ворктри** (git-репо / folder-
  workspace). На произвольный каталог — `selector_not_found` со списком валидных форм.
- **`orca agent launch` не даёт задать рабочий каталог** — агент стартует в корне ворктри и может
  писать файлы не туда, отчитываясь при этом PASS. Для конкретного каталога — `terminal create` с
  `Set-Location` внутри команды.
- **`--model`/`--effort` у `agent launch` для opencode на v2.4.x отказывают** («cannot safely start
  with a chosen model» / «does not support effort»). Модель тогда задаётся в конфиге агента или в
  строке ACP-модели.
- **Длинную задачу нельзя отдавать инлайном** — PowerShell дробит многострочный аргумент, и `pi`
  читает слова из текста как свои опции (`Unknown option: -LiteralPath`). Задание — файлом внутри
  каталога проекта, в `--` одна короткая строка «прочитай файл и выполни».
- **Сторож не должен опрашивать `tui-idle`**: условие срабатывает и во время генерации, и не
  отличает финиш от смерти окна. Надёжнее свой сторож с причиной выхода (файл появился / handle
  пропал / сессия молчит / таймаут).
- **`worker-cancel` не существует** — гасить `worker-stop --dispatch <id>`.
- **`worker-start` может вернуть строку и не поднять агента.** Проверяй `worker-list --json`:
  `state=ready|live` против `state=failed`.

## Что оркестратор обязан проследить

- **Журнал прогона** (`.factory/`) — заведён, начат с нарезки, ведётся до конца; `factory-log check`
  без порванной цепочки.
- **Границы видимости ролей (`../../doc/roles.md`):**
  - исполнителю (`bench-dev`) `audit/` закрыт целиком;
  - внутреннему аудитору (`bench-auditor`) закрыты `audit/dod/*` и `audit/datasets/*`;
  - полный доступ к `audit/` есть только у судьи (`bench-judge`) при явном вызове.
- Своё окно координатора и окно лида не закрывать: их гасит человек.
