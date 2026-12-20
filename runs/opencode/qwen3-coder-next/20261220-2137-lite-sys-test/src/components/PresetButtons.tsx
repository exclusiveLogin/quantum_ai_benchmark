export const PresetButtons = ({ applyPreset }: { applyPreset: (preset: any) => void }) => {
  const presets = [
    { id: 'calm', label: 'Neuronal Calm', accent: '#00f0ff', speed: 1.0, density: 0.55, pulse: 1.2, topology: 'sphere' },
    { id: 'storm', label: 'Synaptic Storm', accent: '#ff0055', speed: 2.4, density: 0.85, pulse: 3.2, topology: 'bundle' },
    { id: 'drift', label: 'Quantum Drift', accent: '#00aaff', speed: 1.5, density: 0.70, pulse: 2.0, topology: 'drift' },
    { id: 'overclock', label: 'Core Overclock', accent: '#ffaa00', speed: 3.0, density: 1.0, pulse: 4.5, topology: 'torus' },
  ];

  return (
    <div className="preset-buttons">
      {presets.map((preset) => (
        <button
          key={preset.id}
          className="preset-btn"
          onClick={() => applyPreset(preset)}
          style={{ '--accent-color': preset.accent } as React.CSSProperties}
        >
          {preset.label}
        </button>
      ))}
    </div>
  );
};
