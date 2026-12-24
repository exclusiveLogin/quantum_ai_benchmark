# T2 — Стандalone режим

- статус: done
- роль: developer
- план: READY (2 шагов)
- scope: lite
- DoD: vite preview работает, data.json загружается

## Цель лида
Стандalone режим работает с data.json

## Якоря (прочитать сначала)
- `data.json`
- `index.html`

## Контракты и ограничения (чего НЕ делать)
- **Контракт:** vite preview работает, data.json загружается
- **НЕ делать:** 404 на data.json

## Пошаговый план для dev
1. **[vite.config.js]** Проверить base: ./'
   - *Проверка:* `npm run preview -> 0`
2. **[dist/data.json]** Проверить загрузку
   - *Проверка:* `curl http://localhost:5173/data.json -> 200`

## Проверка
- `node tools/run.mjs runs/opencode/qwen3-coder-next/20261220-2137-lite-sys-test --mode lite --check`

> *Примечание для исполнителя:* соблюдай контракты и ограничения лида; если в шагах не хватает мелких деталей (формул, порогов, текстов UI) — сверься с первоисточником в `spec/`.
