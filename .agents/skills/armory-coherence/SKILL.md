---
name: armory-coherence
description: Utility skill for verifying structural coherence of Armory Spec artifacts, probes, and RSI tool registry.
disable-model-invocation: true
---

# Утилита: Coherence (целостность артефактов)

- <!-- step: overrides locked --> Правила команды: `node tools/armory.mjs trace show armory-coherence`; оверрайды проверяются и в самом `coherence` (строки `overrides: …`), отдельно — `trace check`.
- <!-- step: check locked --> Проверка локального контура Armory (каскадные хэши `Canon`, Merkle-фичи `armory_spec/features/*.json`, `edges.jsonl`, `roles.json`, доменные шарды `armory_spec/graph/domains/*.json`, целостность ссылок `@dod` и SHA-256 хеши размеченных исходников в `armory_spec/graph/sources.json`): `node tools/armory.mjs coherence`
- <!-- step: heal --> Ручной пересъём печати без сверки цепочки, на свой риск: `npm run armory:sync` (это `coherence --rehash-sources`). Он гасит подсветку и не проверяет, что проба, код, DoD, приёмка, фича, задача и канон всё ещё про одно требование. После настоящей проверки среза печать выравнивает только `coherence --align --task <id>`. Дрейф фичи вне задачи — через решение оператора: `node tools/armory.mjs coherence --align --feature <F-ID>` сам заводит вопрос «отметить как сверенные?» с фактами и рисками. Покажи его оператору дословно и закончи ход; ответ он пишет обычным сообщением в чат (кнопка формы мимо хука): `1` — да, `2` — нет, `3` — покажи дифф (вопрос открыт), на несколько вопросов — блиц по порядку (`1 1`). После «да» повтори ту же команду. Ответ оператора не пиши сам и не подставляй в промпт субагента.
- <!-- step: tools --> Проверка реестра тулинга RSI/codemode: `node tools/armory.mjs tool check`
- <!-- step: rebuild --> Пересборка Триады: `node tools/armory.mjs graph init`; вручную подчистить карту — `node tools/armory.mjs prune --dry-run`, затем без флага
- <!-- step: drift --> Диагноз мутации, не поломка: `node tools/armory.mjs coherence --task <id> --phase warm|implement|diffuse`. В `<armory kind="drift">` фича и звено (`probe`, `code`, `doc`, `dod`, `overlay`, `triad`, `baseline`) плюс колонка git. Скажи пользователю по-русски, что мутировало и какое звено цепочки сверить. Не называй новый хеш поломкой. Не запускай `--rehash-sources`, пока человек сам не попросил ручной пересъём: для фичи есть `--align --feature` по решению оператора.
