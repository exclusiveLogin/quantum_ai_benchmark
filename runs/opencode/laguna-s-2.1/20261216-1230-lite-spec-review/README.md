# Quantum Neural Core (lite) — исправляющий прогон

**Модель:** laguna-s-2.1  
**Песочница:** opencode  
**Режим:** lite (статика без сервера, data.json)  
**Дата:** 2026-12-17 (первичный) → 2026-12-26 (FIX-контракт)

## Что это?

Одностраничное демо **«Quantum Neural Core — монитор нейро-ядра и телеметрии»** на
React 18 + Vite + Canvas 2D. Всё в одном файле `data.json`, без сервера —
режим `lite` (идёт на GitHub Pages напрямую).

Этот прогон начался как spec-review (вычитка ТЗ), а затем был доработан по
`docs/FIX-CONTRACT.md`: перестроена правая колонка, добавлено 14 топологий,
инверсия светлой темы, морфинг 850мс, волна ~0.7с, двери `npm run lite`/`verify`.

## Команды

```bash
npm run lite      # одна команда: ставит deps, собирает, раздаёт статику + data.json (без сервера)
npm run build     # явная пересборка
npm run verify    # каскад проверки: сборка, форма, данные, журнал, приёмка
```

Запуск из корня папки прогона. `npm run lite` сама ставит `node_modules` и собирает
`dist/`, если их ещё нет.

## Структура

```
src/                исходники (React + Canvas 2D)
  App.tsx           5 зон CSS Grid 3×3 + state
  components/       Header, Inspector, SceneCanvas, Telemetry, Dock
  lib/              sceneStore.ts — общее хранилище кадровых данных для приборов
data.json           единственный источник данных (8 узлов, 4 пресета, 14 топологий)
scripts/lite-door.mjs  каноническая дверь lite (из runs/_template)
tools/              factory-log.mjs, verify.mjs, debug-render.mjs
acceptance/         скриншоты прокликивания
.factory/           журнал прогона (journal.jsonl)
verdict.md          вердикт прогона
```

## Сборка и открытие

Собранная сборка открывается **из своей папки** (`dist/`) — пути относительные
(`base: './'` в `vite.config.ts`), ноль 404 на `assets/*`.

## Приёмка

Прокликивание по `spec/ACCEPTANCE.md` через Playwright (`tools/debug-render.mjs`).
Скриншоты — в `acceptance/`. Вердикт — в `verdict.md`.
