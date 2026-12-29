/**
 * Док нижний: 4 ползунка, 4 пресета, тумблер звука.
 * Формат значения — как в ТЗ: ×, %, Hz, целое.
 */
import { store, useStoreVersion } from '../state/store';
import type { SliderKind } from '../state/store';

function fmt(kind: SliderKind, v: number): string {
  if (kind === 'speed') return `${v.toFixed(2)}x`;
  if (kind === 'linkDensity') return `${Math.round(v * 100)}%`;
  if (kind === 'pulseHz') return `${v.toFixed(1)} Hz`;
  return String(Math.round(v));
}

/** Заливка трека = (value-min)/(max-min); CSS рисует её градиентом в ::-webkit-slider-runnable-track. */
function fillPct(v: number, min: number, max: number): string {
  if (max <= min) return '100%';
  return `${(Math.min(1, Math.max(0, (v - min) / (max - min))) * 100).toFixed(2)}%`;
}

export const Dock = () => {
  useStoreVersion();
  const d = store.data;
  if (!d) return null;

  const sliders: Array<{ kind: SliderKind; label: string; min: number; max: number; step: number }> = [
    { kind: 'speed', label: 'СКОРОСТЬ', min: 0.1, max: 3, step: 0.05 },
    { kind: 'linkDensity', label: 'ПЛОТНОСТЬ СВЯЗЕЙ', min: 0, max: 1, step: 0.05 },
    { kind: 'pulseHz', label: 'ЧАСТОТА ИМПУЛЬСОВ', min: 0.4, max: 4.5, step: 0.1 },
    { kind: 'particleCount', label: 'ЧАСТИЦЫ', min: d.scene.particleCount.min, max: d.scene.particleCount.max, step: d.scene.particleCount.step },
  ];

  return (
    <footer className="panel dock">
      <div className="sliders">
        {sliders.map((s) => (
          <label key={s.kind} className="slider">
            <span className="slider-label">{s.label}</span>
            <input
              type="range"
              min={s.min}
              max={s.max}
              step={s.step}
              value={store[s.kind]}
              style={{ '--fill': fillPct(store[s.kind], s.min, s.max) } as React.CSSProperties}
              onInput={(e) => {
                const el = e.currentTarget;
                // синхронно на input: ползунок и заливка едут вместе, без промаха кадра
                el.style.setProperty('--fill', fillPct(Number(el.value), s.min, s.max));
                store.setSlider(s.kind, Number(el.value));
              }}
              onChange={(e) => store.setSlider(s.kind, Number(e.target.value))}
              aria-label={s.label}
              data-fill={fillPct(store[s.kind], s.min, s.max)}
            />
            <span className="slider-value">{fmt(s.kind, store[s.kind])}</span>
          </label>
        ))}
      </div>
      <div className="dock-row2">
      <div className="presets">
        <span className="slider-label">ПРЕСЕТЫ</span>
        {d.presets.map((p) => (
          <button
            key={p.id}
            type="button"
            className={`preset${store.presetId === p.id ? ' active' : ''}`}
            data-preset={p.id}
            onClick={() => store.applyPreset(p.id)}
            title={p.topology}
          >
            <span className="preset-dot" style={{ background: p.accent }} />
            {p.label}
          </button>
        ))}
      </div>
      <button
        type="button"
        className={`sound${store.sound ? ' on' : ''}`}
        data-sound={store.sound ? 'on' : 'off'}
        onClick={() => store.toggleSound()}
        aria-pressed={store.sound}
      >
        ♪ ЗВУК
      </button>
      </div>
    </footer>
  );
};
