# Стадия 2: 3D-сцена на Canvas — отчёт

**Статус:** STAGE_DONE. Приёмка `python tools\verify.py . --stage 2` → exit 0
(`window.__qnc.particleCount=150`, canvas drawn/centered, pointer affects scene).

## Изменения
- `src/domain/scene.ts`: `PARTICLE_COUNT = 150`, Fibonacci-спираль для равномерного
  распределения; собственные `rotateX/Y/Z` + `project` (перспектива, FOV).
- `src/presentation/components/SceneCanvas.tsx`: rAF-loop рисует сферу; линии связей с
  прозрачностью по глубине Z; курсор отталкивает частицы (`pointermove`), клик — ударную
  волну со сменой цвета (`pointerdown`); `window.__qnc = { particleCount: 150 }`.
- Сцена центрирована и занимает зону (покрытие ~13%), размер ограничен MAX_DIM=760.
- В `Engine` добавлен акцентный цвет для пресетов.

## HLD (что и почему)
- Fibonacci-спираль даёт визуально равномерную сферу ровно из 150 точек — детерминированно,
  без случайности (стабильная топология связей).
- Собственные матрицы поворота и перспектива вместо 3D-движка: легко, быстро, точно по ТЗ
  («custom X/Y/Z rotation matrices and perspective»).
- Реакция на курсор и клик через события указателя + волны в ref (без per-frame re-render) —
  плавно и без перегрузки React. Экспорт `window.__qnc` — контракт рантайма для чекера.
