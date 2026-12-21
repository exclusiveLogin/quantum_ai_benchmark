# Скоупы и настройки Armory

Как завести скоуп, увидеть его границы и поменять настройки. Короткий указатель для агента — [`ARMORY.md`](../ARMORY.md). Методология та же, что в репозитории `armory_specs`, документ `docs/SCOPES.md`.

Два разных слова `scope`:

- **`armory scope`** — корень проекта: папка, в которой лежит свой `armory_spec/` или `.armory/`.
- **`scope` задачи, DoD или Canon** — список файлов и глобов, которые эта сущность покрывает. Это не корень проекта.

## 1. Что считается скоупом

Каждая папка со своим `armory_spec/` или `.armory/` — отдельный скоуп, как ближайший `package.json` или `tsconfig.json`. Скоуп владеет только своим поддеревом.

В стенде QNC корневой скоуп — сам репозиторий. Учебный домен `fixtures/armory-hello` — дочерний скоуп: у него есть `armory_spec/`. Родитель этот каталог в свою карту не берёт. Дополнительно оптика стенда прячет `fixtures/**` через `armory_spec/overrides/traversal.md`.

## 2. Как узнать текущий скоуп

```bash
node tools/armory.mjs scope
node tools/armory.mjs scope --dir fixtures/armory-hello
```

Команда печатает:

- `root` — корень скоупа;
- `parentScope` — родитель, если скоуп вложенный;
- `childScopes` — дочерние скоупы;
- `gitPrefix` — префикс git, если скоуп лежит в подпапке репозитория;
- `activeSession` — живая сессия этого скоупа, если она есть.

Скоуп CLI и хука выбирается по аффекту файла:

1. путь файла операции (`--file`, `--files`, `--script`) или путь правки;
2. последний путь действия в shell-команде;
3. явный `--dir`, только если аффекта нет;
4. текущий скоуп: для хука — workspace, для CLI — cwd. `git diff` не вызывается.

`status` печатает живые сессии дочерних скоупов строками `child_session`.

## 3. Как завести скоуп

Корневой каркас:

```bash
node tools/armory.mjs init
```

Вложенный скоуп в подпапке, без подъёма к родителю:

```bash
node tools/armory.mjs init --nested --dir packages/hello
```

Или из самой подпапки:

```bash
cd packages/hello
node ../../tools/armory.mjs init --nested
```

После этого:

```bash
node tools/armory.mjs scope --dir packages/hello
node tools/armory.mjs discover --dir packages/hello
```

`discover` дочернего скоупа видит только его файлы. `discover` родителя файлы дочернего скоупа не показывает.

## 4. Что родитель не видит

Пока путь не вернули через `include` в `traversal.md`, родитель исключает дочерний скоуп из:

- оптики и списка файлов;
- графа документов;
- грязного дерева и git-дельты;
- `cleanCheck`.

Явный `include` сильнее автоматического исключения. Так можно вернуть файл дочернего скоупа в карту родителя, но обычно этого не делают: у пакета своя карта.

Git-команды скоупа идут относительно его корня: `--show-prefix`, `--relative`, `-- .`. Снимок защиты ищет `.git` вверх по дереву и читает пути с префиксом скоупа.

## 5. Настройки скоупа

У каждого скоупа свой `armory_spec/config.json`. Смотреть и менять:

```bash
node tools/armory.mjs config show
node tools/armory.mjs config set --profile strict --override true
```

`config set` можно до старта сессии. Из активной сессии при `override: false` — только роль `architect`. При `override: true` конфиг из сессии не меняется.

| Ключ | Что задаёт |
|---|---|
| `defaultProfile` | Профиль старта: `strict` или `normal` (`balanced` и `relaxed` читаются как `normal`) |
| `defaultGates` | Набор гейтов; `null` — гейты профиля |
| `override` | `true` запирает профиль и гейты: чат и `session profile` их не перебивают |
| `requireDevPlan` | Когда `ready` требует план слайса: `strict`, `always` или `off` |
| `slamDefault` | Что делать с неразмеченным участком: обычно `ask` |
| `cleanCheck.ignore` | Глобы законных грязных файлов, которые не мешают `ready` |
| `docs.include` / `docs.exclude` | Какие markdown-файлы становятся узлами `DOC:` |

Пока `docs.include` не задан, в граф документов попадают только `doc/**/*.md`. Файл вроде `canon.md` в корне скоупа сам узлом не станет. Для учебного hello это значит: без

```json
{ "docs": { "include": ["canon.md", "doc/**/*.md"], "exclude": [] } }
```

`discover` печатает `docs(0)`, хотя `canon.md` лежит рядом.

В стенде QNC сейчас:

- `defaultProfile`: `balanced`
- `override`: `false`
- `requireDevPlan`: `always`
- `docs.include` не задан, действует дефолт `doc/**/*.md`

Профиль из чата при `override: false` перебивает конфиг:

```bash
node tools/armory.mjs session profile --to strict
```

## 6. Оптика

Карта строится только по файлам, прошедшим оптику. Правила стенда лежат в `armory_spec/overrides/traversal.md`:

- `exclude` прячет путь;
- `include` возвращает путь и сильнее остального;
- текст ниже frontmatter объясняет, что в этом проекте домен.

Порядок: `include` → дочерний скоуп → `exclude` → скрытые сегменты → мусор сборки → сам движок Armory.

## 7. Доска, чат и гейты внутри скоупа

Доска — проекция активных задач этого скоупа, отдельного `board.md` нет:

```bash
node tools/armory.mjs board
```

Чат — шина `.armory/bus/`, отдельного `chat.md` нет:

```bash
node tools/armory.mjs msg --to dev --text "задача на прогреве" --task T-LIVE
node tools/armory.mjs inbox --role dev
```

Гейты, которые останавливают ход:

- `ready` не пускает задачу в `hot`, пока дерево грязное;
- открытый вопрос `investigate` не пускает в `hot`, пока нет ответа;
- правка `armory_spec/canon/**` разрешена только роли `architect`;
- без активной сессии воркфлоу Armory выключен: `node tools/armory.mjs status`.

Проверка учебного скоупа: `node tools/armory-hello-trials.mjs`. Проверка движка: `node tools/armory-selftest.mjs`.

## 8. Сессии

Сессия — это клиент Armory в одном скоупе: файл `.armory/sessions/<id>.json` с ролью, задачей, профилем и
статусом. Харнесс (Cursor, Claude Code, OpenCode, терминал) только приносит id. Воркфлоу действует, пока файл
сессии есть.

### Откуда берётся id

Хук берёт id из payload события: `session_id`, затем `conversation_id`. CLI и хук без payload идут по цепочке:

1. `--session <id>`;
2. `ARMORY_SESSION_ID`;
3. `ORCA_TERMINAL_HANDLE`, `HERDR_PANE_ID`;
4. `CURSOR_SESSION_ID`, `CURSOR_CONVERSATION_ID`;
5. `default`.

В Cursor payload и shell дают один и тот же `bc-…`: CLI в терминале чата видит сессию хука без `--session`.
Субагент Cursor получает свой id, поэтому у него своя сессия. Событие хука без id при живых сессиях
скоупа идёт под строжайшую политику: strict `coordinator` с `gates=confirm`. Файл `default.json` при этом не
создаётся, отказ помечен «событие без id сессии». Клиенту без id нужен `ARMORY_SESSION_ID`. Сессий в скоупе
нет — событие без id идёт как у обычного агента.

### Жизненный цикл

```bash
node tools/armory.mjs session start --role coordinator --profile strict   # или триггер «используй армори»
node tools/armory.mjs session role --to dev --task T1                       # смена шапки
node tools/armory.mjs session stop                                          # stopped: гейты те же, что у busy
node tools/armory.mjs session resume                                        # снова busy
node tools/armory.mjs session end                                           # файл сессии удалён, Armory выключен
```

- `busy` — идёт работа. `stopped` — штатная остановка, права не шире, чем у `busy`.
- `blocked` — стоп-кран сверху: `msg --block`, `session block --target <id>`, `architect --lock-sessions`.
  Заблокированная сессия не снимает блок сама: `unblock`, `block`, `resume --force` ей отвечают отказом.
  Снимает другая сессия или человек: `session unblock --target <id>` или `--all`.
  Читать причину блокировки ей можно: одиночные `status`, `session status`, `inbox`, `board` без пайпов и
  перенаправлений хук пропускает.
- `session end` не ставит каркас `armory_spec/`: выход ничего не пишет в скоуп.
- После `session end` быстрый хук пропускает правки без ядра, кроме защищённых путей: агент снова обычный.
- `git push` в сессии пропускается только для веток, которые разрешил оператор: ответом «да» на вопрос
  Армори (его заводит сам закрытый push) или строкой `armory: разрешаю push <ветка>` в своём сообщении.
  Разрешение живёт в файле сессии и умирает с `session end`. Ответ — обычным сообщением: кнопку формы хук не видит.
  Граница канала: промпт субагента Cursor проходит тот же хук, поэтому агент, который сам пишет промпт
  субагенту, может выдать разрешение его сессии. След остаётся в журнале (`armory.hitl`, id сессии).
- Сверка фичи вне задачи тем же каналом: `coherence --align --feature <F-ID>` без решения задаёт вопрос
  «отметить как сверенные?», ответ «да» (или строка `armory: принимаю сверку <F-ID>`) фиксирует sha256 путей
  из вопроса, повтор команды выравнивает ровно их. Путь, изменённый после ответа, отбивает команду целиком.
- Ответ на вопрос Армори — цифрой: `1` да, `2` нет, `3` подробности; на несколько вопросов — блиц `1 1`.

### Несколько сессий в одном скоупе

- `architect` и правка Canon ждут, пока чужие `busy`-сессии не остановятся или не будут заблокированы.
  Сессия без активности дольше 30 минут (нет тиков и записи файла) замок не держит. `--lock-sessions`
  блокирует и её.
- `msg --target <id>` видит только адресат; `msg --to <роль>` — все сессии этой роли.
- `archive` и `drop` снимают задачу со всех сессий, которые на ней стоят. Чужая сессия получает сообщение
  «задача … ушла в архив / отменена» и становится `coordinator`.
- Сессия живёт в своём скоупе. Сессия родителя не действует в дочернем скоупе: у дочернего свои сессии
  и свой `config.json`. Так задумано: вложенный скоуп независим. Strict родителя дочерний скоуп не защищает —
  нужна защита, заведи в дочернем свою сессию или поставь `defaultProfile: strict` с `override: true`.

### Профили

Профилей два: `strict` и `normal`, они различаются гейтами (таблица — `doc/armory-test-track.md`, раздел 8).
`balanced` и `relaxed` — старые имена, читаются как `normal`.
