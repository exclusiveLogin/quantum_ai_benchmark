---
name: armory-task-warm
description: Trace skill for warming an Armory task (cold or paused -> warm -> hot) and reopening an archived task as a new iteration (<id>.rN) on top of baseline.
disable-model-invocation: true
---

# Трасса: прогрев и повторное открытие (`warm -> propose -> slice -> slice plan -> ready`, `reopen`)

Переходы охраняет FSM (`node tools/armory.mjs task fsm`). Нелегальный ход CLI отбивает с подсказкой — не обходи его правкой `meta.json`.

## Когда

- Задача лежит в `cold` (заведена из драфта или из описания) и её берут в работу.
- Задача на паузе (`pause`) и к ней возвращаются.
- Задача уже в архиве (принята в baseline), а нужна доработка — только `reopen`.

## Прогрев (`cold` / пауза -> `warm` -> `hot`)

0. **Правила команды.** `node tools/armory.mjs trace show armory-task-warm --task <id>` (каскад: проект -> домен -> задача): есть оверрайды — иди по итоговой трассе. <!-- step: overrides locked -->
1. Подними задачу и прочитай бриф: `node tools/armory.mjs warm <id>`. <!-- step: warm locked -->
   Бриф собирает решения (`decisions.md`), последние handoffs, боль проб, статус слайсов, фичи по scope и дрейф их хешей, Canon и baseline DoD в зоне удара, строку `next:`.
2. <!-- step: drift --> В начале прогрева: `node tools/armory.mjs coherence --task <id> --phase warm`. Перескажи пользователю подсветку. Мутация чужой фичи, Baseline или кода — показать цепочку, не ронять прогрев из-за нового хеша и не переснимать печать. Ожидаемая мутация этой фазы — только оверлей этой задачи.
2.1. <!-- step: investigate --> **Уточнение и разведка пустот (без оверхеда на ясных задачах).** Формулируя `DoD`, слайсы и `slice plan`, проверь, хватает ли данных для подробного плана `dev` от и до:
   - если всё ясно из запроса и карты — иди сразу к шагу 3 без лишних команд;
   - если вскрылись пустоты — сначала добери ответы сам в коде, доках, Canon и `query`/`discover`;
   - если неоднозначность осталась после исследования — зафиксируй источник и вопрос `node tools/armory.mjs investigate --task <id> --source "<файл>" --question "Q1|<вопрос>"`, спроси человека (HITL) и закрой ответом `--answer "Q1|<ответ>"`. Пока есть открытые вопросы, `ready` в `hot` не пустит.
3. Критерии и глобальный Canon: `node tools/armory.mjs propose --task <id> --scope <glob> --dod "DOD-1|F-ID|описание|full|reviewScope|probe.mjs"`. Не копируй сырую фразу пользователя: формулируй проверяемый контракт. При DoD + scope задача становится `warm`. <!-- step: propose locked -->
4. Зона удара: `node tools/armory.mjs impact --task <id>`. Пересечение с чужой фичей — HITL до кода. <!-- step: impact locked -->
5. Нарезка: `node tools/armory.mjs slice --task <id> --slice "S1|...|scope|DOD-1|parallel|"`. <!-- step: slice -->
6. План для dev по каждому слайсу: `slice plan --task <id> --slice S1 --goal "..." --anchor "..." --contract "..." --step "file|что|проверка"`. <!-- step: plan -->
7. Пробы для `full` DoD — в `armory_spec/tasks/<id>/probes/*.mjs`. <!-- step: probes -->
8. Ворота: дерево чистое, кроме `.armory/` и `cleanCheck.ignore`. Иначе `ready` называет файлы и не пишет `readyAt`. `node tools/armory.mjs ready --task <id>` -> `hot`. Дальше по строке `next:` из `board` — передача в `armory-dev`. <!-- step: ready locked -->

## Повторное открытие (`archived` -> `<id>.rN`)

1. `node tools/armory.mjs reopen <id> --reason "что дорабатываем"`. <!-- step: reopen locked -->
2. <!-- step: reopen-iteration --> Появится `<id>.r2` (`.r3`, …) в `cold` с `parentTask=<id>`: scope и фичи скопированы (`--scope <a,b>` заменяет scope родителя, если итерация уходит в другие файлы), принятые DoD родителя лежат в `blastRadius`, архив и `goals/<id>.md` не тронуты.
3. <!-- step: reopen-goal --> Прочитай `armory_spec/goals/<id>.md` и продолжай с шага 3 прогрева. Новые DoD не дублируют принятые: если поведение меняется, проба baseline затеняется на диффузии (`--shadow`).

## Границы

- `warm` архивной задачи и `reopen` активной FSM запрещает.
- Пауза снимается только `warm` (или пакетным `propose --ready`); `run`/`diffuse`/`archive` на паузе отбиваются.
