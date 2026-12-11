/**
 * Док: четыре ползунка и четыре пресета плюс кнопка звука.
 *
 * Ползунки описаны данными (диапазон, шаг, единица), поэтому подписи и формат значений не
 * разъезжаются между разметкой и логикой. Каждое движение сразу уходит в движок сцены —
 * без пересоздания канвы.
 */

import type { PresetDatum, SliderDatum, SliderId } from '../types';

interface DockProps {
  sliders: SliderDatum[];
  values: Record<SliderId, number>;
  presets: PresetDatum[];
  activePreset: string | null;
  soundOn: boolean;
  onChange: (id: SliderId, value: number) => void;
  onPreset: (preset: PresetDatum) => void;
  onToggleSound: () => void;
  onHoverSound: () => void;
}

/** Форматирует значение ползунка по данным: 1.00x, 55%, 1.2 Hz, 150. */
function formatValue(slider: SliderDatum, value: number): string {
  if (slider.unit === '%') return `${Math.round(value * 100)}%`;
  if (slider.unit === 'x') return `${value.toFixed(slider.digits)}x`;
  if (slider.unit === 'Hz') return `${value.toFixed(slider.digits)} Hz`;
  return `${Math.round(value)}`;
}

/**
 * Нижняя зона экрана.
 */
export function Dock({
  sliders,
  values,
  presets,
  activePreset,
  soundOn,
  onChange,
  onPreset,
  onToggleSound,
  onHoverSound,
}: DockProps): JSX.Element {
  return (
    <footer className="zone dock">
      <div className="dock__sliders">
        {sliders.map((slider) => (
          <label className="slider" key={slider.id}>
            <span className="slider__label">
              <span className="slider__name">{slider.label}</span>
              <b className="slider__value" data-testid={`value-${slider.id}`}>
                {formatValue(slider, values[slider.id])}
              </b>
            </span>
            <input
              className="slider__input"
              type="range"
              min={slider.min}
              max={slider.max}
              step={slider.step}
              value={values[slider.id]}
              data-slider={slider.id}
              onChange={(event) => onChange(slider.id, Number(event.target.value))}
              onMouseEnter={onHoverSound}
            />
          </label>
        ))}
      </div>

      <div className="dock__presets">
        <span className="dock__label">ПРЕСЕТЫ</span>
        <div className="preset-row">
          {presets.map((preset) => (
            <button
              type="button"
              key={preset.id}
              className={preset.id === activePreset ? 'preset preset--active' : 'preset'}
              data-preset={preset.id}
              style={{ ['--preset-accent' as string]: preset.accent }}
              onClick={() => onPreset(preset)}
              onMouseEnter={onHoverSound}
            >
              <span className="preset__dot" />
              {preset.label}
            </button>
          ))}
        </div>
      </div>

      <button
        type="button"
        className={soundOn ? 'sound-button sound-button--on' : 'sound-button'}
        onClick={onToggleSound}
        data-testid="sound"
        aria-pressed={soundOn}
      >
        ♪ Звук <span className="sound-button__state">{soundOn ? 'ON' : 'OFF'}</span>
      </button>
    </footer>
  );
}
