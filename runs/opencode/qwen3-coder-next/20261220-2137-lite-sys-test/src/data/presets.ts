// src/data/presets.ts
export interface Preset {
  id: string;
  label: string;
  accent: string;
  topology: string;
  topologyAlt?: string;
  speed: number;
  linkDensity: number;
  pulseHz: number;
  logMood: 'calm' | 'warn' | 'info' | 'pulse';
}

export const presets: Preset[] = [
  {
    id: 'neuronal-calm',
    label: 'Neuronal Calm',
    accent: '#00f0ff',
    topology: 'sphere',
    speed: 1.0,
    linkDensity: 0.55,
    pulseHz: 1.2,
    logMood: 'calm',
  },
  {
    id: 'synaptic-storm',
    label: 'Synaptic Storm',
    accent: '#ff0055',
    topology: 'bundle',
    topologyAlt: 'bundle-broken',
    speed: 2.4,
    linkDensity: 0.85,
    pulseHz: 3.2,
    logMood: 'warn',
  },
  {
    id: 'quantum-drift',
    label: 'Quantum Drift',
    accent: '#0066ff',
    topology: 'vortex',
    topologyAlt: 'helix',
    speed: 1.8,
    linkDensity: 0.7,
    pulseHz: 2.2,
    logMood: 'info',
  },
  {
    id: 'core-overclock',
    label: 'Core Overclock',
    accent: '#ff8a00',
    topology: 'torus',
    speed: 3.0,
    linkDensity: 1.0,
    pulseHz: 4.5,
    logMood: 'pulse',
  },
];
