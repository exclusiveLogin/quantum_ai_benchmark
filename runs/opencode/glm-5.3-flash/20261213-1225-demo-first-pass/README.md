# Прогон: opencode / glm-5.3-flash — Quantum Neural Core (lite)

Демо «Quantum Neural Core» по ТЗ `spec/` (задание lite: статика без сервера).
Папка прогона самодостаточна: фронт, данные и приёмка живут здесь.

## Двери (из корня этой папки)

```
npm install          # зависимости (локально, в гит не идут)
npm run build        # сборка: tsc --noEmit && vite build
npm run lite         # нарезка данных (scripts/assemble-data.mjs) + сборка статики
npm run verify       # приёмка: машинный каскад scripts/verify.mjs + прокликивание
                     #   scripts/clickthrough.mjs; артефакты в .verify/, кадры в acceptance/
```

Собранная статика (`dist/`) открывается из вложенного пути (vite `base: './'`):
любой статический сервер над `dist/`, например `npm run preview`.

## Что внутри

```
src/                 приложение: зоны UI, движок сцены, приборы, звук
scripts/             assemble-data, смоуки T6–T9, verify.mjs (каскад), clickthrough.mjs
acceptance/          кадры приёмки и смоуков + ct-report.json (числа по точкам)
.verify/             артефакты машинного каскада: verify_*.json + verify_summary.json
.factory/            журнал прогона (только через tools/factory-log.mjs)
data.json            собранные данные сцены; src/data/*.json — нарезка для приложения
verdict.md           вердикт прогона; meta.json — мета (автор, модель, режимы)
```

## Приёмка

`npm run verify` проверяет форму (двери, README, данные, журнал, режим lite),
затем прокликивает 20 пунктов `spec/ACCEPTANCE.md` в headless-браузере
(~1280×900) со скриншотами до/после. Детектор обводок самопроверяется на
синтетике (кольцо ловится, точки молчат), консоль обязана быть без ошибок.
Итог и отклонения — в `verdict.md`.
