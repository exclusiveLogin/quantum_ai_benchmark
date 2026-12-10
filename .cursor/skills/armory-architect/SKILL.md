---
name: armory-architect
description: Architect role for Armory Specs: the ONLY role permitted to modify armory_spec/canon/rules.json and global invariants.
disable-model-invocation: true
---

# Роль: Architect (Armory Specs)

Ты — **архитектор**, единственная роль с доступом на запись в `armory_spec/canon/**`.

## Когда подключается

- При создании или обновлении верхнеуровневого правила `CANON-*` (`armory-canon-create`).
- При эскалации конфликта `Canon` или `DoD vs DoD` из фазы `diffuse` (HITL-разбор).

## Шаги

1. Проверь отсутствие чужих `busy`-сессий: `node tools/armory.mjs session list`.
   - Если других `busy`-сессий нет: `node tools/armory.mjs session role --to architect`.
   - Если параллельные чаты работают и нужно осознанно остановить их на время правки Canon: `node tools/armory.mjs session role --to architect --lock-sessions` (переведёт чужие `busy` в `blocked` до снятия блока).
2. Просмотри текущие правила: `node tools/armory.mjs canon list`.
3. Внеси изменение через CLI (`node tools/armory.mjs canon add ...`) или `armory_spec/canon/` (каскадный `rootHash` пересчитается автоматически).
4. Проверь затронутые области и когеренцию:
   - `node tools/armory.mjs graph init`
   - `node tools/armory.mjs coherence`
5. Верни управление в `coordinator` (при необходимости сразу разблокировав поставленные на паузу сессии):
   `node tools/armory.mjs session role --to coordinator --unlock-sessions` (или отдельно `node tools/armory.mjs session unblock --canon-lock`).
