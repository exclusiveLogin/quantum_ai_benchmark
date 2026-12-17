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
- При правке командных оверрайдов трасс (`armory_spec/overrides/**`, `armory_spec/tasks/<id>/overrides/**`): из живой сессии их правит только architect.

## Шаги

0. **Правила команды.** `node tools/armory.mjs trace show armory-architect`: есть оверрайды — иди по итоговой трассе. <!-- step: overrides locked -->
1. Проверь отсутствие чужих `busy`-сессий: `node tools/armory.mjs session list`. <!-- step: sessions locked -->
   - Если других `busy`-сессий нет: `node tools/armory.mjs session role --to architect`.
   - Если параллельные чаты работают и нужно осознанно остановить их на время правки Canon: `node tools/armory.mjs session role --to architect --lock-sessions` (переведёт чужие `busy` в `blocked` до снятия блока).
2. Просмотри текущие правила: `node tools/armory.mjs canon list`. <!-- step: canon-list -->
3. Внеси изменение через CLI (`node tools/armory.mjs canon add ...`) или `armory_spec/canon/` (каскадный `rootHash` пересчитается автоматически). Домен правила — явное поле `domain`; без него — домен ссылающихся фич, иначе `global`. <!-- step: canon-edit -->
   - Оверрайды трасс: файлы `workflow.md`, `roles/<role>.md`, `traces/<skill>.md`, `traversal.md` (форма — `templates/overrides/` в armory_specs); после правки — `node tools/armory.mjs trace check` (locked-шаг с `replace`/`remove` — ошибка).
4. Проверь затронутые области и когеренцию: <!-- step: verify locked -->
   - `node tools/armory.mjs graph init`
   - `node tools/armory.mjs coherence`
5. <!-- step: return --> Верни управление в `coordinator` (при необходимости сразу разблокировав поставленные на паузу сессии):
   `node tools/armory.mjs session role --to coordinator --unlock-sessions` (или отдельно `node tools/armory.mjs session unblock --canon-lock`).
