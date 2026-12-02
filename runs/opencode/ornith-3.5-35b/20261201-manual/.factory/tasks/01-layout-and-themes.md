# Задача 01: сетка, зоны и темы (стадия 0)

**Статус:** done (код написан; ожидает приёмку чекером)

**Цель.** Реализовать цельную скелетную оболочку: CSS Grid 3×3 с пятью зонами и две
темы на CSS-переменных с переключателем и микроанимациями.

**Scope (файлы).**
- `src/styles/app.css` — grid-template-areas (header / inspector / canvas / telemetry / dock),
  стили панелей, слайдеров, кнопок, Skeleton-загрузки, keyframes (core-pulse, shimmer).
- `src/styles/themes.css` — темы `[data-theme="dark"]` (`#07090e`) и `[data-theme="light"]`
  (`#f0f4f8`), палитра (`#00f0ff`, `#ff0055`, `#0066ff`, `#e11d48`), radial-gradient spotlight.
- `src/presentation/components/Header.tsx`, `Loading.tsx`.
- `src/presentation/context.tsx` — `useTheme` (data-theme + localStorage).

**Out-of-scope.** Данные, логика сцены, телеметрия, аудио (следующие стадии).

**Сигнал готовности.** `npm run build` → exit 0, и
`python tools\verify.py . --stage 0` → exit 0.
