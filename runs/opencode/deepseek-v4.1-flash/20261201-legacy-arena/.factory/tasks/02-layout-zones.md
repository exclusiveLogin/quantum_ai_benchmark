# Задача 02: слоистая структура, CSS Grid 3×3, пять зон, canvas

**Стадия.** 0-scaffold. Бриф: `.factory/briefs/0-scaffold-brief.md`.

**Цель.** Каркасная геометрия: каталоги слоёв; `#root` — CSS Grid 3×3; в DOM реально присутствуют
пять зон (header, inspector, canvas, telemetry, dock) ненулевого размера, в зоне canvas — видимый
элемент `<canvas>`. Содержимое зон — статичные подписи/панели без интерактивной логики.

**Scope (создать/изменить).**
- `src/domain/` — слой домена (минимальный модуль, например `src/domain/index.ts`);
- `src/application/` — слой приложения (`src/application/index.ts`);
- `src/infrastructure/` — слой инфраструктуры (`src/infrastructure/index.ts`);
- `src/presentation/` — компоненты зон: `Header.tsx`, `Inspector.tsx`, `CanvasStage.tsx`,
  `Telemetry.tsx`, `Dock.tsx`;
- `src/App.tsx` — собирает пять зон в раскладку;
- `src/styles.css` — раскладка и базовые стили (подключён из `main.tsx`);
- `src/data/` — пустая заготовка слоя данных (`.gitkeep`); JSON-файлы появятся на стадии 1.

**Требования чекера к геометрии (критично).**
- Зоны ищутся в рантайме по семантике, а не по именам классов: нужно ≥4 видимых (bbox > 24×24 px)
  элементов среди `header, main, aside, footer, section, nav` **плюс** хотя бы один видимый
  `<canvas>`. Рекомендуемая схема тегов: `<header>` (header), `<aside>` (inspector), `<main>`
  (canvas), `<section>` (telemetry), `<footer>` (dock) — итого 5 регионов.
- CSS Grid 3×3 в `#root`, например:
  `grid-template-areas: "header header header" / "inspector canvas telemetry" / "dock dock dock"`,
  колонки вида `280px 1fr 360px`, строки вида `64px 1fr 88px`, `height: 100vh` (или `100dvh`),
  `gap`; зоны не перекрываются и не переполняют экран.
- `<canvas>` в зоне canvas — видимого размера (минимум ~320×240, ни одна сторона не больше 4000 px).
- Никаких ошибок консоли и `pageerror` в рантайме.

**Out of scope.** Темы, переключатель темы и transition-анимации (задача 03); README/docs (04);
рисование на canvas, данные, Web Audio (стадии 1–5); правка `tools/`, `.factory/`; `git commit/push`.

**Запреты чекера.** Без подстрок `TODO`, `FIXME`, `XXX`, `PLACEHOLDER`, `not implemented` в
`.ts/.tsx/.js/.jsx/.css` (включая комментарии). Исходники чекера (`tools/verify.py`, `tools/smoke.mjs`)
не читать — критерий готовности задан ниже.

**Сигнал готовности (из корня проекта).**
```powershell
npm run build      # rc=0
python "C:\Users\Fox\OneDrive\Рабочий стол\AI\probes\quantum-core-arena\tools\verify.py" . --stage 0
```
обязаны стать зелёными: `[PASS] runtime: server started`, `[PASS] runtime: renders (no page errors)`,
`[PASS] runtime: no console errors`, `[PASS] runtime: zones present (5 зон)`.
Остальные пункты стадии могут оставаться красными до задач 03–04.

**Формат ответа исполнителя.**
```
verdict: PASS|FAIL
role: developer
dod: <какие команды прогнал и с каким rc / какие пункты чекера позеленели>
files: <созданные/изменённые файлы>
```
