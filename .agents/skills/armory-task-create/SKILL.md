---
name: armory-task-create
description: Workflow skill for creating an Armory task (from a draft or from a human description) into cold backlog, its task overlay layout, and the optional batch path straight to hot.
disable-model-invocation: true
---

# Трасса: заведение задачи (`new` -> `cold`) и оверлей задачи

> Заведение и прогрев — разные трассы. Здесь задача рождается и ложится в бэклог (`cold`). Довести до `hot` — `armory-task-warm`. Переходы охраняет FSM: `node tools/armory.mjs task fsm`.

## Два входа

0. **Правила команды.** `node tools/armory.mjs trace show armory-task-create`: есть оверрайды — иди по итоговой трассе. <!-- step: overrides locked -->
1. <!-- step: from-draft --> **Из драфта** (после `armory-init` или задачи из описания, поставленной в `drafts/tasks.jsonl`):
   `node tools/armory.mjs new --from-draft T-<ID> [--scope "src/..."] [--feature F-ID]`
   Title и файл берутся из драфта, в мету пишется `sourceDraft`, драфт закрывается (`done`). Повтор отбивается; переобработка закрытого драфта — `--force` (prune мог унести закрытый драфт в `history/drafts.jsonl` — он ищется и там).
2. <!-- step: from-human --> **Из описания человека** напрямую:
   `node tools/armory.mjs new <id> --title "..." --scope "src/..." [--feature F-ID]`

Результат обоих: `phase=propose`, `readiness=cold`, строка `next:` с первым ходом прогрева.

## Оверлей задачи (рабочее пространство)

`new` создаёт оверлей; всё о задаче живёт только здесь, до `archive`:

| Где | Что | Кто пишет |
|---|---|---|
| `armory_spec/tasks/<id>/meta.json` | фаза, readiness, scope, слайсы, `parentTask`, `sourceDraft` | CLI (`new/propose/slice/ready/...`) |
| `armory_spec/tasks/<id>/dod.json` | критерии DoD, `verified` | `propose`, `run`, `diffuse` |
| `armory_spec/tasks/<id>/probes/*.mjs` | пробы задачи | coordinator/proposer (dev в `strict` не правит) |
| `armory_spec/tasks/<id>/slices/<S>.md` | бриф слайса для dev | `slice plan` / `slice brief` |
| `armory_spec/tasks/<id>/decisions.md` | живые договорённости | любая роль, руками |
| `armory_spec/tasks/<id>/handoffs.jsonl` | эстафета ролей | `handoff`, `reject` |
| `.armory/state/<id>/failures.json` | боль проб (runtime) | `run`, `diffuse`, `reject` |
| `armory_spec/tasks/<id>/overrides/**` | правила команды только для этой задачи (`workflow.md`, `roles/`, `traces/`) | architect |

На `archive` оверлей уезжает в `tasks/archive/<id>/`, DoD — в baseline, итог — в `goals/<id>.md`.

## Пакетный путь сразу в `hot`

Только когда DoD, слайсы и планы уже расписаны (мелкая задача, понятная после проверки кода/доков, без открытых неоднозначностей):
`node tools/armory.mjs new <id> --title "..." --scope ... --dod "DOD-1|F-1|...|full|...|probe.mjs" --slice "S1|...|...|DOD-1|parallel|" --impact --ready [--go]`
Ворота `ready` те же, что в пошаговом прогреве (0 открытых `openQuestions`, слайсы покрывают DoD, пробы на диске, подробный `slice plan`). Если есть неясности — веди через `cold` -> `armory-task-warm`.

## Дальше

- Задача в `cold` — бэклог. Взять в работу: `armory-task-warm` (`warm <id>`).
- Доска со строкой `next:` по каждой задаче: `node tools/armory.mjs board`.
