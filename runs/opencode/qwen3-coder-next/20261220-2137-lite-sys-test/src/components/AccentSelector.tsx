import { useScene } from '../state/SceneContext';

export const AccentSelector = () => {
  const { core, accentColor, setAccentColor } = useScene();

  return (
    <div className="accent-selector">
      <select
        value={accentColor}
        onChange={(e) => setAccentColor(e.target.value)}
      >
        {core.accent.options.map((opt) => (
          <option key={opt.id} value={opt.hex || ''}>
            {opt.label}
          </option>
        ))}
      </select>
      <span
        className="accent-dot"
        style={{ 
          backgroundColor: accentColor === 'auto' ? '#00f0ff' : accentColor,
          borderColor: accentColor === 'auto' ? '#00f0ff' : accentColor 
        }}
      />
    </div>
  );
};
