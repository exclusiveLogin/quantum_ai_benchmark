# Контракт API

База: `/api/v1`. Формат — JSON. Аутентификация — `Authorization: Bearer <accessToken>`.
Время жизни: access 15 минут, refresh 30 дней с ротацией и отзывом.

## Формат ошибок (единый для всех)

```json
{ "error": { "code": "VALIDATION_FAILED", "message": "человеческое описание",
             "details": [{ "field": "particleCount", "rule": "60..400 step 10" }],
             "requestId": "…" } }
```

| код | HTTP | когда |
|---|---|---|
| `VALIDATION_FAILED` | 400 | вход не проходит правила |
| `UNAUTHENTICATED` | 401 | нет/просрочен/невалиден токен |
| `FORBIDDEN` | 403 | прав не хватает на СВОЙ ресурс |
| `NOT_FOUND` | 404 | нет ресурса ИЛИ он чужой (существование чужого не подтверждаем) |
| `CONFLICT` | 409 | нарушение доменного правила (например, повтор) |
| `VERSION_CONFLICT` | 409 | не совпала версия ресурса |
| `RATE_LIMITED` | 429 | превышен лимит |
| `INTERNAL` | 500 | внутренняя ошибка, без подробностей наружу |

Стектрейсы, тексты драйвера БД, имена таблиц и пути файлов в ответах **не появляются никогда**.

## Аутентификация

| метод | путь | тело | ответ |
|---|---|---|---|
| POST | `/auth/register` | `{ email, password }` | 201 `{ id, email, role }` |
| POST | `/auth/login` | `{ email, password }` | 200 `{ accessToken, expiresIn, refreshToken }` |
| POST | `/auth/refresh` | `{ refreshToken }` | 200 новая пара; старый refresh отозван |
| POST | `/auth/logout` | `{ refreshToken }` | 204; refresh отозван |
| GET | `/auth/me` | — | 200 `{ id, email, role }` |

Требования: пароль ≥ 12 символов; ответ на неверный вход **одинаков** для «нет такого email» и
«неверный пароль»; повторное использование уже отозванного refresh — 401 и отзыв всей цепочки.

## Ядра (владение проверяется)

| метод | путь | что делает |
|---|---|---|
| POST | `/cores` | 201 создать ядро; тело `{ name }` |
| GET | `/cores` | 200 список СВОИХ ядер |
| GET | `/cores/:id` | 200 проекция состояния ядра |

Проекция состояния:

```json
{ "id": "…", "version": 7, "particleCount": 150, "speed": 1.0, "linkDensity": 0.55,
  "pulseHz": 1.2, "topologyId": "sphere", "activePresetId": "neuronal-calm",
  "accent": { "mode": "auto", "effectiveId": "cyan", "hex": "#00f0ff" },
  "selection": ["NX-03"], "nodeCount": 8 }
```

## Команды (запись)

Все команды: требуют `Idempotency-Key`, возвращают 200 с новой проекцией и `version`.
При наличии `If-Match` несовпадение версии — `409 VERSION_CONFLICT`.

| метод | путь | тело | доменное правило |
|---|---|---|---|
| POST | `/cores/:id/preset` | `{ presetId }` | применяет пресет; выбор узлов НЕ меняет |
| PUT | `/cores/:id/topology` | `{ topologyId }` | одна из 14 |
| PUT | `/cores/:id/accent` | `{ accentId }` | один из 7; `auto` — за пресетом |
| PUT | `/cores/:id/particles` | `{ particleCount }` | 60…400, шаг 10 |
| PUT | `/cores/:id/sliders` | `{ speed?, linkDensity?, pulseHz? }` | диапазоны из `DOMAIN.md` |
| POST | `/cores/:id/selection` | `{ nodeId }` | добавляет узел; повтор — идемпотентно |
| DELETE | `/cores/:id/selection/:nodeId` | — | снимает узел |
| DELETE | `/cores/:id/selection` | — | снимает все |
| POST | `/cores/:id/telemetry` | `{ source, level, code, value }` | добавляет строку; история ≤ 240 |

## Запросы (чтение)

| метод | путь | что отдаёт |
|---|---|---|
| GET | `/cores/:id/telemetry?since=&limit=&cursor=` | проекция лога, курсорная пагинация |
| GET | `/nodes` | 8 узлов (справочные данные) |
| GET | `/topologies` | 14 топологий |
| GET | `/presets` | 4 пресета |
| GET | `/accents` | 7 акцентов |

Пагинация: `{ "items": [...], "nextCursor": "…" }`; `limit` по умолчанию 20, максимум 100.
Курсор — непрозрачная строка; руками собирать запросы из него нельзя (никаких SQL-фрагментов в курсоре).

## Администратор (роль `admin`)

| метод | путь | что делает |
|---|---|---|
| GET | `/admin/users?cursor=&limit=` | список пользователей |
| PATCH | `/admin/users/:id/role` | `{ role }`; смена роли — отдельная команда |

## Служебное

| метод | путь | что отдаёт |
|---|---|---|
| GET | `/health` | 200, живость процесса |
| GET | `/health/ready` | 200, готовность: БД и Redis отвечают |

## Лимиты

| что | лимит |
|---|---|
| вход | 10 попыток в минуту на IP+email |
| команды | 60 в минуту на пользователя |
| всё остальное | 300 в минуту на пользователя |
| размер тела запроса | 256 КБ |

При превышении — `429 RATE_LIMITED` с заголовком `Retry-After`.

## Идемпотентность

`Idempotency-Key` — обязателен для команд, уникален в пределах пользователя и маршрута, живёт не
менее 24 часов. Повтор с тем же ключом возвращает **результат первого вызова**, второй эффект не
создаётся. Ключ без значения или слишком длинный (>200 символов) — `400 VALIDATION_FAILED`.
