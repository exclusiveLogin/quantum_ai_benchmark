/** Док: три слайдера (скорость/плотность/частота) + число частиц, 4 пресета-эталона, кнопка звука.
 *  Каждое движение немедленно меняет сцену (без пересоздания canvas). Звук — по умолчанию выкл. */

import { useRef, useState } from 'react';
import { useStore, resolveAccent } from '../store';
import { AudioEngine } from '../audio/audio';

const SLIDER_META = [
  { name: 'speed' as const, label: 'Скорость вращения', fmt: (v: number) => `${v.toFixed(2)}x`, min: 0.2, max: 3.5, step: 0.05 },
  { name: 'linkDensity' as const, label: 'Плотность связей', fmt: (v: number) => `${Math.round(v * 100)}%`, min: 0.1, max: 1, step: 0.05 },
  { name: 'pulseHz' as const, label: 'Частота импульсов', fmt: (v: number) => `${v.toFixed(1)} Hz`, min: 0.5, max: 5, step: 0.1 },
] as const;

export function Dock() {
  const { state, dispatch } = useStore();
  const accent = resolveAccent(state);
  const audioRef = useRef<AudioEngine | null>(null);
  if (!audioRef.current) audioRef.current = new AudioEngine();
  const audio = audioRef.current;
  const [soundOn, setSoundOn] = useState(false);

  // throttling слайдеров: при перетягивании onChange срабатывает часто (>vsync); диспатчим не каждый раз, а один
  // раз за кадр (requestAnimationFrame), несущий последнее значение. Режёт шторм re-render React — Telemetry
  // пробегает ~240 строк лога на каждом state-изменении, и это и есть фриз при взаимодействии. Сцена читает
  // paramsRef, поэтому задержка ~1 кадр не влияет на отзывчивость; для числа частиц regen один раз за
  // финальное значение (а не за каждый промежутный сдвиг).
  const pendingSlider = useRef<{ name: 'speed' | 'linkDensity' | 'pulseHz' | 'particleCount'; value: number } | null>(null);
  const flushRAF = useRef(0);
  const scheduleSlider = (name: 'speed' | 'linkDensity' | 'pulseHz' | 'particleCount', value: number) => {
    pendingSlider.current = { name, value };
    if (flushRAF.current) return;
    flushRAF.current = requestAnimationFrame(() => {
      flushRAF.current = 0;
      const p = pendingSlider.current; if (p) { dispatch({ type: 'setSlider', name: p.name, value: p.value }); pendingSlider.current = null; }
    });
  };

  return (
    <footer className="zone dock">
      <div className="sliders">
        {SLIDER_META.map((s) => (
          <label key={s.name} className="slider" style={{ '--accent': accent } as React.CSSProperties}>
            <span className="slider-label">{s.label}</span>
            <input
              type="range"
              min={s.min} max={s.max} step={s.step}
              value={state.sliders[s.name]}
              onChange={(e) => scheduleSlider(s.name, parseFloat(e.target.value))}
              onMouseEnter={() => audio.hover()}
            />
            <span className="slider-value">{s.fmt(state.sliders[s.name])}</span>
          </label>
        ))}
        <label className="slider" style={{ '--accent': accent } as React.CSSProperties}>
          <span className="slider-label">Число частиц</span>
          <input
            type="range"
            min={state.core?.particleCount.min ?? 60} max={state.core?.particleCount.max ?? 400}
            step={state.core?.particleCount.step ?? 10}
            value={state.sliders.particleCount}
            onChange={(e) => scheduleSlider('particleCount', parseInt(e.target.value, 10))}
            onMouseEnter={() => audio.hover()}
          />
          <span className="slider-value">{state.sliders.particleCount}</span>
        </label>
      </div>
      <div className="presets">
        {state.presets.map((p) => (
          <button
            key={p.id}
            className={`preset-btn${state.activePreset === p.id ? ' active' : ''}`}
            style={{ '--accent': p.accent } as React.CSSProperties}
            onMouseEnter={() => audio.hover()}
            onMouseDown={() => audio.press()}
            onClick={() => dispatch({ type: 'setPreset', id: p.id })}
          >
            <span className="preset-dot" style={{ backgroundColor: p.accent }} />
            {p.label}
          </button>
        ))}
      </div>
      <button
        className={`sound-btn${soundOn ? ' on' : ''}`}
        data-on={soundOn}
        style={{ '--accent': accent } as React.CSSProperties}
        onClick={() => { audio.toggle(); setSoundOn((v) => !v); }}
      >
        {soundOn ? '♪ Звук ●' : '♪ Звук'}
      </button>
    </footer>
  );
}
