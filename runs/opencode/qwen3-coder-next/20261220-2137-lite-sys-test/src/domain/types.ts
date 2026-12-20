// src/domain/types.ts
export type TopologyId = 
  | 'sphere' 
  | 'torus' 
  | 'disc' 
  | 'helix' 
  | 'bundle' 
  | 'bundle-broken' 
  | 'fractal-tree' 
  | 'fractal-shell' 
  | 'fractal-snowflake' 
  | 'fractal-tetra' 
  | 'shard-field' 
  | 'vortex' 
  | 'lattice-cube' 
  | 'nebula';

export interface Particle {
  id: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  baseX: number;
  baseY: number;
  baseZ: number;
  color: string;
  nodeIndex: number;
  size: number;
}

export interface Link {
  id: number;
  a: number; // index of particle A
  b: number; // index of particle B
  length: number;
  alpha: number;
  phase: number;
  flickerOffset: number;
}

export interface SimulationParams {
  particleCount: number;
  topology: TopologyId;
  rotationSpeed: number;
  linkDensity: number;
  pulseHz: number;
  cursorX: number;
  cursorY: number;
  cursorDistance: number;
  nodeSelection: number[]; // indices of selected nodes
  selectedOnlyGlow: boolean;
}

export interface SimulationState {
  particles: Particle[];
  links: Link[];
  params: SimulationParams;
  frameCount: number;
  rotationX: number;
  rotationY: number;
  rotationZ: number;
}
