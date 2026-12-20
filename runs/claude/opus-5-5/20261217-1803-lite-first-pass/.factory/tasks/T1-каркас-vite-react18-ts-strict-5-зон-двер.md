# T1 — Каркас: Vite+React18+TS strict, 5 зон, двери

- статус: done
- роль: qa
- план: READY (4 шагов)
- scope: package.json (build/lite/verify), vite base './', index.html, src/main.tsx, App: CSS Grid 3x3 шапка/инспектор/сцена/телеметрия/док, README с Режимами, .gitignore
- DoD: npm run build -> 0; dist открывается из вложенного пути без 404 assets

## Цель лида
Пустой, но рабочий каркас: React 18 + TS strict + Vite, 5 зон сеткой 3x3, двери build/lite/verify из корня прогона, сборка открывается из вложенного пути

## Якоря (прочитать сначала)
- `spec/PROMPT.md#Экран`
- `spec/PROMPT.md#СБОРКА И ОТКРЫТИЕ`
- `doc/target-run.md#Точки входа`

## Контракты и ограничения (чего НЕ делать)
- **Контракт:** vite base './' — пути ассетов относительные
- **Контракт:** двери: build, lite, verify; full не объявляем (тест lite)
- **Контракт:** никаких UI/3D-библиотек: только react, react-dom; dev — vite, typescript, playwright-core, zod
- **НЕ делать:** dist/ и node_modules/ не коммитить — свой .gitignore
- **НЕ делать:** npm run lite обязан работать без сети и сервера: статическая раздача dist/ своим скриптом на node:http

## Пошаговый план для dev
1. **[package.json]** скрипты build (sync-data + tsc --noEmit + vite build + копия data.json), lite (scripts/serve.mjs), verify (scripts/verify.mjs)
   - *Проверка:* `npm install`
2. **[vite.config.ts, tsconfig.json]** base './', strict: true
   - *Проверка:* `npx tsc --noEmit`
3. **[src/App.tsx, src/styles/*.css]** сетка 3x3: шапка, инспектор, сцена, телеметрия, док; скелеты без строк-заглушек
   - *Проверка:* `npm run build`
4. **[scripts/serve.mjs]** раздача dist с правильными MIME
   - *Проверка:* `curl index.html`

## Проверка
- `npm run build`

> *Примечание для исполнителя:* соблюдай контракты и ограничения лида; если в шагах не хватает мелких деталей (формул, порогов, текстов UI) — сверься с первоисточником в `spec/`.
