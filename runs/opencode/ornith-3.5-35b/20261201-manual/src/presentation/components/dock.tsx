import { useState } from 'react';
import { engine } from '../../application/engine';
import { useAppContext } from '../context';

interface DockProps {
  onAudioToggle: () => void;
  audioOn: boolean;
}

export function Dock({ onAudioToggle, audioOn }: DockProps) {
  const { data } = useAppContext();
  const [selectedPreset, setSelectedPreset] = useState<string | null>(null);
  const params = engine.getParams();

  if (!data) return null;
  // Capture loaded data so nested handlers see a non-null value.
  const loaded = data;

  function handleParam(key: 'rotationSpeed' | 'bondDensity' | 'pulseFrequency', value: number) {
    engine.setParam(key, value);
    setSelectedPreset(null); // manual override clears preset highlight
  }

  function applyPreset(presetId: string, label: string) {
    const preset = loaded.presets.find((p) => p.id === presetId);
    if (!preset) return;
    engine.applyPreset(
      { rotationSpeed: preset.rotationSpeed, bondDensity: preset.bondDensity, pulseFrequency: preset.pulseFrequency },
      preset.hue,
    );
    setSelectedPreset(presetId);
  }

  return (
    <div className="panel zone-dock">
      <div className="dock">
        <div className="controls">
          <div className="control">
            <label>
              <span>Скорость вращения</span>
              <span className="value">{params.rotationSpeed.toFixed(1)}×</span>
            </label>
            <input
              type="range"
              min="0"
              max="4"
              step="0.1"
              value={params.rotationSpeed}
              onChange={(e) => handleParam('rotationSpeed', Number(e.target.value))}
            />
          </div>
          <div className="control">
            <label>
              <span>Плотность связей</span>
              <span className="value">{Math.round(params.bondDensity)}%</span>
            </label>
            <input
              type="range"
              min="0"
              max="100"
              step="1"
              value={params.bondDensity}
              onChange={(e) => handleParam('bondDensity', Number(e.target.value))}
            />
          </div>
          <div className="control">
            <label>
              <span>Частота импульсов</span>
              <span className="value">{params.pulseFrequency.toFixed(1)} Hz</span>
            </label>
            <input
              type="range"
              min="0.2"
              max="5"
              step="0.1"
              value={params.pulseFrequency}
              onChange={(e) => handleParam('pulseFrequency', Number(e.target.value))}
            />
          </div>
        </div>

        <div className="presets">
          <span className="presets-label">Пресеты</span>
          {data.presets.map((p) => (
            <button
              key={p.id}
              className={`preset-btn ${selectedPreset === p.id ? 'active' : ''}`}
              onClick={() => applyPreset(p.id, p.label)}
              title={p.label}
            >
              <span className="preset-swatch" style={{ background: p.hue }} />
              {p.label}
            </button>
          ))}
          <button className="preset-btn" onClick={onAudioToggle} title="Звук">
            <span className="preset-swatch" style={{ background: audioOn ? 'var(--cyan)' : 'var(--text-dim)' }} />
            ♪ Звук {audioOn ? 'выкл' : 'выкл'}
          </button>
        </div>
      </div>
    </div>
  );
}
