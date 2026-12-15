---
name: armory-canon-create
description: Workflow skill for adding or updating protected CANON-* rules with explicit glob scope or global invariant tag (requires architect role).
disable-model-invocation: true
---

# Воркфлоу: Создание/обновление Canon (`CANON-*`)

0. **Правила команды.** `node tools/armory.mjs trace show armory-canon-create`: есть оверрайды — иди по итоговой трассе. <!-- step: overrides locked -->
1. <!-- step: role locked --> Убедись, что текущая роль — `architect` (если есть чужие `busy`-сессии, дождись их остановки или поставь в `blocked` через `--lock-sessions`):
   `node tools/armory.mjs session role --to architect` (или `--lock-sessions`).
2. <!-- step: scope --> Определи `scope` (и домен: `--domain <d>`, без него — домен ссылающихся фич, иначе `global`):
   - для локальных/модульных законов — glob-пути (`--scope "src/api/**"`), плюс по возможности `--probe`;
   - для неизмеримых общесистемных инвариантов — `--scope global` (автоподгрузка в `propose` и Такте 2 `diffuse`).
3. <!-- step: add --> Добавь правило (для больших проектов можно шардировать в доменную папку `--shard armory_spec/canon/<domain>/rules.json` и привязать `.md`-вики `--doc armory_spec/canon/<domain>/SPEC.md`):
   `node tools/armory.mjs canon add --id CANON-1 --title "..." --statement "..." --scope "src/**" --doc armory_spec/canon/<domain>/SPEC.md`
   (Каскадный SHA-256 оглавления `rules.json` (`rootHash`) пересчитается автоматически; при ручной правке `.md`-файла вызови `node tools/armory.mjs canon rehash` или `coherence --heal`.)
4. Проверь затронутые узлы: `node tools/armory.mjs coherence`. <!-- step: verify locked -->
