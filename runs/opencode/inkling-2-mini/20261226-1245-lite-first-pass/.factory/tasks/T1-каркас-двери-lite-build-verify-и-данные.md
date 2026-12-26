# T1 — Каркас, двери lite/build/verify и данные

- статус: doing
- роль: developer
- план: READY (3 шагов)
- scope: package.json, index.html, vite.config.ts, tsconfig.json, src/data/*.json, data.json
- DoD: npm run build -> 0; data.json несёт узлы, пресеты, топологии, приборы

## Цель лида
Каркас прогона: двери, данные, сборка

## Якоря (прочитать сначала)
- `package.json`

## Контракты и ограничения (чего НЕ делать)
- **Контракт:** lite = одна команда; build; verify; base './'; tsconfig strict; data.json в корне
- **НЕ делать:** Не зашить значения сцены в разметку

## Пошаговый план для dev
1. **[package.json]** писать двери lite/build/verify
   - *Проверка:* `npm run build -> 0`
2. **[src/data/*.json]** 7 JSON + loader.ts
   - *Проверка:* `ленивый import литеральными путями`
3. **[data.json]** собирать слепок из src/data
   - *Проверка:* `валидный JSON`

## Проверка
- `npm run build`

> *Примечание для исполнителя:* соблюдай контракты и ограничения лида; если в шагах не хватает мелких деталей (формул, порогов, текстов UI) — сверься с первоисточником в `spec/`.
