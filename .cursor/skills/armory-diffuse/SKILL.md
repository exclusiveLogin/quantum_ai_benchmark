---
name: armory-diffuse
description: Workflow skill for two-tact Armory diffusion (baseline probes first, then global Canon & reviewScope) and clean archiving into goals/.
disable-model-invocation: true
---

# Воркфлоу: Двухтактная диффузия и архивация (`diffuse -> archive`)

1. Переключи роль: `node tools/armory.mjs session role --to diffuser --task <id>`.
2. Запусти диффузию: `node tools/armory.mjs diffuse --task <id>`
   - **Такт 1:** прогоняются пробы задачи и все активные пробы `armory_spec/baseline/probes/`. При `failed > 0` читай `pain` и устраняй сбой (`probe_fail` или `conflict`).
   - **Такт 2:** при зелёных пробах проверяй перечисленные `Canon (global + touched)` и `reviewScope` критериев с `coverage: partial | manual`.
3. Если новая проба заменяет нижнюю (без удара по обоим `DoD`):
   `node tools/armory.mjs diffuse --task <id> --shadow <BASE_DOD>:<NEW_DOD> --reason "..."`
   При пересечении разных фич (`DoD vs DoD`) — обязательный **HITL** (`--hitl-approve` только после ответа человека).
4. Заверши архивацией (перенос в `baseline/`, вытесненных в `history/`, сжатие в `goals/<id>.md`):
   `node tools/armory.mjs archive --task <id>`
