---
name: armory-diffuse
description: Workflow skill for two-tact Armory diffusion (baseline probes first, then global Canon & reviewScope) and clean archiving into goals/.
disable-model-invocation: true
---

# Воркфлоу: Двухтактная диффузия, вычитка DoD и архивация (`diffuse -> archive | reject`)

0. **Правила команды.** `node tools/armory.mjs trace show armory-diffuse`: есть оверрайды — иди по итоговой трассе (вставки `after/before` обязательны), нет — по шагам ниже. <!-- step: overrides locked -->
0.1. <!-- step: retell --> Получив блокировку или предупреждение, перескажи пять частей: что остановлено, почему, зачем правило, что сделать, как продолжить. Молча обходить нельзя.
1. Переключи роль (если ещё не в ней): `node tools/armory.mjs session role --to diffuser --task <id>`. <!-- step: role locked -->
1.1. <!-- step: drift --> `node tools/armory.mjs coherence --task <id> --phase diffuse`. Перескажи, какое звено фичи мутировало. После прогона сверь это с карточкой пробы. Подсветка не приговор. Печать выровняет `coherence --align --task <id>` только после сверки цепочки.
2. Запусти диффузию: `node tools/armory.mjs diffuse --task <id>` <!-- step: tact locked -->
   - **Такт 1:** прогоняются пробы задачи и все активные пробы `armory_spec/baseline/probes/`. Критерий, у которого вычисленное покрытие `full` и проба зелёная, получает `verified: true (probe)`. При `failed > 0` читай `pain` и устраняй сбой (`probe_fail`, `probe_error` или `conflict`).
   - **Такт 2 (вычитка по ВСЕМ DoD):** проверь весь выведенный чеклист `DoD` (особенно `coverage: partial | manual`), `Canon (global + touched)` и `reviewScope`.
3. Исход вычитки — строгая развилка: <!-- step: verdict locked -->
   - **Если все DoD сходятся:** подтверди оставшиеся критерии и переведи `review`-слайсы в `done`:
     `node tools/armory.mjs diffuse --task <id> --confirm-review --note "вычитка DoD пройдена"` (или точечно `--verify-dod DOD-2`).
   - **Если найдено расхождение / недоделка:** НЕ прощай и НЕ правь сам из роли приёмщика — верни по доске в `dev`:
     `node tools/armory.mjs reject --task <id> --dod DOD-2 --reason "<что именно не сошлось>"`
     (переведёт слайсы `review -> doing`, запишет боль в `failures.json` и переключит шапку обратно на `dev`).
4. Если новая проба заменяет нижнюю (без удара по обоим `DoD`): <!-- step: shadow -->
   `node tools/armory.mjs diffuse --task <id> --shadow <BASE_DOD>:<NEW_DOD> --reason "..."`
   При пересечении разных фич (`DoD vs DoD`) — обязательный **HITL** (`--hitl-approve` только после ответа человека).
5. Заверши архивацией (FSM пустит только из фазы `diffuse` и не на паузе; гейт — >0 слайсов, все слайсы в `done`, все `DoD` `verified=true`, `failures = 0`): <!-- step: archive locked -->
   `node tools/armory.mjs archive --task <id>`
   Архивация пересобирает карту и завершается prune (runtime-состояние задачи и мёртвые рёбра уходят, след — `armory_spec/history/prune.jsonl`).
6. <!-- step: reopen --> После `archive` задача закрыта: `warm` её не поднимет. Доработка — только новой итерацией через `armory-task-warm`: `node tools/armory.mjs reopen <id> --reason "..."` (появится `<id>.r2` в `cold`, принятые DoD — в её `blastRadius`).
