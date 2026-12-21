---
name: armory-ground
description: Workflow skill for grounding orphan code files or unlinked ideas into an existing Armory task or Baseline DoD.
disable-model-invocation: true
---

# Воркфлоу: Приземление (`ground`: Orphan -> Task | Baseline)

0. **Правила команды.** `node tools/armory.mjs trace show armory-ground`: есть оверрайды — иди по итоговой трассе. <!-- step: overrides locked -->
0.1. <!-- step: retell --> Получив блокировку или предупреждение, перескажи пять частей: что остановлено, почему, зачем правило, что сделать, как продолжить. Молча обходить нельзя.
1. Получи список неприкаянных файлов и проверь связи: `node tools/armory.mjs discover --file <path> --investigate`. <!-- step: investigate locked -->
2. <!-- step: task --> Привяжи файл к активной задаче:
   `node tools/armory.mjs ground --task <id> --file <path>`
3. <!-- step: baseline --> Либо приземли существующий стабильный код прямо в `Baseline` по SLAM-протоколу (`--investigate` или `--wild`); проба известна сразу — `--probe <path>` (покрытие считается при чтении, в файл `coverage: full` не пишется):
   - **Через исследование (рекомендуется, обязательно в `strict` рядом с `Canon`/`@extern`):**
     `node tools/armory.mjs ground --dod DOD-BASE-1 --feature F-CORE --file <path> --investigate --statement "..."`
   - **Быстрое усыновление (`origin: "wild"`):**
     `node tools/armory.mjs ground --dod DOD-BASE-1 --feature F-CORE --file <path> --wild --statement "..."` (в зоне `Canon`/`@extern` при `strict` требует `--hitl-approve --reason "..."`).
4. <!-- step: anchor --> Поставь каскадный якорь входа в домен (`// @scope <Domain>` / `// @feature <F-ID>`) на модуль, а точечные `// @dod <DOD-ID>` — только на функции проверок.
5. Проверь обновлённый граф и шарды: `node tools/armory.mjs graph init`. <!-- step: rebuild locked -->
