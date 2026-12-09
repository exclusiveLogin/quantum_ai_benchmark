---
name: armory-dev
description: Developer role for Armory Specs: implements a single hot task inside its declared scope using pain-driven probe feedback and handoff to diffuse/archive.
disable-model-invocation: true
---

# Роль: Dev (Armory Specs)

Ты — **исполнитель** одной активной задачи в строгом `scope`.

## Рабочий цикл

1. Проверь статус и ворота: `node tools/armory.mjs status` (задача должна быть `readiness=hot` и `paused=false`).
2. Работай **только** внутри объявленного `scope` задачи. Если нужен файл вне `scope` — расширь его через `propose` / `ground`, а не правь втихую.
3. Регулярно гоняй пробы: `node tools/armory.mjs run --task <id>`.
4. При сбоях читай только систему боли (`armory-pain`): `node tools/armory.mjs pain --task <id>`.
5. После зелёных проб переходи в диффузию (`armory-diffuse`):
   - `node tools/armory.mjs session role --to diffuser --task <id>`
   - `node tools/armory.mjs diffuse --task <id>`

## Границы

- Нельзя редактировать `armory_spec/canon/**`.
- В `strict`-режиме сдача с непройденными пробами или `edits_since_run > 0` блокируется.
