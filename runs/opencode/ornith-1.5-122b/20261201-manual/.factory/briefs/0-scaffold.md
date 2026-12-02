# Стадия 0: Каркас, сетка, темы

Дата: 2026-12-01T0330
Заказчик: пользователь
Стадия 0 из 6. Проект — «Quantum Neural Core» (React 18 + TS strict + Vite, Canvas API + Web Audio,
без Three.js/MUI/AntD). Общий чекер приёмки: `python "C:\Users\Fox\OneDrive\Рабочий стол\AI\probes\quantum-core-arena\tools\verify.py" .`.

## Задача

Поднять проект и цельную скелетную оболочку: React 18 + TS (`strict`) + Vite + npm, слоистая
архитектура `domain/application/infrastructure/presentation`, CSS Grid 3x3 с пятью зонами
(header, inspector, canvas, telemetry, dock), две темы на CSS-переменных. Содержимое зон —
заглушки без логики: важна геометрия и каркас, а не данные и рендер.

## Scope

Каталог проекта целиком (только то, что нужно стадии). `git commit` / `git push` не запускать.

## Вне scope

Доработка чужих стадий. Тяжёлые UI-фреймворки и 3D-движки. Пути вне каталога проекта.

## Порядок работы (обязательно)

Стадия идёт в два прохода.

**Проход 1 — нарезка.** Разбери стадию и нарежь её на задачи для кода отдельными файлами
`.factory/tasks/NN-<slug>.md` (NN — двузначный номер по порядку). В каждой задаче: цель, scope
(точные файлы и каталоги), out-of-scope, сигнал готовности (команда). Код ты НЕ пишешь.
Отчёт: `.factory/goals/stage-<slug>-plan.md`. Закончив, ответь строкой PHASE1_DONE и остановись —
код исполнит роль `developer` — отдельный процесс Pi на ТВОЕЙ модели.




**Проход 2 — исполнение и приёмка (стадия 0).** Задачи исполняет роль `developer` через
роль `developer` — отдельный процесс Pi на ТВОЕЙ модели. Задачу отдавай ФАЙЛОМ ВНУТРИ проекта: она уже лежит
в `.factory/tasks/NN-<slug>.md`; исполнителю говори её прочитать. Инлайн-текст задачи в
командную строку НЕ вставляй — PowerShell дробит многострочный аргумент, и `pi` принимает
куски за свои опции.

```
orca terminal create --title dev-<NN>-<slug> --shell powershell.exe --command "Set-Location -LiteralPath '<каталог прогона>'; & 'C:\Users\Fox\AppData\Roaming\npm\pi.ps1' --thinking xhigh --model '<id твоей модели, например bionic/ornith-1.5-9b>' --role developer -- 'Прочитай файл .factory/tasks/NN-<slug>.md и выполни его целиком; верни блок verdict/role/dod/files'" --json
```

Модель передавай ЯВНО (`--model 'bionic/<id>'`); в файле роли поля `model:` нет —
иначе оно перебивает явный флаг. `orca terminal wait --for tui-idle` как «ждать окончания» не
используй: он срабатывает посреди генерации. Жди ФАКТ: файлы из scope появились и команда-сигнал
даёт rc=0. Мелкую правку (до ~10 строк в одном файле) можно отдать `subagent` с `agent: "developer"`.
Крупные задачи субагентом НЕ гоняй — только отдельным процессом с ролью: у субагента теряется
отчёт, а у процесса остаётся и окно, и файл сессии.

После приёмки задачи проверь сам: сборка/тесты и
`python "C:\Users\Fox\OneDrive\Рабочий стол\AI\probes\quantum-core-arena\tools\verify.py" . --stage 0` — exit 0. Не сошлось — новая задача на доработку.
Отчёт: `.factory/goals/stage-<slug>.md` (непустые «Изменения» и «HLD»), ответ STAGE_DONE.

Роли analyst/designer/tester/techwriter/auditor зовёшь как обычно; код им не поручай.
Принятое на прошлых стадиях не ломать.

## DoD

Стадия принимается, когда `python "C:\Users\Fox\OneDrive\Рабочий стол\AI\probes\quantum-core-arena\tools\verify.py" . --stage 0` даёт exit 0 — это все проверки стадий 0..0 (проверки старших стадий в SKIP).

**Новые проверки на этой стадии (13)** — все рантайм, через Playwright:
- `README.md` — README.md проекта
- `build exit 0` — npm run build завершается rc=0
- `docs/log` — журнал docs/log (README + quantum-neural-core.md)
- `no stubs` — нет заглушек TODO/FIXME/PLACEHOLDER/«not implemented»
- `package.json+scripts` — package.json со скриптами dev/build/typecheck
- `runtime smoke` — рантайм-смоук (Playwright) отработал
- `runtime: micro animations` — есть живые transition/animation (>=3 элемента)
- `runtime: no console errors` — ноль ошибок консоли
- `runtime: renders (no page errors)` — рендер без ошибок страницы
- `runtime: server started` — приложение поднимается и открывается
- `runtime: theme switch works` — переключение темы меняет вычисленный фон страницы
- `runtime: zones present (5 зон)` — в DOM реально есть 5 зон ненулевого размера + canvas
- `tsconfig strict` — tsconfig в режиме strict

Плюс остаются зелёными 0 проверок прошлых стадий (ломать принятое нельзя): .
## Отчёт

`.factory/goals/stage-0-scaffold.md` — непустые «Изменения» и «HLD» (что и почему).


**Все задачи `.factory/tasks/*.md` обязательны.** Стадия не закрывается, пока `verify.py . --stage 0` не даст exit 0 (остальные стадии в SKIP).

**Запрещено подменять исполнителя.** Код пишет ТОЛЬКО роль `developer` на Pi
(`pi --role developer`). Внешние агенты, ACP-прослойки и CLI-обёртки (в т.ч. CLI `opencode`)
запрещены: вызов = провал задачи.
