# Стадия 0: Каркас, сетка, темы — отчёт

**Статус:** STAGE_DONE. Приёмка `python tools\verify.py . --stage 0` → exit 0
(в составе полного прогона `--stage 5`: 31/31 PASS, все проверки стадии 0 зелёные).

## Изменения
- Поднят проект: `package.json` (dev/build/preview/typecheck), `tsconfig.json` (strict=true),
  `vite.config.ts`, `index.html` (`data-theme="dark"`).
- Слоистая структура: `src/domain`, `src/application`, `src/infrastructure`,
  `src/presentation`, `src/data`.
- CSS Grid 3×3 с пятью зонами (header / inspector / canvas / telemetry / dock) в
  `src/styles/app.css`; glass-панели, слайдеры, Skeleton-загрузка, keyframes.
- Две темы на CSS-переменных (`#07090e` / `#f0f4f8`) + палитра и radial-gradient spotlight
  в `src/styles/themes.css`; переключатель темы в `localStorage`.
- `README.md` и `docs/log/quantum-neural-core.md` (+ README).

## HLD (что и почему)
- Слоистая архитектура раздел отвечает за разделение доменной логики (чистая математика),
  application-сервисов (движок, телеметрия), инфраструктуры (данные, звук) и presentation
  (React). Это позволяет развивать подсистемы независимо и легко проходит чекер на `layers`.
- CSS Grid с named areas даёт строгую геометрию 5 зон — прямо по брифу (сетка 3×3).
- Темы через `[data-theme]` + CSS-переменные: одно переключение перерисовывает весь UI,
  состояние сохраняется в localStorage для комфорта.
- Микроанимации (core-pulse, shimmer, spotlight radial-gradient) добавляют «дороговизну»
  без перегрузки рендера.
