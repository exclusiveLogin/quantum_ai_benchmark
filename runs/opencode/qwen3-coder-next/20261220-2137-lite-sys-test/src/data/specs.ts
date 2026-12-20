// src/data/specs.ts
export interface Spec {
  id: string;
  title: string;
  description: string;
}

export const specs: Spec[] = [
  {
    id: 'fibonacci-sphere',
    title: 'Fibonacci sphere',
    description: 'Particles on a golden-ratio spiral, canvas 2D custom X/Y/Z matrices and perspective',
  },
  {
    id: 'torus',
    title: 'Torus',
    description: 'XZ-plane ring topology, camera above ring',
  },
  {
    id: 'disc',
    title: 'Disc',
    description: 'Flat disc in XZ-plane, spiral fill',
  },
  {
    id: 'helix',
    title: 'Double helix',
    description: 'Two strands with 180° offset',
  },
  {
    id: 'bundle',
    title: 'Bundle',
    description: 'Dense cloud around common axis',
  },
  {
    id: 'bundle-broken',
    title: 'Broken bundle',
    description: 'Segmented bundle with jagged axes',
  },
  {
    id: 'fractal-tree',
    title: 'Fractal tree',
    description: 'Recursive branching 4-5 levels',
  },
  {
    id: 'fractal-shell',
    title: 'Fractal shell',
    description: 'Nested spheres decreasing radius',
  },
  {
    id: 'fractal-snowflake',
    title: 'Fractal snowflake',
    description: 'Planar recursive arm-star',
  },
  {
    id: 'fractal-tetra',
    title: 'Sierpinski tetra',
    description: 'Recursive tetrahedron division',
  },
  {
    id: 'shard-field',
    title: 'Shard field',
    description: 'Multiple dense clusters with sharp edges',
  },
  {
    id: 'vortex',
    title: 'Vortex',
    description: 'Spiral with narrowing funnel',
  },
  {
    id: 'lattice-cube',
    title: 'Cube lattice',
    description: '3D grid nodes',
  },
  {
    id: 'nebula',
    title: 'Nebula',
    description: 'Non-uniform cluster with dense core',
  },
];
