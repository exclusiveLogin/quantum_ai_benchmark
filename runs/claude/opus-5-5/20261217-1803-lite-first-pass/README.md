# Quantum Neural Core — прогон claude / opus-5-5 / lite

Одностраничное демо «Quantum Neural Core — монитор нейро-ядра и телеметрии» по канону `spec/`:
React 18 + TypeScript (strict) + Vite, сцена и приборы — только Canvas 2D, звук — Web Audio.
Задание — `lite`: статика + `data.json`, сервера нет.

## Режимы

| режим | есть | как поднять | что видно |
|---|---|---|---|
| `lite` | да | `npm run build`, затем `npm run lite` | сборка `dist/` + `data.json`, бек не поднят; в шапке плашка `LITE · data.json · OFFLINE` |
| `full` | нет | — | не заказан заданием `lite`: compose и двери `full` в этом прогоне нет |

Лицо прогона: **одна часть — фронт, лежит в корне прогона** (`package.json`, `src/`, `index.html`,
`data.json`). Папок `front/` и `back/` нет: бека в задании `lite` нет.

## Команды (всё из корня прогона)

```
npm install        # зависимости (локально, в git не идут)
npm run build      # срезы data.json → src/data, tsc --noEmit, vite build, копия data.json в dist/
npm run lite       # раздать dist/ статикой на http://127.0.0.1:5178/ (Ctrl-C — стоп; порт: --port N)
npm run verify     # приёмка: сборка + форма + данные + журнал + режим lite + прокликивание Playwright
```

`npm run verify` ищет Chrome/Chromium (`CHROME_PATH` или стандартные пути). Нет браузера — шаг
прокликивания помечается «пропуск» с причиной. Флаг `npm run verify -- --no-browser` — без браузера.
Сносить нечего: `lite` поднимает только локальный процесс раздачи, контейнеров нет.

## Данные

`data.json` в корне — единственный источник значений сцены (узлы, пресеты, топологии, акценты,
каналы, пул лога, параметры сцены). `scripts/sync-data.mjs` детерминированно режет его на
`src/data/*.json` (8 срезов), приложение грузит их динамическим `import()` с литеральными путями
и до прихода показывает скелет зон. Правишь `data.json` → `npm run build` → сцена меняется.

## Раскладка

```
data.json                 данные сцены одним файлом (lite)
src/data/                 срезы data.json + типы + ленивый загрузчик
src/engine/               движок сцены: матрицы X/Y/Z и перспектива, 14 топологий, связи, физика
src/ui/                   шапка, инспектор, сцена, лог, осциллограф, приборы, док
src/audio/sound.ts        процедурный звук (Web Audio)
scripts/                  sync-data, copy-data, раздача статики, verify + accept (прокликивание)
acceptance/               скриншоты и отчёт приёмки (REPORT.md, report.json)
.verify/                  артефакты каскада verify_*.json и verify_summary.json
.factory/                 журнал прогона (только через tools/factory-log.mjs)
```
