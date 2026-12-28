# Quantum Neural Core — прогон lite

Монитор нейро-ядра и телеметрии: страница HUD 1280×900 — сцена (Canvas 2D), телеметрия
(терминал, осциллограф, эквалайзер, локус) и каркас данных из JSON. Задание `lite` — фронт
без сервера: статика + `data.json`, то же, что уходит на Pages.

## Двери

Из корня папки прогона, одной командой:

```bash
npm run lite      # одна команда: ставит зависимости (если нужно), собирает (если нужно),
                  # раздаёт статику + data.json на 127.0.0.1:5178 (-- --port 5188 для смены порта)
npm run build     # явная пересборка: node scripts/build-data.mjs && tsc --noEmit && vite build
npm run verify    # каскад приёмки: форма прогона + data.json ≡ src/data/*.json + счётчики канона
npm run data      # только собрать data.json из src/data/*.json
```

Отдельный `npm install` перед запуском не нужен — дверь `lite` ставит зависимости и собирает сама.

- **Режим lite:** без бэкенда и без сервера приложения. `scripts/lite-door.mjs` отдаёт `dist/`
  статику и корневой `data.json` (источник данных сцены — `src/data/*.json`; корневой `data.json` —
  собранный слепок тех же данных). `full`/`down` в этом задании нет.
- **Сборка:** React 18 + TypeScript (strict) + Vite, `base: './'` (сборка открывается из вложенного
  пути). Отрисовка — только Canvas 2D (Web Audio в задании не используется — звук синтезируется
  процедурно в `application/audio.ts`). Запрещены Three.js/MUI/AntD.
- **Статус сборки (2026-12-27):** `npm run build` → exit 2. `tsc`: `src/App.tsx(174,9): error TS2322` —
  `Telemetry` не принимает пропс `pulseHz`. Сборка не проходит; `dist/` собран раньше (17:29, журнал
  прогона), но текущий код не собирается. `npm run verify` → exit 0 (48 проверок) — каскад формы и
  данных, не сборка.
- **Приёмка:** прокликивание в браузере и скриншоты — задача T6, **не выполнена** (см. `verdict.md`).

## Раскладка папки

```
package.json            # двери: lite / build / verify / data; devDependencies: vite, tsc, @vitejs/plugin-react
index.html              # точка входа (#root)
tsconfig.json           # strict, bundler, resolveJsonModule, noEmit
vite.config.ts          # base './', react-плагин, outDir dist
scripts/
  lite-door.mjs         # дверь lite: одна команда, статика + data.json
  build-data.mjs        # собирает корневой data.json из src/data/*.json
  verify.mjs            # каскад приёмки (48 проверок)
src/
  data/                 # значения (единственный источник): nodes, presets, accents, topologies,
                        # channels, specs, logs, core (.json) + loader.ts (ленивый import())
  domain/               # типы и математика, чистый TS: types, clusters, links, log, scene,
                        # stats, topologies (14 генераторов)
  application/          # application-слой: store.ts (единый источник правды), audio.ts (Web Audio)
  presentation/         # React-слой: Scene.tsx/css (canvas), Telemetry.tsx/css (приборы),
                        # Header.tsx/css, Inspector.tsx/css, Dock.tsx/css
  styles/               # tokens.css (токены тем dark/light, акценты)
  App.tsx               # каркас + wiring 5 зон (Header/Inspector/Scene/Telemetry/Dock)
  App.css               # НЕ перестроен на сетку 3×3 — по-прежнему flex (сцена + телеметрия)
  main.tsx              # точка монтирования
data.json               # собранный слепок src/data (корень; отдаёт дверь lite)
dist/                   # сборка vite (локально, в гит не входит)
node_modules/           # локально, в гит не входит
docs/                   # контракты: ARCHITECTURE.md (каркас), UI-CONTRACT.md (токены, подписи, testid)
meta.json               # метка прогона (author, driver, model, modes, skills, note)
.factory/               # журнал прогона: journal.jsonl, board.md, chat.md, tasks/
verdict.md              # PASS/FAIL с сигналами (см. там)
```

## Статус прогона

См. `verdict.md`: T1–T4 done (T4 код есть, зажурналировано), T5 не закрыт (компоненты и store
написаны, сборка падает, сетка 3×3 не применена), T6 не сделана (приёмка, кадры), вердикт **FAIL**.
