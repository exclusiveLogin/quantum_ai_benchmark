---
name: armory-tick
description: Utility skill for reading Armory tick pulse, local worker bus messages, and recovering state after context compaction.
disable-model-invocation: true
---

# Утилита: Tick & Bus (тикер, шина и восстановление после компактизации)

- Тикер (`<armory kind="..." look="...">`) в штатном ходе **молчит** и срабатывает только по реальным событиям (`seq`, обновление `Canon`, новые записи в `.armory/bus/`, `pre-compact`, хвосты на `stop`) или при блокировке (`blocked`/`policy`).
- Проверить статус сессии и всех параллельных чатов: `node tools/armory.mjs status` и `node tools/armory.mjs session list`
- Штатная остановка чата без удаления сессии: `node tools/armory.mjs session stop` (чтобы не держать блокировку на `architect`)
- Прочитать сообщения параллельных воркеров (`.armory/bus/`): `node tools/armory.mjs inbox`
- Отправить оперативное сообщение (или остановить воркера): `node tools/armory.mjs msg --to <role|all> [--target <sid> --block] --text "..."`
- После компактизации контекста (при получении `<armory kind="recovery">`): восстанови `status`, `board` и `pain --task <id>` до следующей правки кода.
