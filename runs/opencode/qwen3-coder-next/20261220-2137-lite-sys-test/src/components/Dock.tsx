import { forwardRef } from 'react';

export interface DockProps {
  rotationSpeed: number;
  setRotationSpeed: (value: number) => void;
  linkDensity: number;
  setLinkDensity: (value: number) => void;
  pulseHz: number;
  setPulseHz: (value: number) => void;
  particleCount: number;
  setParticleCount: (value: number) => void;
  soundOn: boolean;
  onToggleSound: () => void;
}

export const Dock = forwardRef<HTMLDivElement, DockProps>(
  ({ rotationSpeed, setRotationSpeed, linkDensity, setLinkDensity, pulseHz, setPulseHz, particleCount, setParticleCount, soundOn, onToggleSound }, ref) => {
    return (
      <div className="dock" ref={ref}>
        <button
          className={`sound-toggle ${soundOn ? 'active' : ''}`}
          onClick={onToggleSound}
          aria-label="Toggle sound"
        >
          {soundOn ? '♪ Звук вкл' : '♪ Звук'}
        </button>
        <div className="dock-sliders">
          <div className="slider-group">
            <label>Скорость вращения</label>
            <input
              type="range"
              min="0.1"
              max="5.0"
              step="0.1"
              value={rotationSpeed}
              onChange={(e) => setRotationSpeed(parseFloat(e.target.value))}
            />
            <span className="value-display">{rotationSpeed.toFixed(2)}x</span>
          </div>

          <div className="slider-group">
            <label>Плотность связей</label>
            <input
              type="range"
              min="0.1"
              max="1.0"
              step="0.05"
              value={linkDensity}
              onChange={(e) => setLinkDensity(parseFloat(e.target.value))}
            />
            <span className="value-display">{(linkDensity * 100).toFixed(0)}%</span>
          </div>

          <div className="slider-group">
            <label>Частота импульсов</label>
            <input
              type="range"
              min="0.1"
              max="10.0"
              step="0.1"
              value={pulseHz}
              onChange={(e) => setPulseHz(parseFloat(e.target.value))}
            />
            <span className="value-display">{pulseHz.toFixed(1)} Hz</span>
          </div>

          <div className="slider-group">
            <label>Число частиц</label>
            <input
              type="range"
              min="60"
              max="400"
              step="10"
              value={particleCount}
              onChange={(e) => setParticleCount(parseInt(e.target.value))}
            />
            <span className="value-display">{particleCount}</span>
          </div>
        </div>
      </div>
    );
  }
);

Dock.displayName = 'Dock';
