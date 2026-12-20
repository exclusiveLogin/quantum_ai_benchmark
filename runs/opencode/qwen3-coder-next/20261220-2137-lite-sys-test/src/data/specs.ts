// src/data/specs.ts - спецификация топологий
export interface Spec {
  id: string;
  label: string;
  desc: string;
}

export const specs: Spec[] = [
  { id: 'sphere', label: 'Fibonacci sphere', desc: 'particles on a golden-ratio spiral' },
  { id: 'torus', label: 'Torus ring', desc: 'XZ plane donut' },
  { id: 'disc', label: 'Disc', desc: 'spiral fill in XZ plane' },
  { id: 'helix', label: 'Double helix', desc: 'two strands 180deg offset' },
  { id: 'bundle', label: 'Bundle', desc: 'dense swarm along axis' },
  { id: 'bundle-broken', label: 'Broken bundle', desc: 'fragmented segments' },
  { id: 'fractal-tree', label: 'Fractal tree', desc: 'recursive branches' },
  { id: 'fractal-shell', label: 'Fractal shell', desc: 'nested spheres' },
  { id: 'fractal-snowflake', label: 'Snowflake', desc: 'hexagonal symmetry' },
  { id: 'fractal-tetra', label: 'Tetra', desc: 'Sierpinski tetrahedron' },
  { id: 'shard-field', label: 'Shard field', desc: 'dense clusters + long links' },
  { id: 'vortex', label: 'Vortex', desc: 'spiral funnel' },
  { id: 'lattice-cube', label: 'Lattice', desc: '3D grid' },
  { id: 'nebula', label: 'Nebula', desc: 'dense core + sparse edge' },
];
