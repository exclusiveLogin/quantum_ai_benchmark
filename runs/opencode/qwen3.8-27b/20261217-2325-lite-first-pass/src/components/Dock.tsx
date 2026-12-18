import { useSyncExternalStore } from 'react';
import type { SceneData } from '../types';
import { useStore } from '../state';
import { synth } from '../audio/synth';

interface SliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  display: string;
  onChange: (v: number) => void;
}

function Slider({ label, value, min, max, step, display, onChange }: SliderProps): React.JSX.Element {
  const fill = ((value - min) / (max - min)) * 100;
  return (
    <label className="slider">
      <span className="slider-head">
        <span>{label}</span>
        <span className="val">{display}</span>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        style={{ '--fill': `${fill.toFixed(1)}%` } as React.CSSProperties}
        onChange={(e) => onChange(Number(e.target.value))}
        aria-label={label}
      />
    </label>
  );
}

/**
 * Док: 4 слайдера (частицы — параметр данных, не константа), пресеты-кнопки, звук.
 * Каждое движение ползунка немедленно меняет сцену без пересоздания canvas.
 */
export function Dock({ data }: { data: SceneData }): React.JSX.Element {
  const store = useStore();
  const st = useSyncExternalStore(store.subscribe, store.get);
  const pc = data.core.scene.particleCount;

  return (
    <footer className="dock-zone panel">
      <div className="dock-sliders">
        <Slider
          label="Скорость вращения"
          value={st.speed}
          min={0.1}
          max={3.2}
          step={0.05}
          display={`${st.speed.toFixed(2)}x`}
          onChange={(v) => store.set({ speed: v })}
        />
        <Slider
          label="Плотность связей"
          value={st.linkDensity}
          min={0.05}
          max={1}
          step={0.05}
          display={`${Math.round(st.linkDensity * 100)}%`}
          onChange={(v) => store.set({ linkDensity: v })}
        />
        <Slider
          label="Частота импульсов"
          value={st.pulseHz}
          min={0.2}
          max={5}
          step={0.1}
          display={`${st.pulseHz.toFixed(1)} Hz`}
          onChange={(v) => store.set({ pulseHz: v })}
        />
        <Slider
          label="Число частиц"
          value={st.particleCount}
          min={pc.min}
          max={pc.max}
          step={pc.step}
          display={`${st.particleCount}`}
          onChange={(v) =>
            store.set({ particleCount: Math.round(v / pc.step) * pc.step })
          }
        />
      </div>
      <div className="dock-presets">
        <div className="presets-title">ПРЕСЕТЫ</div>
        <div className="preset-row">
          {data.presets.map((p) => (
            <button
              key={p.id}
              className={`preset-btn${st.presetId === p.id ? ' is-active' : ''}`}
              onClick={() => {
                store.applyPreset(data, p.id);
                synth.press();
              }}
              onMouseEnter={() => synth.hover()}
            >
              <span
                className="pd"
                style={{ background: p.accent, boxShadow: `0 0 6px ${p.accent}` }}
              />
              {p.label}
            </button>
          ))}
        </div>
      </div>
      <button
        className={`btn${st.soundOn ? ' is-on' : ''}`}
        onClick={async () => {
          if (st.soundOn) {
            synth.disable();
            store.set({ soundOn: false });
          } else {
            await synth.enable();
            store.set({ soundOn: true });
          }
        }}
        aria-label="Звук"
        title="Процедурный Web Audio: эмбиент + отклики"
      >
        ♪ Звук
      </button>
    </footer>
  );
}
