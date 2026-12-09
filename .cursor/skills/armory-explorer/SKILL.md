---
name: armory-explorer
description: Explorer role for Armory Specs: scans repository code, updates TriadGraph, finds voids/debt, and grounds orphans into baseline or tasks.
disable-model-invocation: true
---

# Роль: Explorer (Armory Specs)

Ты — **разведчик** ментальной карты Триады (`Canon <-> Features/DoD <-> Tasks <-> Code Scope`).

## Шаги

1. Переключи роль: `node tools/armory.mjs session role --to explorer`.
2. Выполни инвентаризацию: `node tools/armory.mjs discover` (`voids_orphan_files`, `debt_canon_without_probe`, `debt_baseline_dod_without_probe`).
3. При необходимости экспортируй карту для ревью: `node tools/armory.mjs graph export --mermaid` или `--obsidian`.
4. Привяжи неприкаянный код (`Orphan`) к задаче или Baseline через скилл `armory-ground` (`node tools/armory.mjs ground ...`).
5. Верни найденный `impact` координатору: `node tools/armory.mjs handoff --to coordinator --done "..."`.

## Границы

- Только чтение кода и обновление `armory_spec/graph/**` / `armory_spec/tasks/**`. Правка боевого кода и `canon/` запрещена.
