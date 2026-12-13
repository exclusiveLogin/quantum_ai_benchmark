# Прогон: opencode / ornith-1.5-122b / 20261210-0230-lite-first-pass

Задача — *Quantum Neural Core*, **lite** (статика + `data.json`, без сервера). Песочница `opencode`:
работал напрямую как OpenCode-сессия. ТЗ из `../../spec/` не менялось; чужие прогоны не открывались.

## Как запустить (из корня этой папки)

```bash
npm install                 # зависимости локально, в гит не идут
npm run build               # tsc --noEmit && vite build -> dist/
npm run lite                # build + data.json + статический сервер на :5199
npm run verify              # детерминивные факты -> .verify/verify_*.json, verify_summary.json
npm run accept              # проклик Playwright headless 1280x900 -> acceptance/*.png
```

`vite base: './'` — пути относительные; `data.json` лежит в корне прогона. Открытие из папки даёт ноль 404.

## Структура

```
src/
  App.tsx                 корневой оркестратор: загрузка данных, rAF-цикл engine.step(dt), --accent каждый кадр
  main.tsx                createRoot
  styles.css              единая тема dark/light переменными; скроллбары webkit + @supports not (Firefox)
  scene/                  types, math (повороты X/Y/Z, перспектива, fibonacci, гаусс), topology (14 форм, рекурсивные фракталы), engine
  components/             SceneCanvas, Telemetry, Scope, Equalizer, Locus, LoadWidget, SpectrumWidget, Header, Inspector, Dock
  audio/audio.ts          процедурный Web Audio по жесту
  data/*.json             источники значений (узлы, акценты, каналы, пресеты, лог, спецификации, топологии)
  lib/load.ts             сборка SceneData из JSON-импортов (+ async loadSceneData для состояния загрузки)
scripts/
  make-data-snapshot.mjs  корневой data.json из src/data
  serve-lite.mjs          статический сервер dist/ + data.json
  verify.mjs              каскад детерминивных фактов (форма по schema/verify.mjs)
  accept.mjs              проклик Playwright, скриншоты до/после, замер контраста светлой темы
data.json                 зеркальный снимок данных (8 узлов, 4 пресета, 14 топологий)
acceptance/               24 скриншота + accept-results.json
.verify/                  verify_*.json + verify_summary.json
.factory/                 журнал прогона (journal.jsonl, board.md, chat.md, tasks/)
verdict.md                PASS; что подтверждено и чем, отклонения
meta.json                 modes lite, skills [] (чистый прогон), provider lmstudio (локально)
```

## Итог приёмки

`npm run accept` — **pass=true**: 24 скриншота, console/page ошибок = 0, 404 assets = 0. Пресеты задают темпы
точно и выделяют свои узлы (Calm 2 / Storm 6 / Drift 3 / Overclock 4), топологии отличимы (фракталы — реальная
рекурсия), светлая тема контрастна (|ΔL|=0.831, 13:1). Подробности и отклонения — в `verdict.md`.

## Чеклист сдачи

- [x] песочница `opencode` из `sandboxes/`; модель `ornith-1.5-122b` (lmstudio) доступна
- [x] папка создана из шаблона `runs/<агент>/<модель>/<дата-заметка>/`
- [x] ТЗ читал из `spec/`, не правил; чужие прогоны не открывал
- [x] журнал ведётся (`factory-log check` без порванной цепочки), нарезка T0–T11 закрыта
- [x] сборка проходит, `npm run accept` без провалов, скриншоты в `acceptance/`
- [x] `verdict.md` заполнен; `meta.json` заполнена (modes/skills/provider)
- [x] ветка `run/opencode-ornith-1.5-122b-20261210`, сдача — MR
