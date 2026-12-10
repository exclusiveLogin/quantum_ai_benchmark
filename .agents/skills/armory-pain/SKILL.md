---
name: armory-pain
description: Utility skill for inspecting only active failures from .armory/state/<task>/failures.json without reading full passing logs.
disable-model-invocation: true
---

# Утилита: Pain (фокус только на сбоях)

1. Посмотри актуальные провалы: `node tools/armory.mjs pain --task <id>`
2. Если `failures.json` устарел — пересними: `node tools/armory.mjs run --task <id>`
3. В режиме QNC можно также снять провалы с каскада стенда:
   `node tools/verify.mjs <runDir> --failures --task <id>`
4. Различай `signalKind`:
   - `probe_fail` -> технический провал кода или самой пробы;
   - `conflict` -> задет существующий `Baseline DoD`, нужна правка или HITL-разбор.
