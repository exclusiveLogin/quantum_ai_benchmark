---
name: armory-discover
description: Workflow skill for discovering code orphans, baseline probe debt, and triad graph gaps before planning tasks.
disable-model-invocation: true
---

# Воркфлоу: Discover (инвентаризация долгов и пустот)

1. Запусти `node tools/armory.mjs discover` (или `node tools/armory.mjs discover --file <orphan> --investigate` для SLAM-разведки импортов, `Canon` и `@extern`).
2. Разбери 4 категории:
   - `voids_orphan_files`: файлы кода без владельца в `Canon`/`Baseline`/`Tasks` и без каскадного `@scope`-якоря (`idom entry`);
   - `debt_canon_without_probe`: правила `Canon` с локальным `scope`, но без `probeRef`;
   - `debt_baseline_dod_without_probe`: критерии `Baseline` (`full`/`partial`) без `probeRef`;
   - `debt_tasks`: задачи на паузе или без критериев `DoD`.
3. Для крупных пробелов создай задачу (`armory-task-create`) или приземли существующий код по SLAM-протоколу (`armory-ground`: `--investigate` vs `--wild`).
