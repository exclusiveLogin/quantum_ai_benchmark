# T4 — Сцена canvas 2D

- статус: done
- роль: developer
- план: READY (4 шагов)
- scope: src/presentation/Scene*
- DoD: частицы, связи, перспектива, курсор, клик-волна по контракту; npm run build -> 0; кадр

## Цель лида
Сцена canvas 2D: частицы по топологии, связи, вращение X/Y/Z с перспективой, свечение, реакция на курсор, клик-волна, морфинг топологии, один rAF-цикл

## Якоря (прочитать сначала)
- `C:\Users\Fox\orca\workspaces\quantum_ai_benchmark\qnc_fleet\runs\pi\fleet\20261225-1820-lite-glm-qwen4-ornith\docs\ARCHITECTURE.md`
- `C:\Users\Fox\orca\workspaces\quantum_ai_benchmark\qnc_fleet\runs\pi\fleet\20261225-1820-lite-glm-qwen4-ornith\docs\UI-CONTRACT.md`
- `C:\Users\Fox\orca\workspaces\quantum_ai_benchmark\qnc_fleet\spec\MATH.md`
- `C:\Users\Fox\orca\workspaces\quantum_ai_benchmark\qnc_fleet\runs\pi\fleet\20261225-1820-lite-glm-qwen4-ornith\src\domain\engine.ts`
- `C:\Users\Fox\orca\workspaces\quantum_ai_benchmark\qnc_fleet\runs\pi\fleet\20261225-1820-lite-glm-qwen4-ornith\src\types.ts`
- `C:\Users\Fox\orca\workspaces\quantum_ai_benchmark\qnc_fleet\spec\settings.json`

## Контракты и ограничения (чего НЕ делать)
- **Контракт:** Пиши файлы сцены в src/presentation/Scene* строго по карте ARCHITECTURE (Scene.tsx + стили). Всё считает домен (src/domain/*), сцена только рисует и вызывает engine API. Цвета и числа — из data.json/CSS-переменных, не из литералов. Один requestAnimationFrame на всё приложение, отмена в unmount
- **НЕ делать:** Не дублировать математику в компоненте — числа берутся из движка; не использовать three.js и прочие библиотеки; не рисовать в layout-эффектах без очистки; canvas с devicePixelRatio

## Пошаговый план для dev
1. **[src/presentation/Scene.tsx]** канвас, rAF-цикл, вызовы engine: шаг, позиции, связи, волна
   - *Проверка:* `npx tsc --noEmit`
2. **[связи и свечение]** градиентная прозрачность связей, flicker по MATH.md, размер/яркость частиц от кластера
   - *Проверка:* `визуальный кадр`
3. **[взаимодействие]** курсор: смещение близких частиц; клик: волна; морфинг при смене топологии
   - *Проверка:* `проверка на кадре`
4. **[проверка сборки]** npx tsc --noEmit и npm run build
   - *Проверка:* `0, dist пересобран`

## Проверка
- `npx tsc --noEmit -> 0; npm run build -> 0; сцена рисует частицы и связи (кадр в acceptance)`

> *Примечание для исполнителя:* соблюдай контракты и ограничения лида; если в шагах не хватает мелких деталей (формул, порогов, текстов UI) — сверься с первоисточником в `spec/`.
