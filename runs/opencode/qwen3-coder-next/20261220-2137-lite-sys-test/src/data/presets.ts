// src/data/presets.ts - полные пресеты
import type { TopologyId } from '../domain/types';

export interface Preset {
  id: string;
  label: string;
  accent: string;
  topology: TopologyId;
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
    speed: 1.5,
    linkDensity: 0.70,
    pulseHz: 2.0,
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
