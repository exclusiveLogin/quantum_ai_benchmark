---
name: armory-exit
description: Utility skill for cleanly exiting Armory Specs mode within the same chat session (session end, optional task pause, and disabling Armory workflow following).
disable-model-invocation: true
---

# Утилита: Выход из режима Armory (`session end`)

Используй этот скилл, когда пользователь просит **выйти из Armory / отключить режим Armory** и дальше работать как обычный агент в том же чате.

## Порядок действий

0. **Правила команды.** `node tools/armory.mjs trace show armory-exit`: есть оверрайды — выполни вставки до закрытия сессии. <!-- step: overrides locked -->
1. Проверь текущую сессию: `node tools/armory.mjs status`. <!-- step: status -->
2. <!-- step: pause --> Если есть активная незавершённая задача и пользователь не просил её отменять — поставь её на паузу, чтобы на диске сохранился чистый статус:
   `node tools/armory.mjs pause --task <id>`
3. <!-- step: end locked --> Штатно закрой сессию (удалит `.armory/sessions/<id>.json` и маркер `.armed`, выведет `<armory kind="exit" active="false">`):
   `node tools/armory.mjs session end`
4. <!-- step: stop locked --> **Правило остановки:** после `<armory kind="exit" active="false">` (или при отсутствии сессии) **прекрати следовать воркфлоу Armory** — не запускай `new/propose/slice/diffuse/archive`, не переключай роли и работай обычным агентом напрямую по запросу пользователя.
5. <!-- step: orphan --> Если при старте оказалось, что сессия удалена вручную (`<armory kind="coherence_warn">`), предупреди пользователя о возможном нарушении когеренции активных задач и не применяй воркфлоу Armory без новой активации («используй армори»).
