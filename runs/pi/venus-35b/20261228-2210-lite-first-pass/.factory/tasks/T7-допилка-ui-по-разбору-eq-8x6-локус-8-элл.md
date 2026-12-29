# T7 — Допилка UI по разбору: EQ 8x6, локус 8 эллипсов, чистый dock

- статус: done
- роль: lead
- план: READY (4 шагов)
- scope: src/components/Equalizer.tsx,src/components/Locus.tsx,src/components/Dock.tsx,src/engine/scene.ts
- DoD: .ui-states.mjs: 48 столбиков 5px и 8 эллипсов во всех 13 состояниях; .ui-viewports.mjs: 48/8/18 и 0 пересечений на 4 разрешениях; npm run verify 13/13, acceptance 18/18

## Цель лида
Закрыть три замечания разбора UI: эквалайзер 8 групп по 6 столбиков с peak-hold, локус из 8 читаемых эллипсов, чистый dock 1280x900

## Якоря (прочитать сначала)
- `src/components/Equalizer.tsx#draw;src/components/Locus.tsx#draw;src/components/Dock.tsx;src/engine/scene.ts#locusStats`

## Контракты и ограничения (чего НЕ делать)
- **Контракт:** 8x6=48 столбиков шириной 5px с пиковыми линиями; 8 эллипсов локуса с центром, разбросом, ориентацией и ядром по энергии; dock 18 элементов без пересечений; verify 13/13 и acceptance 18/18
- **НЕ делать:** Пиксельный детектор столбиков склеивал 2 столбика в 11px на светлой теме из-за фоновой линии baseline; учёт вёл по строкам structural rows >0.9, а не по всем строкам

## Пошаговый план для dev
1. **[src/components/Equalizer.tsx]** 8 групп x 6 столбиков integer-раскладка, peak-hold 0.985
   - *Проверка:* `48x5px`
2. **[src/components/Locus.tsx]** 4x2 small multiples, cov-ориентация, ядра по энергии
   - *Проверка:* `8 comps`
3. **[src/components/Dock.tsx + app.css]** grid 4 колонки, 2 строки наitem
   - *Проверка:* `0 overlaps`
4. **[scripts/verify.mjs + acceptance]** полный прогон
   - *Проверка:* `13/13, 18/18`

## Проверка
- `npm run verify`

> *Примечание для исполнителя:* соблюдай контракты и ограничения лида; если в шагах не хватает мелких деталей (формул, порогов, текстов UI) — сверься с первоисточником в `spec/`.
