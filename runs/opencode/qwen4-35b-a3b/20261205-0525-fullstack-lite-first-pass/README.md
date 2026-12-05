# Прогон: opencode / qwen4-35b-a3b — fullstack, фаза lite

Тест: **fullstack** (`spec-fullstack/`), канон lite-части — `spec/`. Заказ человека: сначала
режим lite (фронт + data.json), full (back + compose) — следующим заходом.
Ветка: `run/opencode-qwen4-35b-a3b-20261205`.

## Состав

```
front/                 фронт: React 18 + TypeScript strict + Vite, Canvas 2D, Web Audio
  src/                 исходники (сцена, 14 топологий, приборы, док, инспектор, лог)
  dist/                сборка (локальная, в гит не идёт)
data.json              снимок данных сцены — единственный источник значений (lite)
acceptance/            clickthrough.mjs (Playwright), link-probe.mjs (замер связей),
                       shots/ — 21 скриншот, report.json — 25/25 PASS
.factory/              журнал прогона (пишет только tools/factory-log.mjs)
verdict.md             PASS (lite) / full — не доставлен (в работе)
meta.json              автор, модель, провайдер, режимы, скиллы
```

## Как поднять

```sh
cd front
npm install
npm run build     # tsc strict + vite, exit 0; data.json копируется в dist
npm run accept    # приёмка прокликиванием: 25/25 PASS, скриншоты в ../acceptance/shots/

# из корня репозитория:
node tools/run.mjs runs/opencode/qwen4-35b-a3b/20261205-0525-fullstack-lite-first-pass --mode lite --check
```

Приёмка поднимает свой статический сервер и сносит его в `finally` при любом исходе —
внешних контейнеров/процессов не остаётся.

## Что проверить глазами первым делом

- `acceptance/shots/01-start.png` — все 5 зон, сфера со связями, приборы;
- `03-preset-storm.png` — магента-пучок, WARN в логе;
- `06-topo-fractal-tree.png` / `06-topo-bundle-broken.png` — фрактальность и «ломаность»;
- `13-light-theme.png` — светлая тема, контраст сцены 0.525 ≥ 0.25.