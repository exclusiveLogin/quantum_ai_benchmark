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

Корень ищется в таком порядке:

1. явный `--dir`;
2. переменная `ARMORY_SCOPE`;
3. переменная `ARMORY_ROOT`;
4. обход вверх от текущего каталога или от целевого файла.

Хук правки берёт скоуп от `file_path`. Хук без файла остаётся на корне текущего каталога.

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
| `defaultProfile` | Профиль старта: `strict`, `balanced` или `relaxed` |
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
