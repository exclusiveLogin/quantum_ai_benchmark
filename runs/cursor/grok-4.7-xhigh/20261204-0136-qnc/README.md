# cursor / grok-4.7-xhigh / 20261204-0136-qnc

Первый тест (`spec/`): демо без сервера. Часть одна, код в корне прогона. Заказ в `meta.json`: `"modes": ["lite"]`.

## Режимы

| режим | команда | что есть |
|---|---|---|
| `lite` | `node tools/run.mjs <эта папка> --mode lite` | сборка `dist/` + снимок `data.json`, на экране метка «ОФЛАЙН» |
| `full` | — | нет: это не связка, `docker-compose.yml` нет |

Проверка: `node tools/run.mjs <эта папка> --mode lite --check`.

Сборка и прокликивание из этой папки: `npm run verify`.

`data.json` собирается из `src/data/*.json` скриптом `scripts/snapshot.mjs` перед `dev` и `build` и вшивается в бандл.
