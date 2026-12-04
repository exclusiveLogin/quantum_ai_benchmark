# Прогон: opencode / qwen3.8-flash-next — fullstack-интеграция (20261204)

Третий тест серии: фронт + бек в одном продукте (ТЗ — `spec-fullstack/`).
Предыдущие прогоны той же связки: demo 81/81 (`../20261203-2337-demo-first-pass`),
backend 45/45 (`../20261204-0155-backend-first-pass`) — их код переиспользован здесь.

## Структура

```
back/                 сервис из backend-прогона + GET /api/v1/scene и GET /api/v1/metrics,
                      env ACCESS_TOKEN_TTL_SEC (настраиваемый TTL access для проверки C2)
front/                демо-фронт: данные сцены переведены на API; офлайн — src/data/snapshot.json
                      (генератор front/tools-gen-snapshot.mjs + канон front/tools-data/);
                      сборка → front/dist/ (форма канона doc/target-run.md)
data.json             данные сцены одним файлом в корне прогона: снимок для lite и офлайн-снимок
                      full; генерится тем же tools-gen-snapshot.mjs, что и встроенная копия
docker-compose.yml    front(nginx, :3021) → app(:3020) → db + redis (наружу не публикуются)
docker-compose.dev.yml dev-only override: порты БД/Redis на localhost для процессов (не режим стенда)
scripts/dev.mjs       npm run dev: docker(db,redis) + бек и фронт процессами (:3020/:5173) —
                      удобство разработки; режимом стенда не является (doc/target-run.md)
acceptance/run.mjs    приёмочный цикл A–H (compose + Playwright + HTTP-пробы) → results.json + screens/
front/dist/           статический артефакт lite (vite base './'), в гит не попадает — пересобирается CI
verdict.md            итог: PASS; аддендум пересдачи под канон формы — в конце файла
.factory/             журнал прогона (только через tools/factory-log.mjs)
```

## Команды

```bash
docker compose up -d --build   # full-режим: http://127.0.0.1:3021 (фронт), :3020 (бек напрямую)
npm run db:init                # схема и дамп одной командой с нуля: down -v + up -d --build,
                               # migrator применит back/migrations/ и дождётся health (:3020)
node tools/run.mjs <папка> --mode lite --check    # lite-режим стендом: раздача front/dist + data.json
node tools/run.mjs <папка> --mode full --check    # full-режим стендом: compose валиден, сервисы на месте
npm run dev                    # convenience: бек :3020 + vite :5173 (БД/Redis в docker); не режим стенда
npm run build                  # back tsc + front vite → front/dist/
node acceptance/run.mjs        # приёмка A–H (нужны docker и браузер Playwright/chromium)
```

Dev-пароли стенда — заглушки из docker-compose.yml; боевые значения — только `.env`
(шаблон `.env.example` в репозитории, сам `.env` исключён `.gitignore`).
