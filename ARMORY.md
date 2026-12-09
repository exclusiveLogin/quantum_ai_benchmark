# ARMORY.md — Тонкий JIT-роутер оверлея Armory Specs

> Этот файл **изолирован** от базового контура `AGENTS.md` / `RUN.md`.
> Обычный чистый прогон QNC (`"skills": []`) этот файл не читает и хуками Armory не ограничивается.
> Если прогон запущен под оверлеем Armory Specs, в `meta.json` обязательно пишется `"skills": ["armory"]`.

## Точка входа и активация

- Триггер в запросе (`используй армори` / `armory`) автоматически поднимает каркас `armory_spec/` (шаримый в Git) и `.armory/` (локальный runtime) в текущем корне проекта (`ARMORY_ROOT`).
- Единый CLI: `node tools/armory.mjs <команда>` (мост в `.factory/journal.jsonl` срабатывает автоматически, если прогон ведётся в QNC).
- Системные сигналы среды приходят в тегах `<armory kind="bootstrap|tick|policy|canon|global|pain|diffuse|recovery">`.

## 3-уровневая сетка скиллов (JIT)

Подгружай скиллы строго по текущей фазе и роли (`.agents/skills/armory-*/SKILL.md`, зеркало `.cursor/skills/`):

| Уровень | Скилл | Когда подключать |
|---|---|---|
| **1. Роль** | `armory-coordinator` | Старт (`armory`), выбор задачи, нарезка, ворота, координация воркеров |
| **1. Роль** | `armory-explorer` | Разведка кода, поиск долгов/пустот (`discover`), привязка `Orphan -> Baseline` |
| **1. Роль** | `armory-dev` | Реализация в `scope` горячей задачи (`readiness: hot`), пробы, `pain`, фикс |
| **1. Роль** | `armory-architect` | Правка `armory_spec/canon/rules.json` (единственная роль с доступом к Canon) |
| **2. Воркфлоу** | `armory-discover` | Инвентаризация Триады, `debt` и `voids` до нарезки задачи |
| **2. Воркфлоу** | `armory-task-create` | `new` → `propose` (`--scope`, `--dod`, `global` Canon) → `slice` → `ready` |
| **2. Воркфлоу** | `armory-canon-create` | Создание/редактирование `CANON-*` (локальный `scope` или `global`) |
| **2. Воркфлоу** | `armory-ground` | Приземление `Orphan`-узлов и пробелов в `Baseline` или задачу |
| **2. Воркфлоу** | `armory-diffuse` | Двухтактная `diffuse` (пробы baseline → Canon/reviewScope) → `archive` в `goals/` |
| **3. Утилита** | `armory-coherence` | Проверка связности артефактов, проб и реестра тулинга (`coherence`) |
| **3. Утилита** | `armory-pain` | Чтение только сбоев из `.armory/state/<task>/failures.json` (`pain`) |
| **3. Утилита** | `armory-rsi` | Регистрация/промоут кроссплатформенного тулинга (`tool register|promote|check`) |
| **3. Утилита** | `armory-tick` | Мониторинг пульса, шины `.armory/bus/` и якоря после компактизации |

## Жёсткие инварианты

1. **Canon fail-closed:** `armory_spec/canon/**` правит только `architect`.
2. **Один цикл — одна задача:** на паузе (`pause`) или при отмене (`drop`) сессия возвращается в `coordinator`.
3. **Только FAIL в фокусе:** при работе над ошибками читать `armory pain --task <id>`, а не пересканировать зелёные логи.
4. **Двухтактная диффузия:** `diffuse` сначала гоняет все пробы `baseline/` (Такт 1), и только на зелёных пробах проверяет `Canon (global + touched)` и `reviewScope` для `partial/manual DoD` (Такт 2).
5. **Чистое сжатие:** `archive` переносит принятые `DoD` в `baseline/`, сжимает итог в `armory_spec/goals/<task>.md` и убирает сырую таску в `tasks/archive/`.
