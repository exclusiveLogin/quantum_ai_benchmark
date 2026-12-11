# Прогон: pi / deepseek-v4.1-flash-1017 / lite

Одностраничное демо «Quantum Neural Core — монитор нейро-ядра и телеметрии» по первому тесту
([`spec/`](../../../../spec/)), режим `lite`: без сервера и БД, данные сцены вшиты в сборку.

- Агент: `pi` ([`sandboxes/pi/`](../../../../sandboxes/pi/))
- Модель: `deepseek/deepseek-v4.1-flash-1017`, провайдер openrouter
- Ветка: `run/pi-deepseek-v4.1-flash-20261210` (от `origin/main`, коммит 8d8bd21)
- Заказ режима: только `lite` (см. `meta.json`)

## Двери (контракт команд, всё — из корня прогона)

```bash
npm install   # зависимости локальны, в гит не идут
npm run build # data.json -> src/data/*.json, tsc --noEmit strict, vite build (base './')
npm run lite  # статика + data.json без сервера: http://127.0.0.1:5178/ (порт: -- --port 5188)
npm run verify # каскад самопроверки: форма, данные, сборка, журнал, режим lite, приёмка, мета
```

- `npm run lite` — обязательная дверь режима `lite`: отдаёт `dist/` как страницу и `/data.json`
  из корня прогона, никакого API нет. Остановка — **Ctrl+C** (сервера приложения нет, сносить нечего).
- `npm run verify` — своя приёмка для судьи: пишет артефакты `.verify/verify_<шаг>.json` и
  сводку `.verify/verify_summary.json` по форме `schema/verify.mjs` стенда (локальная копия формы —
  `scripts/schema.mjs`, чтобы каскад работал без стенда). Артефакты читает дашборд/аудитор/судья.
- Сборка открывается из вложенного пути (`.../dist/`): пути к ресурсам относительные, 404 нет.
- Отдельной двери `npm run full` нет и быть не может: этот тест серверный стек не сдаёт
  (`full` — задание `spec-fullstack/`). Двери `npm run down` тоже нет: в режиме `lite` нечего сносить.

## Приёмка

```bash
npm run accept  # playwright-core + системный Chrome, окно 1280×900 (66 проверок, кадры в acceptance/)
```

Кадры — `acceptance/*.png`, отчёт — `acceptance/report.md` и `acceptance/report.json`
(66 проверок по `CLICK-MAP.md`/`ACCEPTANCE.md`, каждая — числа или кадр).
Дополнительно: `node scripts/gallery.mjs` — галерея всех 14 топологий,
`node scripts/shots.mjs` — кадры темы и фокуса узлов.

## Раскладка

```
data.json            источник данных сцены в корне прогона (узлы, пресеты, топологии, акценты, каналы, лог)
scripts/split-data.mjs  раскладывает data.json в src/data/*.json (единственный мост, вшивается в сборку)
src/data/            JSON-и и ленивый загрузчик (dynamic import с литеральными путями)
src/domain/          движок сцены: топологии (14), связи, повороты X/Y/Z + перспектива, реакции, цвет
src/presentation/    зоны: шапка, инспектор, сцена, лог, осциллограф, эквалайзер, локус, виджеты, док
src/application/     процедурный звук и генератор строк телеметрии
src/styles/app.css   темы (тёмная/светлая), акцент через CSS-переменные, кастомные скроллбары
acceptance/          скриншоты прокликивания, галерея топологий и отчёт приёмки
.factory/            журнал прогона (journal.jsonl — единственный источник правды, рендер board/chat)
verdict.md           PASS/FAIL с числами, кадрами и отклонениями
meta.json            автор, драйвер, модель, провайдер, режимы, скиллы, окружение
```

## Что учесть при разборе

- Выбор узлов — только мультивыбор в инспекторе, при старте пусто, пресет узлы не выбирает
  (`settings.json` + `MATH.md` + `CLICK-MAP.md §7`; противоречие с фразой `ACCEPTANCE.md` про
  «Calm 2 / Storm 6» описано в `verdict.md`).
- Локаторы приёмки: `[data-testid]` для зон и приборов, `[data-node-id]`, `[data-topology]`,
  `[data-preset]`, `[data-slider]`, `[data-selected]` для узлов.
