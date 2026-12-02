# Задача 00: каркас проекта (стадия 0)

**Статус:** done — приёмка `python tools\verify.py . --stage 0` → exit 0 (в полном прогоне
`--stage 5`: 31/31 PASS).

**Цель.** Поднять с нуля каркас приложения «Квантовый Нейро-Ядерный Монитор и Телеметрия»
(Quantum Neural Core) по брифу `.factory/briefs/0-scaffold.md`.

**Что должно появиться (scope).**
- `package.json` со скриптами `dev` / `build` / `typecheck` (Vite + React 18 + TypeScript);
- `tsconfig.json` в режиме `strict: true`, `vite.config.ts`, `index.html`;
- структура слоёв: `src/domain`, `src/application`, `src/infrastructure`, `src/presentation`, `src/data`;
- пять UI-зон в `src/presentation`: шапка, инспектор, canvas, телеметрия, док;
- две темы (тёмная/светлая) с переключателем и палитрой, лёгкие микроанимации;
- `README.md` проекта и `docs/log.md` (журнал работы).

**Чего делать НЕ надо.** Тяжёлые UI-фреймворки и 3D-библиотеки (только Canvas API),
заглушки TODO/FIXME/PLACEHOLDER/«not implemented», данные внутри кода вместо `src/data/*.json`.

**Сигнал готовности.** `npm run build` → exit 0, и `python tools\verify.py . --stage 0` → exit 0.
