# Quantum Neural Core lite

Прогон `lite` на `agent-venus-35ba3b`: одностраничный Vite + React + Canvas 2D HUD-симулятор
квантового нейронного ядра. Никакого бэка, БД, Redis и очередей — только `npm run lite`.

## Запуск

```bash
npm run lite      # поднимает статику dist/ и data.json на случайном порту
npm run build     # node scripts/build-data.mjs && vite build && copy data.json в dist/
npm run verify    # машинная проверка DoD: .verify/verify_<step>.json + verify_summary.json
npm run acceptance # 18 шагов приёмки в headless Chromium + кадры в acceptance/
```

`npm run lite` сам ставит зависимости и собирает проект, если их ещё нет
(`scripts/lite-door.mjs`). `vite.config.ts` задаёт `base: './'`, поэтому сборку можно
открывать и из подкаталога (`dist/index.html` работает без сервера-роутера).

## Что внутри

- `src/data/` — seven JSON-модулей (узлы, пресеты, сцена, каналы, логи, акценты, спеки)
  и ленивые dynamic imports; `scripts/build-data.mjs` склеивает их в `data.json` (10 секций).
- `src/engine/` — 14 топологий (`topologies.ts`), детерминированный морфинг, Y-rotation,
  наклон камеры, связи по proximity с uniform-stride, курсорная физика, ударные волны,
  буферы осциллографа, 48-полосный EQ, локус-статистика, палитры dark/light.
- `src/state/store.ts` — один внешний стор: тема, акцент, пресет, слайдеры, выделение
  узлов, звук, лог (кольцо на 240 строк), CSS-переменные акцента, persistence в localStorage.
- `src/components/` — Header, Inspector, SceneCanvas, Terminal, Oscilloscope, Equalizer,
  Locus, Dock; все канвасы на одном rAF-банке (`frameBus`), DPR ≤ 2.
  `Equalizer` — 8 групп × 6 столбиков (48 полос) с peak-hold; `Locus` — 4×2 small multiples,
  по одному эллипсу на узел (равномерный масштаб X/Y, ориентация по ковариации, ядро по энергии);
  `Dock` — grid 4 колонки × 2 строки: label+значение над full-width треками, пресеты и sound отдельным рядом.
- `src/engine/audio.ts` — процедурный Web Audio дрон (без аудиофайлов, активация жестом).

## Приёмка

- `acceptance/results.json` — 18/18 шагов, 25 PNG-кадров, 0 инцидентов консоли.
- `.verify/verify_summary.json` — 13 машинных шагов, все `ok` (0 problem, 0 skip).
- `verdict.md` — численный вердикт по пунктам ТЗ, включая допилку UI (T7).
- `.factory/journal.jsonl` — журнал нарезки T1–T7 и проверок.
- `.ui-fix.mjs` / `.ui-states.mjs` / `.ui-viewports.mjs` — пиксельные промеры приборов и dock:
  `.ui-fix-out2.json` (1280×900), `.ui-states-out.json` (13 состояний), `.ui-viewports-out.json`
  (1280/1440/1600/1024). Промеры считают реальные прогоны пикселей, связные компоненты эллипсов
  и bounding boxes элементов dock, а не только DOM-атрибуты.
