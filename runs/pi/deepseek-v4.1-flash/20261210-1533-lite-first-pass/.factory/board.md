# Доска прогона

> Рендер `journal.jsonl`. Править вручную нельзя — правки затрутся.

- прогон: pi/deepseek/deepseek-v4.1-flash-1017
- старт: 2026-12-10T12:34:59.707Z
- финиш: done @ 2026-12-11T08:27:51.706Z
- текущая роль: techwriter
- событий в журнале: 67

## Задачи

| | id | заголовок | роль | статус | микро |
|---|---|---|---|---|---|
| x | T1 | Каркас: Vite+React18+TS strict, сетка 3x3, 5 зон | developer | done | 0 |
| x | T2 | Данные сцены: JSON в src/data | developer | done | 0 |
| x | T3 | Движок сцены: частицы, повороты X/Y/Z, перспектива, связи | developer | done | 1 |
| x | T4 | Реакции: курсор, пружина, ударная волна, пульс | developer | done | 2 |
| x | T5 | Телеметрия: живой лог + осциллограф | developer | done | 0 |
| x | T6 | Док: 4 слайдера и 4 пресета | developer | done | 0 |
| x | T7 | Библиотека 14 топологий + морфинг + камера | developer | done | 0 |
| x | T8 | Выбор узлов и приборы от геометрии | developer | done | 0 |
| x | T9 | Акцент, тема, скроллбары, полировка UX | developer | done | 0 |
| x | T10 | Звук по жесту | developer | done | 0 |
| x | T11 | Приёмка прокликиванием со скриншотами | tester | done | 1 |
| x | T12 | Сдача: verdict, meta, коммит папки | techwriter | done | 1 |

## Сводка

- проверок (verify): 11, из них упало: 1
- ошибок: 2
- эскалаций: 1
- компакций/событий контекста: 0
- вердиктов: 1 (PASS)

## Эскалации

- ambiguity: ACCEPTANCE.md требует 'число отмеченных = выбор пресета (Calm 2 / Storm 6)', а MATH.md, settings.json (nodeSelection.initial=[], presetDoesNotSelect=true) и CLICK-MAP §7 требуют 'при старте не выбрано ничего, пресет узлы не выбирает'. Решение: иду по settings.json+MATH+CLICK-MAP, отклонение фиксирую в verdict.md.

## Последние ошибки

- contract: npm run lite: Missing script "lite"; каскада verify не было: в package.json не было дверей контракта (spec/PROMPT.md, doc/target-run.md)
- runtime: реакции сцены: сила курсора (1-d/R)^2*F/d без предела при d->0 разлеталась в бесконечность и 'сдувала' фигуру; волна от клика терялась под этим смещением
