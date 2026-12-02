# Стадия 0-scaffold: план нарезки (проход 1)

- Бриф стадии: `.factory/briefs/0-scaffold-brief.md` (внутри проекта).
- Задача прогона: `.factory/briefs/stage-0-scaffold-run.md`.
- Роль: lead. Проход 1 — только разбор и нарезка; код не писался, процессы исполнителей не поднимались.
- Дата: 2026-12-02.

## Исходное состояние дерева

- Исходников нет: в корне только `.factory/`, `tools/` (локальная копия чекера), `AGENTS.md`,
  `README-ocode.md`, `.gitignore`. `package.json`, `tsconfig.json`, `src/` отсутствуют.
- `.factory/tasks/` был пуст — эта нарезка создаёт обязательный набор задач стадии.
- Стадия 0 — первая в цепочке 0..6; «принятое на прошлых стадиях» отсутствует.

## Контракт приёмки стадии

```
python "C:\Users\Fox\OneDrive\Рабочий стол\AI\probes\quantum-core-arena\tools\verify.py" . --stage 0
```
должен дать rc=0 и строку `--- 13/13 checks passed (стадия 0; ...) ---`; проверки стадий 1–6 — в SKIP.

Фактический состав 13 применимых проверок (сверено по текущему чекеру арены):
1. `package.json+scripts` — package.json + скрипты `dev`/`build` (в брифе ещё `typecheck`) — задача 01;
2. `tsconfig strict` — `compilerOptions.strict = true` — 01;
3. `build exit 0` — `npm run build` rc=0 (чекер запускает сам) — 01;
4. `README.md` — 04;
5. `docs/log` — файлы `docs/log/README.md` + `docs/log/quantum-neural-core.md` — 04;
6. `no stubs` — в `.ts/.tsx/.js/.jsx/.css` нет подстрок TODO/FIXME/XXX/PLACEHOLDER/«not implemented»
   (регистронезависимо, включая комментарии) — 01–04;
7. `no vite import-analysis warning` — не допускать `import()` с переменным путём — 01–04 (скрытая
   в брифе, но применима со стадии 0);
8. `runtime: server started` — 02;
9. `runtime: renders (no page errors)` — 02;
10. `runtime: no console errors` — 02–03;
11. `runtime: zones present (5 зон)` — ≥4 видимых (bbox > 24×24 px) семантических региона
    (header, main, aside, footer, section, nav) + видимый `<canvas>` — 02;
12. `runtime: theme switch works` — клик по контролу меняет computed фон body/documentElement или
    `data-theme` на `<html>` — 03;
13. `runtime: micro animations` — ≥3 элементов с живым transition/animation — 03.

(Пункт «runtime smoke» из брифа печатается только при сбое смоука; в успешном прогоне его заменяет
`no vite import-analysis warning`. Итоговая строка — 13/13.)

## Задачи (обязательны, порядок строгий, по одной)

| № | Файл | Суть | Сигнал |
|---|------|------|--------|
| 01 | `.factory/tasks/01-scaffold-setup.md` | package.json (dev/build/typecheck/preview), tsconfig strict, vite.config.ts, index.html, src/main.tsx, src/App.tsx, `npm install` | `npm install` + `npm run build` + `npm run typecheck` → rc=0 |
| 02 | `.factory/tasks/02-layout-zones.md` | слои domain/application/infrastructure/presentation (+ src/data), CSS Grid 3×3, пять зон семантическими тегами, видимый `<canvas>` | `npm run build` rc=0; чекер: `runtime: server started`, `renders`, `no console errors`, `zones present` |
| 03 | `.factory/tasks/03-themes-motion.md` | две темы на CSS-переменных, кнопка-переключатель (`data-theme` на `<html>`), ≥3 элементов с transition | `npm run build` rc=0; чекер: `theme switch works`, `micro animations` |
| 04 | `.factory/tasks/04-readme-docs.md` | README.md, `docs/log/README.md`, `docs/log/quantum-neural-core.md` | чекер: `README.md`, `docs/log`; после 01–04 — 13/13, rc=0 |

## Риски и примечания для прохода 2

- **`npm install` обязателен.** Без `node_modules` чекер молча пропускает блок сборки и рантайма
  (слепая зона: может вернуть rc=0 на неполном наборе) — приёмка только по строке `13/13`.
- **Локальная копия чекера устарела.** `tools/verify.py` и `tools/smoke.mjs` внутри проекта —
  снимок от 01.12 (до обновления чекера арены 02.12). Сигнал — только абсолютный путь арены из
  брифа; локальную копию не использовать и не править.
- **Рантайм-проверки** идут через Playwright (headless Chromium) по статике `dist/`; foreground-серверы
  (`vite dev`/`preview`) не запускать — чекер поднимает сервер сам. `npm run build` перед проверкой.
- **Смоук кликает контролы** (тема, до ~14–16 кликов) — обработчики должны быть безопасными (без
  throw), иначе `no console errors` краснеет. Никаких ошибок страницы и консоли.
- **`no stubs`** ловит подстроки в том числе в комментариях; `XXX` — как подстроку.
- Задачи 02–04 не переписывают уже принятое в 01 и не трогают `tools/`, `.factory/`, `AGENTS.md`,
  `README-ocode.md`; `git commit`/`git push` не запускать.
- Финальный отчёт стадии (проход 2): `.factory/goals/stage-0-scaffold.md` («Изменения» + «HLD»),
  ответ стадии — только после `verify.py --stage 0` rc=0.

## Выход прохода 1

- Нарезано 4 задачи (файлы `01`…`04` в `.factory/tasks/`), план — этот файл.
- Код не писался. Проход 2 исполняется отдельно: роль `developer` (отдельные процессы Pi), правки
  файлов — только через неё; после всех задач — приёмка чекером и отчёт.
