// src/domain/types.ts — единый источник типов домена.
// Все слои (engine, simulation, presentation) импортируют типы отсюда,
// а не определяют свои копии.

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

/** One particle of the scene cloud. base* = topology anchor, x/y/z = live position. */
export interface Particle {
  baseX: number;
  baseY: number;
  baseZ: number;
  x: number;
  y: number;
  z: number;
  nodeIndex: number;
  hue: number;
  size: number;
  alpha: number;
  waveOffset: number;
  waveSpeed: number;
  /** Joint spark of the broken bundle (drawn as a separately highlighted point). */
  spark?: boolean;
}

/** A link between two particles (indices into the particle array). */
export interface Link {
  a: number;
  b: number;
  baseDist: number;
  phase: number;
  flicker: number;
  /** Stable uniform 0..1 seed for even density thinning. */
  seed: number;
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
