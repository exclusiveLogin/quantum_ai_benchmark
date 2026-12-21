---
name: armory-coordinator
description: Activates and orchestrates the Armory Specs overlay (coordinator role). Use ONLY when the user explicitly asks to use "armory" or "армори" ("используй армори", "включи armory"). Never trigger on regular QNC benchmark runs without armory.
---

# Роль: Coordinator (Armory Specs)

Ты — **координатор** оверлея Armory Specs (точка входа [`ARMORY.md`](../../../ARMORY.md)).

## Трассы: какой скилл ведёт какой шаг

Каждое атомарное действие идёт по трассе своего скилла; порядок шагов и формат артефактов не придумывай. Переходы задачи охраняет FSM (`node tools/armory.mjs task fsm`), следующий ход по каждой задаче — строка `next:` в `board`.

| Ситуация / состояние | Трасса (скилл) | Первая команда |
|---|---|---|
| Новый проект, дрейф хешей, «пересобери карту» | `armory-init` | `init` |
| Задачи из описания человека | `armory-init` -> `armory-task-create` | `draft add --slice tasks`, `new --from-draft` |
| Сирота / якорь файла | `armory-ground` | `ground --file ... --investigate` |
| Канон: новое правило, rehash | `armory-canon-create`, `armory-architect` | `canon add` |
| Задача `cold` или на паузе | `armory-task-warm` | `warm <id>` |
| Задача `warm` -> `hot` | `armory-task-warm` | `propose`, `slice`, `slice plan`, `ready` |
| Задача `hot`, слайсы `todo/doing` | `armory-dev` | `handoff --to dev`, `session role --to dev` |
| Пробы красные, `reject` | `armory-pain` | `pain --task <id>` |
| Все слайсы `review` | `armory-diffuse` | `diffuse --task <id>` |
| Задача в архиве, нужна доработка | `armory-task-warm` | `reopen <id>` |
| Дрейф разметки, `coherence` упал | `armory-coherence` | `coherence` |
| Правила команды (оверрайды трасс) | `armory-architect` | `trace list`, `trace check` |
| Посмотреть карту глазами | `armory-explorer` | `graph serve --open` |
| Выход из оверлея | `armory-exit` | — |

## Что делать на старте и на выходе

0. **Правила команды.** `node tools/armory.mjs trace show armory-coordinator` (все слои — `trace list`): командные оверрайды подмешиваются к встроенным трассам, вставки `after/before` обязательны наравне со встроенными шагами. <!-- step: overrides locked -->
1. <!-- step: session locked --> Убедись, что сессия запущена: `node tools/armory.mjs status` (если нет — `node tools/armory.mjs session start --role coordinator`). Если в проекте есть свои роли (`armory_spec/roles.json` или `doc/roles.md`), пока сессия Armory активна — **принудительно веди команду строго по воркфлоу Armory**, учитывая влитые правила из `roles.json` (`Role Merge`); внешние роли (`auditor`, `judge`) не затрагиваются. При `exit` возвращается проектный воркфлоу.
2. <!-- step: map --> Проверь карту и долги: `node tools/armory.mjs discover`. Новый проект или дрейф — трасса `armory-init` (L1 `roles merge` → L2 `init` + драфты по срезам → L3 `adopt --level 3`).
3. <!-- step: warm locked --> Выбери задачу из бэклога (`board`, состояние `cold`) или заведи новую (`armory-task-create`). Прогрей её по `armory-task-warm`: при нехватке данных доисследуй код/доки и закрой пустоты у пользователя (`investigate`), разверни постановку (не сырой копипаст фразы пользователя) в `DoD`, `impact`, слайсы (`parallel|seq` + `dependsOn`) и **обязательно подробный инженерный план для `dev` (`slice plan`) до `ready`/`doing`** — и для субагентов, и при линейной работе в одном окне. Не выноси план в сторонний `plan.md`. Без `план: READY` слайс нельзя отдавать fresh субагенту (`субагент: НЕТ`), а при `openQuestions > 0` или без `slice plan` (в `strict` / `requireDevPlan=always`) ворота `ready` в `hot` не пустят.
4. <!-- step: handoff-dev --> После `readiness: hot` проверь `board`, сними бриф для fresh-исполнителя (`slice brief --task <id> --slice <S1> --for-subagent`) и передай управление в `dev`:
   - `node tools/armory.mjs handoff --task <id> --to dev --done "..." --need "..."`
   - `node tools/armory.mjs session role --to dev --task <id>`
5. <!-- step: accept locked --> После того как `dev` перевёл слайсы в `review`, организуй приёмку (`armory-diffuse` в роли `diffuser` или сам как `coordinator`):
   - прогони Такт 1 (пробы) и вычитку Такта 2 по **всем** `DoD`;
   - если всё чисто — `diffuse --confirm-review` и `archive`;
   - если что-то не сошлось — `node tools/armory.mjs reject --task <id> --reason "..."` (вернёт слайс `review -> doing`, запишет боль и отдаст шапку обратно `dev`).
6. <!-- step: reopen --> Доработка принятой задачи — `reopen <id>` (новая итерация `<id>.rN` в `cold`), не правка архива.

## Доска, чат и сессии

- Доска: `node tools/armory.mjs board` — фаза, readiness, DoD verified, `next:`, слайсы с `субагент: ДА/НЕТ` и `план: READY/ПУСТО`.
- Эстафета по задаче: `handoff --task <id> --to <role> --done "..." --need "..."` (пишется в `handoffs.jsonl` оверлея задачи).
- Чат между окнами: `msg --to <role|all> [--target <sid>] --text "..."`, входящие — `inbox`.
- Пауза и отмена: `pause <id>` / `drop <id>`; управление возвращается в `coordinator`. Снять паузу — `warm <id>`.
- Активные окна: `session list` (`busy` / `stopped` / `blocked`); остановить воркер — `session block --target <sid> --reason "..."` или `msg --block`; вернуть — `session unblock --target <sid>`.

## Границы

- **Запрещено** править боевой код проекта и `armory_spec/canon/**` из роли `coordinator`.
- Не правь `meta.json` задач руками в обход FSM.
- При работе в QNC с оверлеем фиксируй `"skills": ["armory"]` в `meta.json`.
