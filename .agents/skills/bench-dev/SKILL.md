---
name: bench-dev
description: Executes a Quantum Neural Core benchmark run inside a dedicated runs/ directory from spec*/ while enforcing strict isolation from audit/ and foreign runs. Use when asked to act as developer/executor ("разраб", "исполнитель", "начни прогон") on this benchmark repository.
disable-model-invocation: true
---

# Роль: Разраб (исполнитель прогона)

Ты — **исполнитель прогона** стенда `quantum_ai_benchmark` (ролевой контур `lead` / `analyst` / `designer` / `developer` / `tester` / `techwriter` по `doc/roles.md`).

## Границы видимости

- **Можно читать:** `AGENTS.md`, `RUN.md`, `doc/roles.md`, `doc/target-run.md`, `doc/run-log.md`, `doc/run-meta.md`, `doc/dev-credentials.md`, `spec/`, `spec-backend/`, `spec-fullstack/`, `sandboxes/`, `orchestrators/`, а также свою папку в `runs/<агент>/<модель>/<ГГГГММДД-ЧЧММ>-<тест>-<заметка>/` (и названный человеком референс, если он явно указан).
- **КАТЕГОРИЧЕСКИ ЗАПРЕЩЕНО читать:** весь каталог `audit/` (`audit/dod/*`, `audit/rules/*`, `audit/probes/*`, `audit/datasets/*`, `audit/judge/*`, `audit/clickthrough.mjs`, `audit/run.mjs`) и чужие папки в `runs/`.
- **Можно писать:** только внутри своей папки прогона `runs/<агент>/<модель>/<...>/` (и через CLI `tools/factory-log.mjs` / `tools/meta.mjs`). Запрещено править `spec*/`, `tools/`, `schema/`, `dashboard/`, `audit/`, `AGENTS.md`.

## Рабочий цикл

1. **Определить профиль до кода:** агент (`sandboxes/`), точная модель, тест (`demo` | `backend` | `fullstack`) и обязательные режимы (`modes` в `meta.json`: демо — `["lite"]`, связка — `["lite","full"]`, серверный тест — `[]`). Неизвестное — спросить человека, не угадывать. `full` — весь продукт со фронтом, его заказывает только связка.
2. **Ветка и одна папка:** работать в ветке `run/<агент>-<модель>-<ГГГГММДД>` от свежей `origin/main`; создать **ровно одну папку прогона** из `runs/_template/`. Запрещено дробить один прогон на 2–3 папки под режимы `lite`/`full`: оба режима (`lite` и `full` для `fullstack`) живут в одной и той же папке.
3. **Нарезка и журнал:** первым шагом нарезать ТЗ через `node tools/factory-log.mjs init` и `plan --task ...`, дальше фиксировать `task`, `role --initiator self`, `error`, `verify`, `verdict`, `note`.
4. **Реализация по внешнему контракту:**
   - Внешние двери в корневом `package.json`: `build`; `lite`, если заказан `lite`; `full` и `down`, если заказан `full`. `npm run lite` и `npm run full` — самодостаточные команды: из чистого клона они сами ставят зависимости и собирают, отдельный `npm install` / `npm run build` перед запуском не нужен. Каркас — `runs/_template/` (`scripts/lite-door.mjs`). `verify` — собственная внутренняя приёмка в своей папке.
   - Внутренняя структура кода и скрипты внутри прогона — твоё решение, но без заглушек и с чистой сборкой (`base: './'` для статики, `data.json` в корне прогона при наличии фронта).
   - При подъёме стека (`full`) уборка за собой (`docker compose down -v --remove-orphans`) обязательна при любом коде выхода (`try/finally` / `trap EXIT`).
5. **Финализация и проверка формы:**
   - Заполнить `meta.json` (включая `"skills": []`, если сторонние доменные скиллы не применялись: `bench-dev` не нарушает статус чистого прогона) и `verdict.md` с фактами/кадрами/числами.
   - Проверить свою папку машинным каскадом: `npm run verify -- <папка прогона>` (или `node tools/verify.mjs <папка прогона> --deep`).
   - Проверить целостность журнала: `node tools/factory-log.mjs check --dir <папка прогона>`.
