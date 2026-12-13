---
name: armory-coherence
description: Utility skill for verifying structural coherence of Armory Spec artifacts, probes, and RSI tool registry.
disable-model-invocation: true
---

# Утилита: Coherence (целостность артефактов)

- Проверка локального контура Armory (каскадные хэши `Canon`, доменные шарды `armory_spec/graph/domains/*.json`, целостность ссылок `@dod` и дерево Триады): `node tools/armory.mjs coherence`
- Автолечение `heal` (пересчёт каскада `Canon` + сшивка переименованных/перенесённых кодовых якорей `S(u,v)` с `HITL STOP` при неоднозначности): `node tools/armory.mjs coherence --heal`
- Проверка реестра тулинга RSI/codemode: `node tools/armory.mjs tool check`
- Пересборка Триады: `node tools/armory.mjs graph init`
При провале исправь битые ссылки на пробы, висячие `dodIds`, дрейф хэшей канона или отсутствующие скрипты тулинга до перехода к `archive`.
