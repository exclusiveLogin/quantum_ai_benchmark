# cursor / grok-4.7-xhigh / 20261204-0136-qnc

Первый тест (`spec/`): демо без сервера. Часть одна, код в корне прогона. Заказ в `meta.json`: `"modes": ["lite"]`.

## Режимы

| режим | команда | что есть |
|---|---|---|
| `lite` | `npm run lite` | статика + `data.json`, на экране метка «ОФЛАЙН»; сборка при необходимости сама |
| `full` | — | нет: это не связка, `docker-compose.yml` нет |

```bash
npm run lite      # одна команда из корня этой папки
npm run build     # явная пересборка (для запуска lite не обязательна)
npm run verify    # сборка и прокликивание
```

Проверка стендом: `node tools/run.mjs <эта папка> --mode lite --check`.

`data.json` собирается из `src/data/*.json` скриптом `scripts/snapshot.mjs` перед `dev` и `build` и вшивается в бандл.
