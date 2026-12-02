# Задача 03: сцена на Canvas (стадия 2)

**Статус:** done — приёмка `python tools\verify.py . --stage 2` → exit 0
(в составе полного прогона `--stage 5`: 31/31 PASS).

**Цель.** Сфера ровно из 150 частиц на чистом 2D Canvas API: собственные матрицы
ворота X/Y/Z и перспектива; линии связей с прозрачностью по Z; курсор отталкивает
частицы, клик — ударная волну со сменой цвета.

**Scope (файлы).**
- `src/domain/scene.ts` — `PARTICLE_COUNT = 150`, `fibonacciSphere`, `rotateX/Y/Z`, `project`.
- `src/presentation/components/SceneCanvas.tsx` — rAF-loop, проекция, связи, pointer/wave
  реакция, `window.__qnc = { particleCount: 150 }`, центровка и покрытие зоны.
- `src/application/engine.ts` — акцентный цвет для пресетов.

**Out-of-scope.** Телеметрия, док, аудио (следующие стадии).

**Сигнал готовности.** `npm run build` → exit 0, и
`python tools\verify.py . --stage 2` → exit 0.
