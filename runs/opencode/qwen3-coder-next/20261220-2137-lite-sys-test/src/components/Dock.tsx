import { useScene } from '../state/SceneContext';
import { useAudio } from '../hooks/useAudio';
import { PresetButtons } from './PresetButtons';

/**
 * Док — одна полоса на всю ширину (DESIGN §Док): четыре слайдера (подпись
 * сверху, значение рядом), рядом ПРЕСЕТЫ (4 кнопки с точкой-цветом акцента),
 * крайняя справа `♪ Звук`. На 1280×900 всё видно без наложений.
 */
export const Dock = () => {
  const {
    rotationSpeed,
    setRotationSpeed,
    linkDensity,
    setLinkDensity,
    pulseHz,
    setPulseHz,
    particleCount,
    setParticleCount,
  } = useScene();
  const { soundOn, toggleSound } = useAudio();

  return (
    <div className="dock-grid">
      <div className="dock-sliders">
        <div className="slider-group">
          <div className="slider-head">
            <label>Скорость вращения</label>
            <span className="value-display">{rotationSpeed.toFixed(2)}x</span>
          </div>
          <input
            type="range"
            min="0.1"
            max="5.0"
            step="0.1"
            value={rotationSpeed}
            onChange={(e) => setRotationSpeed(parseFloat(e.target.value))}
            aria-label="Скорость вращения"
          />
        </div>

        <div className="slider-group">
          <div className="slider-head">
            <label>Плотность связей</label>
            <span className="value-display">{(linkDensity * 100).toFixed(0)}%</span>
          </div>
          <input
            type="range"
            min="0.1"
            max="1.0"
            step="0.05"
            value={linkDensity}
            onChange={(e) => setLinkDensity(parseFloat(e.target.value))}
            aria-label="Плотность связей"
          />
        </div>

        <div className="slider-group">
          <div className="slider-head">
            <label>Частота импульсов</label>
            <span className="value-display">{pulseHz.toFixed(1)} Hz</span>
          </div>
          <input
            type="range"
            min="0.1"
            max="10.0"
            step="0.1"
            value={pulseHz}
            onChange={(e) => setPulseHz(parseFloat(e.target.value))}
            aria-label="Частота импульсов"
          />
        </div>

        <div className="slider-group">
          <div className="slider-head">
            <label>Число частиц</label>
            <span className="value-display">{particleCount}</span>
          </div>
          <input
            type="range"
            min="60"
            max="400"
            step="10"
            value={particleCount}
            onChange={(e) => setParticleCount(parseInt(e.target.value))}
            aria-label="Число частиц"
          />
        </div>
      </div>

      <PresetButtons />

      <button
        className={`sound-toggle ${soundOn ? 'active' : ''}`}
        onClick={toggleSound}
        aria-label="Toggle sound"
      >
        {soundOn ? '♪ Звук вкл' : '♪ Звук'}
      </button>
    </div>
  );
};
