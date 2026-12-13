# T2 — Данные сцены: JSON в src/data

- статус: todo
- роль: lead
- scope: src/data/{nodes,presets,topologies,accents,channels,logMessages,coreSpec}.json + ленивый загрузчик
- DoD: >=4 JSON, все значения экрана из данных, загрузка через dynamic import() с литеральным путём, есть состояние загрузки
