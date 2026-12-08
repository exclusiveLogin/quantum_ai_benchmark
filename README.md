<div align="center">

# Quantum Neural Core — стенд сравнения моделей

**Одно ТЗ. Много моделей. Изолированные прогоны. Независимая проверка.**

[![Pages](https://github.com/exclusiveLogin/quantum_ai_benchmark/actions/workflows/pages.yml/badge.svg)](https://github.com/exclusiveLogin/quantum_ai_benchmark/actions/workflows/pages.yml)
[![версия](https://img.shields.io/badge/версия-0.5.0-2f81f7)](CHANGELOG.md)
[![тестов](https://img.shields.io/badge/тестов-3-8957e5)](doc/target-run.md)
[![режимы](https://img.shields.io/badge/режимы-lite%20%7C%20full-3fb950)](doc/run-modes.md)

[**Открыть дашборд**](https://exclusivelogin.github.io/quantum_ai_benchmark/) ·
[Зачем стенд](doc/mission.md) ·
[Протокол прогона](RUN.md) ·
[Роли](doc/roles.md) ·
[Проверки](doc/verify.md) ·
[Решения (ADR)](doc/adr/README.md)

<a href="https://exclusivelogin.github.io/quantum_ai_benchmark/dashboard/">
  <img src="doc/img/hero.png" alt="Quantum Neural Core: инспектор узлов, сцена ядра, телеметрия и приборы" width="100%">
</a>

<sub><b>Дашборд прогонов</b> — модели, проблемы формы, зачётки и страницы запусков ·
<a href="https://exclusivelogin.github.io/quantum_ai_benchmark/runs/hermes/deepseek-v4.1-flash/20261202-reference/">Живое демо эталона (<code>lite</code>, без сервера)</a></sub>

</div>

---

## Зачем этот стенд

Обычные бенчмарки просят модель решить короткую головоломку или написать одну функцию. В реальной разработке важно другое — справится ли модель с полноценным продуктом, если дать ей строгое техническое задание и проверить результат не на слово, а запуском.

Стенд проверяет две вещи:

- **Следование ТЗ** — сделано ли ровно то, что написано, без упрощений и выдуманных замен.
- **Детерминистичность** — насколько предсказуемо модель выдаёт рабочий результат от запуска к запуску.

Задача для всех одна — приложение **Quantum Neural Core** (монитор нейро-ядра: 3D-сцена на Canvas 2D, инспектор узлов, осциллограф, эквалайзер, локус, пресеты и серверная часть с базами и очередью). Все прогоны проверяются по **624 пункта приёмки** в 21 блоке DoD, а их результаты сводятся в общий ранкинг.

![Четыре оси сравнения моделей в Quantum Neural Core](doc/img/qnc-benchmark-axes.svg)

---

## Базовые принципы (до деталей)

Прежде чем смотреть на скрипты и таблицы, вот четыре правила, на которых держится весь стенд:

1. **Исполнитель не проверяет сам себя.** Если одна модель пишет код и сама ставит себе оценки, она начинает сглаживать углы. Поэтому роль разработки (`bench-dev`), машинные факты (`verify`), внутренний аудит (`bench-auditor`) и судейство (`bench-judge`) физически разделены.
2. **Связность стенда ≠ качество прогонов.** Проблемы в конкретном прогоне (например, не хватает команды запуска или битая сборка) подсвечиваются отдельно и не скрываются, но не ломают статус самого стенда.
3. **У каждого прогона — одна своя папка.** Прошедшие запуски не переписываются задним числом: новое решение — новая папка, а прошлые сохраняют версию правил, при которой их делали.
4. **Стенд — это полигон для Armory Specs.** На живых прогонах здесь обкатываются правила, которые затем уходят в отдельный пакет — подробнее в [`doc/mission.md`](doc/mission.md) и в разделе ниже.

---

## 1. Как устроена проверка (4 изолированных слоя)

![Четыре изолированных слоя проверки](doc/img/qnc-four-layers.svg)

| Слой / Роль | Кто запускает | Что видит | Куда пишет |
|---|---|---|---|
| **Исполнитель** (`bench-dev`) | агент прогона | только `spec*/`, `sandboxes/`, свою папку в `runs/` (без `audit/` и чужих прогонов) | `src/`, `.factory/`, `verdict.md`, `meta.json` |
| **Машинный каскад** (`verify`) | `npm run verify` (без ИИ) | форму папки, `data.json`, хеш-цепочку журнала, режимы, пробы + `canary` | `.verify/verify_*.json`, `reports/verify.json` |
| **Внутренний аудитор** (`bench-auditor`) | скилл / `npm run audit` | `spec*/`, `.verify/verify_*`, живое приложение (без `audit/dod/*` и `audit/datasets/*`) | `.verify/audit_*.json`, `.verify/auditor_verdict.json` |
| **Независимый судья** (`bench-judge`) | скилл / `npm run judge` | всё, включая 21 блок DoD и скрытые датасеты `audit/datasets/*` | `.verify/judge_verdict.json` → `judge_score.json` |

> [!NOTE]
> Скиллы ролей лежат в `.agents/skills/` и зеркально в `.cursor/skills/`. Использование `bench-dev` задаёт лишь границы роли, поэтому не лишает запуск статуса чистого прогона (`"skills": []` в `meta.json`). Подробно — в [`doc/roles.md`](doc/roles.md) и [`doc/verify.md`](doc/verify.md).

---

## 2. Три теста и два режима (`lite` и `full`)

Чтобы не путать предмет задачи со способом её запуска, в стенде разделены **три теста** (что строим) и **два режима доставки** (как запускаем). Всё внутри одного теста лежит в **одной папке прогона** с общим корневым `package.json`.

![Три теста и два режима доставки](doc/img/qnc-tests-and-modes.svg)

| Тест | ТЗ | Что строит модель | `modes` в мете |
|---|---|---|---|
| **Демо (`demo`)** | [`spec/`](spec/PROMPT.md) | Фронтенд на Canvas 2D без сервера | `["lite"]` |
| **Сервер (`backend`)** | [`spec-backend/`](spec-backend/PROMPT.md) | NestJS + Postgres 16 + Redis 7 + RabbitMQ, CQRS/DDD, `S1…S35` | `[]` — свой compose, не режим |
| **Связка (`fullstack`)** | [`spec-fullstack/`](spec-fullstack/PROMPT.md) | `front/` + `back/`, вход, метрики ресурсов и офлайн-снимок | `["lite", "full"]` |

- **`lite`** (`npm run lite`) — чистая статика фронтенда + `data.json` без сервера. Уходит в дашборд и на GitHub Pages.
- **`full`** (`npm run full`) — полный стек в Docker Compose (`front`, `app`, `db`, `redis`, `queue`). База и очередь настоящие; при любом выходе команды контейнеры нужно убрать за собой.

**Позвали делать прогон — ты исполнитель (`bench-dev`).** Роль не спрашивается: аудитор и судья приходят отдельной просьбой, это не пункт меню.

**Режимы не спрашиваются.** Определение одно: [`doc/run-modes.md`](doc/run-modes.md). Три ТЗ его не переопределяют.

**Ложное чтение — не развилка и не вопрос.** Фраз «сервер = режим full» и «уточни, демо или fullstack» в каноне нет. `fullstack` — имя теста. `full` — режим связки, весь продукт со фронтом. Нет теста в приглашении — один вопрос: «какой тест: `demo`, `backend` или `fullstack`?»

### Что нужно для взрослой оценки

Для `demo` достаточно браузера и Node.js. Чтобы честно гонять `backend`, `fullstack` и независимое судейство, нужны:
- **Node >= 20** — сборка фронта и CLI-инструменты стенда;
- **Docker + Compose v2** — подъём и снос полного стека с настоящими **Postgres 16**, **Redis 7** и **RabbitMQ**;
- **Chromium / Edge** — прокликивание с кадрами для аудита и приёмки;
- **Внешняя LLM-модель** — для роли независимого судьи (`bench-judge`).

> [!IMPORTANT]
> Детальный контракт структуры папок, дверей и паритета локальной раздачи с Pages вынесен в [`doc/target-run.md`](doc/target-run.md) и [`doc/run-modes.md`](doc/run-modes.md).

---

## 3. Живая песочница

Всё, что собрано в режиме `lite`, открывается прямо в браузере без установки:

| Что | Адрес |
|---|---|
| **Дашборд прогонов** | <https://exclusivelogin.github.io/quantum_ai_benchmark/> |
| Демо эталона | <https://exclusivelogin.github.io/quantum_ai_benchmark/runs/hermes/deepseek-v4.1-flash/20261202-reference/> |
| Демо `qwen3.8-flash-next` | <https://exclusivelogin.github.io/quantum_ai_benchmark/runs/opencode/qwen3.8-flash-next/20261203-2337-demo-first-pass/> |
| Демо `grok-4.7-xhigh` | <https://exclusivelogin.github.io/quantum_ai_benchmark/runs/cursor/grok-4.7-xhigh/20261204-0136-qnc/> |

<details>
<summary>Что есть внутри дашборда и на странице прогона (<code>#/run/&lt;id&gt;</code>)</summary>

- **Связь стенда и замечания разведены:** в шапке отдельно видно состояние самого стенда (`КАНОН: СВЯЗЕН`) и проблемы конкретных прогонов (`ПРОБЛЕМ В ПРОГОНАХ`), а проблемные карточки выделяются отдельно и не маскируются под зелёные.
- **Фильтры и список:** поиск по моделям, чипы по тестам/проблемам и кнопки **«развернуть все»** / **«свернуть все»** (проверяются в `node tools/selftest.mjs`).
- **Страница прогона (`#/run/<id>`):** самоотчёт и вердикт судьи, зачётка по блокам, заказанные и доставленные режимы, метаинформация с источниками, **просьбы человека** (`revisionLog`) и журнал `.factory/journal.jsonl`.

</details>

---

## 4. Быстрый старт

### Поднять дашборд локально

```bash
npm install            # зависимости стенда (zod, esbuild, playwright-core)
npm run dash           # сборка демо, отчётов, ранкинга и запуск на http://127.0.0.1:5177
```

Дополнительно: `npm run predash` (`npm run prep`) — сборка прогонов и пересчёт `reports/index.json` + `reports/ranking.json`; `npm run reports` — только пересборка отчётов и ранкинга.

### Запустить проверки, аудит и судейство

```bash
npm run verify                   # машинный каскад: связность канона + все прогоны
npm run verify -- <папка>        # проверка одного прогона -> .verify/verify_*.json
npm run audit -- <папка> --run   # пробы для аудитора -> .verify/audit_*.json
npm run judge -- <папка> --task  # пакет для судьи (DoD + скрытые датасеты)
node audit/score.mjs <папка>     # подсчёт зачётки -> .verify/judge_score.json
```

### Проверить один прогон и самопроверка стенда

```bash
# Двери в корне папки прогона: runs/<песочница>/<модель>/<прогон>/
npm run build     # собрать статику фронта и/или образ сервиса
npm run lite      # статика + data.json (без сервера)
npm run full      # только связка: весь продукт (front, app, db, redis, queue). У серверного теста этой двери нет
npm run verify    # собственная приёмка прогона

# Проверка со стороны стенда:
node tools/run.mjs --list-all
node tools/run.mjs <папка> --mode lite --check
node tools/run.mjs <папка> --mode full --check
node tools/selftest.mjs          # отчёты, связность, раздача и дашборд в браузере
node tools/selftest.mjs --live   # то же + проверка сайта на GitHub Pages
```

---

## 5. От полигона к Armory Specs

Этот стенд не просто таблица с баллами — на нём проверяются и оттачиваются правила работы с ИИ-агентами. Всё, что стабильно помогает моделям не терять ограничения и не подгонять тесты, переносится в отдельный проект **Armory Specs**.

![Траектория от полигона Quantum Neural Core к Armory Specs](doc/img/qnc-to-armory.svg)

Дальше по плану — уже существующий репозиторий
<a href="https://github.com/exclusiveLogin/armory_specs"><img src="doc/img/armory-specs-badge.svg" alt="Armory Specs" width="28" height="28" align="absmiddle"></a>
**[Armory Specs](https://github.com/exclusiveLogin/armory_specs)** (ещё готовится; можете посмотреть).

---

## Структура репозитория и правила

```text
spec/, spec-backend/, spec-fullstack/   ТЗ трёх тестов (заморожены для прогона)
runs/                                   прогоны моделей (двери по тесту: demo — build/lite, fullstack — ещё full, backend — build и compose)
audit/                                  пробы, клики, 21 блок DoD, скрытые датасеты (datasets/) и score.mjs
.agents/skills/, .cursor/skills/        3 ролевых скилла (bench-dev, bench-auditor, bench-judge)
schema/, reports/                       Zod-схемы и собранные отчёты (index.json, ranking.json, verify.json)
dashboard/                              веб-дашборд (HUD, фильтры, #/run/<id>, #/verify)
tools/                                  CLI стенда (verify, audit-layer, judge-layer, prepare, serve, selftest)
doc/                                    подробная документация стенда и ADR
sandboxes/, orchestrators/              настройки окружений и правила запуска агентов
```

> [!CAUTION]
> **Прямой пуш в `main` запрещён, а контур `audit/` закрыт от исполнителя.**
> - Новые прогоны идут в ветке `run/<агент>-<модель>-<ГГГГММДД>`, правки канона — в `canon/<тема>` от свежей `origin/main`; слияние через PR/MR.
> - Исполнитель (`bench-dev`) не читает `audit/` и чужие прогоны; аудитор (`bench-auditor`) не читает `audit/dod/*` и `audit/datasets/*`. Утечка `QNC_CANARY_*` даёт автоматический `BLOCKER`.

- Прогон ведёт журнал `.factory/journal.jsonl` с хеш-цепочкой (`node tools/factory-log.mjs check`).
- Сборка (`dist/`) и `node_modules/` в git не коммитятся; битая сборка не публикуется.

---

## Версии и подробная документация

| Поле | Значение |
|---|---|
| Текущая версия | `0.5.0` — [`package.json`](package.json) |
| История изменений | [`CHANGELOG.md`](CHANGELOG.md) |
| Что публикуется | дашборд и прогоны `lite` на GitHub Pages из `main`; серверные — не публикуются |

Версия поднимается, когда меняются требования или форма прогона, и не меняется внутри активного раунда.

| Документ | Что внутри |
|---|---|
| [doc/mission.md](doc/mission.md) | Зачем стенд, как собирается статистика и путь к Armory Specs |
| [doc/bench.md](doc/bench.md) | Описание задачи Quantum Neural Core и правила честного сравнения |
| [doc/roles.md](doc/roles.md) | Контракт ролей и матрица видимости каталогов |
| [doc/verify.md](doc/verify.md) | Три слоя проверок, каскад `verify` и артефакты `.verify/` |
| [doc/target-run.md](doc/target-run.md) | Форма папки прогона, двери и режимы `lite` / `full` |
| [doc/run-modes.md](doc/run-modes.md) | Паритет локальной раздачи с GitHub Pages |
| [doc/run-meta.md](doc/run-meta.md) | Формат `meta.json`: автор, модель, скиллы, просьбы человека |
| [doc/run-log.md](doc/run-log.md) | Журнал `.factory/journal.jsonl` и CLI `tools/factory-log.mjs` |
| [doc/metrics.md](doc/metrics.md) | Какие метрики считаются по прогонам |
| [doc/adr/README.md](doc/adr/README.md) | Архитектурные решения (ADR) |

### Лицензия

Не задана: внутренний стенд для сравнения моделей на своём железе.
