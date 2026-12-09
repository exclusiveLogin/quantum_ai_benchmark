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

1. Переключи роль: `node tools/armory.mjs session role --to architect`.
2. Просмотри текущие правила: `node tools/armory.mjs canon list`.
3. Внеси изменение через CLI (`node tools/armory.mjs canon add ...`) или `armory_spec/canon/rules.json`.
4. Проверь затронутые области и когеренцию:
   - `node tools/armory.mjs graph init`
   - `node tools/armory.mjs coherence`
5. Верни управление в `coordinator`.
