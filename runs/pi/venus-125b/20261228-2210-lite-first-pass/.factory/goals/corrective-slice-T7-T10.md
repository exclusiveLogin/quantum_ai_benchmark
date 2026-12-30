# исправительный-срез-T7-T10
status: accepted

## Сделано
- T7: выбранный узел даёт кластер оттенком узла, радиус ×1.7, яркость 1.25 и свечение; невыбранные частицы притухают (alpha 0.30), связи — 0.075; сброс возвращает обычный вид.
- T8: эквалайзер и локус берут цвет каждого узла из данных; выбранные группы выше/крупнее и ярче, невыбранные притухают; эллипсы локуса — энергетическое распределение (отклонение от DESIGN §«Roles of colour», п.2).
- T9: удалены фиктивные карточки Canvas 2D, Dual-channel scope, Fibonacci sphere; в библиотеке только 14 топологий.
- T10: fractal-tree, fractal-tetra, fractal-snowflake переписаны на рекурсивные ветви/снежинку/тетраэдр; масштаб задаётся из данных топологий и измеряется по bounding box (целевой ориентир 50–65%, допуск приёмки 45–95%).
- Повторный контроль T10: snowflake — шесть прямолинейных лучей через 60° в XY с рекурсивными боковыми ветвями (длина 0.55/0.4 от луча, глубина 3), tilt 0.48, scale 1.05; tetra — вложенные подтетраэдры с рёбрами каждого уровня и точками на рёбрах, scale 1.25; приёмка проверяет 6-лучевую структуру (ray 56% vs gap 30%, ratio 1.88) и точки рёбер в проекции canvas; кадры 03-topology-fractal-snowflake.png и 03-topology-fractal-tetra.png перегенерированы.

## Изменения
- src/components/SceneCanvas.tsx: проп `scale`, режим выбора `data-selection-active`, `data-selected-radius` (1.7/1), цвет выбранных частиц из `nodeColors`.
- src/components/WidgetCanvas.tsx: `data-color-mode="node"`, `data-selection-active`, выбранные бары +18% высоты, эллипсы +35%, alpha 0.98; невыбранные 0.82/0.36.
- src/domain/scene.ts: рекурсивные генераторы трёх фракталов, `topologyPointAt(topology, i, count, scale)`, `SceneEngine.setTopology(..., tilt, scale)`.
- src/domain/types.ts: `scale` в `SceneTopology` и `SceneEngineState`.
- src/App.tsx: `activeTopology.scale` прокинут в `SceneCanvas`.
- src/data/topologies.json, data.json: поле `scale` у всех 14 топологий (fractal-tetra 1.25).
- scripts/acceptance.mjs: кадры по 14 топологиям, проверка отсутствия spec-карточек, цветовые замеры canvas, bounding box фракталов.
- scripts/verify.mjs, scripts/lite-door.mjs: структурные проверки 11/11, Windows-совместимый запуск.
- README.md, verdict.md, meta.json: числовые отчёты исправительного среза.

## HLD
- решение: общий `SceneEngine` создаётся в `SceneCanvas` и передаётся в `WidgetCanvas` — сцена, эквалайзер и локус рисуют одну геометрию; выбор узла и масштаб идут из данных, а не из «на глаз».
- решение: цвет приборов — оттенок узла из `nodes.json`, ручной акцент меняет только хром; это осознанное отклонение от DESIGN п.2 ради читаемости групп.
- решение: масштаб фракталов задаётся полем `scale` в топологиях и проверяется bounding box'ом canvas, а не субъективной оценкой.
- решение: приёмка работает на актуальной сборке (verify собирает dist до браузера), иначе `data-selected` читается из устаревшего бандла.

## DoD
- item: T7 выбор узла
  signal: npm run accept → 16/16 шагов; data-selected-radius 1.7 → 1; цветовые замеры #574cf0 > 100 пикселей
- item: T8 приборы цветом узла
  signal: data-color-mode=node; 8/8 оттенков узлов в локусе; выбранные 0,2,7 сохранены
- item: T9 убрать лишние карточки
  signal: spec-* count 0; .spec-grid count 0; 14 карточек топологий
- item: T10 фракталы
  signal: bounding box fractal-tree/snowflake/tetra в диапазоне 45–95% span (snowflake 56.1%x54.6%, tetra 73.0%x58.0%); ray-check снежинки 56% vs 30%; кадры 03-topology-fractal-*.png
- item: сборки и приёмка
  signal: tsc 0; npm run build 0; npm run accept 0 (48 PNG, 19 запросов, 0 сбоев, 0 ошибок); npm run verify 0 (11/11)

files:
- src/components/SceneCanvas.tsx
- src/components/WidgetCanvas.tsx
- src/domain/scene.ts
- src/domain/types.ts
- src/App.tsx
- src/data/topologies.json
- data.json
- scripts/acceptance.mjs
- scripts/verify.mjs
- README.md
- verdict.md
- meta.json
