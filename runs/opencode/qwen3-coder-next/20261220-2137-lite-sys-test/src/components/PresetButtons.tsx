import { useSimulation } from '../hooks/useSimulation';

export const PresetButtons = () => {
  const { presets, applyPreset } = useSimulation();

  return (
    <div className="preset-buttons">
      {presets.map((preset) => (
        <button
          key={preset.id}
          className="preset-btn"
          onClick={() => applyPreset(preset)}
        >
          {preset.label}
        </button>
      ))}
    </div>
  );
};
