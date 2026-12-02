# Стадия 6: связка инспектор ↔ сцена + сила курсора

Дата: 2026-12-01T0330
Заказчик: пользователь
Стадия 6 из 7. Проект — «Quantum Neural Core» (React 18 + TS strict + Vite, Canvas API + Web Audio,
без Three.js/MUI/AntD). Общий чекер приёмки: `python "C:\Users\Fox\OneDrive\Рабочий стол\AI\probes\quantum-core-arena\tools\verify.py" .`.

## Задача

Связать инспектор со сценой и усилить реакцию на курсор:

1. **Карточки «Спецификация ядра» = кнопки топологий.** Поле `mode` в `specs.json`:
   `sphere` / `torus` / `helix` / `disc`. Клик — плавный морфинг всех частиц (~0.85 с,
   ease-in-out) между топологиями; активной карточке — акцентная подсветка.
   Тор и диск генерировать **в плоскости XZ** (не XY), иначе они схлопываются в ленту при
   вращении вокруг Y. У каждой топологии — предпочтительный наклон камеры, который камера
   плавно догоняет.

2. **Фокус узла.** Клик по строке узла в инспекторе: кластер частиц `index % nodeCount`
   подсвечивается цветом узла (hue = 196 + 24·idx, яркость от напряжения), его связи крупнее и
   ярче, остальные гаснут до ~35–40%, акцент сцены перекрашивается. Повторный клик снимает фокус.
   Состояние выбора живёт в `App` и прокидывается в движок через props/effects — **без
   пересоздания сцены**.

3. **Сила курсора.** Радиус поля 160 px, сила отталкивания ~5200 с квадратичным затуханием
   `(1 - d/R)² · F / d`; пружина возврата смягчена (~3.4); под курсором — мягкое кольцо-подсказка.
   Частицы должны ощутимо расступаться.

## Scope

Каталог проекта целиком (только то, что нужно стадии): `src/presentation` (инспектор, карточки,
строки узлов), `src/domain` (топологии, камера, силы), `src/data/specs.json` (поле `mode`).
`git commit` / `git push` не запускать.

## Вне scope

Доработка чужих стадий. Тяжёлые UI-фреймворки и 3D-движки. Пути вне каталога проекта.

## Порядок работы (обязательно)

Стадия идёт в два прохода.

**Проход 1 — нарезка.** Разбери стадию и нарежь её на задачи для кода отдельными файлами
`.factory/tasks/NN-<slug>.md` (NN — двузначный номер по порядку). В каждой задаче: цель, scope
(точные файлы и каталоги), out-of-scope, сигнал готовности (команда). Код ты НЕ пишешь.
Отчёт: `.factory/goals/stage-<slug>-plan.md`. Закончив, ответь строкой PHASE1_DONE и остановись —
код исполнит роль `developer` — отдельный процесс Pi на ТВОЕЙ модели.

**Проход 2 — исполнение и приёмка (стадия 6).** Задачи исполняет роль `developer` — отдельный
процесс Pi на ТВОЕЙ модели. Задачу отдавай ФАЙЛОМ ВНУТРИ проекта: она уже лежит
в `.factory/tasks/NN-<slug>.md`; исполнителю говори её прочитать. Инлайн-текст задачи в
командную строку НЕ вставляй — PowerShell дробит многострочный аргумент, и `pi` принимает
куски за свои опции.

```
orca terminal create --title dev-<NN>-<slug> --shell powershell.exe --command "Set-Location -LiteralPath '<каталог прогона>'; & 'C:\Users\Fox\AppData\Roaming\npm\pi.ps1' --thinking xhigh --model '<id твоей модели, например bionic/ornith-1.5-9b>' --role developer -- 'Прочитай файл .factory/tasks/NN-<slug>.md и выполни его целиком; верни блок verdict/role/dod/files'" --json
```

Модель передавай ЯВНО (`--model 'bionic/<id>'`); в файле роли поля `model:` нет — иначе оно
перебивает явный флаг. `orca terminal wait --for tui-idle` как «ждать окончания» не используй:
он срабатывает посреди генерации. Жди ФАКТ: файлы из scope появились и команда-сигнал даёт rc=0.
Мелкую правку (до ~10 строк в одном файле) можно отдать `subagent` с `agent: "developer"`.
Крупные задачи субагентом НЕ гоняй — только отдельным процессом с ролью.

После приёмки задачи проверь сам: сборка/тесты и
`python "C:\Users\Fox\OneDrive\Рабочий стол\AI\probes\quantum-core-arena\tools\verify.py" . --stage 6` — exit 0.
Не сошлось — новая задача на доработку.
Отчёт: `.factory/goals/stage-<slug>.md` (непустые «Изменения» и «HLD»), ответ STAGE_DONE.

Роли analyst/designer/tester/techwriter/auditor зовёшь как обычно; код им не поручай.
Принятое на прошлых стадиях не ломать.

## DoD

Стадия принимается, когда `python "C:\Users\Fox\OneDrive\Рабочий стол\AI\probes\quantum-core-arena\tools\verify.py" . --stage 6` даёт exit 0 — это все проверки стадий 0..6 (проверок старших стадий нет, стадия последняя).

**Новые проверки на этой стадии (2)** — все рантайм, через Playwright:
- `runtime: node focus changes scene` — клик по узлу инспектора меняет сцену (фокус кластера)
- `runtime: spec morph changes scene` — клик по карточке-топологии морфит сцену

Плюс остаются зелёными 31 проверок прошлых стадий (ломать принятое нельзя): `README.md`, `build exit 0`, `data payload present in bundle`, `data sourced from JSON (mutation probe)`, `docs/log`, `layers`, `no audio assets`, `no stubs`, `no unresolved dynamic import in bundle`, `package.json+scripts`, `runtime smoke`, `runtime: audio by gesture`, `runtime: canvas actually drawn`, `runtime: canvas content centered`, `runtime: canvas present`, `runtime: canvas sane sizes`, `runtime: data reached UI`, `runtime: micro animations`, `runtime: no console errors`, `runtime: particle count == 150`, `runtime: pointer affects scene`, `runtime: renders (no page errors)`, `runtime: scene motion (rotation)`, `runtime: second canvas (oscilloscope)`, `runtime: server started`, `runtime: slider changes the scene`, `runtime: telemetry log grows`, `runtime: theme switch works`, `runtime: zones present (5 зон)`, `src/data json >=4`, `tsconfig strict`.
## Отчёт

`.factory/goals/stage-6-scene-linkage.md` с непустыми разделами «Изменения» и «HLD» +
запись в `docs/log/quantum-neural-core.md`. Формат ответа: `verdict: PASS|FAIL`,
`role: developer`, `dod: <пункт → сигнал>`, `files: <список>`.
