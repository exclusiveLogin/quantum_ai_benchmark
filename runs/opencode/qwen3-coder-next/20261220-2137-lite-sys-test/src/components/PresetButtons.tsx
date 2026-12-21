import { presets } from '../data/presets';

interface PresetButtonsProps {
  topology: string;
  applyPreset: (preset: (typeof presets)[0]) => void;
}

export const PresetButtons = ({ topology, applyPreset }: PresetButtonsProps) => {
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
