# T2 — Данные: data.json в корне и >=4 JSON в src/data

- статус: done
- роль: qa
- план: READY (4 шагов)
- scope: data.json (8 узлов, 4 пресета, 14 топологий, 7 акцентов, 2 канала, 12 сообщений лога, specs, core, particleCount 150/60..400/10), scripts/sync-data.mjs, ленивый import() с литеральными путями, состояние загрузки, плашка источника lite/офлайн без перекрытия UI
- DoD: значений сцены нет в разметке; src/data == срез data.json; dist/data.json рядом с index.html

## Цель лида
Все значения сцены живут в data.json в корне прогона; приложение лениво грузит их срезы из src/data/*.json динамическим import() с литеральными путями

## Якоря (прочитать сначала)
- `spec/MATH.md#1. Состав`
- `spec/settings.json`
- `spec/PROMPT.md#Режим lite`

## Контракты и ограничения (чего НЕ делать)
- **Контракт:** data.json — канон; scripts/sync-data.mjs детерминированно режет его на src/data/{nodes,presets,topologies,accents,channels,logs,specs,core}.json
- **Контракт:** build копирует data.json в dist/ рядом с index.html
- **Контракт:** плашка источника 'LITE · data.json · OFFLINE' в потоке шапки, ничего не перекрывает
- **НЕ делать:** не вшивать значения узлов/пресетов в TSX
- **НЕ делать:** import() только с литеральным путём, иначе Vite не разрежет чанк

## Пошаговый план для dev
1. **[data.json]** узлы, пресеты, топологии, акценты, каналы, 12 сообщений лога, specs, core, scene.particleCount
   - *Проверка:* `node -e JSON.parse`
2. **[scripts/sync-data.mjs]** резать data.json в src/data/*.json
   - *Проверка:* `diff пуст при повторном запуске`
3. **[src/data/load.ts]** Promise.all(import('./nodes.json') ...) + типы
   - *Проверка:* `tsc`
4. **[src/App.tsx]** состояние загрузки до прихода данных
   - *Проверка:* `кадр`

## Проверка
- `npm run build`

> *Примечание для исполнителя:* соблюдай контракты и ограничения лида; если в шагах не хватает мелких деталей (формул, порогов, текстов UI) — сверься с первоисточником в `spec/`.
