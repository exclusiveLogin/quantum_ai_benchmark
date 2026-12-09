---
name: armory-tick
description: Utility skill for reading Armory tick pulse, local worker bus messages, and recovering state after context compaction.
disable-model-invocation: true
---

# Утилита: Tick & Bus (пульс, шина и восстановление после компактизации)

- Проверить статус сессии и пульс: `node tools/armory.mjs status`
- Прочитать сообщения параллельных воркеров (`.armory/bus/`): `node tools/armory.mjs inbox`
- Отправить оперативное сообщение воркерам: `node tools/armory.mjs msg --to <role|all> --text "..."`
- После компактизации контекста (при получении `<armory kind="recovery">`): восстанови `status`, `board` и `pain --task <id>` до следующей правки кода.
