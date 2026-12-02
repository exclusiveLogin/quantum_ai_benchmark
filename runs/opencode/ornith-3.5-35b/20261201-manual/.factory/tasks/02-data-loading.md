# Задача 02: данные и ленивая загрузка (стадия 1)

**Статус:** done (код написан; ожидает приёмку чекером)

**Цель.** Развести все демо-данные по JSON в `src/data/` и грузить их асинхронно
динамическим `import()` с ЛИТЕРАЛЬНЫМ путём, с состоянием загрузки и типизацией.

**Scope (файлы).**
- `src/data/nodes.json`, `presets.json`, `coreSpec.json`, `signals.json` (≥4 файла).
- `src/infrastructure/dataLoader.ts` — async `loadAll()` с 4 литеральными `import('../data/*.json')`.
- `src/presentation/context.tsx` — `AppProvider` (isLoading + Skeleton до загрузки).
- `src/domain/types.ts` — типизация payloads.

**Out-of-scope.** Рендер конкретных значений в панелях (инспектор/док читают данные позже).

**Сигнал готовности.** `npm run build` → exit 0, и
`python tools\verify.py . --stage 1` → exit 0.
