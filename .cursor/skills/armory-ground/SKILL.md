---
name: armory-ground
description: Workflow skill for grounding orphan code files or unlinked ideas into an existing Armory task or Baseline DoD.
disable-model-invocation: true
---

# Воркфлоу: Приземление (`ground`: Orphan -> Task | Baseline)

1. Получи список неприкаянных файлов и проверь связи: `node tools/armory.mjs discover --file <path> --investigate`.
2. Привяжи файл к активной задаче:
   `node tools/armory.mjs ground --task <id> --file <path>`
3. Либо приземли существующий стабильный код прямо в `Baseline` по SLAM-протоколу (`--investigate` или `--wild`):
   - **Через исследование (рекомендуется, обязательно в `strict` рядом с `Canon`/`@extern`):**
     `node tools/armory.mjs ground --dod DOD-BASE-1 --feature F-CORE --file <path> --investigate --statement "..."`
   - **Быстрое усыновление (`origin: "wild"`):**
     `node tools/armory.mjs ground --dod DOD-BASE-1 --feature F-CORE --file <path> --wild --statement "..."` (в зоне `Canon`/`@extern` при `strict` требует `--hitl-approve --reason "..."`).
4. Поставь каскадный якорь входа в домен (`// @scope <Domain>` / `// @feature <F-ID>`) на модуль, а точечные `// @dod <DOD-ID>` — только на функции проверок.
5. Проверь обновлённый граф и шарды: `node tools/armory.mjs graph init`.
