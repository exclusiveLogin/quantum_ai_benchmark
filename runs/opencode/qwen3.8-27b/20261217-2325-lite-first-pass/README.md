# Прогон: opencode / qwen3.8-27b (lmstudio) — Quantum Neural Core, задание `lite`

Одностраничное демо по `spec/` (ТЗ): 3D-сцена из 8 узлов-кластеров на Canvas 2D, терминальный лог,
осциллограф, два прибора (эквалайзер-спектрограф и локус), процедурный Web Audio. Статика +
`data.json`, без сервера — задание `lite`.

## Двери (из корня прогона)

```
npm install     # зависимости (playwright при первом verify подтянет chromium сам)
npm run build   # sync-data (data.json → src/data/*.json) + tsc --noEmit + vite build (base './')
npm run lite    # статика + data.json на http://127.0.0.1:4173 (Ctrl-C — снос)
npm run verify  # приёмка: сборка + прокликивание Playwright 1280×900 + артефакты .verify/ и acceptance/
```

## Раскладка

```
data.json              единый источник значений (узлы, пресеты, топологии, приборы)
index.html             точка входа
src/
  main.tsx, App.tsx    монтирование, boot-экран
  types.ts, state.ts   типы; UiStore (external store) — React не ре-рендерит кадр
  theme.css            темы (тёмная/светлая) и акцент CSS-переменными
  data/load.ts         ленивый dynamic import 9 JSON из src/data
  scene/topologies.ts  14 фигур; кластер узла — пространственно связная область
  scene/engine.ts      SceneEngine: проекция, морфинг 850 мс, связи, курсор, волны, снапшот для приборов
  audio/synth.ts       Web Audio: эмбиент-дрон + отклики, включение только по жесту
  components/          Header, Inspector, TerminalLog, Oscilloscope, Equalizer, Locus, Dock, Core
scripts/
  sync-data.mjs        data.json → src/data/*.json (при build)
  lite.mjs             статический сервер над dist/ + data.json
  verify/run-verify.mjs каскад приёмки (16 шагов; валидатор schema/verify.mjs вшит локально)
acceptance/            скриншоты прокликивания
.verify/               артефакты шагов verify_*.json + verify_summary.json
.factory/              журнал прогона (пишется только через tools/factory-log.mjs)
```

## Как принималось

`npm run verify` поднимает свой статический сервер (корень + вложенный префикс `/nested/deep/`),
открывает сборку в headless Chromium 1280×900 и проходит `spec/ACCEPTANCE.md` по пунктам:
пресеты по числам CLICK-MAP, топологии, выбор узлов, слайдеры (частицы 60/400), мышь,
контраст тем, звук, приборы, связи и детектор обводок-колец (с самопроверкой на синтетике),
чистота консоли, журнал, схема артефактов, вердикт. Сервер сносите в `finally` при любом исходе.

## Итог

PASS, 16/16 шагов. Подробности, числа и интерпретации — в `verdict.md`.
