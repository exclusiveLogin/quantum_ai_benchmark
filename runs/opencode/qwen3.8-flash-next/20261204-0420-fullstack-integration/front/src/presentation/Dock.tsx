// Док: четыре регулятора (скорость · плотность · частота · число частиц), пресеты, звук.

import type { CSSProperties } from 'react';
import type { ParticleParam, PresetDatum } from '../domain/types';

export interface SliderRange { min: number; max: number; step: number }

interface Props {
  ranges: { speed: SliderRange; density: SliderRange; pulseHz: SliderRange };
  particleParam: ParticleParam;
  speed: number;
  density: number;
  pulseHz: number;
  particleCount: number;
  presets: PresetDatum[];
  activePresetId: string | null;
  audioOn: boolean;
  onSpeed: (v: number) => void;
  onDensity: (v: number) => void;
  onPulseHz: (v: number) => void;
  onParticleCount: (v: number) => void;
  onPreset: (id: string) => void;
  onAudioToggle: () => void;
}

interface SliderProps {
  label: string;
  valueText: string;
  min: number;
  max: number;
  step: number;
  value: number;
  dataKey: string;
  onChange: (v: number) => void;
}

function Slider(p: SliderProps): JSX.Element {
  return (
    <label className={`slider slider--${p.dataKey}`} data-slider={p.dataKey}>
      <span className="slider__label">{p.label}</span>
      <input
        type="range"
        min={p.min}
        max={p.max}
        step={p.step}
        value={p.value}
        onChange={(e) => p.onChange(Number(e.target.value))}
        aria-label={p.label}
      />
      <span className="slider__value">{p.valueText}</span>
    </label>
  );
}

export function Dock(props: Props): JSX.Element {
  return (
    <footer className="dock" data-zone="dock">
      <div className="dock__sliders">
        <Slider
          label="Скорость вращения" valueText={`${props.speed.toFixed(2)}x`}
          dataKey="speed" min={props.ranges.speed.min} max={props.ranges.speed.max} step={props.ranges.speed.step}
          value={props.speed} onChange={props.onSpeed}
        />
        <Slider
          label="Плотность связей" valueText={`${Math.round(props.density * 100)}%`}
          dataKey="density" min={props.ranges.density.min} max={props.ranges.density.max} step={props.ranges.density.step}
          value={props.density} onChange={props.onDensity}
        />
        <Slider
          label="Частота импульсов" valueText={`${props.pulseHz.toFixed(1)} Hz`}
          dataKey="pulse" min={props.ranges.pulseHz.min} max={props.ranges.pulseHz.max} step={props.ranges.pulseHz.step}
          value={props.pulseHz} onChange={props.onPulseHz}
        />
        <Slider
          label="Число частиц" valueText={`${props.particleCount}`}
          dataKey="particles" min={props.particleParam.min} max={props.particleParam.max} step={props.particleParam.step}
          value={props.particleCount} onChange={props.onParticleCount}
        />
      </div>

      <div className="dock__presets">
        <span className="dock__caption">ПРЕСЕТЫ</span>
        {props.presets.map((preset) => (
          <button
            key={preset.id}
            type="button"
            className={`btn preset${props.activePresetId === preset.id ? ' preset--active' : ''}`}
            data-preset={preset.id}
            aria-pressed={props.activePresetId === preset.id}
            onClick={() => props.onPreset(preset.id)}
            style={{ '--preset-accent': preset.accent } as CSSProperties}
          >
            {preset.label}
          </button>
        ))}
        <button
          type="button"
          className={`btn dock__audio${props.audioOn ? ' dock__audio--on' : ''}`}
          data-audio="true"
          aria-pressed={props.audioOn}
          onClick={props.onAudioToggle}
        >
          ♪ Звук
        </button>
      </div>
    </footer>
  );
}
