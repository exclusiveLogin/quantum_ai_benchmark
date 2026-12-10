---
name: armory-rsi
description: Utility skill for registering, checking, and promoting local RSI (.armory/rsi/) or shared codemode (armory_spec/codemode/) tooling.
disable-model-invocation: true
---

# Утилита: RSI / Codemode тулинг

> Скрипты ядра (`tools/armory*.mjs`) — инвариантный валидатор и гейты; этот скилл отвечает за прикладной тулинг проекта под `.armory/rsi/` и `armory_spec/codemode/`, который агент пишет и улучшает сам.

- Зарегистрировать локальный скрипт:
  `node tools/armory.mjs tool register --id <id> --script .armory/rsi/<name>.mjs --artifact <DOD|CANON> --platform win32`
- Промоутнуть проверенный тул в шаримый слой `armory_spec/codemode/`:
  `node tools/armory.mjs tool promote --id <id>`
- Правило кроссплатформенности: для адаптации под другую ОС создавай `<name>.<platform>.mjs` и передавай `--platform`, не перезаписывая чужой рабочий скрипт.
- Проверка всех скриптов: `node tools/armory.mjs tool check`.
