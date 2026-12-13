# T2 — Data separated from code: >=4 JSON in src/data/ (nodes,presets,topologies,accents,channels,specs,core), lazy dynamic import() with LITERAL path, loading state; + root data.json offline snapshot via scripts/gen-data.mjs on build

- статус: todo
- роль: lead
- scope: src/data/*.json, scripts/gen-data.mjs,data.json
- DoD: >=4 files in src/data; import() literal not variable; no values in markup; data.json readable in run root (verify step data); edit value visible
