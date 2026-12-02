# QNC — эталонный пример (зона `hermes`)

Реализация по ТЗ из `../instructions/`, сделана ассистентом как образец для сверки.
Стек: React 18 + TS strict + Vite, Canvas 2D + Web Audio, без внешних UI-библиотек.

## Проверка

```bash
npm install                 # зависимости приложения
npm run verify              # сборка (tsc --noEmit + vite build) и приёмка прокликиванием
```

`npm run verify` = `npm run build` + `npm run accept`.
`npm run accept` поднимает `dist/` локальным сервером, гоняет headless-браузер по прокликиванию
(28 шагов: пресеты, топологии, фокус узла, слайдеры, курсор, волна, темы, звук, акцент,
скроллбары, прореживание связей, виджеты) и кладёт скриншоты в `acceptance/`.
Приёмке нужен `playwright-core` — он в `acceptance/package.json` (`npm install` в той папке).

## Что смотреть глазами

- `acceptance/01-start.png` — сфера, сеть тонких связей, виджеты от узлов.
- `acceptance/19-focus-soft-links.png` — связь выделенного узла: мягкая, пульсирующая, не закрывает вид.
- `acceptance/20-thinning-20pct.png` — 20% плотности: форма читается целиком (равномерное прореживание).
- `acceptance/18-scrollbars.png` — тема и акцент в хроме (полосы прокрутки в headless не рисуются).
- `acceptance/21-instruments.png` — приборы: `ЭКВАЛАЙЗЕР-СПЕКТРОГРАФ` (48 полос = 8 узлов × 6,
  цвета из узлов) и `ЛОКУС РАСПРЕДЕЛЕНИЯ ЭНЕРГИИ` (точки-центроиды кластеров из геометрии сцены,
  ореолы = разброс кластера, фигура меняется с топологией/пресетом).

## Структура

```
src/data/*.json       данные: узлы, лог, пресеты, каналы, спеки, акценты, ядро
src/domain/           math · topologies (14 режимов) · engine (сцена, связи, морфинг)
src/application/      data · telemetry · audio
src/presentation/     Header · Inspector · Scene · Telemetry · Widgets · Dock
acceptance/           прокликивание + скриншоты (не часть приложения)
```
