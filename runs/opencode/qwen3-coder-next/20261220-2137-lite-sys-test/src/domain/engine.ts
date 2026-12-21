// src/domain/engine.ts — математика и геометрия сцены.
// Типы (TopologyId, Particle, Link) — в ./types, единый источник.
import type { TopologyId, Particle, Link } from './types';

export { type TopologyId, type Particle, type Link } from './types';

export const TOPOLOGY_CONFIGS: Record<TopologyId, {
  cameraTiltX: number;
  cameraTiltY: number;
  radius?: number;
  segments?: number;
  depth?: number;
  layers?: number;
  segmentSpacing?: number;
  arms?: number;
  grid?: number;
  core?: number;
  clusters?: number;
}> = {
  sphere: { cameraTiltX: 0.2, cameraTiltY: 0.1, radius: 1.0 },
  torus: { cameraTiltX: 0.5, cameraTiltY: 0, radius: 1.0, segments: 32 },
  disc: { cameraTiltX: 1.4, cameraTiltY: 0, radius: 1.0, segments: 100 },
  helix: { cameraTiltX: 0, cameraTiltY: 0, radius: 0.8, segments: 64, depth: 2.0 },
  bundle: { cameraTiltX: 0, cameraTiltY: 0, radius: 0.6 },
  'bundle-broken': { cameraTiltX: 0, cameraTiltY: 0, radius: 0.6, segments: 8, segmentSpacing: 0.5 },
  'fractal-tree': { cameraTiltX: 0.3, cameraTiltY: 0.1, depth: 5, radius: 0.8 },
  'fractal-shell': { cameraTiltX: 0, cameraTiltY: 0, layers: 4, radius: 1.0 },
  'fractal-snowflake': { cameraTiltX: 0.1, cameraTiltY: 0, radius: 1.0, arms: 6 },
  'fractal-tetra': { cameraTiltX: 0.6, cameraTiltY: 0.6, radius: 1.0, depth: 4 },
  'shard-field': { cameraTiltX: 0.2, cameraTiltY: 0.3, clusters: 5, radius: 0.8 },
  vortex: { cameraTiltX: 0, cameraTiltY: 0, radius: 1.0, depth: 2.0 },
  'lattice-cube': { cameraTiltX: 0.6, cameraTiltY: 0.6, radius: 0.8, grid: 5 },
  nebula: { cameraTiltX: 0, cameraTiltY: 0, radius: 1.0, core: 0.2 },
};

// Fibonacci sphere
export function generateFibonacciSphere(count: number): Particle[] {
  const particles: Particle[] = [];
  const phi = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < count; i++) {
    const y = 1 - (i / (count - 1)) * 2;
    const radius = Math.sqrt(1 - y * y);
    const theta = phi * i;
    const x = Math.cos(theta) * radius;
    const z = Math.sin(theta) * radius;
    particles.push({ baseX: x, baseY: y, baseZ: z, x: x, y: y, z: z, nodeIndex: 0, hue: 180, size: 2, alpha: 1, waveOffset: Math.random() * 100, waveSpeed: 0.5 + Math.random() * 0.5 });
  }
  return particles;
}

// Torus
export function generateTorus(count: number, radius: number = 1.0, tube: number = 0.4, segments: number = 32): Particle[] {
  const particles: Particle[] = [];
  for (let i = 0; i < count; i++) {
    const u = (i / count) * Math.PI * 2;
    const v = (Math.floor(i / segments) / (count / segments)) * Math.PI * 2;
    const x = (radius + tube * Math.cos(v)) * Math.cos(u);
    const y = (radius + tube * Math.cos(v)) * Math.sin(u);
    const z = tube * Math.sin(v);
    particles.push({ baseX: x, baseY: y, baseZ: z, x: x, y: y, z: z, nodeIndex: 0, hue: 180, size: 2, alpha: 1, waveOffset: Math.random() * 100, waveSpeed: 0.5 + Math.random() * 0.5 });
  }
  return particles;
}

// Disc (flat spiral)
export function generateDisc(count: number, radius: number = 1.0): Particle[] {
  const particles: Particle[] = [];
  for (let i = 0; i < count; i++) {
    const angle = (i / count) * Math.PI * 2 * 3;
    const r = Math.sqrt(i / count) * radius;
    const x = Math.cos(angle) * r;
    const z = Math.sin(angle) * r;
    particles.push({ baseX: x, baseY: 0, baseZ: z, x: x, y: 0, z: z, nodeIndex: 0, hue: 180, size: 2, alpha: 1, waveOffset: Math.random() * 100, waveSpeed: 0.5 + Math.random() * 0.5 });
  }
  return particles;
}

// Double helix
export function generateHelix(count: number, radius: number = 0.8, depth: number = 2.0): Particle[] {
  const particles: Particle[] = [];
  const strand1Count = Math.floor(count / 2);
  const strand2Count = count - strand1Count;
  for (let i = 0; i < strand1Count; i++) {
    const t = (i / strand1Count) * Math.PI * 4;
    const x = Math.cos(t) * radius;
    const y = (t / (Math.PI * 4)) * depth - depth / 2;
    const z = Math.sin(t) * radius;
    particles.push({ baseX: x, baseY: y, baseZ: z, x: x, y: y, z: z, nodeIndex: 0, hue: 180, size: 2, alpha: 1, waveOffset: Math.random() * 100, waveSpeed: 0.5 + Math.random() * 0.5 });
  }
  for (let i = 0; i < strand2Count; i++) {
    const t = (i / strand2Count) * Math.PI * 4 + Math.PI;
    const x = Math.cos(t) * radius;
    const y = (t / (Math.PI * 4)) * depth - depth / 2;
    const z = Math.sin(t) * radius;
    particles.push({ baseX: x, baseY: y, baseZ: z, x: x, y: y, z: z, nodeIndex: 0, hue: 180, size: 2, alpha: 1, waveOffset: Math.random() * 100, waveSpeed: 0.5 + Math.random() * 0.5 });
  }
  return particles;
}

// Bundle (dense swarm)
export function generateBundle(count: number, radius: number = 0.6): Particle[] {
  const particles: Particle[] = [];
  for (let i = 0; i < count; i++) {
    const theta = Math.random() * Math.PI * 2;
    const phi = Math.random() * Math.PI;
    const r = Math.cbrt(Math.random()) * radius;
    const x = r * Math.sin(phi) * Math.cos(theta);
    const y = r * Math.sin(phi) * Math.sin(theta);
    const z = r * Math.cos(phi);
    particles.push({ baseX: x, baseY: y, baseZ: z, x: x, y: y, z: z, nodeIndex: 0, hue: 180, size: 2, alpha: 1, waveOffset: Math.random() * 100, waveSpeed: 0.5 + Math.random() * 0.5 });
  }
  return particles;
}

// Broken bundle (segments with offsets)
export function generateBrokenBundle(count: number, radius: number = 0.6, segments: number = 8, segmentSpacing: number = 0.5): Particle[] {
  const particles: Particle[] = [];
  const perSegment = Math.floor(count / segments);
  for (let s = 0; s < segments; s++) {
    const offset = (s - segments / 2) * segmentSpacing;
    for (let i = 0; i < perSegment; i++) {
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.random() * Math.PI;
      const r = Math.cbrt(Math.random()) * radius * 0.8;
      const x = r * Math.sin(phi) * Math.cos(theta) + offset;
      const y = r * Math.sin(phi) * Math.sin(theta);
      const z = r * Math.cos(phi);
      particles.push({ baseX: x, baseY: y, baseZ: z, x: x, y: y, z: z, nodeIndex: 0, hue: 180, size: 2, alpha: 1, waveOffset: Math.random() * 100, waveSpeed: 0.5 + Math.random() * 0.5 });
    }
  }
  return particles;
}

// Fractal tree
export function generateFractalTree(count: number, depth: number = 5, radius: number = 0.8): Particle[] {
  const particles: Particle[] = [];
  const branchCount = Math.floor(count / depth);
  for (let d = 0; d < depth; d++) {
    const branchRadius = radius * (1 - d / depth) * 0.5;
    for (let i = 0; i < branchCount; i++) {
      const theta = Math.random() * Math.PI * 2;
      const y = (d / depth) * 2 - 1;
      const x = Math.cos(theta) * branchRadius;
      const z = Math.sin(theta) * branchRadius;
      particles.push({ baseX: x, baseY: y, baseZ: z, x: x, y: y, z: z, nodeIndex: 0, hue: 180, size: 2, alpha: 1, waveOffset: Math.random() * 100, waveSpeed: 0.5 + Math.random() * 0.5 });
    }
  }
  return particles;
}

// Fractal shell (nested spheres)
export function generateFractalShell(count: number, layers: number = 4, radius: number = 1.0): Particle[] {
  const particles: Particle[] = [];
  const perLayer = Math.floor(count / layers);
  for (let l = 0; l < layers; l++) {
    const layerRadius = radius * (1 - l / layers);
    for (let i = 0; i < perLayer; i++) {
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.random() * Math.PI;
      const r = layerRadius;
      const x = r * Math.sin(phi) * Math.cos(theta);
      const y = r * Math.sin(phi) * Math.sin(theta);
      const z = r * Math.cos(phi);
      particles.push({ baseX: x, baseY: y, baseZ: z, x: x, y: y, z: z, nodeIndex: 0, hue: 180, size: 2, alpha: 1, waveOffset: Math.random() * 100, waveSpeed: 0.5 + Math.random() * 0.5 });
    }
  }
  return particles;
}

// Fractal snowflake (6-armed)
export function generateFractalSnowflake(count: number, arms: number = 6, radius: number = 1.0): Particle[] {
  const particles: Particle[] = [];
  const perArm = Math.floor(count / arms);
  for (let a = 0; a < arms; a++) {
    const angle = (a / arms) * Math.PI * 2;
    for (let i = 0; i < perArm; i++) {
      const t = i / perArm;
      const r = t * radius;
      const x = Math.cos(angle + t * Math.PI / 3) * r;
      const y = Math.sin(angle + t * Math.PI / 3) * r;
      const z = (Math.random() - 0.5) * 0.2;
      particles.push({ baseX: x, baseY: y, baseZ: z, x: x, y: y, z: z, nodeIndex: 0, hue: 180, size: 2, alpha: 1, waveOffset: Math.random() * 100, waveSpeed: 0.5 + Math.random() * 0.5 });
    }
  }
  return particles;
}

// Sierpinski tetra
export function generateFractalTetra(count: number, radius: number = 1.0): Particle[] {
  const particles: Particle[] = [];
  const vertices = [
    [1, 1, 1], [-1, -1, 1], [1, -1, -1], [-1, 1, -1],
  ].map(v => v.map(n => n * radius));
  const perVertex = Math.floor(count / 4);
  for (let v = 0; v < 4; v++) {
    for (let i = 0; i < perVertex; i++) {
      const x = vertices[v][0] * (1 - Math.random() * 0.5);
      const y = vertices[v][1] * (1 - Math.random() * 0.5);
      const z = vertices[v][2] * (1 - Math.random() * 0.5);
      particles.push({ baseX: x, baseY: y, baseZ: z, x: x, y: y, z: z, nodeIndex: 0, hue: 180, size: 2, alpha: 1, waveOffset: Math.random() * 100, waveSpeed: 0.5 + Math.random() * 0.5 });
    }
  }
  return particles;
}

// Shard field
export function generateShardField(count: number, clusters: number = 5): Particle[] {
  const particles: Particle[] = [];
  const perCluster = Math.floor(count / clusters);
  const clusterCenters: [number, number, number][] = [];
  for (let c = 0; c < clusters; c++) {
    const theta = Math.random() * Math.PI * 2;
    const phi = Math.random() * Math.PI;
    const dist = 0.5 + Math.random() * 0.5;
    clusterCenters.push([
      dist * Math.sin(phi) * Math.cos(theta),
      dist * Math.sin(phi) * Math.sin(theta),
      dist * Math.cos(phi),
    ]);
  }
  for (let c = 0; c < clusters; c++) {
    for (let i = 0; i < perCluster; i++) {
      const [cx, cy, cz] = clusterCenters[c];
      const x = cx + (Math.random() - 0.5) * 0.3;
      const y = cy + (Math.random() - 0.5) * 0.3;
      const z = cz + (Math.random() - 0.5) * 0.3;
      particles.push({ baseX: x, baseY: y, baseZ: z, x: x, y: y, z: z, nodeIndex: 0, hue: 180, size: 2, alpha: 1, waveOffset: Math.random() * 100, waveSpeed: 0.5 + Math.random() * 0.5 });
    }
  }
  return particles;
}

// Vortex
export function generateVortex(count: number, radius: number = 1.0, depth: number = 2.0): Particle[] {
  const particles: Particle[] = [];
  for (let i = 0; i < count; i++) {
    const t = (i / count) * Math.PI * 4;
    const r = radius * (1 - t / (Math.PI * 4));
    const x = Math.cos(t) * r;
    const y = (t / (Math.PI * 4)) * depth - depth / 2;
    const z = Math.sin(t) * r;
    particles.push({ baseX: x, baseY: y, baseZ: z, x: x, y: y, z: z, nodeIndex: 0, hue: 180, size: 2, alpha: 1, waveOffset: Math.random() * 100, waveSpeed: 0.5 + Math.random() * 0.5 });
  }
  return particles;
}

// Cube lattice
export function generateLattice(count: number, radius: number = 0.8, grid: number = 5): Particle[] {
  const particles: Particle[] = [];
  const step = (radius * 2) / grid;
  const offset = -radius;
  for (let x = 0; x <= grid; x++) {
    for (let y = 0; y <= grid; y++) {
      for (let z = 0; z <= grid; z++) {
        if (particles.length >= count) break;
        const px = offset + x * step;
        const py = offset + y * step;
        const pz = offset + z * step;
        particles.push({ baseX: px, baseY: py, baseZ: pz, x: px, y: py, z: pz, nodeIndex: 0, hue: 180, size: 2, alpha: 1, waveOffset: Math.random() * 100, waveSpeed: 0.5 + Math.random() * 0.5 });
      }
    }
  }
  return particles;
}

// Nebula
export function generateNebula(count: number, radius: number = 1.0, core: number = 0.2): Particle[] {
  const particles: Particle[] = [];
  const coreCount = Math.floor(count * 0.3);
  const outerCount = count - coreCount;
  for (let i = 0; i < coreCount; i++) {
    const theta = Math.random() * Math.PI * 2;
    const phi = Math.random() * Math.PI;
    const r = Math.cbrt(Math.random()) * core;
    const x = r * Math.sin(phi) * Math.cos(theta);
    const y = r * Math.sin(phi) * Math.sin(theta);
    const z = r * Math.cos(phi);
    particles.push({ baseX: x, baseY: y, baseZ: z, x: x, y: y, z: z, nodeIndex: 0, hue: 180, size: 2, alpha: 1, waveOffset: Math.random() * 100, waveSpeed: 0.5 + Math.random() * 0.5 });
  }
  for (let i = 0; i < outerCount; i++) {
    const theta = Math.random() * Math.PI * 2;
    const phi = Math.random() * Math.PI;
    const r = core + Math.random() * (radius - core);
    const x = r * Math.sin(phi) * Math.cos(theta);
    const y = r * Math.sin(phi) * Math.sin(theta);
    const z = r * Math.cos(phi);
    particles.push({ baseX: x, baseY: y, baseZ: z, x: x, y: y, z: z, nodeIndex: 0, hue: 180, size: 2, alpha: 1, waveOffset: Math.random() * 100, waveSpeed: 0.5 + Math.random() * 0.5 });
  }
  return particles;
}

export const NODE_COUNT = 8;

/** Base hue for a node — spread across the accent spectrum. */
export function nodeHue(index: number): number {
  return 175 + index * 24;
}

/**
 * Assign each particle to a node as a contiguous block of indices
 * (`floor(i * NODE_COUNT / count)`). A contiguous block is a spatially connected
 * segment along the generation curve, so highlighting a node lights a coherent
 * cluster and the depth/moment widgets can read it as one group.
 */
function assignNodes(particles: Particle[]): Particle[] {
  const n = particles.length;
  return particles.map((p, i) => {
    const nodeIndex = n <= NODE_COUNT ? i % NODE_COUNT : Math.floor((i * NODE_COUNT) / n);
    return { ...p, nodeIndex, hue: nodeHue(nodeIndex) };
  });
}

/**
 * Some generators (broken-bundle, fractal-shell, fractal-tetra) build
 * `segments * floor(count/segments)` points, which is short of `count`.
 * A length mismatch makes the morph loop read `to[i]` past the end.
 * Pad/trim every topology to exactly `particleCount` so all morphs are safe.
 */
function ensureExactCount(particles: Particle[], count: number): Particle[] {
  const out = particles.slice(0, count);
  let i = particles.length;
  while (out.length < count) {
    const y = ((i * 2.399963229728653) % 2) - 1;
    const r = Math.sqrt(Math.max(0, 1 - y * y));
    const theta = i * 2.399963229728653;
    const x = Math.cos(theta) * r;
    const z = Math.sin(theta) * r;
    out.push({ baseX: x, baseY: y, baseZ: z, x, y, z, nodeIndex: 0, hue: 180, size: 2, alpha: 1, waveOffset: Math.random() * 100, waveSpeed: 0.5 + Math.random() * 0.5 });
    i++;
  }
  return out;
}

export function generateTopology(topology: TopologyId, particleCount: number): Particle[] {
  const config = TOPOLOGY_CONFIGS[topology];
  let particles: Particle[];
  switch (topology) {
    case 'sphere': particles = generateFibonacciSphere(particleCount); break;
    case 'torus': particles = generateTorus(particleCount, config.radius, 0.4, config.segments || 32); break;
    case 'disc': particles = generateDisc(particleCount, config.radius); break;
    case 'helix': particles = generateHelix(particleCount, config.radius, config.depth); break;
    case 'bundle': particles = generateBundle(particleCount, config.radius); break;
    case 'bundle-broken': particles = generateBrokenBundle(particleCount, config.radius, config.segments || 8, config.segmentSpacing || 0.5); break;
    case 'fractal-tree': particles = generateFractalTree(particleCount, config.depth || 5, config.radius); break;
    case 'fractal-shell': particles = generateFractalShell(particleCount, config.layers || 4, config.radius); break;
    case 'fractal-snowflake': particles = generateFractalSnowflake(particleCount, config.arms || 6, config.radius); break;
    case 'fractal-tetra': particles = generateFractalTetra(particleCount, config.radius); break;
    case 'shard-field': particles = generateShardField(particleCount, config.clusters || 5); break;
    case 'vortex': particles = generateVortex(particleCount, config.radius, config.depth); break;
    case 'lattice-cube': particles = generateLattice(particleCount, config.radius, config.grid || 5); break;
    case 'nebula': particles = generateNebula(particleCount, config.radius, config.core || 0.2); break;
    default: particles = generateFibonacciSphere(particleCount);
  }
  return assignNodes(ensureExactCount(particles, particleCount));
}

// Rotation matrices
export function rotateX(x: number, y: number, z: number, angle: number) {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return { x: x, y: y * cos - z * sin, z: y * sin + z * cos };
}

export function rotateY(x: number, y: number, z: number, angle: number) {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return { x: x * cos + z * sin, y: y, z: -x * sin + z * cos };
}

export function rotateZ(x: number, y: number, z: number, angle: number) {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return { x: x * cos - y * sin, y: x * sin + y * cos, z: z };
}

// Morphing - linear interpolation between two particle sets.
// (Kept for callers that animate a topology transition; pure function.)
export function morph(p1: Particle, p2: Particle, t: number): Particle {
  return {
    ...p1,
    x: p1.x + (p2.x - p1.x) * t,
    y: p1.y + (p2.y - p1.y) * t,
    z: p1.z + (p2.z - p1.z) * t,
  };
}

// Link generation - only between nearby particles
export function generateLinks(particles: Particle[], cutoff: number = 0.42, maxLinks: number = 5): Link[] {
  const links: Link[] = [];
  const count = particles.length;

  for (let i = 0; i < count; i++) {
    const p1 = particles[i];
    const neighbors: { index: number; dist: number }[] = [];

    for (let j = i + 1; j < count; j++) {
      const p2 = particles[j];
      const dx = p1.baseX - p2.baseX;
      const dy = p1.baseY - p2.baseY;
      const dz = p1.baseZ - p2.baseZ;
      const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);

      if (dist < cutoff) {
        neighbors.push({ index: j, dist });
      }
    }

    // Sort by distance and limit
    neighbors.sort((a, b) => a.dist - b.dist);
    const linkCount = Math.min(maxLinks, Math.floor(5 * (0.55 + Math.random() * 0.2)));

    for (let k = 0; k < linkCount && k < neighbors.length; k++) {
      const neighbor = neighbors[k];
      links.push({
        a: i,
        b: neighbor.index,
        baseDist: neighbor.dist,
        phase: Math.random() * Math.PI,
        flicker: 0.8 + Math.random() * 0.4,
      });
    }
  }

  return links;
}
