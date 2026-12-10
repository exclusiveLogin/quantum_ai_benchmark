---
name: armory-diffuse
description: Workflow skill for two-tact Armory diffusion (baseline probes first, then global Canon & reviewScope) and clean archiving into goals/.
disable-model-invocation: true
---

# Воркфлоу: Двухтактная диффузия, вычитка DoD и архивация (`diffuse -> archive | reject`)

1. Переключи роль (если ещё не в ней): `node tools/armory.mjs session role --to diffuser --task <id>`.
2. Запусти диффузию: `node tools/armory.mjs diffuse --task <id>`
   - **Такт 1:** прогоняются пробы задачи и все активные пробы `armory_spec/baseline/probes/`. Критерии с `coverage: full` при зелёной пробе автоматически получают `verified: true (probe)`. При `failed > 0` читай `pain` и устраняй сбой (`probe_fail` или `conflict`).
   - **Такт 2 (вычитка по ВСЕМ DoD):** проверь весь выведенный чеклист `DoD` (особенно `coverage: partial | manual`), `Canon (global + touched)` и `reviewScope`.
3. Исход вычитки — строгая развилка:
   - **Если все DoD сходятся:** подтверди оставшиеся критерии и переведи `review`-слайсы в `done`:
     `node tools/armory.mjs diffuse --task <id> --confirm-review --note "вычитка DoD пройдена"` (или точечно `--verify-dod DOD-2`).
   - **Если найдено расхождение / недоделка:** НЕ прощай и НЕ правь сам из роли приёмщика — верни по доске в `dev`:
     `node tools/armory.mjs reject --task <id> --dod DOD-2 --reason "<что именно не сошлось>"`
     (переведёт слайсы `review -> doing`, запишет боль в `failures.json` и переключит шапку обратно на `dev`).
4. Если новая проба заменяет нижнюю (без удара по обоим `DoD`):
   `node tools/armory.mjs diffuse --task <id> --shadow <BASE_DOD>:<NEW_DOD> --reason "..."`
   При пересечении разных фич (`DoD vs DoD`) — обязательный **HITL** (`--hitl-approve` только после ответа человека).
5. Заверши архивацией (гейт пустит только при >0 слайсов, всех слайсах в `done` и всех `DoD` `verified=true`):
   `node tools/armory.mjs archive --task <id>`
