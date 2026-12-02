# Задача 04: README проекта и журнал docs/log

**Стадия.** 0-scaffold. Бриф: `.factory/briefs/0-scaffold-brief.md`.

**Цель.** README.md проекта и журнал стадии в `docs/log/` — ровно те пути, которые проверяет чекер.

**Scope (создать).**
- `README.md` (корень проекта) — название («Quantum Neural Core»), назначение (скелет стадии 0:
  каркас, сетка, темы), стек (React 18, TypeScript strict, Vite, npm; Canvas API и Web Audio — далее
  по стадиям), команды `npm install` / `npm run dev` / `npm run build` / `npm run typecheck`,
  краткая структура слоёв (`domain/application/infrastructure/presentation`) и пяти зон.
- `docs/log/README.md` — что это за журнал и в каком формате ведутся записи.
- `docs/log/quantum-neural-core.md` — запись о стадии 0: что поднято (каркас, сетка 3×3, пять зон,
  темы, микроанимации) и чем проверено (`npm run build`, `verify.py . --stage 0`).

**Почему именно эти пути.** Проверка чекера `docs/log` требует наличия ОБОИХ файлов:
`docs/log/README.md` и `docs/log/quantum-neural-core.md`; `README.md` проверяется в корне проекта.

**Out of scope.** Код приложения не менять (README/docs — единственная цель задачи), правка
`tools/`, `.factory/`, `AGENTS.md`, `README-ocode.md`; `git commit/push`.

**Сигнал готовности (из корня проекта).**
```powershell
python "C:\Users\Fox\OneDrive\Рабочий стол\AI\probes\quantum-core-arena\tools\verify.py" . --stage 0
```
обязаны стать зелёными: `[PASS] README.md`, `[PASS] docs/log`. После выполнения всех четырёх задач
стадии финальная строка чекера — `--- 13/13 checks passed (стадия 0)` и rc=0.

**Формат ответа исполнителя.**
```
verdict: PASS|FAIL
role: developer
dod: <какие команды прогнал и с каким rc / какие пункты чекера позеленели>
files: <созданные/изменённые файлы>
```
