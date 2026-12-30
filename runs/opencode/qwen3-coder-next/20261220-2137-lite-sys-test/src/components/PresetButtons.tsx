import { useScene } from '../state/SceneContext';

/**
 * ПРЕСЕТЫ — четыре кнопки с точкой-цветом акцента внутри (DESIGN §Док).
 * Клик применяет пресет целиком: топология, акцент (если стоит «авто»), темп,
 * плотность, частота, тон лога — узлы не выбирает. Активная кнопка получает
 * обводку + тонированный фон + свечение СВОИМ акцентом (CLICK-MAP §1).
 */
export const PresetButtons = () => {
  const { presets, applyPreset } = useScene();
  const { topology } = useScene();

  return (
    <div className="dock-presets" role="group" aria-label="Пресеты">
      {presets.map((preset) => (
        <button
          key={preset.id}
          className={`preset-btn ${topology === preset.topology ? 'active' : ''}`}
          onClick={() => applyPreset(preset)}
          style={{ '--preset-accent': preset.accent } as React.CSSProperties}
          aria-pressed={topology === preset.topology}
        >
          <span className="preset-dot" aria-hidden="true" />
          {preset.label}
        </button>
      ))}
    </div>
  );
};
