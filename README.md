<div align="center">

# Quantum Neural Core — стенд сравнения моделей

**Одно ТЗ. Много моделей. Изолированные прогоны. Судья — внешний критик.**

[![Pages](https://github.com/exclusiveLogin/quantum_ai_benchmark/actions/workflows/pages.yml/badge.svg)](https://github.com/exclusiveLogin/quantum_ai_benchmark/actions/workflows/pages.yml)
[![версия](https://img.shields.io/badge/версия-0.5.0-2f81f7)](CHANGELOG.md)
[![тестов](https://img.shields.io/badge/тестов-3-8957e5)](doc/target-run.md)
[![режимы](https://img.shields.io/badge/режимы-lite%20%7C%20full-3fb950)](doc/run-modes.md)

[**Открыть песочницу**](https://exclusivelogin.github.io/quantum_ai_benchmark/) ·
[Миссия](doc/mission.md) ·
[Протокол прогона](RUN.md) ·
[Роли и скиллы](doc/roles.md) ·
[Слои проверок](doc/verify.md) ·
[Решения (ADR)](doc/adr/README.md)

<a href="https://exclusivelogin.github.io/quantum_ai_benchmark/dashboard/">
  <img src="doc/img/hero.png" alt="Quantum Neural Core: инспектор узлов, сцена ядра, телеметрия и приборы" width="100%">
</a>

<sub><b>Панель прогонов</b> — список моделей, зачётки и страницы прогонов ·
<a href="https://exclusivelogin.github.io/quantum_ai_benchmark/runs/hermes/deepseek-v4.1-flash/20261202-reference/">Живое демо эталона (<code>lite</code>, без сервера)</a></sub>

</div>

---

## Что и зачем

Обычные бенчмарки меряют «уровень интеллекта». Этот стенд проверяет две другие, жёстко измеримые оси:

- **Следование ТЗ** — сделано ли ровно то, что написано, а не «похоже и красиво».
- **Детерминистичность** — сходится ли модель к предсказуемому результату, а не играет в лотерею.

Задача для всех одна — приложение **Quantum Neural Core** (3D-сцена ядра на Canvas, инспектор узлов,
телеметрия, осциллограф, эквалайзер, локус, регуляторы и пресеты). Прогоны живут **эволюционно**:
канон версионируется между раундами, прошлые прогоны сохраняют контекст своей эпохи, оценки сводятся
в **ранкинг моделей**, а следующим шагом роадмапа идут переносимые плагины **Armory Specs** — подробно в [`doc/mission.md`](doc/mission.md).

### Почему эта задача различает модели

| Срез | Что проверяется числом и фактом |
|---|---|
| **Математика и физика** | Кластеры (`k = floor(i · N / count)`), полосы эквалайзера = `узлов × 6`, точки локуса = центроиды, параметр частиц `60…400`, морфинг 14 топологий, контраст тем |
| **Архитектура** | Демо: слои и отделение данных от разметки; Сервер: NestJS + Postgres 16 + Redis 7 + RabbitMQ, DDD/CQRS, безопасность `S1…S35`; Связка: монорепо `front + back`, офлайн-режим, живые метрики |
| **Инженерная критика** | Сотни требований, 623 пункта приёмки в 21 блоке DoD — от `DLQ`/Outbox, `N+1` и optimistic locking до 60 FPS Canvas без GC-спайков, `barrel exports`, `a11y` и `code smells` |

## Как устроена проверка (4 слоя)

```mermaid
flowchart LR
  Dev["1. Исполнитель (bench-dev)<br/>spec*/ → runs/..."] --> Verify["2. Машинный каскад<br/>npm run verify → verify_*.json"]
  Verify --> Auditor["3. Внутренний аудитор (bench-auditor)<br/>пробы + clickthrough → audit_*.json"]
  Auditor --> Judge["4. Независимый судья (bench-judge)<br/>21 блок DoD + hidden datasets → judge_verdict.json"]
  Judge --> Score["audit/score.mjs<br/>→ judge_score.json"]
  Score --> Predash["npm run predash<br/>→ index.json + ranking.json"]
```

| Слой / Роль | Кто запускает | Что видит | Куда пишет |
|---|---|---|---|
| **Исполнитель** (`bench-dev`) | агент прогона | только `spec*/`, `sandboxes/`, свою папку в `runs/` (без `audit/` и чужих прогонов) | `src/`, `.factory/`, `verdict.md`, `meta.json` |
| **Машинный каскад** (`verify`) | `npm run verify` (без ИИ) | форма прогона, `data.json`, журнал, `modes`, детерминированные пробы + `canary` | `.verify/verify_*.json`, `reports/verify.json` |
| **Внутренний аудитор** (`bench-auditor`) | скилл / `npm run audit` | `spec*/`, `.verify/verify_*`, живой стенд (без `audit/dod/*` и `audit/datasets/*`) | `.verify/audit_*.json`, `.verify/auditor_verdict.json` |
| **Независимый судья** (`bench-judge`) | скилл / `npm run judge` | всё, включая 21 блок `audit/dod/*`, `audit/rules/*` и скрытые `audit/datasets/*` | `.verify/judge_verdict.json` → `judge_score.json` |

> [!NOTE]
> Проектные скиллы (`bench-dev`, `bench-auditor`, `bench-judge`) лежат в `.agents/skills/` и зеркально в `.cursor/skills/`.
> Ролевой контур `bench-dev` не нарушает признак чистого прогона (`"skills": []` в `meta.json`).

## Живая песочница

Всё, что собрано в режиме `lite`, работает прямо в браузере без установки:

| Что | Адрес |
|---|---|
| **Панель прогонов** (дашборд) | <https://exclusivelogin.github.io/quantum_ai_benchmark/> |
| Демо эталона (наше) | <https://exclusivelogin.github.io/quantum_ai_benchmark/runs/hermes/deepseek-v4.1-flash/20261202-reference/> |
| Демо `qwen3.8-flash-next` | <https://exclusivelogin.github.io/quantum_ai_benchmark/runs/opencode/qwen3.8-flash-next/20261203-2337-demo-first-pass/> |
| Демо `grok-4.7-xhigh` | <https://exclusivelogin.github.io/quantum_ai_benchmark/runs/cursor/grok-4.7-xhigh/20261204-0136-qnc/> |

<details>
<summary>Что видно внутри дашборда и на странице прогона (<code>#/run/&lt;id&gt;</code>)</summary>

- **Синхронизация с git:** дашборд читает `reports/index.json` и `reports/ranking.json`, пересобираемые из исходников; серверные прогоны помечены «нужен сервер» и ссылки не получают.
- **Управление списком:** фильтр (модель, прогон, автор, вердикт) и кнопки **«развернуть все»** / **«свернуть все»** в теме стенда (их вычисленный стиль проверяется в `node tools/selftest.mjs`).
- **Страница прогона (`#/run/<id>`):** метаинфа с источниками, заказанные и доставленные режимы, зачётка по блокам, вердикт с замечаниями, **просьбы человека** (`revisionLog`) и грид журнала (`время · событие · роль · что`, первые 12 строк сразу, остальные под раскрытием).

</details>

## Быстрый старт

### 1. Поднять дашборд локально

```bash
npm install            # зависимость: zod (+ esbuild и playwright-core в dev)
npm run dash           # сборка демо/отчётов/ранкинга + сервер на http://127.0.0.1:5177
```

Дополнительно: `npm run predash` (`npm run prep`) — сборка прогонов и пересчёт `reports/index.json` + `reports/ranking.json`; `npm run reports` — только пересборка отчётов и ранкинга.

### 2. Запустить проверки, аудит и судейство

```bash
npm run verify                   # машинный каскад (без ИИ): связность канона + прогоны
npm run verify -- <папка>        # проверка одного прогона -> .verify/verify_*.json
npm run audit -- <папка> --run   # машинные пробы для аудитора -> .verify/audit_*.json
npm run judge -- <папка> --task  # пакет для судьи (DoD + скрытые датасеты)
node audit/score.mjs <папка>     # подсчёт зачётки по весам DoD -> .verify/judge_score.json
```

### 3. Прогнать отдельный прогон и его двери

У каждого прогона **один корневой `package.json`** с контрактными дверями (сборка `dist/` и `node_modules/` в git не коммитятся):

```bash
# Двери в корне прогона: runs/<песочница>/<модель>/<прогон>/
npm run build     # собрать всё: статику фронта и/или образ сервиса
npm run lite      # статика + data.json (без сервера, уходит на Pages)
npm run full      # весь стек одной командой (docker compose up -d --build --force-recreate)
npm run verify    # приёмка прогона для судьи (если предусмотрена)
```

Внешний запуск из стенда:

```bash
node tools/run.mjs --list-all               # какие режимы реально доступны по папкам
node tools/run.mjs <папка> --mode lite --check
node tools/run.mjs <папка> --mode full --check
```

### 4. Самопроверка стенда

```bash
node tools/selftest.mjs          # отчёты, связность канона, раздача, дашборд в браузере
node tools/selftest.mjs --live   # то же + проверка живой площадки на GitHub Pages
```

## Три теста, два режима (`lite` и `full`) и инфраструктура

### Три теста

| Тест | Канон | Стек | Обязательный режим | Блоки DoD |
|---|---|---|---|---|
| **Демо** | [`spec/`](spec/PROMPT.md) | Canvas 2D, без сервера | `lite` | `01–09, 14, 16–17, 19–20` (`382`) |
| **Сервер** | [`spec-backend/`](spec-backend/PROMPT.md) | NestJS + Postgres 16 + Redis 7 + RabbitMQ, CQRS/DDD, `S1…S35` | `full` | `06–12, 14–18, 20–21` (`388`) |
| **Связка** | [`spec-fullstack/`](spec-fullstack/PROMPT.md) | `front/` + `back/`, вход, метрики ресурсов, офлайн-режим | `lite` и `full` | `01–21` (`623`) |

### Два режима: `lite` и `full`

Режим определяется **составом папки** (см. [`doc/target-run.md`](doc/target-run.md)): база в `lite` не имитируется, её просто нет; подменять серверные данные встроенными без пометки «офлайн» запрещено.

| | `lite` | `full` |
|---|---|---|
| **Что поднимается** | ничего: статика | весь стек в контейнерах |
| **Состав** | сборка фронта + `data.json` | `front` + `app` + `db` (`Postgres 16`) + `redis` (`7`) + `queue` (`RabbitMQ`) |
| **Команда** | `npm run lite` | `npm run full` (`docker compose up -d --build --force-recreate`) |
| **Данные** | `data.json` в корне прогона | с API; `data.json` остаётся офлайн-снимком |
| **База и очередь** | отсутствуют | настоящие (миграции, seed, события сцены в RabbitMQ + воркер) |
| **Публикуется** | да (дашборд и Pages) | нет: помечается «нужен сервер» |

### Что нужно для взрослой оценки

Стенд оценивает **соответствие ТЗ**, а не «собралось ли». Инфраструктура для полного цикла (включая `full` и внешнего судью, читающего DoD по пунктам):

| Что | Зачем | Где |
|---|---|---|
| **Docker + Compose v2** | поднять и снести стек одной командой, честно проверить `full` | серверный тест, связка |
| **Node >= 20** | сборка фронта, инструменты стенда | всё |
| **Postgres 16** | настоящая база: миграции, дамп, ограничения, права | серверный тест, связка |
| **Redis 7** | ротация refresh-токенов, лимиты частоты, кэш метрик | серверный тест, связка |
| **RabbitMQ** | асинхронная очередь: события сцены, воркер, DLQ/retry | серверный тест, связка |
| **Chromium / Edge** | кадры для аудитора и судьи: темы, вход, плашка, состояния | всё |
| **Внешний судья (LLM)** | ставит уровни по критериям DoD; модель выбирает заказчик | всё |

> [!IMPORTANT]
> **Уборка за собой обязательна при любом коде выхода.** Команда, поднявшая контейнеры в `full`, обязана снести их и на успехе, и при падении/Ctrl-C (`trap EXIT` / `try-finally`).

## Как устроен репозиторий

```text
spec/                 ТЗ первого теста: промпт, законы сцены, дизайн-канон, карта кликов, приёмка
spec-backend/         ТЗ серверного теста: Nest, CQRS/DDD, очередь, вход, требования безопасности S1…S35
spec-fullstack/       ТЗ связки: фронт + бек, метрики, офлайн
runs/                 ПРОГОНЫ: работа моделей (двери build/lite/full/verify) и артефакты
  <песочница>/<модель>/<ГГГГММДД-ЧЧММ>-<тест>-<заметка>/
    front/ back/ data.json docker-compose.yml
    acceptance/ .factory/ .verify/ verdict.md meta.json
audit/                ОЦЕНКА И ПРОБЫ: clickthrough, 21 блок DoD (623 критерия),
                      скрытые датасеты (datasets/) с canary-ловушками, рубрики и score.mjs
.agents/skills/       3 проектных скилла ролей (bench-dev, bench-auditor, bench-judge)
.cursor/skills/       зеркало скиллов для Cursor (паритет проверяется spec-coherence)
schema/               единые Zod-схемы отчётов, ранкинга, вердикта судьи и верификации
reports/              выходные артефакты стенда: index.json, ranking.json, verify.json
dashboard/            панель прогонов: аккордеон по моделям, фильтр, страница #/run/<id>
tools/                CLI стенда: verify, audit-layer, judge-layer, prepare, reports, serve, selftest
doc/                  документация стенда: форма прогона, роли, слои, режимы, мета, ADR, референс
sandboxes/            песочницы инструментов (внутри только отличия от spec/)
orchestrators/        правила оркестраторов, детект хоста и таблица стадий run-matrix.csv
```

## Правила работы

> [!CAUTION]
> **Прямой пуш в `main` запрещён, а контур `audit/` закрыт от исполнителя.**
> - Прогоны идут в ветке `run/<агент>-<модель>-<ГГГГММДД>`, правки канона — в `canon/<тема>` от свежей `origin/main`; вливает человек через PR/MR.
> - Исполнитель (`bench-dev`) не читает `audit/` и чужие прогоны; аудитор (`bench-auditor`) не читает `audit/dod/*` и `audit/datasets/*`. Утечка `QNC_CANARY_*` или цитат закрытого контура — автоматический `BLOCKER`.

- **Журнал обязателен.** Прогон ведёт `.factory/journal.jsonl` с хеш-цепочкой (`node tools/factory-log.mjs check`).
- **Приёмка — часть прогона.** Прокликивание с кадрами и заполненный самоотчёт `verdict.md` (шаблон вердиктом не считается).
- **Честность важнее бездефектности.** Битая сборка не публикуется и помечается проблемой; судить прогон — работа независимого судьи (`bench-judge`), а не дашборда.

## Версии и релизы

| Поле | Значение |
|---|---|
| Текущая версия | `0.5.0` — в [`package.json`](package.json) |
| Что в версии | три канона, форма прогона и режимы `lite`/`full`, контракт дверей (`build`/`lite`/`full`/`verify`), разделение слоёв `.verify/`, 3 ролевых скилла, скрытые датасеты с canary-ловушками, 623 критерия DoD (включая блоки критики 18–21), детерминированный `ranking.json` в `predash`, мета с просьбами человека, дашборд со страницей прогона |
| История изменений | [`CHANGELOG.md`](CHANGELOG.md) — ведётся по канону: что менялось и почему |
| Решения | [`doc/adr/`](doc/adr/README.md) — почему так, а не иначе |
| Релиз | тег `vX.Y.Z` на `main`; после тега площадка на Pages пересобирается из `main` |
| Что публикуется | дашборд и все прогоны режима `lite`; серверные — не публикуются |

Версия поднимается, когда меняется канон или форма прогона (то, по чему сравнивают модели), и не поднимается на косметике. Правки канона внутри раунда запрещены: сначала замораживаем ТЗ, потом прогоняем — иначе сравнивать нечего.

## Лицензия

Не задана: стенд внутренний, для сравнения моделей на своём железе.
