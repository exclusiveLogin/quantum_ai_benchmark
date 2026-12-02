# Стадия 1: Данные и ленивая загрузка — отчёт

**Статус:** STAGE_DONE. Приёмка `python tools\verify.py . --stage 1` → exit 0
(mutation probe: `nodes.json:'NX-01' -> MUTMON…`, app picked up the new value).

## Изменения
- Демо-данные вынесены в JSON: `src/data/nodes.json` (8 узлов), `presets.json` (4 пресета),
  `coreSpec.json`, `signals.json` — 4 файла (≥4).
- `src/infrastructure/dataLoader.ts`: async `loadAll()` с 4 **литеральными**
  `import('../data/*.json')` → Vite включает их в бандл отдельными чанками.
- `src/presentation/context.tsx`: `AppProvider` с `isLoading` + Skeleton до загрузки данных.
- Полная типизация payloads в `src/domain/types.ts`.

## HLD (что и почему)
- Литеральные пути в `import()` обязательны: Vite статически анализирует динамические
  импорты и только с литералом включает модуль в бандл. Путь с переменной был бы оставлен
  неразрешённым и вернул бы [] на рантайме (провал mutation probe).
- Ленивая загрузка через async + Skeleton даёт настоящий loading-state, а данные остаются
  единственным источником значений в UI (проверка `data reached UI` / mutation probe).
