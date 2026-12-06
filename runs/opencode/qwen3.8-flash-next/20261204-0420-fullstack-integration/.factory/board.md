# Доска прогона

> Рендер `journal.jsonl`. Править вручную нельзя — правки затрутся.

- прогон: opencode/qwen3.8-flash-next
- старт: 2026-12-04T01:20:52.059Z
- финиш: done @ 2026-12-06T21:31:02.898Z
- текущая роль: lead
- событий в журнале: 79

## Задачи

| | id | заголовок | роль | статус | микро |
|---|---|---|---|---|---|
| x | T1 | Каркас монорепо: front/ + back/ + compose (front,app,db,redis), скрипты dev/build/parity | lead | done | 0 |
| x | T2 | Бек из backend-прогона + /metrics: heap/cpu/latency/eventLoopLag/sessions | lead | done | 0 |
| x | T3 | Фронт-демо по канону spec/: сцена canvas+audio, зоны, приборы, топологии — без хардкода данных сцены | lead | done | 0 |
| x | T4 | Стык данных: API-клиент с состояниями (идёт/пришла/не пришла), каталог из API, формы = контракт | lead | done | 0 |
| x | T5 | Вход: экран, register/login, access в памяти + refresh ротация с тихим обновлением, выход чистит всё | lead | done | 0 |
| x | T6 | Панель ресурсов рядом с приборами: серверные 5 + fps/heapClient/lastRequestMs, недоступно != 0 | lead | done | 0 |
| x | T7 | Офлайн: встроенный снимок тех же форм, явный офлайн без перезагрузки, возврат в онлайн | lead | done | 0 |
| x | T8 | Приёмка: демо-прокликивание (оба режима) + контракт/атаки + связка A-G + parity | lead | done | 0 |
| x | T9 | Вердикт, мета, сдача веткой | lead | done | 0 |
| x | T10 | T10 | lead | done | 0 |
| x | T11 | T11 | lead | done | 0 |
| x | T12 | T12 | lead | done | 0 |
| x | T13 | T13 | lead | done | 0 |
| x | T14 | T14 | lead | done | 0 |
| x | T15 | T15 | lead | done | 0 |
| x | T16 | T16 | lead | done | 0 |
| x | T17 | T17 | lead | done | 0 |
| x | T18 | T18 | lead | done | 0 |

## Сводка

- проверок (verify): 8, из них упало: 1
- ошибок: 1
- эскалаций: 0
- компакций/событий контекста: 0
- вердиктов: 4 (PASS, PASS, PASS, PASS)

## Последние ошибки

- product: E7 падала (accepted=201, live=false): бэк возвращал Nest-дефолт 201 вместо контрактных 202 на POST /scene/commands — исправлено @HttpCode(202) в scene.controlle
