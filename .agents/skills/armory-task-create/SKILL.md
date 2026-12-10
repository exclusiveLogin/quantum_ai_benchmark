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
5. Переведи в `hot` (гейт `ready` проверит: есть хотя бы 1 слайс, каждый `DoD` привязан к слайсу, а для `coverage=full` / `probeRef` существуют скрипты проб на диске; при `gates=confirm` подтверди с человеком):
   `node tools/armory.mjs ready --task <id>`
6. Посмотри доску (покажет `субагент: ДА/НЕТ` и прогресс DoD): `node tools/armory.mjs board`.
7. Зафиксируй handoff и смени шапку на исполнителя:
   `node tools/armory.mjs handoff --task <id> --to dev --done "propose+slice" --need "реализовать S1, S2"`
   `node tools/armory.mjs session role --to dev --task <id>`
