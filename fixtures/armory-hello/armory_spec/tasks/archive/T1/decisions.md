# T1 — Печать уходит в src/cli.mjs

## Договорённости (живой контекст до archive)

- [вопрос Q1] Оставить в src/hello.mjs только export function hello() без печати, а печать перенести в src/cli.mjs? (проверено: src/hello.mjs, canon.md)
- [исследование] hello.mjs печатает при импорте: console.log(hello()) на верхнем уровне модуля
- [исследование] canon.md требует печатать ровно hello; смена фразы не входит в задачу
- [ответ Q1] Оставить в src/hello.mjs только export function hello() без печати, а печать перенести в src/cli.mjs? -> Да: hello.mjs экспортирует чистую hello(), печать только в src/cli.mjs
