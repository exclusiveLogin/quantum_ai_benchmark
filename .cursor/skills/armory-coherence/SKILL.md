---
name: armory-coherence
description: Utility skill for verifying structural coherence of Armory Spec artifacts, probes, and RSI tool registry.
disable-model-invocation: true
---

# Утилита: Coherence (целостность артефактов)

- Проверка локального контура Armory: `node tools/armory.mjs coherence`
- Проверка реестра тулинга RSI/codemode: `node tools/armory.mjs tool check`
- Пересборка Триады: `node tools/armory.mjs graph init`
При провале исправь битые ссылки на пробы, висячие `dodIds` или отсутствующие скрипты тулинга до перехода к `archive`.
