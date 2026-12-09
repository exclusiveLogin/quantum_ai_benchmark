---
name: armory-canon-create
description: Workflow skill for adding or updating protected CANON-* rules with explicit glob scope or global invariant tag (requires architect role).
disable-model-invocation: true
---

# Воркфлоу: Создание/обновление Canon (`CANON-*`)

1. Убедись, что текущая роль — `architect`: `node tools/armory.mjs session role --to architect`.
2. Определи `scope`:
   - для локальных/модульных законов — glob-пути (`--scope "src/api/**"`), плюс по возможности `--probe`;
   - для неизмеримых общесистемных инвариантов — `--scope global` (автоподгрузка в `propose` и Такте 2 `diffuse`).
3. Добавь правило:
   `node tools/armory.mjs canon add --id CANON-1 --title "..." --statement "..." --scope "src/**" --doc docs/arch.md`
4. Проверь затронутые узлы: `node tools/armory.mjs coherence`.
