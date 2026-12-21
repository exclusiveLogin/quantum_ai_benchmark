import { useScene } from '../state/SceneContext';

/**
 * Preset buttons — one tap applies a full preset (topology + speed + density +
 * pulse + accent). The active button tracks the current topology.
 */
export const PresetButtons = () => {
  const { presets, topology, applyPreset } = useScene();

  return (
    <div className="preset-buttons">
      {presets.map((preset) => (
        <button
          key={preset.id}
          className={`preset-btn ${topology === preset.topology ? 'active' : ''}`}
          onClick={() => applyPreset(preset)}
          style={{ '--preset-accent': preset.accent } as React.CSSProperties}
        >
          {preset.label}
        </button>
      ))}
    </div>
  );
};
