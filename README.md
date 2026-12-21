<div align="center">

# Quantum Neural Core — стенд сравнения моделей

**Одно ТЗ. Много моделей. Изолированные прогоны. Независимая проверка.**

[![Pages](https://github.com/exclusiveLogin/quantum_ai_benchmark/actions/workflows/pages.yml/badge.svg)](https://github.com/exclusiveLogin/quantum_ai_benchmark/actions/workflows/pages.yml)
[![версия](https://img.shields.io/badge/версия-0.5.0-2f81f7)](CHANGELOG.md)
[![заданий](https://img.shields.io/badge/заданий-2-8957e5)](doc/target-run.md)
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

## 2. Два задания (`lite` и `full`)

**Заданий два.** Папка прогона одна: в ней фронт, бек, `data.json` и compose. Запускается `lite` или `full`. Фронт умеет оба источника: в `lite` читает `data.json`, в `full` ходит в API и при обрыве бека возвращается к снимку.

Пакеты DoD — не задания. Их может быть много: фронт, бек, Redis, очередь, BFF, связка. Связка живёт блоком DoD, отдельного третьего задания нет. Тексты пакетов лежат в `spec/`, `spec-backend/`, `spec-fullstack/`.

![Два задания и пакеты DoD](doc/img/qnc-tests-and-modes.svg)

| Задание | Что в той же папке | `modes` |
|---|---|---|
| **`lite`** | фронт открывается статикой, данные из `data.json`, бек не поднят | `["lite"]` |
| **`full`** | compose поднимает фронт, сервис, Postgres, Redis и очередь; фронт ходит в API | `["full"]` |

- **`lite`** (`npm run lite`) — одна команда: статика фронтенда + `data.json` без сервера. Если сборки ещё нет, дверь сама ставит зависимости и собирает. Уходит в дашборд и на GitHub Pages.
- **`full`** (`npm run full`) — одна команда: полный стек в Docker Compose (`front`, `app`, `db`, `redis`, `queue`). Отдельный `npm run build` перед этим не нужен. База и очередь настоящие; при любом выходе команды контейнеры нужно убрать за собой.

**Позвали делать прогон — ты исполнитель (`bench-dev`).** Роль не спрашивается: аудитор и судья приходят отдельной просьбой, это не пункт меню.

**Режимы не спрашиваются.** Задание не спрашивается, если оно названо: задание и есть `lite` или `full`. Определение одно: [`doc/run-modes.md`](doc/run-modes.md). Пакеты DoD его не превращают в третье задание.

**Ложное чтение — не развилка и не вопрос.** Фраз «сервер = режим full», «есть третье задание fullstack» и «уточни, демо или fullstack» в каноне нет. Нет задания в приглашении — один вопрос: «`lite` или `full`?»

### Что нужно для взрослой оценки

Для `lite` достаточно браузера и Node.js. Чтобы честно гонять `full` и независимое судейство, нужны:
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
npm run lite      # одна команда: статика + data.json (без сервера; сама соберёт, если нужно)
npm run full      # одна команда: весь продукт (front, app, db, redis, queue). У lite-прогона этой двери нет
npm run down      # парный снос full
npm run build     # явная пересборка; для запуска lite/full не обязательна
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
spec/, spec-backend/, spec-fullstack/   пакеты DoD: фронт, бек, связка (не задания)
runs/                                   прогоны моделей (двери: lite — npm run lite; full — ещё npm run full и npm run down)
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
