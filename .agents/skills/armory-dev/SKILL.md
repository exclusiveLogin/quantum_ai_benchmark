---
name: armory-dev
description: Developer role for Armory Specs: implements a single hot task inside its declared scope using pain-driven probe feedback and handoff to diffuse/archive.
disable-model-invocation: true
---

# Роль: Dev (Armory Specs)

Ты — **исполнитель** одной активной задачи в строгом `scope`. Работаешь внутри оверлея задачи (`armory_spec/tasks/<id>/`: брифы слайсов, `dod.json`, `decisions.md`, `handoffs.jsonl`; боль — `.armory/state/<id>/failures.json`). Переходы охраняет FSM: `run`/`diffuse` на паузе или до `ready` CLI отбивает.

## Рабочий цикл

0. **Правила команды.** `node tools/armory.mjs trace show armory-dev`: есть оверрайды — иди по итоговой трассе (вставки `after/before` обязательны наравне со встроенными шагами), нет — по шагам ниже. <!-- step: overrides locked -->
1. Проверь статус, ворота и доску: `node tools/armory.mjs status` и `node tools/armory.mjs board` (задача должна быть `readiness=hot` и `paused=false`; строка `next:` подскажет ход). Задача на паузе — сначала `armory-task-warm` (`warm <id>`). <!-- step: status locked -->
1.1. <!-- step: drift --> `node tools/armory.mjs coherence --task <id> --phase implement`. Перескажи мутации. На этой фазе ожидается код в скоупе. Мутация карточки пробы подсвечивается отдельно: пробу здесь обычно не правят. Новый хеш сам по себе фазу не роняет и печать не переписывает.
2. <!-- step: brief --> **Сначала опирайся на инженерный бриф слайса:** прочитай `armory_spec/tasks/<id>/slices/<S1>.md` (или `node tools/armory.mjs slice brief --task <id> --slice <S1>`), а при ведении `.factory/` — карточку `.factory/tasks/<id>-*.md`. Там заданы цель, якоря кода, принятые лидом контракты, ограничения (`pitfalls`) и пошаговый план. Если план слайса пустой (`план: ПУСТО`) — не начинай код по догадкам или стороннему `plan.md`, сначала дополни план через `slice plan` / `factory-log brief`. Не переизобретай архитектуру вопреки контракту лида; если же в шагах не хватает конкретных деталей (формул, порогов, текстов UI или граничных условий) — **обязательно сверься с первоисточником (`spec/` / `canon/`)**, не гадая вслепую.
3. <!-- step: implement locked --> Работай **только** внутри объявленного `scope` задачи, строго по шагам плана. Если нужен файл вне `scope` — расширь его через `propose` / `ground`, а не правь втихую.
4. <!-- step: slice-doing --> Независимые слайсы с меткой `субагент: ДА` (и `план: READY`) можно параллельно отдавать fresh-субагентам по их `slice brief`; перед стартом слайса ставь `doing`:
   `node tools/armory.mjs slice status --task <id> --slice S1 --status doing`
5. <!-- step: probes locked --> После правок кода отчёт проб автоматически сбрасывается (`stale: true`), поэтому перед отправкой в `review` обязательно перепрогони пробы: `node tools/armory.mjs run --task <id>`.
6. <!-- step: pain --> При сбоях или после `armory reject` читай только систему боли (`armory-pain`): `node tools/armory.mjs pain --task <id>`.
7. <!-- step: review locked --> Когда слайс готов и пробы зелёные — не закрывай задачу сам в `done`, а отправь слайсы в `review` (можно сразу все через `--slice all`) и передай эстафету приёмщику (`armory-diffuse`):
   - `node tools/armory.mjs slice status --task <id> --slice all --status review`
   - `node tools/armory.mjs handoff --task <id> --to diffuser --done "S1 реализован, пробы PASS" --need "Такт 2 вычитка всех DoD"`
   - `node tools/armory.mjs session role --to diffuser --task <id>`
   - `node tools/armory.mjs diffuse --task <id>`

## Границы

- Нельзя редактировать `armory_spec/canon/**`.
- В профиле `strict`: сдача без `ready` или правка вне `scope`, а также правка `probes/`/`tests/` из роли `dev` блокируются (`deny`); в `balanced` смежные файлы и смена роли дают `warn`, а обязательными остаются зелёные пробы (`run`) и вычитка `DoD` (`diffuse --confirm-review`).
