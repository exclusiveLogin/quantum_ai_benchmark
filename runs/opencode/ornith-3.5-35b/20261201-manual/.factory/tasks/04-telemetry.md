# Задача 04: телеметрия (стадия 3)

**Статус:** done — приёмка `python tools\verify.py . --stage 3` → exit 0
(в составе полного прогона `--stage 5`: 31/31 PASS).

**Цель.** Правая панель: живой скроллируемый терминал с hex-логами (строки прибывают)
и двухканальный осциллограф на кривых Безье со шлейфом. Оба элемента живые.

**Scope (файлы).**
- `src/application/telemetry.ts` — `generateEntries`, `generateScopeSample`, `formatTime`.
- `src/presentation/components/Telemetry.tsx` — интервал добавления строк (по pulseFrequency),
  rAF-рендер осциллографа, автопрокрутка.

**Out-of-scope.** Сцена, док, аудио.

**Сигнал готовности.** `npm run build` → exit 0, и
`python tools\verify.py . --stage 3` → exit 0.
