/**
 * Нижний док управления: четыре слайдера с немедленным эффектом на сцену,
 * пресеты-эталоны с подсветкой активного, звук (T9).
 * Панель без головы — по DESIGN.md это сплошная полоса управления.
 */

import { useStore } from '../state/useStore';
import { appState, updateSceneParams } from '../state/appState';
import { getSceneData } from '../data/sceneData';
import { applyPreset } from '../state/presets';

interface SliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  format: (v: number) => string;
  onChange: (v: number) => void;
}

function Slider({ label, value, min, max, step, format, onChange }: SliderProps) {
  return (
    <label className="dock-slider">
      <span className="slider-label">{label}</span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
      />
      <span className="slider-value">{format(value)}</span>
    </label>
  );
}

export function Dock() {
  const { dataStatus, sceneParams, activePresetId } = useStore(appState);
  const ready = dataStatus === 'ready';
  const data = getSceneData();
  const particles = data?.core.particleCount;

  return (
    <section className="panel zone-dock" aria-label="Док управления">
      <div className="dock-row">
        {ready && data && particles && (
          <>
            <Slider
              label="Скорость вращения"
              value={sceneParams.speed}
              min={0.2}
              max={3.5}
              step={0.05}
              format={(v) => `${v.toFixed(2)}x`}
              onChange={(v) => updateSceneParams({ speed: v })}
            />
            <Slider
              label="Плотность связей"
              value={sceneParams.linkDensity}
              min={0}
              max={1}
              step={0.01}
              format={(v) => `${Math.round(v * 100)}%`}
              onChange={(v) => updateSceneParams({ linkDensity: v })}
            />
            <Slider
              label="Частота импульсов"
              value={sceneParams.pulseHz}
              min={0.2}
              max={6}
              step={0.1}
              format={(v) => `${v.toFixed(1)} Hz`}
              onChange={(v) => updateSceneParams({ pulseHz: v })}
            />
            <Slider
              label="Число частиц"
              value={sceneParams.particleCount}
              min={particles.min}
              max={particles.max}
              step={particles.step}
              format={(v) => String(v)}
              onChange={(v) =>
                updateSceneParams({
                  particleCount: Math.round(v / particles.step) * particles.step,
                })
              }
            />
            <div className="dock-sep" aria-hidden />
            <div className="preset-group">
              {data.presets.items.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  className={`preset-btn${activePresetId === preset.id ? ' active' : ''}`}
                  onClick={() => applyPreset(preset.id)}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </>
        )}
      </div>
    </section>
  );
}
