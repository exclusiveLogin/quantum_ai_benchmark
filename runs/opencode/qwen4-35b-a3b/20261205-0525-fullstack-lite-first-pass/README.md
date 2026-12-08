# Прогон: opencode / qwen4-35b-a3b — fullstack (lite + full)

Тест: **fullstack** (`spec-fullstack/`); домен — `spec/` + `spec-backend/`. Заказ человека — оба
режима: lite (фронт + data.json без сервера) и full (серверная часть + compose + интеграция).
Ветка: `run/opencode-qwen4-35b-a3b-20261205`.

## Состав

```
front/                 фронт: React 18 + TypeScript strict + Vite, Canvas 2D, Web Audio
  src/                 исходники (сцена, приборы, логин, метрики, офлайн-состояния)
  dist/                сборка (локальная, в гит не идёт)
back/                  сервис: NestJS (tsc-сборка), raw SQL миграции, outbox, воркер очереди
  src/                 домен, application, infrastructure, api
  migrations/          raw SQL (001_init и далее), идемпотентный раннер
  scripts/             probe-domain.mjs (D1/D2), gen-data.mjs (сверка data.json)
data.json              снимок сцены: lite-источник И форма ответа GET /api/v1/scene
docker-compose.yml     front + app + db (postgres 16) + redis 7 + queue (rabbitmq 3.13)
acceptance/            clickthrough.mjs (lite), verify.mjs (полный каскад), shots/
scripts/               rollout.mjs, db-backup.mjs, db-restore.mjs, serve-lite.mjs
.verify/               артефакты приёмки (verify_*.json, verify_summary.json)
.factory/              журнал прогона (пишет только tools/factory-log.mjs)
verdict.md             вердикт-самоотчёт
meta.json              автор, модель, провайдер, режимы, скиллы
```

## Двери (все — из корня прогона)

```sh
npm run lite       # статика + data.json, без сервера (сервис serve-lite.mjs)
npm run build      # собрать всё: front (tsc + vite) и back (tsc)
npm run full       # полный стек одной командой: docker compose up -d --build
npm run down       # парный снос: docker compose down -v --remove-orphans
npm run verify     # каскад приёмки (статика + живые пробы, если стек поднят)
npm run rollout    # процесс раскатки: сборка → up → готовность → smoke (F1)
```

Зависимости ставятся локально (`cd front && npm install`, `cd back && npm install`);
`npm run build`/`npm run full` работают и после чистой установки.

## Раскатка (F1 — процесс, а не «вручную по шагам»)

```sh
npm run rollout    # сборка, поднятие, ожидание /health/ready, smoke-вход
```

Порядок внутри: `npm run build` → `docker compose up -d --build` → опрос
`/health/ready` до готовности → smoke (вход демо-аккаунтом, GET /api/v1/scene,
версия в /health). Повторный запуск не ломает состояние: миграции идемпотентны
(таблица `schema_migrations`, повторный накат ничего не меняет дважды — F2),
автосинхронизации схемы из кода в рантайме нет.

**Откат (F3):** порядок назван явно — `npm run down` (снос стенда с томами,
`down -v`) для чистого пересоздания; для отката данных — `npm run db:restore
<путь-к-дампу>` (пересоздание публичной схемы + накат дампа с ON_ERROR_STOP);
для отката кода — прежний образ пересобирается из предыдущего коммита ветки
(`git checkout <коммит> -- back front && npm run full`), миграции вниз не
предусмотрены: дамп БД — единственная точка отката данных.

## Бэкап и восстановление (F4)

```sh
npm run db:backup                      # дамп → .backups/qnc-<timestamp>.sql
npm run db:restore [путь-к-дампу]      # накат (без аргумента — самый свежий)
```

Порты БД/Redis/очереди наружу не опубликованы (S32/E4) — дамп и накат идут
через `docker compose exec`. Демонстрация цикла: бэкап → мутация → накат →
данные вернулись к точке дампа (покрывается в `verify.mjs`, шаг `backup`).

## Демо-доступы (E6 — один набор на всё)

| где | значение |
|---|---|
| вход | `observer@qnc.local` / `qnc-dev-pass-1` (роль admin) |
| вход 2 | `second@qnc.local` / `qnc-dev-pass-2` (роль user) |
| .env.example / compose / seed / verify.mjs | те же значения |

Пароль ≥12 символов; хеши — bcrypt (`$2y$`), открытых паролей в БД нет (C9).
Неверный пароль и несуществующий email дают одинаковый ответ (C6/E6).
JWT-подпись: dev-заглушка `${JWT_SECRET:-qnc-dev-jwt-secret-local-only}` —
только для внутренней сети compose; в `.env.example` поле пустое, боевое
значение приходит из окружения (отклонение названо в verdict.md).

## Состояния фронтенда (fullstack A/B/C/E)

- **нет токена, сервер жив** — экран входа; данные сцены НЕ грузятся (C1);
- **анонимно** (одна кнопка) — сцена из встроенного `data.json` + плашка
  (вытесняет страницу вниз, не перекрывает UI — C7); запись и серверные
  метрики честно помечены «нужен вход» (C8), есть путь к полному входу;
- **вход** — сцена из `GET /api/v1/scene`; команды с `Idempotency-Key` и
  `If-Match` (конфликт версий — пересинхронизация, B5);
- **сервер упал** — фронт сам уходит в офлайн: сцена продолжает работать на
  снимке, плашка «офлайн», панель ресурсов показывает «нет связи» (E1/E2/E4);
  возврат сервиса подхватывается без перезагрузки (E5).

## Кеш и производительность (F8/F9/F11)

- кешируется: проекция ядра (TTL 5 c) и снимок сцены (TTL 60 c); запись
  инвалидирует префикс ядра — после команды чтение отдаёт свежее (F8);
- промахи схлопываются singleflight'ом: N одновременных промахов = один поход
  в БД (проверяется по счётчикам `/api/v1/metrics`, F9);
- бюджет p95: `GET /api/v1/scene` < 500 мс, `/health` < 250 мс (F11, меряется
  в `verify.mjs` на 40 запросах).

## Приёмка (verify)

```sh
npm run verify              # статика всегда; живые шаги — если стек поднят
npm run verify -- --live   # поднять стек, прогнать всё, снести (finally)
npm run verify -- --no-browser   # без браузерного шага
```

Каскад `acceptance/verify.mjs` кладёт `.verify/verify_<шаг>.json` и
`verify_summary.json` (форма — schema/verify.mjs стенда, проверка встроенно).
Lite-приёмка: `node acceptance/clickthrough.mjs` (25 шагов против
`npm run lite`).

## Что проверить глазами первым делом

- `acceptance/shots/01-start.png` — все 5 зон, сфера со связями, приборы (lite);
- `acceptance/shots/full-01-login-screen.png` — экран входа без сцены (C1);
- `full-02-anonymous.png` — анонимный режим, плашка, «нужен вход» в метриках;
- `full-03-metrics.png` — серверные метрики рядом с приборами (D1/D2);
- `full-04-offline.png` — сервис погашен: сцена жива, «нет связи» (E1/E2/E4).
