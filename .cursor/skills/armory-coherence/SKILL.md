---
name: armory-coherence
description: Utility skill for verifying structural coherence of Armory Spec artifacts, probes, and RSI tool registry.
disable-model-invocation: true
---

# Утилита: Coherence (целостность артефактов)

- <!-- step: overrides locked --> Правила команды: `node tools/armory.mjs trace show armory-coherence`; оверрайды проверяются и в самом `coherence` (строки `overrides: …`), отдельно — `trace check`.
- <!-- step: check locked --> Проверка локального контура Armory (каскадные хэши `Canon`, Merkle-фичи `armory_spec/features/*.json`, `edges.jsonl`, `roles.json`, доменные шарды `armory_spec/graph/domains/*.json`, целостность ссылок `@dod` и SHA-256 хеши размеченных исходников в `armory_spec/graph/sources.json`): `node tools/armory.mjs coherence`
- <!-- step: heal --> Автолечение и обновление хешей исходников после ревью дрейфа: `node tools/armory.mjs coherence --rehash-sources --heal` (завершается prune: `prune_removed=`/`prune_drafted=`, след — `armory_spec/history/prune.jsonl`)
- <!-- step: tools --> Проверка реестра тулинга RSI/codemode: `node tools/armory.mjs tool check`
- <!-- step: rebuild --> Пересборка Триады: `node tools/armory.mjs graph init`; вручную подчистить карту — `node tools/armory.mjs prune --dry-run`, затем без флага
При провале или маркере `coherenceState=drifted` проверь изменённые файлы из `sources.json`, при необходимости обнови фичи и только затем пересними хеши.
