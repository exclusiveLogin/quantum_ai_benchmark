import { useSimulation } from '../hooks/useSimulation';

export const PresetButtons = () => {
  const { topology, applyPreset } = useSimulation();

  const presets = [
    { id: 'neuronal-calm', label: 'Neuronal Calm', accent: '#00f0ff', speed: 1.0, density: 0.55, pulse: 1.2, topology: 'sphere' },
    { id: 'synaptic-storm', label: 'Synaptic Storm', accent: '#ff0055', speed: 2.4, density: 0.85, pulse: 3.2, topology: 'bundle' },
    { id: 'quantum-drift', label: 'Quantum Drift', accent: '#00aaff', speed: 1.5, density: 0.70, pulse: 2.0, topology: 'vortex' },
    { id: 'core-overclock', label: 'Core Overclock', accent: '#ffaa00', speed: 3.0, density: 1.0, pulse: 4.5, topology: 'torus' },
  ];

  return (
    <div className="preset-buttons">
      {presets.map((preset) => (
        <button
          key={preset.id}
          className={`preset-btn ${topology === preset.topology ? 'active' : ''}`}
          onClick={() => applyPreset(preset)}
          style={{ '--accent': preset.accent } as React.CSSProperties}
        >
          {preset.label}
        </button>
      ))}
    </div>
  );
};
