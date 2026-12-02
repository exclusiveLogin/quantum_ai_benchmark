# Задача 05: док управления (стадия 4)

**Статус:** done — приёмка `python tools\verify.py . --stage 4` → exit 0
(в составе полного прогона `--stage 5`: slider changes the scene → changed=True).

**Цель.** Нижний док: три интерактивных слайдер (скорость вращения, плотность связей,
частота импульсов), меняющие сцену и осциллограф в реальном времени, плюс пресеты из JSON.

**Scope (файлы).**
- `src/presentation/components/dock.tsx` — 3 `<input type=range>` привязаны к `engine.setParam`,
  кнопки пресетов → `engine.applyPreset(params, hue)`, подсветка активного пресета.
- Пресеты в `src/data/presets.json`.

**Out-of-scope.** Сцена (уже готова), телеметрия (читает params), аудио.

**Сигнал готовности.** `npm run build` → exit 0, и
`python tools\verify.py . --stage 4` → exit 0.
