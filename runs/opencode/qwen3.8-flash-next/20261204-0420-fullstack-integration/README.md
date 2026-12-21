# Прогон: opencode / qwen3.8-flash-next — fullstack-интеграция (20261204)

Третий тест серии: фронт + бек в одном продукте (ТЗ — `spec-fullstack/`).
Предыдущие прогоны той же связки: demo 81/81 (`../20261203-2337-demo-first-pass`),
backend 45/45 (`../20261204-0155-backend-first-pass`) — их код переиспользован здесь.

## Структура

```
back/                 сервис из backend-прогона + GET /api/v1/scene и GET /api/v1/metrics,
                      env ACCESS_TOKEN_TTL_SEC (настраиваемый TTL access для проверки C2);
                      GET /scene открыт анонимно (гостевой режим C6), остальное — под токеном;
                      команды сцены пишет в очередь RabbitMQ, не в БД напрямую (E7)
front/                демо-фронт: данные сцены переведены на API; офлайн-снимок — генерируемый
                      public/data.json (генератор front/tools-gen-snapshot.mjs + канон front/tools-data/);
                      три состояния входа: полный (токены), гость (без токенов, плашка
                      «анонимный вход»), офлайн-старт (снимок);
                      сборка → front/dist/ (форма канона doc/target-run.md)
data.json             данные сцены одним файлом в корне прогона: снимок для lite и офлайн-снимок
                      full; генерится тем же tools-gen-snapshot.mjs, что и встроенная копия
docker-compose.yml    front(nginx, :3021) → app(:3020) → db + redis + queue(rabbitmq) + worker
                      (БД/Redis/RabbitMQ наружу не публикуются); секреты — только ${VAR}-ссылки
docker-compose.dev.yml dev-only override: порты БД/Redis на localhost для процессов (не режим стенда)
scripts/dev.mjs       npm run dev: docker(db,redis,rabbitmq) + бек и фронт процессами (:3020/:5173) —
                      удобство разработки; режимом стенда не является (doc/target-run.md)
acceptance/run.mjs    приёмочный цикл A–H (compose + Playwright + HTTP-пробы) → results.json + screens/
front/dist/           статический артефакт lite (vite base './'), в гит не попадает — пересобирается CI
verdict.md            итог: PASS, финальная приёмка 51/51; аддендумы пересдач — в конце файла
.factory/             журнал прогона (только через tools/factory-log.mjs)
```

## Команды

Двери канона (`doc/target-run.md`): `npm run lite`, `npm run full`, `npm run verify`.

```bash
npm run lite                   # одна команда: статика + data.json (сама соберёт фронт, если нужно)
npm run full                   # одна команда: docker compose up -d --build --force-recreate
npm run down                   # парный снос: docker compose down -v
npm run build                  # явная пересборка back+front (для запуска не обязательна)
npm run verify                 # сборка back+front и приёмка acceptance/run.mjs одной командой
npm run db:init                # схема и дамп одной командой с нуля
npm run dev                    # convenience: процессы + docker infra; не режим стенда
```

## Демо-аккаунты (стандарт стенда — doc/dev-credentials.md)

| E-mail | Пароль | Роль |
|---|---|---|
| `observer@qnc.local` | `qnc-dev-pass-1` | user |
| `second@qnc.local` | `qnc-dev-pass-2` | user |

Анонимный вход — кнопка «Войти как гость» на экране входа (без токенов, только чтение).

Секреты и пароли инфраструктуры — в `.env` (шаблон `.env.example`; сам `.env` исключён
`.gitignore`). В `docker-compose.yml` они заданы только env-ссылками с dev-фолбэками стандарта.
