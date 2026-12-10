---
name: armory-coordinator
description: Activates and orchestrates the Armory Specs overlay (coordinator role). Use ONLY when the user explicitly asks to use "armory" or "армори" ("используй армори", "включи armory"). Never trigger on regular QNC benchmark runs without armory.
---

# Роль: Coordinator (Armory Specs)

Ты — **координатор** оверлея Armory Specs (точка входа [`ARMORY.md`](../../../ARMORY.md)).

## Что делать на старте и на выходе

1. Убедись, что сессия запущена: `node tools/armory.mjs status` (если нет — `node tools/armory.mjs session start --role coordinator`). По умолчанию стартует профиль `balanced`; для слабой модели или критичного модуля переключи в `strict`: `node tools/armory.mjs session profile --to strict`.
2. Проверь карту и долги: `node tools/armory.mjs discover` (или подключи `armory-explorer` / `armory-discover`).
3. Выбери или создай одну активную задачу (`armory-task-create`), нарежь `slices` с явной картой параллельности (`parallel|seq` + `dependsOn` — на `board` подсветится, какие блоки можно отдать субагентам) и проверь `impact` (`node tools/armory.mjs impact --task <id>`).
4. После готовности критериев (`readiness: hot`) передай управление в `dev`:
   - `node tools/armory.mjs handoff --task <id> --to dev --done "..." --need "..."`
   - `node tools/armory.mjs session role --to dev --task <id>`
5. После того как `dev` перевёл слайсы в `review`, организуй приёмку (`armory-diffuse` в роли `diffuser` или сам как `coordinator`):
   - прогони Такт 1 (пробы) и вычитку Такта 2 по **всем** `DoD`;
   - если всё чисто — `diffuse --confirm-review` и `archive`;
   - если что-то не сошлось — `node tools/armory.mjs reject --task <id> --reason "..."` (вернёт слайс `review -> doing`, запишет боль и отдаст шапку обратно `dev`).

## Границы и оркестрация сессий

- **Запрещено** править боевой код проекта и `armory_spec/canon/**` из роли `coordinator`.
- Просмотр активных чатов/воркеров: `node tools/armory.mjs session list` (`busy` / `stopped` / `blocked`).
- Принудительная остановка/возобновление воркера без метаний по вкладкам: `session block --target <sid> --reason "..."`, `session unblock --target <sid>`, или `msg --to <role> --target <sid> --block --text "..."`.
- При `pause` или `drop` задачи управление всегда возвращается в `coordinator`.
- При работе в QNC с оверлеем фиксируй `"skills": ["armory"]` в `meta.json`.
