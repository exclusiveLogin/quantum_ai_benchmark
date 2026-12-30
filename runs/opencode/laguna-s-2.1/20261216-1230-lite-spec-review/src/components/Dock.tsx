import { useState } from 'react';

interface PresetDef {
  id: string; label: string; accent: string; topology: string;
  speed: number; linkDensity: number; pulseHz: number; logMood: string;
}
interface SceneData { presets: PresetDef[]; scene: { particleCount: { default: number; min: number; max: number; step: number } }; }

interface DockProps {
  data: SceneData;
  speed: number; setSpeed: (v: number) => void;
  linkDensity: number; setLinkDensity: (v: number) => void;
  pulseHz: number; setPulseHz: (v: number) => void;
  particleCount: number; setParticleCount: (v: number) => void;
  activePresetId: string; applyPreset: (p: PresetDef) => void;
}

/** Док: слайдеры + пресеты + звук. State управляется из App — сцена реагирует мгновенно без перезагрузки canvas. */
export default function Dock({ data, speed, setSpeed, linkDensity, setLinkDensity, pulseHz, setPulseHz, particleCount, setParticleCount, activePresetId, applyPreset }: DockProps) {
  const pc = data.scene.particleCount;
  const [soundOn, setSoundOn] = useState(false); // по умолчанию ВЫКЛ

  const fmtX   = (v: number) => `${v.toFixed(2)}x`;
  const fmtPct = (v: number) => `${Math.round(v * 100)}%`;
  const fmtHz  = (v: number) => `${v.toFixed(1)} Hz`;

  return (
    <footer className="qnc-dock">
      {/* Слайдеры с подписью и текущим значением — движение немедленно меняет сцену */}
      <div className="qnc-sliders">
        <Slider label="Скорость вращения" value={speed} min={0.2} max={3.5} step={0.01} format={fmtX} onChange={setSpeed} />
        <Slider label="Плотность связей"  value={linkDensity} min={0} max={1} step={0.01} format={fmtPct} onChange={setLinkDensity} />
        <Slider label="Частота импульсов"  value={pulseHz}    min={0.5} max={6.0} step={0.1} format={fmtHz} onChange={setPulseHz} />
        <Slider label="Число частиц"       value={particleCount} min={pc.min} max={pc.max} step={pc.step} format={(v) => `${Math.round(v)}`} onChange={setParticleCount} />
      </div>

      {/* Второй ряд: пресеты/звук + подсказка — слайдеры и пресеты не пересекаются */}
      <div className="qnc-dock-row">
      {/* Пресеты — кнопки с точкой-цветом акцента внутри; активный — data-active="true" */}
      <div className="qnc-presets">
        {data.presets.map(p => (
          <button
            key={p.id}
            className="qnc-preset-btn"
            data-active={activePresetId === p.id || undefined}
            onClick={() => applyPreset(p)}
          >
            <span className="qnc-preset-dot" style={{ background: p.accent, boxShadow: `0 0 4px ${p.accent}66` }} />
            {p.label}
          </button>
        ))}

        {/* Кнопка звука — по умолчанию ВЫКЛ, включается только после жеста; вкл = data-active */}
        <button className="qnc-sound-btn" data-active={soundOn || undefined} onClick={() => setSoundOn(!soundOn)}>
          ♪ Звук {soundOn ? '(вкл)' : '(выкл)'}
        </button>
      </div>

      {/* Подсказка: параметры сцены */}
      <div className="qnc-dock-hint">частиц: {particleCount} · связей: {Math.round(linkDensity * 100)}% · темп: {fmtX(speed)}</div>
      </div>
    </footer>
  );
}

/** Универсальный слайдер с подписью и значением.
 *  Трек видим всегда: заполненная часть — акцентом через CSS-var --fill,
 *  бегунок крупный (14 px), зона клика высокая (18 px). */
function Slider({ label, value, min, max, step, format, onChange }: {
  label: string; value: number; min: number; max: number; step: number;
  format: (v: number) => string; onChange: (v: number) => void;
}) {
  const span = Math.max(max - min, 0.0001);
  const pct = Math.min(100, Math.max(0, ((value - min) / span) * 100));
  return (
    <div className="qnc-slider">
      <label className="qnc-slider-label">{label}</label>
      <div className="qnc-slider-row">
        <input type="range" min={min} max={max} step={step} value={value}
          onChange={(e) => onChange(parseFloat(e.target.value))}
          className="qnc-slider-input"
          aria-label={label}
          style={{ '--fill': `${pct}%` } as unknown as React.CSSProperties} />
        <span className="qnc-slider-value">{format(value)}</span>
      </div>
    </div>
  );
}
