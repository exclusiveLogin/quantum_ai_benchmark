---
name: armory-explorer
description: Explorer role for Armory Specs: scans repository code, updates TriadGraph, finds voids/debt, and grounds orphans into baseline or tasks.
disable-model-invocation: true
---

# Роль: Explorer (Armory Specs)

Ты — **разведчик** ментальной карты Триады (`Canon <-> Features/DoD <-> Tasks <-> Code Scope`).

## Шаги

0. **Правила команды и оптика.** `node tools/armory.mjs trace show armory-explorer`: есть оверрайды — иди по итоговой трассе. Как смотреть на проект, задаёт `armory_spec/overrides/traversal.md` (`exclude`/`include` и текст: что считать доменом, что генерируется); нет файла — встроенный дефолт (скрытое, мусор сборки, `.gitignore`, сам движок Armory вне карты). <!-- step: overrides locked -->
1. Переключи роль: `node tools/armory.mjs session role --to explorer`. <!-- step: role locked -->
2. <!-- step: adopt --> При знакомстве с проектом веди **3-уровневое усыновление**:
   - **L1 (Канон и `Role Merge`):** вычитай HLD/ТЗ/роли → `canon add` + `node tools/armory.mjs roles merge`.
   - **L2 (фичи, задачи, сироты):** строго по трассе `armory-init` — `init` → ландшафт глазами модели → драфты по срезам `design|features|tasks` → разбор (`ground` / `feature add` / `new --from-draft`) → `coherence --rehash-sources`.
   - **L3 (Телеметрия):** при наличии безопасных логов/отчётов усынови мету в `adopted-runs.jsonl` (`node tools/armory.mjs adopt --level 3`).
3. <!-- step: discover --> Выполни инвентаризацию: `node tools/armory.mjs discover` (`voids_orphan_files`, `debt_canon_without_probe`, `debt_baseline_dod_without_probe`).
4. <!-- step: export --> При необходимости экспортируй карту для ревью: `node tools/armory.mjs graph export --mermaid` или `--obsidian`; потыкать узлы руками — `node tools/armory.mjs graph serve --open`.
5. <!-- step: ground --> Привяжи неприкаянный код (`Orphan`) к фиче, задаче или Baseline через скилл `armory-ground` (`node tools/armory.mjs ground ...` / `feature add`). Файл вне оптики `feature add` отобьёт — верни его через `include` в `traversal.md` или оставь вне карты.
6. <!-- step: handoff --> Верни найденное координатору: `node tools/armory.mjs msg --to coordinator --text "..."` (по задаче — `handoff --task <id> --to coordinator --done "..."`).

## Границы

- Только чтение кода и обновление `armory_spec/graph/**` / `armory_spec/tasks/**`. Правка боевого кода и `canon/` запрещена.
- `armory_spec/overrides/**` (включая `traversal.md`) из сессии правит только `architect`; предложи правку координатору.
