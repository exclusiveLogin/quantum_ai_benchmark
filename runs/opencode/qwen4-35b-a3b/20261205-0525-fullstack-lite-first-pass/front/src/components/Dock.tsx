import type { SceneData } from '../types';
import type { SceneAudio } from '../audio';

interface Props {
  data: SceneData;
  presetId: string;
  onPreset: (id: string) => void;
  particleCount: number;
  onParticleCount: (v: number) => void;
  speed: number;
  onSpeed: (v: number) => void;
  linkDensity: number;
  onLinkDensity: (v: number) => void;
  pulseHz: number;
  onPulseHz: (v: number) => void;
  soundOn: boolean;
  onSound: () => void;
  accentHex: string;
  audio: SceneAudio | null;
  /** Запись на сервер доступна: под входом и при живой связи (C8: иначе — честно). */
  canWrite: boolean;
}

/** Формат подписи слайдера: 1.00x / 55% / 1.2 Hz / 150. */
function fmt(v: number, format: string): string {
  if (format === 'x') return `${v.toFixed(2)}x`;
  if (format === 'percent') return `${Math.round(v * 100)}%`;
  if (format === 'hz') return `${v.toFixed(1)} Hz`;
  return String(Math.round(v));
}

/** Док: четыре слайдера (каждое движение немедленно меняет сцену), пресеты, звук. */
export function Dock({
  data, presetId, onPreset,
  particleCount, onParticleCount,
  speed, onSpeed,
  linkDensity, onLinkDensity,
  pulseHz, onPulseHz,
  soundOn, onSound, accentHex, audio,
  canWrite,
}: Props): JSX.Element {
  const pc = data.scene.particleCount;
  const sl = data.sliders;
  return (
    <footer className="zone zone-dock" style={{ '--accent': accentHex } as React.CSSProperties}>
      <div className="dock-sliders">
        <label className="slider">
          <span>Скорость вращения <b data-testid="speed-value">{fmt(speed, sl.speed.format)}</b></span>
          <input
            type="range"
            data-testid="slider-speed"
            min={sl.speed.min}
            max={sl.speed.max}
            step={0.05}
            value={speed}
            onChange={(e) => onSpeed(Number(e.target.value))}
            onMouseEnter={() => audio?.hover()}
          />
        </label>
        <label className="slider">
          <span>Плотность связей <b data-testid="density-value">{fmt(linkDensity, sl.linkDensity.format)}</b></span>
          <input
            type="range"
            data-testid="slider-density"
            min={sl.linkDensity.min}
            max={sl.linkDensity.max}
            step={0.05}
            value={linkDensity}
            onChange={(e) => onLinkDensity(Number(e.target.value))}
            onMouseEnter={() => audio?.hover()}
          />
        </label>
        <label className="slider">
          <span>Частота импульсов <b data-testid="pulse-value">{fmt(pulseHz, sl.pulseHz.format)}</b></span>
          <input
            type="range"
            data-testid="slider-pulse"
            min={sl.pulseHz.min}
            max={sl.pulseHz.max}
            step={0.1}
            value={pulseHz}
            onChange={(e) => onPulseHz(Number(e.target.value))}
            onMouseEnter={() => audio?.hover()}
          />
        </label>
        <label className="slider">
          <span>Число частиц <b data-testid="particles-value">{Math.round(particleCount)}</b></span>
          <input
            type="range"
            data-testid="slider-particles"
            min={pc.min}
            max={pc.max}
            step={pc.step}
            value={particleCount}
            onChange={(e) => onParticleCount(Number(e.target.value))}
            onMouseEnter={() => audio?.hover()}
          />
        </label>
      </div>
      <div className="dock-presets" data-testid="presets">
        {data.presets.map((p) => (
          <button
            key={p.id}
            className={`preset-btn${presetId === p.id ? ' active' : ''}`}
            data-testid={`preset-${p.id}`}
            data-active={presetId === p.id}
            onClick={() => onPreset(p.id)}
            onMouseEnter={() => audio?.hover()}
          >
            {p.label}
          </button>
        ))}
        <button
          className={`sound-btn${soundOn ? ' on' : ''}`}
          data-testid="sound-btn"
          data-on={soundOn}
          onClick={() => { onSound(); }}
          onMouseEnter={() => audio?.hover()}
          aria-pressed={soundOn}
        >
          ♪ Звук {soundOn ? 'вкл' : 'выкл'}
        </button>
      </div>
      {/* Честный статус записи: «нажимается и молчит» — только когда так и есть (C8/E3). */}
      <div className="write-state" data-testid="write-state" data-can-write={canWrite}>
        {canWrite ? 'запись: включена (сохраняется на сервере)' : 'запись: недоступна — изменения живут только в этой вкладке'}
      </div>
    </footer>
  );
}