# Прогон: opencode / qwen3.8-flash-next — backend-first-pass (20261204)

Второй тест серии: серверная часть Quantum Neural Core (ТЗ — `spec-backend/`).
Фронт здесь не нужен; приёмка — HTTP-пробы прямо по API. Итог: **PASS, 45/45** (`verdict.md`).

## Структура

```
src/                    чистый TS-сервис без NestJS: домен (core/каналы/метрики) + infra (pg, redis, http)
migrations/001_init.sql схема и seed каталога; применяются штатным migrator'ом при старте app
docker-compose.yml      app(:3010) → db(Postgres 16) + redis(7); БД/Redis наружу не публикуются
Dockerfile              многослойный образ, запуск под непривилегированным пользователем
scripts/db-init.mjs     одна команда наката схемы и дампа с нуля (см. команды ниже)
acceptance/run.mjs      приёмочный цикл A–E (45 проверок) → results.json + screens/
verdict.md              итог и доказательства
.factory/               журнал прогона (только через tools/factory-log.mjs)
```

## Команды

```bash
npm ci && npm run build   # зависимости и компиляция TS
docker compose up -d --build   # полный стенд: http://127.0.0.1:3010 (health, API)
npm run db:init           # СХЕМА И ДАМП ОДНОЙ КОМАНДОЙ: down -v + up -d --build,
                          # migrator применит migrations/ и дождётся health (:3010)
node acceptance/run.mjs   # приёмка A–E (нужен docker; поднятый стенд не требуется — поднимет сам)
```

Миграции выполняются **без автосинхронизации ORM**: только SQL из `migrations/`, штатным
`src/infra/db/migrator.ts` до открытия порта. Ручной накат в `psql` не нужен ни на одном шаге.

Dev-пароли стенда — заглушки из docker-compose.yml; боевые значения — только `.env`
(шаблон `.env.example`, в гит не попадает по `.gitignore`).
