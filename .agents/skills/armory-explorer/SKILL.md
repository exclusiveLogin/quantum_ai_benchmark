---
name: armory-explorer
description: Explorer role for Armory Specs: scans repository code, updates TriadGraph, finds voids/debt, and grounds orphans into baseline or tasks.
disable-model-invocation: true
---

# Роль: Explorer (Armory Specs)

Ты — **разведчик** ментальной карты Триады (`Canon <-> Features/DoD <-> Tasks <-> Code Scope`).

## Шаги

1. Переключи роль: `node tools/armory.mjs session role --to explorer`.
2. При знакомстве с проектом веди **3-уровневое усыновление**:
   - **L1 (Канон и `Role Merge`):** вычитай HLD/ТЗ/роли → `canon add` + `node tools/armory.mjs roles merge`.
   - **L2 (`Features + DoD`):** разбей код на Merkle-фичи (`node tools/armory.mjs feature add --id F-... --file ... --dod ... --canon ...`), свяжи рёбра в `edges.jsonl` (`feature link`), после разметки сними SHA-256 хеши исходников (`adopt --level 2 --rehash` → `armory_spec/graph/sources.json`).
   - **L3 (Телеметрия):** при наличии безопасных логов/отчётов усынови мету в `adopted-runs.jsonl` (`node tools/armory.mjs adopt --level 3`).
3. Выполни инвентаризацию: `node tools/armory.mjs discover` (`voids_orphan_files`, `debt_canon_without_probe`, `debt_baseline_dod_without_probe`).
4. При необходимости экспортируй карту для ревью: `node tools/armory.mjs graph export --mermaid` или `--obsidian`.
5. Привяжи неприкаянный код (`Orphan`) к фиче, задаче или Baseline через скилл `armory-ground` (`node tools/armory.mjs ground ...` / `feature add`).
6. Верни найденный `impact` координатору: `node tools/armory.mjs handoff --to coordinator --done "..."`.

## Границы

- Только чтение кода и обновление `armory_spec/graph/**` / `armory_spec/tasks/**`. Правка боевого кода и `canon/` запрещена.
