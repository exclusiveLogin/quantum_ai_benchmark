---
name: armory-rsi
description: Utility skill for registering, checking, and promoting local RSI (.armory/rsi/) or shared codemode (armory_spec/codemode/) tooling.
disable-model-invocation: true
---

# Утилита: RSI / Codemode тулинг

> Скрипты ядра (`tools/armory*.mjs`) — инвариантный валидатор и гейты; этот скилл отвечает за прикладной тулинг проекта под `.armory/rsi/` и `armory_spec/codemode/`, который агент пишет и улучшает сам.

## Контракты и схемы для самогенерации тулзов

<!-- step: overrides locked --> Правила команды: `node tools/armory.mjs trace show armory-rsi` — вставки оверрайдов обязательны наравне с шагами ниже.

<!-- step: contracts --> Перед написанием скрипта сверь точные Zod-схемы и хелперы:
- **Схемы (`schema/armory.mjs`):** `FeatureFile`, `EdgeRecord`, `SourcesIndex`, `TriadGraph`, `TriadDomainShard`, `RoleMergeFile`, `CanonIndex`, `BaselineIndex`, `TaskMeta`, `DoDCriterion`.
- **Хелперы (`tools/armory-core.mjs`):** `readFeature`, `listFeatures`, `readActiveEdges`, `readSourcesIndex`, `readRolesMerge`, `readCanon`, `readTriad`.

Краткая карта артефактов для скриптов:
- `armory_spec/graph/triad.json` → лёгкий индекс (БЕЗ массивов `nodes`/`edges`): `{ rootHash, nodesHash, featuresHash, edgesHash, sourcesRootHash, coherenceState, stats{}, features{}, domains{} }`
- `armory_spec/graph/nodes.jsonl` → плоский JSONL-список всех узлов (`{ id, slice, status, domain, title, scope[], parentId }`) для `rg`/стриминга
- `armory_spec/graph/edges.jsonl` → плоский JSONL-список всех связей (`{ op, from, to, kind, source, ts? }`; у `source: triad` поля `ts` нет — граф детерминирован) (`kind`: `scope | verifies | implements | depends_on | grounds | touches | adopted_from | belongs_to`)
- `armory_spec/features/<F-ID>.json` → `{ id, title, domain, status, canonRefs[], docs[], dodIds[], codeRefs[{file, anchorId, symbol, fileHash}], dependsOn[], hash }`
- `armory_spec/graph/sources.json` → `{ coherenceState: "clean"|"drifted"|"stale", sourcesRootHash, files: { "<path>": { sha256, kind, refs[] } }, driftedFiles[] }`
- `armory_spec/graph/domains/<domain>.json` → `{ domain, hash, nodes[], edges[] }`
- `armory_spec/roles.json` → `{ workflowOwner, fallbackWorkflow, externalRoles[], mergedRoles: { "<role>": { absorbedProjectRoles[], injectedRules[] } } }`

Минимальный шаблон скрипта (`.armory/rsi/my-tool.mjs`):
```js
import { listFeatures, readActiveEdges, readSourcesIndex } from '../../tools/armory-core.mjs';
const root = process.cwd();
const features = listFeatures(root);
const { edges } = readActiveEdges(root);
const sources = readSourcesIndex(root);
// ... прикладная агрегация / проба / проверка ...
```

## Команды регистрации и промоута

- <!-- step: register --> Зарегистрировать локальный скрипт:
  `node tools/armory.mjs tool register --id <id> --script .armory/rsi/<name>.mjs --artifact <DOD|CANON|F-ID> --platform win32`
- <!-- step: promote --> Промоутнуть проверенный тул в шаримый слой `armory_spec/codemode/`:
  `node tools/armory.mjs tool promote --id <id>`
- Правило кроссплатформенности: для адаптации под другую ОС создавай `<name>.<platform>.mjs` и передавай `--platform`, не перезаписывая чужой рабочий скрипт.
- <!-- step: check locked --> Проверка всех скриптов: `node tools/armory.mjs tool check`.
