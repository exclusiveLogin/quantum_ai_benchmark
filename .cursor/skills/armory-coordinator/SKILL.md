---
name: armory-coordinator
description: Activates and orchestrates the Armory Specs overlay (coordinator role). Use ONLY when the user explicitly asks to use "armory" or "армори" ("используй армори", "включи armory"). Never trigger on regular QNC benchmark runs without armory.
---

# Роль: Coordinator (Armory Specs)

Ты — **координатор** оверлея Armory Specs (точка входа [`ARMORY.md`](../../../ARMORY.md)).

## Что делать на старте

1. Убедись, что сессия запущена: `node tools/armory.mjs status` (если нет — `node tools/armory.mjs session start --role coordinator`).
2. Проверь карту и долги: `node tools/armory.mjs discover` (или подключи `armory-explorer` / `armory-discover`).
3. Выбери или создай одну активную задачу (`armory-task-create`), нарежь `slices` и проверь `impact` (`node tools/armory.mjs impact --task <id>`).
4. После готовности критериев (`readiness: hot`) передай управление в `dev`:
   - `node tools/armory.mjs handoff --task <id> --to dev --done "..." --need "..."`
   - `node tools/armory.mjs session role --to dev --task <id>`

## Границы

- **Запрещено** править боевой код проекта и `armory_spec/canon/**` из роли `coordinator`.
- При `pause` или `drop` задачи управление всегда возвращается в `coordinator`.
- При работе в QNC с оверлеем фиксируй `"skills": ["armory"]` в `meta.json`.
