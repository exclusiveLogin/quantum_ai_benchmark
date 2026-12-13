---
name: armory-task-create
description: Workflow skill for creating and proposing an Armory task with scope, DoD criteria, global Canon check, slices, and readiness gate.
disable-model-invocation: true
---

# Воркфлоу: Создание и постановка задачи (`new -> propose -> slice -> ready`)

> Регламент единый для всех: этапы можно проходить **пошагово** (в `strict`) или **пакетно за 1 вызов** (`new <id> --title "..." --scope ... --dod ... --slice ... --impact --ready --go`).

1. Создай задачу:
   `node tools/armory.mjs new <id> --title "..." --scope "src/..."`
2. Зафиксируй DoD и подтяни `global` инварианты Canon (можно сразу передать `--slice`, `--impact`, `--ready`, `--go`):
   `node tools/armory.mjs propose --task <id> --dod "DOD-1|F-1|описание|full|reviewScope|probe.mjs"`
3. Оцени blast radius до кода:
   `node tools/armory.mjs impact --task <id>`
4. Нарежь на подзадачи (источник `board`) с картой делегируемости субагентам (`parallel|seq` и `dependsOn`):
   `node tools/armory.mjs slice --task <id> --slice "S1|блок А|src/a|DOD-1|parallel|" --slice "S2|блок Б|src/b|DOD-2|seq|S1"`
5. **Разлинуй шаги для `dev` (`slice plan`) до старта реализации** — обязательно и для субагентов, и при линейной работе в одном окне (защита от компакции): перенеси архитектурные решения лида, контракты и точные ссылки (`--anchor`) в self-contained план, не уноси детали в сторонний `plan.md`, оставляя слайсы или `.factory/tasks/` с `план: ПУСТО`:
   `node tools/armory.mjs slice plan --task <id> --slice S1 --goal "архитектурная цель и подход" --anchor "src/a.ts#fn" --contract "инвариант/интерфейс" --pitfall "чего НЕ делать" --step "src/a.ts|конкретное изменение|проверка" --verify "..."`
6. Переведи в `hot` (гейт `ready` проверит: есть >0 слайсов, каждый `DoD` привязан к слайсу, существуют скрипты проб для `full`/`probeRef`, а в `strict` или `requireDevPlan=always` у всех слайсов заполнен `slice plan`; при `gates=confirm` подтверди с человеком):
   `node tools/armory.mjs ready --task <id>`
7. Посмотри доску (покажет `субагент: ДА/НЕТ`, статус плана `план: READY/ПУСТО` и прогресс DoD): `node tools/armory.mjs board`.
   Для запуска fresh субагента забери готовый бриф: `node tools/armory.mjs slice brief --task <id> --slice S1 --for-subagent`.
8. Зафиксируй handoff и смени шапку на исполнителя:
   `node tools/armory.mjs handoff --task <id> --to dev --done "propose+slice" --need "реализовать S1, S2"`
   `node tools/armory.mjs session role --to dev --task <id>`
