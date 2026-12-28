/**
 * Док (зона 5): 4 слайдера, 4 пресета и кнопка звука.
 *
 * Подписи слайдеров — поимённо (docs/UI-CONTRACT.md §4); значения живые,
 * справа от ползунка. Пресеты — 4 кнопки с точкой цвета акцента пресета
 * (цвет из данных, не хардкод). Звук — по жесту (по умолчанию ВЫКЛ).
 */
import type { CSSProperties } from 'react';
import type { PresetDef, PresetId } from '../domain/types';
import './Dock.css';

export interface DockProps {
  /** Текущие значения. */
  speed: number;
  linkDensity: number;
  pulseHz: number;
  particleCount: number;
  /** Диапазон числа частиц (из данных). */
  particleCountMin: number;
  particleCountMax: number;
  particleCountStep: number;
  /** 4 пресета из данных. */
  presets: PresetDef[];
  /** Активный пресет (активная кнопка). */
  presetId: PresetId;
  /** Фактический статус звука. */
  soundOn: boolean;
  onSpeedChange: (v: number) => void;
  onLinkDensityChange: (v: number) => void;
  onPulseHzChange: (v: number) => void;
  onParticleCountChange: (n: number) => void;
  onApplyPreset: (id: PresetId) => void;
  onToggleSound: () => void;
}

/** Заливка трека акцентом слева от ползунка (канон §1): CSS-переменная --fill. */
function fillStyle(value: number, min: number, max: number): CSSProperties {
  const pct = max > min ? ((value - min) / (max - min)) * 100 : 0;
  return { '--fill': `${Math.max(0, Math.min(100, pct))}%` } as CSSProperties;
}

export function Dock({
  speed,
  linkDensity,
  pulseHz,
  particleCount,
  particleCountMin,
  particleCountMax,
  particleCountStep,
  presets,
  presetId,
  soundOn,
  onSpeedChange,
  onLinkDensityChange,
  onPulseHzChange,
  onParticleCountChange,
  onApplyPreset,
  onToggleSound,
}: DockProps) {
  return (
    <footer className="dock" data-testid="dock">
      <div className="dock__sliders">
        <label className="dock__slider">
          <span className="dock__slider-label">Скорость вращения</span>
          <input
            type="range"
            className="dock__slider-input"
            data-testid="slider-speed"
            style={fillStyle(speed, 0.5, 3.5)}
            min={0.5}
            max={3.5}
            step={0.1}
            value={speed}
            onChange={(e) => onSpeedChange(Number(e.target.value))}
            aria-label="Скорость вращения"
          />
          <span className="dock__slider-value" data-testid="slider-speed-value">
            {speed.toFixed(2)}x
          </span>
        </label>

        <label className="dock__slider">
          <span className="dock__slider-label">Плотность связей</span>
          <input
            type="range"
            className="dock__slider-input"
            data-testid="slider-density"
            style={fillStyle(linkDensity, 0.2, 1)}
            min={0.2}
            max={1}
            step={0.05}
            value={linkDensity}
            onChange={(e) => onLinkDensityChange(Number(e.target.value))}
            aria-label="Плотность связей"
          />
          <span className="dock__slider-value" data-testid="slider-density-value">
            {Math.round(linkDensity * 100)}%
          </span>
        </label>

        <label className="dock__slider">
          <span className="dock__slider-label">Частота импульсов</span>
          <input
            type="range"
            className="dock__slider-input"
            data-testid="slider-pulse"
            style={fillStyle(pulseHz, 0.5, 5)}
            min={0.5}
            max={5}
            step={0.1}
            value={pulseHz}
            onChange={(e) => onPulseHzChange(Number(e.target.value))}
            aria-label="Частота импульсов"
          />
          <span className="dock__slider-value" data-testid="slider-pulse-value">
            {pulseHz.toFixed(1)} Hz
          </span>
        </label>

        <label className="dock__slider">
          <span className="dock__slider-label">Число частиц</span>
          <input
            type="range"
            className="dock__slider-input"
            data-testid="slider-particles"
            style={fillStyle(particleCount, particleCountMin, particleCountMax)}
            min={particleCountMin}
            max={particleCountMax}
            step={particleCountStep}
            value={particleCount}
            onChange={(e) => onParticleCountChange(Number(e.target.value))}
            aria-label="Число частиц"
          />
          <span className="dock__slider-value" data-testid="slider-particles-value">
            {particleCount}
          </span>
        </label>
      </div>

      <div className="dock__presets">
        <span className="dock__presets-title">ПРЕСЕТЫ</span>
        <div className="dock__presets-row">
          {presets.map((preset) => {
            const isActive = preset.id === presetId;
            return (
              <button
                key={preset.id}
                type="button"
                className="dock__preset"
                data-testid={`preset-${preset.id}`}
                data-active={isActive ? 'true' : 'false'}
                onClick={() => onApplyPreset(preset.id)}
                aria-pressed={isActive}
              >
                <span className="dock__preset-dot" style={{ background: preset.accent }} aria-hidden="true" />
                <span className="dock__preset-label">{preset.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      <button
        type="button"
        className="dock__sound"
        data-testid="sound-toggle"
        data-sound={soundOn ? 'on' : 'off'}
        onClick={onToggleSound}
        aria-pressed={soundOn}
      >
        ♪ Звук
      </button>
    </footer>
  );
}
