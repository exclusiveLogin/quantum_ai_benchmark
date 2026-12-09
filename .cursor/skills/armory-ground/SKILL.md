---
name: armory-ground
description: Workflow skill for grounding orphan code files or unlinked ideas into an existing Armory task or Baseline DoD.
disable-model-invocation: true
---

# Воркфлоу: Приземление (`ground`: Orphan -> Task | Baseline)

1. Получи список неприкаянных файлов: `node tools/armory.mjs discover`.
2. Привяжи файл к активной задаче:
   `node tools/armory.mjs ground --task <id> --file <path>`
3. Либо приземли существующий стабильный код прямо в `Baseline`:
   `node tools/armory.mjs ground --dod DOD-BASE-1 --feature F-CORE --file <path> --statement "..."`
4. Проверь обновлённый граф: `node tools/armory.mjs graph init`.
