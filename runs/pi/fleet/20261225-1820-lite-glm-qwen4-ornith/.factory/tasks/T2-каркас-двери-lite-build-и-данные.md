# T2 — Каркас, двери lite/build и данные

- статус: done
- роль: developer
- план: READY (5 шагов)
- scope: package.json, index.html, vite.config, tsconfig, src/data/data.json, src/App.tsx
- DoD: npm run build -> 0; data.json несёт узлы, пресеты, топологии, приборы из spec/settings.json; npm run lite открывается

## Цель лида
Каркас прогона: корневой package.json с дверями lite/build, Vite+React+TS(strict), данные сцены в JSON, скелет App из 5 зон

## Якоря (прочитать сначала)
- `C:\Users\Fox\orca\workspaces\quantum_ai_benchmark\qnc_fleet\docs\ARCHITECTURE.md`
- `C:\Users\Fox\orca\workspaces\quantum_ai_benchmark\qnc_fleet\docs\UI-CONTRACT.md`
- `C:\Users\Fox\orca\workspaces\quantum_ai_benchmark\qnc_fleet\spec\settings.json`
- `C:\Users\Fox\orca\workspaces\quantum_ai_benchmark\qnc_fleet\spec\PROMPT.md`
- `C:\Users\Fox\orca\workspaces\quantum_ai_benchmark\qnc_fleet\runs\_template\scripts\lite-door.mjs`
- `C:\Users\Fox\orca\workspaces\quantum_ai_benchmark\qnc_fleet\runs\_template\package.json`

## Контракты и ограничения (чего НЕ делать)
- **Контракт:** Рабочая папка = папка прогона (cwd). Корень стенда на три уровня выше: spec/, runs/_template/, tools/ — вверх ../../../ . Стек ровно React 18 + TypeScript strict + Vite + npm, отрисовка только Canvas 2D; vite base './'; значения сцены только из src/data/*.json (не в разметке); двери из корня прогона ровно под именами lite/build; dist и node_modules не коммитить
- **НЕ делать:** НЕ запускать find по диску (find /, поиск по C:) — это повисло на 29 минут. Нужные файлы лежат по абсолютным путям выше. Не тащить три библиотеки (three, MUI, AntD); не хардкодить цвета и числа сцены в JSX

## Пошаговый план для dev
1. **[package.json]** скрипты lite и build, scripts/lite-door.mjs уже скопирован из шаблона — сверить с _template
   - *Проверка:* `node -e проверка скриптов; npm run lite -> 0`
2. **[vite.config.ts, tsconfig.json, index.html, src/main.tsx]** strict, base './', React 18
   - *Проверка:* `npm run build -> 0`
3. **[src/data/*.json и data.json]** узлы, пресеты, топологии, приборы из spec/settings.json
   - *Проверка:* `число узлов=8, пресетов=4, топологий=14`
4. **[src/styles/tokens.css]** токены dark/light и акценты из docs/UI-CONTRACT.md
   - *Проверка:* `переменные на месте`
5. **[src/App.tsx]** grid 3x3, 5 зон, пустые секции-заглушки без TODO
   - *Проверка:* `npm run build -> 0`

## Проверка
- `npm run lite -> 0, npm run build -> 0, dist/ есть, data.json полон`

> *Примечание для исполнителя:* соблюдай контракты и ограничения лида; если в шагах не хватает мелких деталей (формул, порогов, текстов UI) — сверься с первоисточником в `spec/`.
