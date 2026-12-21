---
name: armory-init
description: Trace skill for Armory init and adoption: scaffold by script, landscape read by the model, drafts per slice (design/features/tasks), triage into ground/feature/task, idempotent re-run by hashes.
disable-model-invocation: true
---

# Трасса: init и знакомство с кодом (`init -> ландшафт -> драфты -> разбор`)

Скрипт только раскладывает каркас, сверяет хеши и записывает то, что решила модель. Что считать фичей, задачей или сиротой и куда ставить якорь — решаешь ты. Формат артефактов не придумывай: всё пишется командами ниже.

## Когда запускать

- Первый вход в проект с оверлеем (нет `armory_spec/` или пустые `features/`).
- После правок вне цикла: `status`/тик показал `sources_drift`, или `coherence` упал.
- Человек попросил «пересобери карту» или «заведи задачи из описания».

## Шаги

0. **Правила команды и оптика.** `node tools/armory.mjs trace show armory-init` — итоговая трасса с оверрайдами. Оптика траверса — `armory_spec/overrides/traversal.md`: `exclude`/`include` (глобы) и текст (что в этом проекте домен, что генерируется, куда не смотреть). Нет файла — встроенный дефолт: скрытые сегменты пути, `node_modules`/`dist`/`build`/`coverage`/`vendor`, `.gitignore`, сам движок Armory. Карта строится только по файлам, прошедшим оптику. <!-- step: overrides locked -->
1. **Сессия и роль.** `node tools/armory.mjs status` (нет сессии — `session start --role explorer`). <!-- step: session locked -->
2. **Каркас и сверка хешей.** `node tools/armory.mjs init`. Вложенный скоуп в подпапке — `init --nested` (границы: `armory scope`). Как пользоваться скоупом и настройками — `doc/armory-scopes.md`. <!-- step: init locked -->
   - Повтор безопасен: обработанное с тем же хешем пропускается, расхождения встают в `armory_spec/drafts/*.jsonl` (не ошибка, а очередь на проверку).
   - Prune идёт сам: открытая строка init, расхождение которой ушло (rehash, файл выпал из `codeRefs`, сменились Canon или конфиг), закрывается как `done` с причиной `prune: …` (счётчик `pruned=`). Твои строки (`draft add`) не трогаются.
   - Пересборка карты завершается prune (`prune_removed=`/`prune_drafted=`): `codeRefs` на файлы вне оптики, рёбра с мёртвым концом и закрытые драфты уходят с записью в `armory_spec/history/prune.jsonl`; смысловые хвосты (DoD без фичи, Canon без файлов, фича без кода и доки) встают драфтами `origin: prune` — разбери их на шаге 6.
   - Новые файлы вне `codeRefs` init не видит — сирот ищешь ты на шаге 4.
   - Переобработать всё принудительно — `init --force`.
3. **Состояние карты.** `node tools/armory.mjs coherence` и `node tools/armory.mjs discover` (сироты, Canon без проб, baseline без проб). <!-- step: map-state -->
4. **Ландшафт — читаешь сам.** Источники по порядку: <!-- step: landscape -->
   - `query --grep <слово>`, `query --domain <d>`, `query --file <path>` — что уже размечено;
   - дерево проекта, README, `doc/`, ADR, ТЗ — что заявлено; домен — смысловая область продукта (как её называет ТЗ/команда), а не технический слой (схемы, тулинг, отчёты отдельным доменом не становятся, если `traversal.md` не говорит обратного);
   - если нужна массовая выборка (все экспорты, все роуты, все md без фичи) — напиши свой codemode/regex в `.armory/tools/` (скилл `armory-rsi`) и прогони. Выборку не коммить в канон.
5. **Партия драфтов по срезам.** Каждая находка — одна строка, ключ стабильный (id фичи, путь файла, id задачи): <!-- step: drafts -->
   - `design` — файл или модуль, которому нужен якорь/владелец: `draft add --slice design --key <path> --file <path> --reason "..."`;
   - `features` — дока, ADR, раздел ТЗ, описывающий поведение: `draft add --slice features --key F-<ID> --file <doc.md> --title "..."`;
   - `tasks` — работа, которую надо сделать (из доки, из долгов discover, из описания человека): `draft add --slice tasks --key T-<ID> --title "..." [--file <path>]`.
   - Проверить очередь: `draft list --slice <slice>`.
6. **Разбор драфтов** (каждый срез своим скиллом): <!-- step: triage -->
   - `design` -> `armory-ground` (`ground --file ... --investigate|--wild`) или `graph link`;
   - `features` -> `feature add --id F-<ID> --title ... --doc ... --file ... --dod ...`, связи — `feature link`;
   - `tasks` -> `armory-task-create`: `new --from-draft T-<ID>` (задача встанет в `cold`, драфт закроется сам).
   - Ошибочно нарезанную фичу снимай целиком: `feature remove --id F-<ID>` (уйдёт с её DoD и ручными рёбрами, след — в `history/prune.jsonl`). Лишний файл у верной фичи снимай `feature unref --id F-<ID> --file <path>`.
   - Разобранное вне `new --from-draft` закрой явно: `draft done --slice <slice> --key <key>`.
7. **Снять хеши.** `node tools/armory.mjs coherence --rehash-sources` (или `adopt --level all --rehash` при первом усыновлении), затем повтор `discover`. <!-- step: rehash locked -->
8. **Сдать координатору.** `node tools/armory.mjs msg --to coordinator --text "init: N фич, M задач в cold, K драфтов pending"` и `session role --to coordinator`. Дальше `board` покажет `next:` по каждой задаче. <!-- step: handoff -->

## Задачи из описания (без обхода кода)

Человек описал работу словами — не нужен полный init. Разложи описание на задачи, каждую поставь `draft add --slice tasks`, затем `new --from-draft`. Задачи лягут в `cold`; прогрев — `armory-task-warm`.

## Границы

- Боевой код и `armory_spec/canon/**` не правишь.
- Без драфта нет фичи: `feature add` — только после того, как находка прошла через срез.
- `--force` — только по явной причине (сменился формат, человек попросил).
