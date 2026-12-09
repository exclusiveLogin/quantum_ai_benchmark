---
name: armory-task-create
description: Workflow skill for creating and proposing an Armory task with scope, DoD criteria, global Canon check, slices, and readiness gate.
disable-model-invocation: true
---

# Воркфлоу: Создание и постановка задачи (`new -> propose -> slice -> ready`)

1. Создай задачу:
   `node tools/armory.mjs new <id> --title "..." --scope "src/..."`
2. Зафиксируй DoD и подтяни `global` инварианты Canon:
   `node tools/armory.mjs propose --task <id> --dod "DOD-1|F-1|описание|full|reviewScope|probe.mjs"`
3. Оцени blast radius до кода:
   `node tools/armory.mjs impact --task <id>`
4. Нарежь на подзадачи (источник `board`) и отметь параллелизуемые блоки:
   `node tools/armory.mjs slice --task <id> --slice "S1|блок|src/a|DOD-1|parallel|"`
5. Переведи в `hot` после согласования (в режиме `gates=confirm` подтверди с человеком):
   `node tools/armory.mjs ready --task <id>`
6. Посмотри доску: `node tools/armory.mjs board`.
