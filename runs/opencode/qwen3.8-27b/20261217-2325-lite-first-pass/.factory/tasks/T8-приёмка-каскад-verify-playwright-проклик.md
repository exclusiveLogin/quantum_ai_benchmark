# T8 — Приёмка: каскад verify + Playwright-прокликивание

- статус: done
- роль: developer
- план: READY (1 шагов)
- scope: scripts/verify/*, .verify/, acceptance/, verdict.md
- DoD: npm run verify: сборка+форма+данные+журнал+режимы -> .verify/verify_*.json + verify_summary.json по schema/verify.mjs; 18 пунктов прокликивания со скриншотами до/после; детектор колец сначала на синтетике; контраст светлой темы >=0.25 и >=0.7 тёмной; 0 ошибок консоли; verdict.md заполнен

## Цель лида
npm run verify: Playwright headless, 18 пунктов spec/ACCEPTANCE.md, скриншоты в acceptance/, детектор колец с самопроверкой на синтетике, контраст тем, 0 ошибок консоли, .verify/verify_*.json + verify_summary.json

## Якоря (прочитать сначала)
- `spec/ACCEPTANCE.md`
- `scripts/verify/run-verify.mjs`
- `schema/verify.mjs`

## Контракты и ограничения (чего НЕ делать)
- **Контракт:** Валидатор формы встроен локально (прогон самодостаточен); артефакты в .verify/, кадры в acceptance/
- **НЕ делать:** audit/ не читать — приёмка пишется только по spec/ACCEPTANCE.md

## Пошаговый план для dev
1. **[scripts/verify/run-verify.mjs]** прокликивание 18 пунктов, метрики, артефакты
   - *Проверка:* `verify_summary.json проходит по схеме`

## Проверка
- `npm run verify`

> *Примечание для исполнителя:* соблюдай контракты и ограничения лида; если в шагах не хватает мелких деталей (формул, порогов, текстов UI) — сверься с первоисточником в `spec/`.
