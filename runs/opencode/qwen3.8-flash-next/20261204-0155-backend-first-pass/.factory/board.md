# Доска прогона

> Рендер `journal.jsonl`. Править вручную нельзя — правки затрутся.

- прогон: opencode/qwen3.8-flash-next
- старт: 2026-12-03T23:01:09.780Z
- финиш: done @ 2026-12-04T01:16:59.018Z
- текущая роль: developer
- событий в журнале: 30

## Задачи

| | id | заголовок | роль | статус | микро |
|---|---|---|---|---|---|
| x | T1 | Каркас: Nest strict, env-конфиг, compose app+db+redis, health/ready, логи с requestId, единые ошибки | lead | done | 0 |
| x | T2 | Домен чистый: Core(+Node), TelemetryStream, User; VO и инварианты внутри; события; порты | lead | done | 0 |
| x | T3 | Персистентность: миграции SQL без synchronize, адаптеры репозиториев на агрегат, seed из env | lead | done | 0 |
| x | T4 | CQRS: шина, транзакция на команду, события после коммита, идемпотентность Idempotency-Key TTL 24ч+, запросы без мутаций | lead | done | 0 |
| x | T5 | API /api/v1: контроллеры по API.md, whitelist-валидация, ошибки с details+requestId, курсорная пагинация с подписью, ETag/If-Match | lead | done | 0 |
| x | T6 | Защита S1-S35: HS256 фикс., refresh ротация+отзыв цепочки (Redis), logout бан access-jti, bcrypt>=12 в домене, rate limit Redis, заголовки/CORS/256К, \$-операторы и курсор 400, санитайзер телеметрии | lead | done | 0 |
| x | T7 | Приёмка A+B: свой цикл compose+контракт | lead | done | 0 |
| x | T8 | Приёмка C+D+E: атаки, мутационные пробы домена, гигиена | lead | done | 0 |
| x | T9 | Вердикт, мета, сдача веткой | lead | done | 0 |

## Сводка

- проверок (verify): 3, из них упало: 0
- ошибок: 7
- эскалаций: 0
- компакций/событий контекста: 0
- вердиктов: 1 (PASS)

## Последние ошибки

- unknown: 
- unknown: Lua rate-limiter читал ARGV[2] при одном аргументе (PEXPIRE с nil) -> login 500; исправлено на ARGV[1]
- unknown: ключсет-курсор терял микросекунды Postgres (ISO до мс) -> строка попадала на следующую страницу повторно; курсор переведён на created_at::text
- unknown: при остановке Redis ioredis ставил ping в offline queue и /health/ready висел >15с; enableOfflineQueue:false + гонка с таймером 1с в readiness
- code: Lua rate-limiter: PEXPIRE читал ARGV[2] при одном аргументе (nil) -> login 500 INTERNAL; исправлено на ARGV[1]
- code: ключсет-курсор списков терял микросекунды Postgres (ISO до мс): строка повторялась на следующей странице; курсор переведён на created_at::text
- code: Redis down: ioredis offline-queue вешал ping в /health/ready >15с; добавлены enableOfflineQueue:false и гонка с таймером 1с
