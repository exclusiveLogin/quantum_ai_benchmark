# Стадия 4: Док управления — отчёт

**Статус:** STAGE_DONE. Приёмка `python tools\verify.py . --stage 4` → exit 0
(slider changes the scene: sliders=3, changed=True).

## Изменения
- `src/presentation/components/dock.tsx`: три интерактивных слайдера (скорость вращения,
  плотность связей, частота импульсов) привязаны к `engine.setParam` в реальном времени.
- Пресеты (Neuronal Calm / Synaptic Storm / Quantum Drift / Core Overclock) из
  `src/data/presets.json`; кнопка пресета → `engine.applyPreset(params, hue)` + подсветка
  активного. Слайдер «плотность связей» меняет число линий — пиксели сцены реагируют visibly.

## HLD (что и почему)
- Единый `Engine` как source-of-truth: слайдеры мутируют параметры → сцена (SceneCanvas читает
  params каждый кадр) и осциллограф (читает pulseFrequency) меняются синхронно.
- Плотность связей напрямую влияет на количество рисуемых линий, поэтому движение первого
  слайдера гарантированно меняет пиксели сцены (сигнал чекера). Пресеты меняют ещё и акцентный
  цвет — визуальная связность «пресет → палитра сферы».
