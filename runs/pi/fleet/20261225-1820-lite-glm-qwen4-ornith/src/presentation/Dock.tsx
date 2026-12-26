import type { CSSProperties } from 'react';
import { useAppStore, useAppState } from '../application/store';
import { audioClick } from '../application/audio';
import type { PresetId, SliderState } from '../types';
import './Dock.css';

/**
 * Dock.tsx (T6): нижняя полоса — четыре слайдера (подпись слева, значение
 * справа цветом акцента), пресеты (4 кнопки с точкой-цветом акцента пресета)
 * и кнопка «♪ Звук» (aria-pressed, по умолчанию ВЫКЛ; включение — по жесту).
 * Состояние только в store: slider/set, preset/apply, sound/toggle. Диапазоны
 * и форматы значений — UI-CONTRACT §6.4, состояния — §5, testid — §9.
 */

/** Диапазоны слайдеров из контракта (§6.4); частицы — из data.scene. */
const SPEED_RANGE = { min: 0.2, max: 3, step: 0.05 };
const DENSITY_RANGE = { min: 20, max: 100, step: 5 };
const PULSE_RANGE = { min: 0.4, max: 4.5, step: 0.1 };

interface SliderProps {
  testid: string;
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  display: string;
  onChange: (value: number) => void;
}

/** Слайдер дока: заполнение от минимума акцентом, ползунок со свечением. */
function DockSlider(props: SliderProps): JSX.Element {
  const { min, max, value } = props;
  const fill = Math.round(((value - min) / Math.max(1e-9, max - min)) * 100);
  return (
    <div className="dock-slider">
      <div className="dock-slider-head">
        <span className="dock-label">{props.label}</span>
        <span className="slider-value">{props.display}</span>
      </div>
      <input
        type="range"
        className="dock-range"
        data-testid={props.testid}
        min={min}
        max={max}
        step={props.step}
        value={value}
        aria-label={props.label}
        style={{ '--fill': `${fill}%` } as CSSProperties}
        onMouseEnter={() => audioClick('hover')}
        onChange={(e) => props.onChange(Number(e.target.value))}
      />
    </div>
  );
}

export default function Dock(): JSX.Element {
  const store = useAppStore();
  const state = useAppState();
  const data = store.getData();
  const sliders: SliderState = state.sliders;
  const particles = data.scene.particleCount; // параметр данных, не константа

  const setValue = (key: keyof SliderState, value: number): void => {
    store.dispatch({ type: 'slider/set', key, value });
  };

  const applyPreset = (id: PresetId): void => {
    audioClick('press');
    store.dispatch({ type: 'preset/apply', preset: id });
  };

  const toggleSound = (): void => {
    audioClick('press');
    store.dispatch({ type: 'sound/toggle' });
  };

  return (
    <section className="zone zone--dock" data-testid="dock">
      <div className="dock">
        <div className="dock-sliders">
          <DockSlider
            testid="slider-rotation"
            label="Скорость вращения"
            min={SPEED_RANGE.min}
            max={SPEED_RANGE.max}
            step={SPEED_RANGE.step}
            value={sliders.speed}
            display={`${sliders.speed.toFixed(2)}x`}
            onChange={(v) => setValue('speed', v)}
          />
          <DockSlider
            testid="slider-link-density"
            label="Плотность связей"
            min={DENSITY_RANGE.min}
            max={DENSITY_RANGE.max}
            step={DENSITY_RANGE.step}
            value={sliders.linkDensity}
            display={`${sliders.linkDensity}%`}
            onChange={(v) => setValue('linkDensity', v)}
          />
          <DockSlider
            testid="slider-pulse-frequency"
            label="Частота импульсов"
            min={PULSE_RANGE.min}
            max={PULSE_RANGE.max}
            step={PULSE_RANGE.step}
            value={sliders.pulseHz}
            display={`${sliders.pulseHz.toFixed(1)} Hz`}
            onChange={(v) => setValue('pulseHz', v)}
          />
          <DockSlider
            testid="slider-particles"
            label="Число частиц"
            min={particles.min}
            max={particles.max}
            step={particles.step}
            value={sliders.particles}
            display={`${sliders.particles}`}
            onChange={(v) => setValue('particles', v)}
          />
        </div>

        <div className="dock-presets">
          <span className="zone-title">ПРЕСЕТЫ</span>
          <div className="preset-row">
            {data.presets.map((preset) => {
              const active = preset.id === state.presetId;
              return (
                <button
                  key={preset.id}
                  type="button"
                  className={`preset-button${active ? ' is-active' : ''}`}
                  data-testid="preset-button"
                  data-preset-id={preset.id}
                  aria-pressed={active}
                  style={{ '--preset-hex': preset.accent } as CSSProperties}
                  onMouseEnter={() => audioClick('hover')}
                  onClick={() => applyPreset(preset.id)}
                >
                  <span className="preset-dot" aria-hidden />
                  <span className="preset-label">{preset.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="dock-sound">
          <button
            type="button"
            className="sound-button"
            data-testid="sound-toggle"
            aria-pressed={state.sound === 'on'}
            onMouseEnter={() => audioClick('hover')}
            onClick={toggleSound}
          >
            ♪ Звук
          </button>
        </div>
      </div>
    </section>
  );
}
