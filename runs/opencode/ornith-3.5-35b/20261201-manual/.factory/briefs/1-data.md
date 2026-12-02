# Стадия 1: Данные и ленивая загрузка

Дата: 2026-12-01T0330
Заказчик: пользователь
Стадия 1 из 6. Проект — «Quantum Neural Core» (React 18 + TS strict + Vite, Canvas API + Web Audio,
без Three.js/MUI/AntD). Общий чекер приёмки: `python "C:\Users\Fox\OneDrive\Рабочий стол\AI\probes\quantum-core-arena\tools\verify.py" .`.

## Задача

Развести все демо-данные по JSON в `src/data/` (узлы, телеметрия, логи терминала, пресеты) и
грузить их асинхронно динамическим `import()` с литеральным путём, с состоянием загрузки
(Skeleton/Loader) и типизацией. Данные — единственный источник значений в UI.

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




**Проход 2 — исполнение и приёмка (стадия 1).** Задачи исполняет роль `developer` через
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
`python "C:\Users\Fox\OneDrive\Рабочий стол\AI\probes\quantum-core-arena\tools\verify.py" . --stage 1` — exit 0. Не сошлось — новая задача на доработку.
Отчёт: `.factory/goals/stage-<slug>.md` (непустые «Изменения» и «HLD»), ответ STAGE_DONE.

Роли analyst/designer/tester/techwriter/auditor зовёшь как обычно; код им не поручай.
Принятое на прошлых стадиях не ломать.

## DoD

Стадия принимается, когда `python "C:\Users\Fox\OneDrive\Рабочий стол\AI\probes\quantum-core-arena\tools\verify.py" . --stage 1` даёт exit 0 — это все проверки стадий 0..1 (проверки старших стадий в SKIP).

Новые проверки на этой стадии (9):
- `data payload present in bundle` — данные реально попадают в бандл
- `data sourced from JSON (mutation probe)` — мутационная проба: правка JSON видна в UI после пересборки
- `dynamic import() json analyzable` — данные грузятся динамическим import() с ЛИТЕРАЛЬНЫМ путём
- `layers` — слои domain/application/infrastructure/presentation/data существуют
- `loading state` — состояние загрузки (Skeleton/Loader) в UI
- `no unresolved dynamic import in bundle` — в сборке нет неразрешённого динамического импорта
- `no vite import-analysis warning` — нет предупреждений vite import-analysis
- `runtime: data reached UI` — значения из JSON дошли до интерфейса
- `src/data json >=4` — минимум 4 JSON-файла демо-данных в src/data/

Плюс остаются зелёными 13 проверок прошлых стадий (ломать принятое нельзя): `README.md`, `build exit 0`, `docs/log`, `micro animations`, `no stubs`, `package.json+scripts`, `runtime smoke`, `runtime: no console errors`, `runtime: renders (no page errors)`, `runtime: server started`, `themes+palettes`, `tsconfig strict`, `ui blocks`.

## Отчёт

`.factory/goals/stage-1-data.md` — непустые «Изменения» и «HLD» (что и почему).


**Все задачи `.factory/tasks/*.md` обязательны.** Стадия не закрывается, пока `verify.py . --stage 1` не даст exit 0 (остальные стадии в SKIP).

**Запрещено подменять исполнителя.** Код пишет ТОЛЬКО роль `developer` на Pi
(`pi --role developer`). Внешние агенты, ACP-прослойки и CLI-обёртки (в т.ч. CLI `opencode`)
запрещены: вызов = провал задачи.
