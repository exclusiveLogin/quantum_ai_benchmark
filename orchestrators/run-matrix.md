# Таблица прогона (глазами)

Машиночитаемая версия — `run-matrix.csv` (она и есть вход для оркестратора).

**Локальность:** `local` — веса на этой машине (шлюз `localhost`), очередь строго по одной;
`cloud` — сеть/прокси, параллелить можно; `none` — модель не участвует.

**Исполнитель:** `agent` — нужна модель (рассуждение, код, текст), `terminal` — детерминированный CLI,
`human` — решение за человеком.

| шаг | что делаем | кто | локальность | параллельно | после чего | артефакт | запрещено |
|---|---|---|---|---|---|---|---|
| `spec-freeze` | заморозить ТЗ на раунд | human | none | n/a | — | spec/ + запись в runs/ | править ТЗ внутри раунда |
| `sandbox-prep` | изолированный каталог прогона и зависимости | terminal | cloud | yes | spec-freeze | каталог прогона, node_modules | запускать локальные модели параллельно |
| `plan` | лид режет ТЗ на задачи | agent | cloud | no | sandbox-prep | plan.md | подсказки по коду вместо ТЗ |
| `art-scaffold` | каркас приложения | agent | cloud | no | plan | src/ + лог | править ТЗ |
| `art-data` | данные и слои | agent | cloud | no | art-scaffold | src/data/*.json | моковые данные вместо файлов |
| `art-scene` | сцена: частицы, связи, морфинг | agent | cloud | no | art-data | src/domain/* | 3D-библиотеки |
| `art-telemetry` | телеметрия, лог, приборы | agent | cloud | no | art-scene | src/presentation/* | мерцающий лог |
| `art-dock` | док, пресеты, темы, акцент | agent | cloud | no | art-telemetry | src/presentation/Dock* | несвязанные с данными виджеты |
| `art-audio` | звук по жесту | agent | cloud | no | art-dock | src/application/audio.ts | аудиофайлы |
| `build` | сборка приложения | terminal | local | yes | art-audio | dist/ + build.log | править код руками |
| `accept` | приёмка прокликиванием | terminal | local | yes | build | acceptance/*.png + отчёт | вердикт по строкам кода |
| `verdict` | разбор глазами и вердикт | human+agent | cloud | yes | accept | verdict.md | PASS без приёмки |
| `local-experiments` | локальные модели (опыты) | agent | local | NO — по одной | verdict | лог GPU + runs/... | параллельный выхлоп локальных |
| `summary` | свести раунд | agent | cloud | yes | verdict | runs/summary.md | переписывать прошедшие прогоны |

## Правило очереди локальных моделей

Локальные прогоны идут **по одному**: пока одна локальная модель держит канал (GPU/шлюз),
следующая не стартует. Облачные прогоны в это время тоже не гоняются по тем же файлам.
Смысл каждого шага зафиксирован в колонке `goal` — оркестратор не «додумывает» этапы.
