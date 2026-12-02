# Задача 06: Web Audio и полировка (стадия 5)

**Статус:** done — приёмка `python tools\verify.py . --stage 5` → exit 0 (31/31 PASS).

**Цель.** Процедурный Web Audio: фоновый эмбиент + мягкие клики при наведении/нажатии,
без аудиофайлов. Запуск только по жесту пользователя.

**Scope (файлы).**
- `src/infrastructure/audioEngine.ts` — `AudioContext`, эмбиент-осцилляторы, tone() для
  hover/click, toggleAmbient, запуск по жесту (resume).
- `src/presentation/App.tsx`, `Header.tsx`, `dock.tsx` — кнопки звука, привязка к engine.

**Out-of-scope.** Аудиофайлы запрещены. Сцена/данные/телеметрия уже готовы.

**Сигнал готовности.** `npm run build` → exit 0, и
`python tools\verify.py . --stage 5` → exit 0.
