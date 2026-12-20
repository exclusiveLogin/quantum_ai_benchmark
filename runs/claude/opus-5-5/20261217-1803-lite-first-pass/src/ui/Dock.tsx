import type { ControlData, PresetData } from '../data/types';

/** Значения регуляторов дока. */
export interface DockValues {
  speed: number;
  density: number;
  pulse: number;
  particles: number;
}

/** Свойства дока. */
export interface DockProps {
  title: string;
  presetsTitle: string;
  soundLabel: string;
  controls: { speed: ControlData; density: ControlData; pulse: ControlData; particles: ControlData };
  particleRange: { min: number; max: number; step: number };
  values: DockValues;
  presets: PresetData[];
  activePreset: string;
  soundOn: boolean;
  onChange: (key: keyof DockValues, v: number) => void;
  onPreset: (id: string) => void;
  onSound: () => void;
}

/** Подпись значения в формате ТЗ: `1.00x`, `55%`, `1.2 Hz`, `150`. */
export function formatValue(format: ControlData['format'], v: number): string {
  switch (format) {
    case 'x': return `${v.toFixed(2)}x`;
    case '%': return `${Math.round(v * 100)}%`;
    case 'Hz': return `${v.toFixed(1)} Hz`;
    case 'n':
    default: return String(Math.round(v));
  }
}

/**
 * Док: четыре регулятора (скорость, плотность связей, частота импульсов, число частиц) с подписью
 * и живым значением, кнопки пресетов с точкой-акцентом и кнопка звука (по умолчанию выключен).
 */
export function Dock(p: DockProps) {
  const sliders: Array<{ key: keyof DockValues; c: ControlData; min: number; max: number; step: number }> = [
    { key: 'speed', c: p.controls.speed, min: p.controls.speed.min ?? 0, max: p.controls.speed.max ?? 1, step: p.controls.speed.step ?? 0.01 },
    { key: 'density', c: p.controls.density, min: p.controls.density.min ?? 0, max: p.controls.density.max ?? 1, step: p.controls.density.step ?? 0.01 },
    { key: 'pulse', c: p.controls.pulse, min: p.controls.pulse.min ?? 0, max: p.controls.pulse.max ?? 1, step: p.controls.pulse.step ?? 0.1 },
    { key: 'particles', c: p.controls.particles, min: p.particleRange.min, max: p.particleRange.max, step: p.particleRange.step },
  ];
  return (
    <footer className="zone dock" data-zone="dock">
      <h2 className="zone-title dock-title">{p.title}</h2>
      <div className="sliders">
        {sliders.map((s) => {
          const v = p.values[s.key];
          const pct = ((v - s.min) / (s.max - s.min)) * 100;
          return (
            <label key={s.key} className="slider" data-slider={s.key}>
              <span className="slider-head">
                <span className="slider-label">{s.c.label}</span>
                <span className="slider-val" data-testid={`val-${s.key}`}>{formatValue(s.c.format, v)}</span>
              </span>
              <input
                type="range"
                min={s.min}
                max={s.max}
                step={s.step}
                value={v}
                onChange={(e) => p.onChange(s.key, Number(e.target.value))}
                style={{ ['--fill' as string]: `${pct}%` }}
                data-testid={`slider-${s.key}`}
                aria-label={s.c.label}
              />
            </label>
          );
        })}
      </div>
      <div className="presets">
        <span className="dock-label">{p.presetsTitle}</span>
        <div className="preset-row">
          {p.presets.map((pr) => (
            <button
              type="button"
              key={pr.id}
              className={`btn preset${pr.id === p.activePreset ? ' is-active' : ''}`}
              data-preset={pr.id}
              data-active={pr.id === p.activePreset ? 'true' : 'false'}
              onClick={() => p.onPreset(pr.id)}
            >
              <span className="preset-dot" style={{ background: pr.accent, boxShadow: `0 0 6px ${pr.accent}` }} aria-hidden />
              {pr.label}
            </button>
          ))}
        </div>
      </div>
      <button type="button" className={`btn sound-btn${p.soundOn ? ' is-active' : ''}`} onClick={p.onSound} data-testid="sound-btn" aria-pressed={p.soundOn} data-on={p.soundOn ? 'true' : 'false'}>
        {p.soundLabel} · {p.soundOn ? 'ON' : 'OFF'}
      </button>
    </footer>
  );
}
