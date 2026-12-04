import type { CSSProperties } from 'react';
import type { PresetRec } from '../domain/types';

interface Props {
  speed: number; links: number; pulse: number; particles: number;
  particleRange: { min: number; max: number; step: number };
  presets: PresetRec[];
  activePreset: string;
  sound: boolean;
  onSlider: (key: 'speed' | 'links' | 'pulse' | 'particles', value: number) => void;
  onPreset: (p: PresetRec) => void;
  onSound: () => void;
  onBlip: () => void;
}

export function Dock({ speed, links, pulse, particles, particleRange, presets, activePreset, sound, onSlider, onPreset, onSound, onBlip }: Props): JSX.Element {
  const sliders = [
    { key: 'speed' as const, label: 'Скорость вращения', value: speed, min: 0.2, max: 3, step: 0.05, fmt: `${speed.toFixed(2)}x` },
    { key: 'links' as const, label: 'Плотность связей', value: links, min: 0.05, max: 1, step: 0.01, fmt: `${Math.round(links * 100)}%` },
    { key: 'pulse' as const, label: 'Частота импульсов', value: pulse, min: 0.2, max: 6, step: 0.1, fmt: `${pulse.toFixed(1)} Hz` },
    { key: 'particles' as const, label: 'Число частиц', value: particles, min: particleRange.min, max: particleRange.max, step: particleRange.step, fmt: `${particles}` },
  ];
  return (
    <footer className="zone zone--dock panel">
      <div className="dock__sliders">
        {sliders.map((s) => (
          <label className="slider" key={s.key}>
            <span className="slider__label">{s.label}</span>
            <span className="slider__value">{s.fmt}</span>
            <input
              type="range"
              min={s.min}
              max={s.max}
              step={s.step}
              value={s.value}
              aria-label={s.label}
              onChange={(e) => onSlider(s.key, Number(e.target.value))}
            />
          </label>
        ))}
      </div>
      <div className="dock__presets">
        <span className="dock__caption">ПРЕСЕТЫ</span>
        {presets.map((p) => (
          <button
            key={p.id}
            type="button"
            className={`preset${activePreset === p.id ? ' preset--active' : ''}`}
            style={{ '--preset-accent': p.accent } as CSSProperties}
            onClick={() => { onBlip(); onPreset(p) }}
          >
            <i className="preset__dot" />
            {p.label}
          </button>
        ))}
      </div>
      <button type="button" className={`btn btn--sound${sound ? ' btn--on' : ''}`} onClick={onSound}>
        ♪ Звук {sound ? 'вкл' : 'выкл'}
      </button>
    </footer>
  );
}
