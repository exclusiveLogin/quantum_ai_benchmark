import { GOLDEN, fibSphere, rnd } from './math';
import type { Topology, TopologyId } from './types';

/** Connect each index to a few following neighbours — the cheapest readable net. */
function indexLinks(n: number, reach: number): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (let i = 0; i < n; i++) for (let d = 1; d <= reach; d++) out.push([i, (i + d) % n]);
  return out;
}

/**
 * Real proximity links: uniform-grid hash, each particle connects to its nearest neighbours
 * inside `cutoff`. Honest "только близкие" rule — index order means nothing on a sphere.
 */
function proximityLinks(positions: Float32Array, count: number, cutoff: number, maxPerNode: number): Array<[number, number]> {
  const cell = cutoff;
  const grid = new Map<string, number[]>();
  const key = (x: number, y: number, z: number): string =>
    `${Math.floor(x / cell)},${Math.floor(y / cell)},${Math.floor(z / cell)}`;
  for (let i = 0; i < count; i++) {
    const k = key(positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]);
    const bucket = grid.get(k);
    if (bucket) bucket.push(i);
    else grid.set(k, [i]);
  }
  const degree = new Uint8Array(count);
  const seen = new Set<string>();
  const out: Array<[number, number]> = [];
  for (let i = 0; i < count; i++) {
    const x = positions[i * 3], y = positions[i * 3 + 1], z = positions[i * 3 + 2];
    const cx = Math.floor(x / cell), cy = Math.floor(y / cell), cz = Math.floor(z / cell);
    const candidates: Array<[number, number]> = [];
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (let dz = -1; dz <= 1; dz++) {
          const bucket = grid.get(`${cx + dx},${cy + dy},${cz + dz}`);
          if (!bucket) continue;
          for (const j of bucket) {
            if (j <= i) continue;
            const d = Math.hypot(x - positions[j * 3], y - positions[j * 3 + 1], z - positions[j * 3 + 2]);
            if (d <= cutoff) candidates.push([d, j]);
          }
        }
      }
    }
    candidates.sort((a, b) => a[0] - b[0]);
    for (const [, j] of candidates) {
      if (degree[i] >= maxPerNode || degree[j] >= maxPerNode) break;
      const k = `${i}:${j}`;
      if (seen.has(k)) continue;
      seen.add(k);
      degree[i]++; degree[j]++;
      out.push([i, j]);
    }
  }
  return out;
}

/** Topologies with a meaningful structure keep their own links; the rest use proximity. */
const STRUCTURAL = new Set<TopologyId>(['lattice-cube', 'fractal-tree', 'fractal-snowflake', 'fractal-tetra']);

function push(pts: number[], x: number, y: number, z: number): void {
  pts.push(x, y, z);
}

function sphere(n: number): [number[], Array<[number, number]>] {
  const pts: number[] = [];
  for (let i = 0; i < n; i++) { const [x, y, z] = fibSphere(i, n); push(pts, x, y, z * 1.0); }
  return [pts, indexLinks(n, 4)];
}

function torus(n: number): [number[], Array<[number, number]>] {
  const pts: number[] = [];
  for (let i = 0; i < n; i++) {
    const u = (i / n) * Math.PI * 2;
    const v = (i * GOLDEN) % (Math.PI * 2);
    const R = 1, r = 0.34;
    push(pts, (R + r * Math.cos(v)) * Math.cos(u), r * Math.sin(v), (R + r * Math.cos(v)) * Math.sin(u));
  }
  return [pts, indexLinks(n, 4)];
}

function disc(n: number): [number[], Array<[number, number]>] {
  const pts: number[] = [];
  for (let i = 0; i < n; i++) {
    const r = Math.sqrt((i + 0.5) / n);
    const th = i * GOLDEN;
    push(pts, r * Math.cos(th), 0, r * Math.sin(th));
  }
  return [pts, indexLinks(n, 3)];
}

function helix(n: number): [number[], Array<[number, number]>] {
  const pts: number[] = [];
  const per = n / 2;
  for (let i = 0; i < n; i++) {
    const strand = i % 2, k = Math.floor(i / 2);
    const t = (k / per) * Math.PI * 4 + strand * Math.PI;
    push(pts, 0.55 * Math.cos(t), (k / per - 0.5) * 2, 0.55 * Math.sin(t));
  }
  const links: Array<[number, number]> = [];
  for (let i = 0; i + 2 < n; i++) { links.push([i, i + 2]); links.push([i, i + 1]); }
  return [pts, links];
}

function bundle(n: number, broken: boolean): [number[], Array<[number, number]>] {
  const pts: number[] = [];
  const segs = broken ? 5 : 1;
  const per = Math.floor(n / segs);
  const links: Array<[number, number]> = [];
  for (let s = 0; s < segs; s++) {
    const ox = broken ? (s % 2 === 0 ? 0.34 : -0.34) : 0;
    const oz = broken ? ((s % 3) - 1) * 0.22 : 0;
    for (let k = 0; k < per; k++) {
      const i = s * per + k;
      const t = k / per;
      const th = i * GOLDEN;
      const r = 0.2 * (0.55 + 0.45 * rnd(i + 3));
      const span = broken ? 1.9 / segs : 2.0;
      const y = -0.95 + (broken ? s * (2 / segs) : 0) + t * span;
      push(pts, ox + r * Math.cos(th), y, oz + r * Math.sin(th));
      if (k > 0) links.push([i - 1, i]);
      if (k > 1) links.push([i - 2, i]);
      if (!broken && k > 7) links.push([i - 8, i]);
    }
  }
  return [pts, links];
}

function tree(n: number): [number[], Array<[number, number]>] {
  interface Seg { a: [number, number, number]; b: [number, number, number]; parent: number }
  const segs: Seg[] = [];
  const add = (a: [number, number, number], b: [number, number, number]): [number, number, number] => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const scale = (v: [number, number, number], k: number): [number, number, number] => [v[0] * k, v[1] * k, v[2] * k];

  // ветвимся по азимуту и зениту: направление НЕ коллинеарно оси роста, иначе дерево
  // вырождается в одну линию (поворот вектора вокруг его же оси ничего не меняет)
  const dirOf = (az: number, zen: number): [number, number, number] => [
    Math.sin(zen) * Math.sin(az), Math.cos(zen), Math.sin(zen) * Math.cos(az),
  ];
  const grow = (start: [number, number, number], az: number, zen: number, len: number, depth: number, parent: number): void => {
    const end = add(start, scale(dirOf(az, zen), len));
    const idx = segs.length;
    segs.push({ a: start, b: end, parent });
    if (depth === 0) return;
    for (const b of [-1, 0, 1]) {
      grow(end, az + b * 0.95 + 0.25, Math.max(0.18, zen - 0.22 + Math.abs(b) * 0.18), len * 0.68, depth - 1, idx);
    }
  };
  grow([0, -1, 0], 0, 0.02, 0.5, 4, -1);

  // распределяем 150 частиц по сегментам пропорционально длине: длинные ветви — больше точек
  const lengths = segs.map((s) => Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1], s.b[2] - s.a[2]));
  const total = lengths.reduce((a, b) => a + b, 0);
  const pts: number[] = [];
  const links: Array<[number, number]> = [];
  const firstOf: number[] = [];
  segs.forEach((s, i) => {
    const quota = Math.max(1, Math.round((lengths[i] / total) * n));
    const own = Math.min(quota, Math.max(0, n - pts.length / 3));
    firstOf[i] = pts.length / 3;
    for (let k = 0; k < own; k++) {
      const t = own === 1 ? 1 : k / (own - 1);
      push(pts, s.a[0] + (s.b[0] - s.a[0]) * t, s.a[1] + (s.b[1] - s.a[1]) * t, s.a[2] + (s.b[2] - s.a[2]) * t);
    }
    for (let k = 1; k < own; k++) links.push([firstOf[i] + k - 1, firstOf[i] + k]);
    if (s.parent >= 0 && own > 0) links.push([firstOf[s.parent], firstOf[i]]);
  });
  while (pts.length / 3 < n) { const j = (pts.length / 3) % Math.max(1, pts.length / 3); push(pts, pts[j * 3], pts[j * 3 + 1], pts[j * 3 + 2]); }
  return [pts, links];
}

function shell(n: number): [number[], Array<[number, number]>] {
  const pts: number[] = [];
  const links: Array<[number, number]> = [];
  const layers = 4;
  const per = Math.floor(n / layers);
  for (let L = 0; L < layers; L++) {
    const R = Math.pow(0.52, L);
    const start = pts.length / 3;
    const count = L === layers - 1 ? n - start : per;
    for (let k = 0; k < count; k++) {
      const [x, y, z] = fibSphere(k, count);
      push(pts, x * R * 1.02, y * R * 1.02, z * R * 1.02);
    }
    for (let k = 1; k < count; k++) links.push([start + k - 1, start + k]);
  }
  return [pts, links];
}

function snowflake(n: number): [number[], Array<[number, number]>] {
  const segs: Array<{ x: number; y: number; ex: number; ey: number }> = [];
  const grow = (x: number, y: number, ang: number, len: number, depth: number): void => {
    if (depth === 0 || segs.length > 60) return;
    const ex = x + Math.cos(ang) * len, ey = y + Math.sin(ang) * len;
    segs.push({ x, y, ex, ey });
    grow(ex, ey, ang, len * 0.5, depth - 1);
    grow(ex, ey, ang + 0.9, len * 0.36, depth - 1);
    grow(ex, ey, ang - 0.9, len * 0.36, depth - 1);
  };
  for (let a = 0; a < 6; a++) grow(0, 0, (a / 6) * Math.PI * 2, 0.9, 4);
  const pts: number[] = [];
  const links: Array<[number, number]> = [];
  const per = Math.max(1, Math.floor(n / segs.length));
  let i = 0;
  for (const s of segs) {
    if (i >= n) break;
    const start = i;
    const own = Math.min(per, n - i);
    for (let k = 0; k < own; k++, i++) {
      const t = own === 1 ? 1 : k / (own - 1);
      push(pts, s.x + (s.ex - s.x) * t, s.y + (s.ey - s.y) * t, 0);
    }
    for (let k = 1; k < own; k++) links.push([start + k - 1, start + k]);
  }
  while (i < n) { const j = i % Math.max(1, pts.length / 3); push(pts, pts[j * 3], pts[j * 3 + 1], pts[j * 3 + 2]); i++; }
  return [pts, links];
}

function sierpinski(n: number): [number[], Array<[number, number]>] {
  const V: Array<[number, number, number]> = [[0, 1, 0], [-0.94, -0.33, 0.33], [0.94, -0.33, 0.33], [0, -0.33, -0.94]];
  const pts: number[] = [];
  const links: Array<[number, number]> = [];
  const mid = (a: number[], b: number[]): [number, number, number] =>
    [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
  const walk = (v: Array<[number, number, number]>, depth: number): void => {
    if (pts.length / 3 >= n) return;
    if (depth === 0) {
      const start = pts.length / 3;
      for (const p of v) push(pts, p[0], p[1], p[2]);
      links.push([start, start + 1], [start, start + 2], [start, start + 3], [start + 1, start + 2],
        [start + 1, start + 3], [start + 2, start + 3]);
      return;
    }
    const [a, b, c, d] = v;
    walk([a, mid(a, b), mid(a, c), mid(a, d)], depth - 1);
    walk([b, mid(b, a), mid(b, c), mid(b, d)], depth - 1);
    walk([c, mid(c, a), mid(c, b), mid(c, d)], depth - 1);
    walk([d, mid(d, a), mid(d, b), mid(d, c)], depth - 1);
  };
  walk(V, 4);
  return [pts, links];
}

function shards(n: number): [number[], Array<[number, number]>] {
  const centers: Array<[number, number, number]> = [
    [-0.55, 0.3, 0.2], [0.5, -0.35, -0.3], [0.1, 0.55, -0.5],
    [-0.35, -0.5, 0.55], [0.65, 0.45, 0.45],
  ];
  const pts: number[] = [];
  const links: Array<[number, number]> = [];
  const per = Math.floor(n / centers.length);
  let i = 0;
  centers.forEach((c, ci) => {
    const start = i;
    for (let k = 0; k < per && i < n; k++, i++) {
      const r = 0.3 * Math.pow(rnd(i * 3 + 1), 0.6);
      const th = rnd(i * 7 + 2) * Math.PI * 2;
      const ph = Math.acos(2 * rnd(i * 11 + 3) - 1);
      push(pts, c[0] + r * Math.sin(ph) * Math.cos(th), c[1] + r * Math.cos(ph), c[2] + r * Math.sin(ph) * Math.sin(th));
      if (k > 0) links.push([i - 1, i]);
      if (k > 1) links.push([i - 2, i]);
    }
    if (ci > 0 && start > 0) links.push([start - 1, start]);
  });
  return [pts, links];
}

function vortex(n: number): [number[], Array<[number, number]>] {
  const pts: number[] = [];
  for (let i = 0; i < n; i++) {
    const t = (i + 0.5) / n;
    const r = 0.92 * (1 - t) + 0.07;
    const th = t * Math.PI * 12;
    push(pts, r * Math.cos(th), 1 - 2 * t, r * Math.sin(th));
  }
  return [pts, indexLinks(n, 3)];
}

function lattice(n: number): [number[], Array<[number, number]>] {
  const nx = 5, ny = 5, nz = Math.max(2, Math.floor(n / (nx * ny)));
  const pts: number[] = [];
  const links: Array<[number, number]> = [];
  const idx = (x: number, y: number, z: number): number => x + y * nx + z * nx * ny;
  for (let i = 0; i < n; i++) {
    const x = i % nx, y = Math.floor(i / nx) % ny, z = Math.floor(i / (nx * ny));
    push(pts, (x - (nx - 1) / 2) * 0.46, (y - (ny - 1) / 2) * 0.46, (z - (nz - 1) / 2) * 0.46);
    if (x + 1 < nx) links.push([i, idx(x + 1, y, z)]);
    if (y + 1 < ny) links.push([i, idx(x, y + 1, z)]);
    if (z + 1 < nz && idx(x, y, z + 1) < n) links.push([i, idx(x, y, z + 1)]);
  }
  return [pts, links];
}

function nebula(n: number): [number[], Array<[number, number]>] {
  const pts: number[] = [];
  for (let i = 0; i < n; i++) {
    const core = i % 5 !== 0;
    const r = core ? 0.3 * Math.pow(rnd(i * 5 + 1), 0.7) : 0.75 + 0.3 * rnd(i * 9 + 2);
    const th = rnd(i * 13 + 3) * Math.PI * 2;
    const ph = Math.acos(2 * rnd(i * 17 + 4) - 1);
    push(pts, r * Math.sin(ph) * Math.cos(th), r * Math.cos(ph), r * Math.sin(ph) * Math.sin(th));
  }
  return [pts, indexLinks(n, 2)];
}

const BUILDERS: Record<TopologyId, (n: number) => [number[], Array<[number, number]>]> = {
  sphere, torus, disc, helix,
  bundle: (n) => bundle(n, false),
  'bundle-broken': (n) => bundle(n, true),
  'fractal-tree': tree, 'fractal-shell': shell, 'fractal-snowflake': snowflake, 'fractal-tetra': sierpinski,
  'shard-field': shards, vortex, 'lattice-cube': lattice, nebula,
};

const TILT: Record<TopologyId, [number, number]> = {
  sphere: [-0.35, 0.0], torus: [-0.95, 0.0], disc: [-1.25, 0.0], helix: [-0.18, 0.35],
  bundle: [-0.1, 0.0], 'bundle-broken': [-0.05, 0.55],
  'fractal-tree': [0.25, 0.0], 'fractal-shell': [-0.3, 0.2], 'fractal-snowflake': [-0.12, 0.15],
  'fractal-tetra': [-0.55, 0.35], 'shard-field': [0.5, -0.3], vortex: [-0.85, 0.0],
  'lattice-cube': [-0.62, 0.5], nebula: [-0.25, 0.2],
};

/** Build a topology: positions, links, camera tilt, and which particles read as "lit". */
export function buildTopology(id: TopologyId, count: number): Topology {
  const [flat, links] = BUILDERS[id](count);
  const positions = new Float32Array(count * 3);
  const len = Math.min(count, Math.floor(flat.length / 3));
  positions.set(flat.slice(0, len * 3), 0);
  for (let i = len; i < count; i++) {
    positions[i * 3] = flat[(i % len) * 3];
    positions[i * 3 + 1] = flat[(i % len) * 3 + 1];
    positions[i * 3 + 2] = flat[(i % len) * 3 + 2];
  }
  let max = 0;
  for (let i = 0; i < positions.length; i += 3) {
    max = Math.max(max, Math.abs(positions[i]), Math.abs(positions[i + 1]), Math.abs(positions[i + 2]));
  }
  const s = max > 0 ? 1 / max : 1;
  for (let i = 0; i < positions.length; i++) positions[i] *= s;

  const lit = new Uint8Array(count);
  const broken = id === 'bundle-broken';
  if (id === 'bundle' || broken) {
    for (let i = 0; i < count; i += broken ? 7 : 11) lit[i] = 1;
    for (let i = 6; i < count; i += 7) if (broken) lit[i] = 1;
  } else if (id === 'shard-field' || id === 'fractal-tree' || id === 'fractal-tetra') {
    for (let i = 0; i < count; i += 9) lit[i] = 1;
  }

  // Связи: у структурных топологий — свои (ветви, оси, рёбра), у остальных — честный поиск
  // ближайших соседей в 3D. Длинные прямые через сцену не появляются ни там, ни там.
  const CUTOFF: Partial<Record<TopologyId, number>> = {
    'lattice-cube': 0.52, 'fractal-tree': 0.72, 'fractal-snowflake': 0.72, helix: 0.34,
  };
  const cutoff = CUTOFF[id] ?? 0.3;
  const source = STRUCTURAL.has(id) ? links : proximityLinks(positions, count, cutoff, 5);
  const perNode = new Map<number, number>();
  const capped: Array<[number, number]> = [];
  const seen = new Set<string>();
  for (const [a, b] of source) {
    if (a === b || a >= count || b >= count) continue;
    const dx = positions[a * 3] - positions[b * 3];
    const dy = positions[a * 3 + 1] - positions[b * 3 + 1];
    const dz = positions[a * 3 + 2] - positions[b * 3 + 2];
    if (Math.hypot(dx, dy, dz) > cutoff) continue;
    const key = a < b ? `${a}:${b}` : `${b}:${a}`;
    if (seen.has(key)) continue;
    if ((perNode.get(a) ?? 0) >= 5 || (perNode.get(b) ?? 0) >= 5) continue;
    seen.add(key);
    perNode.set(a, (perNode.get(a) ?? 0) + 1);
    perNode.set(b, (perNode.get(b) ?? 0) + 1);
    capped.push([a, b]);
    if (capped.length > 700) break;
  }

  const [tiltX, tiltY] = TILT[id];
  return { positions, links: capped, tiltX, tiltY, linksPerNode: 3, lit, broken };
}
