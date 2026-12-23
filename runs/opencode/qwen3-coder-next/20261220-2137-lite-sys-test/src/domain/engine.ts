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
  torus: { cameraTiltX: 0.5, cameraTiltY: 0, radius: 0.62, segments: 32 },
  disc: { cameraTiltX: 1.4, cameraTiltY: 0, radius: 0.9, segments: 100 },
  helix: { cameraTiltX: 0, cameraTiltY: 0, radius: 0.5, segments: 64, depth: 1.75 },
  bundle: { cameraTiltX: 0, cameraTiltY: 0, radius: 0.6 },
  'bundle-broken': { cameraTiltX: 0, cameraTiltY: 0, radius: 0.6, segments: 4, segmentSpacing: 0.34 },
  'fractal-tree': { cameraTiltX: 0.3, cameraTiltY: 0.1, depth: 5, radius: 0.8 },
  'fractal-shell': { cameraTiltX: 0, cameraTiltY: 0, layers: 4, radius: 0.9 },
  'fractal-snowflake': { cameraTiltX: 0.1, cameraTiltY: 0, radius: 0.85, arms: 6 },
  'fractal-tetra': { cameraTiltX: 0.6, cameraTiltY: 0.6, radius: 1.0, depth: 2 },
  'shard-field': { cameraTiltX: 0.2, cameraTiltY: 0.3, clusters: 8, radius: 0.8 },
  vortex: { cameraTiltX: 0, cameraTiltY: 0, radius: 0.88, depth: 1.44 },
  'lattice-cube': { cameraTiltX: 0.6, cameraTiltY: 0.6, radius: 0.85, grid: 5 },
  nebula: { cameraTiltX: 0, cameraTiltY: 0, radius: 0.95, core: 2.0 },
};

const TAU = Math.PI * 2;
const GOLDEN = Math.PI * (3 - Math.sqrt(5));

/**
 * Deterministic PRNG (mulberry32). Shapes are reproducible: switching topology
 * back/forth or changing particle count regenerates the same figure instead of
 * a random new cloud every time.
 */
function rngFor(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function mk(x: number, y: number, z: number): Particle {
  return {
    baseX: x, baseY: y, baseZ: z,
    x, y, z,
    nodeIndex: 0, hue: 180, size: 2, alpha: 1,
    waveOffset: Math.random() * 100,
    waveSpeed: 0.5 + Math.random() * 0.5,
  };
}

interface Vec3 { x: number; y: number; z: number; }
interface Seg { a: Vec3; b: Vec3; w: number; }

function norm3(x: number, y: number, z: number): Vec3 {
  const l = Math.hypot(x, y, z) || 1;
  return { x: x / l, y: y / l, z: z / l };
}
function cross3(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

/** Sample a point along a weighted segment chain (u in 0..1) with small jitter. */
function segPoint(segs: Seg[], u: number, jitter: number, rnd: () => number): Vec3 {
  const total = segs.reduce((s, x) => s + x.w, 0) || 1;
  let d = Math.max(0, Math.min(1, u)) * total;
  for (const s of segs) {
    if (d <= s.w) {
      const k = s.w > 0 ? d / s.w : 0;
      return {
        x: s.a.x + (s.b.x - s.a.x) * k + (rnd() - 0.5) * jitter,
        y: s.a.y + (s.b.y - s.a.y) * k + (rnd() - 0.5) * jitter,
        z: s.a.z + (s.b.z - s.a.z) * k + (rnd() - 0.5) * jitter * 0.5,
      };
    }
    d -= s.w;
  }
  const last = segs[segs.length - 1];
  return last ? { ...last.b } : { x: 0, y: 0, z: 0 };
}

// Fibonacci sphere
export function generateFibonacciSphere(count: number): Particle[] {
  const particles: Particle[] = [];
  for (let i = 0; i < count; i++) {
    const y = 1 - (i / Math.max(1, count - 1)) * 2;
    const radius = Math.sqrt(Math.max(0, 1 - y * y));
    const theta = GOLDEN * i;
    const x = Math.cos(theta) * radius;
    const z = Math.sin(theta) * radius;
    particles.push(mk(x, y, z));
  }
  return particles;
}

// Torus in the XZ plane (ring lies flat around the vertical Y axis) so that
// spinning around Y reads as a donut, never as a collapsing band.
export function generateTorus(count: number, radius: number = 0.62, tube: number = 0.3): Particle[] {
  const particles: Particle[] = [];
  for (let i = 0; i < count; i++) {
    const u = (i / count) * TAU;
    const v = (i * GOLDEN) % TAU;
    const rr = radius + tube * Math.cos(v);
    const x = rr * Math.cos(u);
    const y = tube * Math.sin(v) * 0.95;
    const z = rr * Math.sin(u);
    particles.push(mk(x, y, z));
  }
  return particles;
}

// Disc (flat spiral in the XZ plane)
export function generateDisc(count: number, radius: number = 1.0): Particle[] {
  const particles: Particle[] = [];
  for (let i = 0; i < count; i++) {
    const angle = (i / count) * TAU * 3;
    const r = Math.sqrt(i / count) * radius;
    const x = Math.cos(angle) * r;
    const z = Math.sin(angle) * r;
    particles.push(mk(x, 0, z));
  }
  return particles;
}

// Double helix
export function generateHelix(count: number, radius: number = 0.8, depth: number = 2.0): Particle[] {
  const particles: Particle[] = [];
  const strand1Count = Math.floor(count / 2);
  const strand2Count = count - strand1Count;
  for (let i = 0; i < strand1Count; i++) {
    const t = (i / Math.max(1, strand1Count - 1)) * Math.PI * 4;
    particles.push(mk(
      Math.cos(t) * radius,
      (i / Math.max(1, strand1Count - 1) - 0.5) * depth,
      Math.sin(t) * radius
    ));
  }
  for (let i = 0; i < strand2Count; i++) {
    const t = (i / Math.max(1, strand2Count - 1)) * Math.PI * 4 + Math.PI;
    particles.push(mk(
      Math.cos(t) * radius,
      (i / Math.max(1, strand2Count - 1) - 0.5) * depth,
      Math.sin(t) * radius
    ));
  }
  return particles;
}

// Bundle: dense swarm elongated along the vertical Y axis.
export function generateBundle(count: number, radius: number = 0.6): Particle[] {
  const particles: Particle[] = [];
  const rnd = rngFor(0xb001);
  const k = radius / 0.6;
  for (let i = 0; i < count; i++) {
    const t = count > 1 ? i / (count - 1) : 0.5;
    const rad = 0.16 * Math.sqrt(rnd()) * k;
    const a = rnd() * TAU;
    particles.push(mk(
      Math.cos(a) * rad + (rnd() - 0.5) * 0.05,
      (t - 0.5) * 1.8 + (rnd() - 0.5) * 0.05,
      Math.sin(a) * rad + (rnd() - 0.5) * 0.05
    ));
  }
  return particles;
}

// Broken bundle: same axial swarm split into zig-zag shifted segments with
// pinched ends at the seams.
export function generateBrokenBundle(
  count: number,
  radius: number = 0.6,
  segments: number = 4,
  segmentSpacing: number = 0.34
): Particle[] {
  const particles: Particle[] = [];
  const rnd = rngFor(0xb0b8);
  const k = radius / 0.6;
  for (let i = 0; i < count; i++) {
    const t = count > 1 ? i / (count - 1) : 0.5;
    const seg = Math.min(segments - 1, Math.floor(t * segments));
    const local = t * segments - seg;
    const side = seg % 2 === 0 ? -1 : 1;
    const off = side * (0.2 + Math.floor(seg / 2) * segmentSpacing * 0.35);
    const edge = Math.min(local, 1 - local);
    const squeeze = 0.55 + 0.45 * Math.min(1, edge * 9);
    const rad = 0.16 * Math.sqrt(rnd()) * squeeze * k;
    const a = rnd() * TAU;
    const p = mk(
      off + Math.cos(a) * rad + (rnd() - 0.5) * 0.04,
      (t - 0.5) * 1.8 + (rnd() - 0.5) * 0.04,
      Math.sin(a) * rad + (rnd() - 0.5) * 0.04
    );
    // Sparks: separately highlighted points right at the seams between segments.
    if (local < 0.035 || local > 0.965) p.spark = true;
    particles.push(p);
  }
  return particles;
}

// Fractal tree: true recursive branching (depth 5), branches shorten toward
// the tips.
export function generateFractalTree(count: number, depth: number = 5, radius: number = 0.8): Particle[] {
  const segs: Seg[] = [];
  const rnd = rngFor(0x7a11);
  const grow = (o: Vec3, dir: Vec3, len: number, level: number) => {
    if (level > depth || len < 0.025) return;
    const end: Vec3 = { x: o.x + dir.x * len, y: o.y + dir.y * len, z: o.z + dir.z * len };
    segs.push({ a: o, b: end, w: len * (level === 0 ? 3 : level === 1 ? 1.8 : 1) });
    if (level === depth) return;
    const up: Vec3 = Math.abs(dir.y) < 0.9 ? { x: 0, y: 1, z: 0 } : { x: 1, y: 0, z: 0 };
    const cr = cross3(dir, up);
    const p1 = norm3(cr.x, cr.y, cr.z);
    const p2 = cross3(dir, p1);
    // Balanced binary branching: two children bend to opposite sides of the
    // parent, twisting a little with each level so the crown reads the same
    // from any camera azimuth.
    for (let c = 0; c < 2; c++) {
      const spread = 0.46 + (rnd() - 0.5) * 0.14;
      const az = Math.PI / 4 + c * Math.PI + level * 0.7 + (rnd() - 0.5) * 0.25;
      const sx = p1.x * Math.cos(az) + p2.x * Math.sin(az);
      const sy = p1.y * Math.cos(az) + p2.y * Math.sin(az);
      const sz = p1.z * Math.cos(az) + p2.z * Math.sin(az);
      const nd = norm3(
        dir.x * Math.cos(spread) + sx * Math.sin(spread),
        dir.y * Math.cos(spread) + sy * Math.sin(spread),
        dir.z * Math.cos(spread) + sz * Math.sin(spread)
      );
      grow(end, nd, len * (0.62 + (rnd() - 0.5) * 0.08), level + 1);
    }
  };
  // Screen Y grows downward, so the root sits at +0.85 and the tree grows toward -Y
  // (root at the bottom of the scene, crown on top).
  grow({ x: 0, y: 0.85, z: 0 }, { x: 0, y: -1, z: 0 }, radius * 0.62, 0);

  const particles: Particle[] = [];
  const rndP = rngFor(0x7a12);
  for (let i = 0; i < count; i++) {
    const u = count > 1 ? i / (count - 1) : 0;
    const pt = segPoint(segs, u, 0.012, rndP);
    particles.push(mk(pt.x, pt.y, pt.z));
  }
  return particles;
}

// Fractal shell: nested spheres, each roughly half the previous one (~0.52x).
// Layers are filled evenly (Fibonacci points) and weighted so the outer shell
// holds most particles: the silhouette reads as concentric spheres instead of
// a dense blob in the middle. Each layer is a contiguous index block, so a
// node cluster stays on one shell segment.
export function generateFractalShell(count: number, layers: number = 4, radius: number = 0.9): Particle[] {
  const particles: Particle[] = [];
  const weights: number[] = [];
  for (let l = 0; l < layers; l++) weights.push(Math.pow(0.42, l));
  const totalW = weights.reduce((s, w) => s + w, 0) || 1;
  let acc = 0;
  let emitted = 0;
  for (let l = 0; l < layers; l++) {
    const next = acc + weights[l] / totalW;
    const edge = l === layers - 1 ? count : Math.round(next * count);
    const n = Math.max(0, edge - emitted);
    emitted += n;
    acc = next;
    const r = radius * Math.pow(0.52, l);
    for (let k = 0; k < n; k++) {
      const y = n > 1 ? 1 - (k / (n - 1)) * 2 : 0;
      const rr = Math.sqrt(Math.max(0, 1 - y * y));
      const th = GOLDEN * k + l * 1.7;
      particles.push(mk(Math.cos(th) * rr * r, y * r, Math.sin(th) * rr * r));
    }
  }
  return particles;
}

// Fractal snowflake: six-ray star. Each ray carries side twigs at ±60° that
// themselves fork once more (recursive), so the star reads as a Koch-style
// snowflake rather than a set of curls.
export function generateFractalSnowflake(count: number, arms: number = 6, radius: number = 0.85): Particle[] {
  const L = radius * 0.95;
  const segsByArm: Seg[][] = [];
  for (let a = 0; a < arms; a++) {
    const ang = (a / arms) * TAU + Math.PI / 2; // one ray straight up
    const dx = Math.cos(ang);
    const dy = Math.sin(ang);
    const segs: Seg[] = [];
    segs.push({
      a: { x: 0, y: 0, z: 0 },
      b: { x: dx * L, y: dy * L, z: 0 },
      w: L * 3.2,
    });
    const growTwig = (ox: number, oy: number, angle: number, len: number, level: number) => {
      if (level > 1 || len < 0.025) return;
      const ex = ox + Math.cos(angle) * len;
      const ey = oy + Math.sin(angle) * len;
      segs.push({
        a: { x: ox, y: oy, z: 0 },
        b: { x: ex, y: ey, z: 0 },
        w: len * (level === 0 ? 1.5 : 1),
      });
      if (level < 1) {
        const mx = ox + Math.cos(angle) * len * 0.55;
        const my = oy + Math.sin(angle) * len * 0.55;
        growTwig(mx, my, angle + Math.PI / 3, len * 0.45, level + 1);
        growTwig(mx, my, angle - Math.PI / 3, len * 0.45, level + 1);
      }
    };
    for (const f of [0.32, 0.56, 0.78]) {
      const ox = dx * L * f;
      const oy = dy * L * f;
      const len = L * (1 - f) * 0.62;
      growTwig(ox, oy, ang + Math.PI / 3, len, 0);
      growTwig(ox, oy, ang - Math.PI / 3, len, 0);
    }
    segsByArm.push(segs);
  }
  const particles: Particle[] = [];
  const rndP = rngFor(0x5679);
  for (let i = 0; i < count; i++) {
    const a = Math.min(arms - 1, Math.floor((i * arms) / count));
    const start = Math.ceil((a * count) / arms);
    const end = Math.ceil(((a + 1) * count) / arms);
    const u = end > start ? (i - start + 0.5) / (end - start) : 0.5;
    const pt = segPoint(segsByArm[a], u, 0.012, rndP);
    particles.push(mk(pt.x, pt.y, pt.z + (rndP() - 0.5) * 0.04));
  }
  return particles;
}

// Sierpinski tetrahedron: recursive corner subdivision of a tetrahedron.
// Particles sit on the edges and vertices of the sub-tetrahedra so the
// triangular voids read clearly and proximity links trace the sub-edges.
export function generateFractalTetra(count: number, radius: number = 1.0, depth: number = 2): Particle[] {
  // 0.58 keeps the level-2 sub-edge (~0.41) inside the default link cutoff.
  const s = radius * 0.58;
  const base: Vec3[] = [
    { x: s, y: s, z: s },
    { x: s, y: -s, z: -s },
    { x: -s, y: s, z: -s },
    { x: -s, y: -s, z: s },
  ];
  let tets: Vec3[][] = [base];
  for (let lv = 0; lv < depth; lv++) {
    const next: Vec3[][] = [];
    for (const tet of tets) {
      for (let c = 0; c < 4; c++) {
        const v = tet[c];
        next.push(tet.map((w) => ({ x: (v.x + w.x) / 2, y: (v.y + w.y) / 2, z: (v.z + w.z) / 2 })));
      }
    }
    tets = next;
  }
  const edges: [number, number][] = [[0, 1], [0, 2], [0, 3], [1, 2], [1, 3], [2, 3]];
  const particles: Particle[] = [];
  for (let i = 0; i < count; i++) {
    const tet = tets[Math.min(tets.length - 1, Math.floor((i * tets.length) / count))];
    const rnd = rngFor(0x7e7a + i * 7919);
    if (rnd() < 0.45) {
      // vertex point with a tiny jitter
      const v = tet[Math.floor(rnd() * 4)];
      particles.push(mk(
        v.x + (rnd() - 0.5) * 0.03,
        v.y + (rnd() - 0.5) * 0.03,
        v.z + (rnd() - 0.5) * 0.03
      ));
    } else {
      const e = edges[Math.floor(rnd() * edges.length)];
      const k = rnd();
      const a = tet[e[0]];
      const b = tet[e[1]];
      particles.push(mk(
        a.x + (b.x - a.x) * k,
        a.y + (b.y - a.y) * k,
        a.z + (b.z - a.z) * k
      ));
    }
  }
  return particles;
}

// Shard field: dense clusters around evenly spread centres. One shard per node
// cluster (8 by default) keeps clusters spatially separated on the sphere.
export function generateShardField(count: number, clusters: number = 8): Particle[] {
  const rndC = rngFor(0xabcd);
  const centers: Vec3[] = [];
  for (let c = 0; c < clusters; c++) {
    const y = clusters > 1 ? 1 - (c / (clusters - 1)) * 2 : 0;
    const r = Math.sqrt(Math.max(0, 1 - y * y));
    const th = GOLDEN * c * 3.7 + rndC() * 0.15;
    const d = 0.62;
    centers.push({ x: Math.cos(th) * r * d, y: y * d * 0.82, z: Math.sin(th) * r * d });
  }
  const particles: Particle[] = [];
  for (let i = 0; i < count; i++) {
    const c = Math.min(clusters - 1, Math.floor((i * clusters) / count));
    const ctr = centers[c];
    const rnd = rngFor(0x1000 + i * 7919);
    particles.push(mk(
      ctr.x + (rnd() - 0.5) * 0.24,
      ctr.y + (rnd() - 0.5) * 0.24,
      ctr.z + (rnd() - 0.5) * 0.24
    ));
  }
  return particles;
}

// Vortex: a multi-turn funnel narrowing from a wide top to a tight throat at
// the bottom.
export function generateVortex(count: number, radius: number = 0.88, depth: number = 1.44): Particle[] {
  const particles: Particle[] = [];
  const turns = 8.5 * Math.PI;
  for (let i = 0; i < count; i++) {
    const t = count > 1 ? i / (count - 1) : 0;
    const ang = t * turns;
    const r = radius * (1 - 0.86 * t) + 0.02;
    particles.push(mk(
      Math.cos(ang) * r,
      (t - 0.5) * depth,
      Math.sin(ang) * r
    ));
  }
  return particles;
}

// Cube lattice: exact axis-aligned cubic grid. A g×g×g grid (g = ceil cbrt(n))
// is populated with `count` nodes picked by a deterministic shuffle, so the
// cube silhouette stays complete and links run strictly along the axes. The
// cube half-size is capped so the neighbour step stays below the link cutoff.
export function generateLattice(count: number, radius: number = 0.85): Particle[] {
  const g = Math.max(2, Math.ceil(Math.cbrt(Math.max(8, count))));
  const total = g * g * g;
  const half = Math.min(radius, 0.2 * (g - 1));
  const step = (half * 2) / (g - 1);
  const idxs = Array.from({ length: total }, (_, k) => k);
  const rnd = rngFor(0x1a77);
  for (let k = total - 1; k > 0; k--) {
    const j = Math.floor(rnd() * (k + 1));
    const tmp = idxs[k];
    idxs[k] = idxs[j];
    idxs[j] = tmp;
  }
  const particles: Particle[] = [];
  for (let k = 0; k < count; k++) {
    const idx = idxs[k % total];
    const ix = idx % g;
    const iy = Math.floor(idx / g) % g;
    const iz = Math.floor(idx / (g * g));
    particles.push(mk(
      -half + ix * step,
      -half + iy * step,
      -half + iz * step
    ));
  }
  return particles;
}

// Nebula: dense core plus a loose ragged halo. The core is a compact ball; the
// halo thins outward (r grows with a power > 1), so density falls off from the
// centre and the edge looks torn instead of a hollow shell.
export function generateNebula(count: number, radius: number = 0.95, core: number = 2.0): Particle[] {
  const particles: Particle[] = [];
  const coreCount = Math.floor(count * 0.32);
  const outerCount = count - coreCount;
  const rnd = rngFor(0x9eb0);
  const coreR = radius * 0.3;
  const pushDir = (r: number) => {
    const theta = rnd() * TAU;
    const phi = Math.acos(2 * rnd() - 1);
    particles.push(mk(
      r * Math.sin(phi) * Math.cos(theta),
      r * Math.sin(phi) * Math.sin(theta),
      r * Math.cos(phi)
    ));
  };
  for (let i = 0; i < coreCount; i++) {
    pushDir(coreR * Math.cbrt(rnd()));
  }
  for (let i = 0; i < outerCount; i++) {
    const r = coreR * 0.6 + (radius - coreR * 0.6) * Math.pow(rnd(), core);
    pushDir(r);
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
 * Safety net: pad/trim every topology to exactly `particleCount` so the morph
 * loop never reads past the end of a target array. All generators above emit
 * exact counts; padding only catches future generators.
 */
function ensureExactCount(particles: Particle[], count: number): Particle[] {
  const out = particles.slice(0, count);
  let i = particles.length;
  while (out.length < count) {
    const y = ((i * 2.399963229728653) % 2) - 1;
    const r = Math.sqrt(Math.max(0, 1 - y * y));
    const theta = i * 2.399963229728653;
    out.push(mk(Math.cos(theta) * r, y, Math.sin(theta) * r));
    i++;
  }
  return out;
}

export function generateTopology(topology: TopologyId, particleCount: number): Particle[] {
  const cfg = TOPOLOGY_CONFIGS[topology] || TOPOLOGY_CONFIGS.sphere;
  let particles: Particle[];
  switch (topology) {
    case 'sphere': particles = generateFibonacciSphere(particleCount); break;
    case 'torus': particles = generateTorus(particleCount, cfg.radius ?? 0.62, 0.3); break;
    case 'disc': particles = generateDisc(particleCount, cfg.radius ?? 0.9); break;
    case 'helix': particles = generateHelix(particleCount, cfg.radius ?? 0.5, cfg.depth ?? 1.75); break;
    case 'bundle': particles = generateBundle(particleCount, cfg.radius ?? 0.6); break;
    case 'bundle-broken': particles = generateBrokenBundle(particleCount, cfg.radius ?? 0.6, cfg.segments ?? 4, cfg.segmentSpacing ?? 0.34); break;
    case 'fractal-tree': particles = generateFractalTree(particleCount, cfg.depth ?? 5, cfg.radius ?? 0.8); break;
    case 'fractal-shell': particles = generateFractalShell(particleCount, cfg.layers ?? 4, cfg.radius ?? 0.9); break;
    case 'fractal-snowflake': particles = generateFractalSnowflake(particleCount, cfg.arms ?? 6, cfg.radius ?? 0.85); break;
    case 'fractal-tetra': particles = generateFractalTetra(particleCount, cfg.radius ?? 1.0, cfg.depth ?? 2); break;
    case 'shard-field': particles = generateShardField(particleCount, cfg.clusters ?? 8); break;
    case 'vortex': particles = generateVortex(particleCount, cfg.radius ?? 0.88, cfg.depth ?? 1.44); break;
    case 'lattice-cube': particles = generateLattice(particleCount, cfg.radius ?? 0.85); break;
    case 'nebula': particles = generateNebula(particleCount, cfg.radius ?? 0.95, cfg.core ?? 2.0); break;
    default: particles = generateFibonacciSphere(particleCount);
  }
  // Every generator already shapes its figure inside a ~unit cube (native
  // scales tuned per topology). No global rescale here: rescaling by maxAbs
  // stretched compact figures (tetra, tree) and broke the fixed link cutoff.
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

// Link generation - only between nearby particles. Each link gets a stable
// uniform seed so density thinning (`seed < density`) removes lines evenly
// across the whole figure instead of chopping a tail.
export function generateLinks(particles: Particle[], cutoff: number = 0.42, maxLinks: number = 5): Link[] {
  const links: Link[] = [];
  const count = particles.length;
  // Deterministic phases/seeds: the same figure always yields the same net.
  const rnd = rngFor(0x11a5 + count * 31);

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

    neighbors.sort((a, b) => a.dist - b.dist);
    const linkCount = Math.min(maxLinks, neighbors.length);
    for (let k = 0; k < linkCount; k++) {
      const neighbor = neighbors[k];
      links.push({
        a: i,
        b: neighbor.index,
        baseDist: neighbor.dist,
        phase: rnd() * Math.PI,
        flicker: 0.8 + rnd() * 0.4,
        seed: rnd(),
      });
    }
  }

  return links;
}
