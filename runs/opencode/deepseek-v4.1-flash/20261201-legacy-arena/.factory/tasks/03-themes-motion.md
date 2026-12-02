# Задача 03: две темы на CSS-переменных + микроанимации

**Стадия.** 0-scaffold. Бриф: `.factory/briefs/0-scaffold-brief.md`.

**Цель.** Тёмная и светлая темы на CSS custom properties; переключатель меняет тему (и вычисленный
фон страницы) по клику; в рантайме ≥3 элемента с живым transition/animation.

**Scope (изменить).**
- `src/styles.css`: палитры тем через CSS-переменные — `[data-theme="dark"]` и `[data-theme="light"]`
  (на `html`/`:root`), различаются как минимум `--bg` (а также `--panel`, `--text`, `--accent`);
  `body { background: var(--bg); color: var(--text); }` — фон задан явно, не transparent;
  темы визуально различимы.
- `src/presentation/Header.tsx`: кнопка переключателя (`<button type="button">`), по клику тоглит
  `document.documentElement.dataset.theme` (`dark` ↔ `light`); тема по умолчанию — dark; обработчик
  без ошибок и исключений.
- Микроанимации: `transition` не менее чем на трёх элементах (например, `.zone { transition:
  background-color 200ms ease, color 200ms ease; }` и кнопки) — чекер считает элементы, у которых
  computed `transition-duration` > 0.01s (или анимация).

**Почему так (как это видит чекер).** Смоук кликает до 14 контролов и требует, чтобы после клика
изменился `getComputedStyle(body).backgroundColor`, фон `documentElement` или атрибут `data-theme`
на `<html>`. Переключатель должен быть кнопкой в DOM и менять тему/фон. Любые клики не должны
порождать ошибок консоли (иначе `runtime: no console errors` краснеет).

**Out of scope.** Логика зон и данные, рисование на canvas, Web Audio (стадии 1–5), README/docs (04),
правка `tools/`, `.factory/`; `git commit/push`.

**Запреты чекера.** Без подстрок `TODO`, `FIXME`, `XXX`, `PLACEHOLDER`, `not implemented` в
`.ts/.tsx/.js/.jsx/.css` (включая комментарии).

**Сигнал готовности (из корня проекта).**
```powershell
npm run build      # rc=0
python "C:\Users\Fox\OneDrive\Рабочий стол\AI\probes\quantum-core-arena\tools\verify.py" . --stage 0
```
обязаны стать зелёными: `[PASS] runtime: theme switch works`, `[PASS] runtime: micro animations`;
остаются зелёными `runtime: no console errors`, `runtime: renders (no page errors)`,
`runtime: zones present (5 зон)`.

**Формат ответа исполнителя.**
```
verdict: PASS|FAIL
role: developer
dod: <какие команды прогнал и с каким rc / какие пункты чекера позеленели>
files: <созданные/изменённые файлы>
```
