# Прогон: opencode / qwen3.8-flash-next — demo (20261203)

Первый пакет (`spec/`): демо без сервера. Заказ в `meta.json`: `"modes": ["lite"]`.

## Запуск (из корня этой папки)

```bash
npm run lite      # одна команда: install+build при необходимости, статика + data.json на :5178
npm run build     # явная пересборка (для запуска lite не обязательна)
npm run verify    # build + accept
npm run accept    # прокликивание Playwright, кадры в acceptance/
```

Режима `full` нет: серверный стек этот прогон не сдаёт.

## Данные

`data.json` в корне прогона — снимок сцены для `lite`.