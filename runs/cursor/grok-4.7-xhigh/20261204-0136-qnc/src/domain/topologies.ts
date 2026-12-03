/**
 * 14 топологий. Формулы свои: важна читаемая фигура и свой рисунок связей.
 * Кластер узла — непрерывный блок индекса, его задаёт движок, не этот файл.
 */

export interface Cloud {
  n: number;
  xyz: Float32Array;
  shade: Float32Array;
  spark: Uint8Array;
  group: Int16Array;
  links: Uint16Array;
  linkKind: Uint8Array;
}

type V3 = [number, number, number];

const GOLDEN = Math.PI * (3 - Math.sqrt(5));

function hash01(i: number): number {
  const x = Math.sin(i * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

function gauss(u: number, v: number): number {
  const u1 = Math.min(0.999, Math.max(1e-4, u));
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * v);
}

interface Seg {
  a: V3;
  b: V3;
  shade: number;
  group: number;
}

/**
 * Сначала в центр, потом масштаб по телу фигуры.
 * Иначе дерево, смещённое от нуля, занимает угол и выглядит крошечным.
 */
function fit(xyz: Float32Array, radius = 0.9): void {
  const n = xyz.length / 3;
  let cx = 0;
  let cy = 0;
  let cz = 0;
  for (let i = 0; i < n; i += 1) {
    cx += xyz[i * 3];
    cy += xyz[i * 3 + 1];
    cz += xyz[i * 3 + 2];
  }
  cx /= n;
  cy /= n;
  cz /= n;
  for (let i = 0; i < n; i += 1) {
    xyz[i * 3] -= cx;
    xyz[i * 3 + 1] -= cy;
    xyz[i * 3 + 2] -= cz;
  }
  const reach: number[] = [];
  for (let i = 0; i < n; i += 1) {
    reach.push(Math.max(Math.abs(xyz[i * 3]), Math.abs(xyz[i * 3 + 1]), Math.abs(xyz[i * 3 + 2])));
  }
  reach.sort((a, b) => a - b);
  const pivot = reach[Math.min(n - 1, Math.floor((n - 1) * 0.97))] || 1e-4;
  const s = radius / pivot;
  for (let i = 0; i < xyz.length; i += 1) xyz[i] *= s;
}

function blank(n: number): { xyz: Float32Array; shade: Float32Array; spark: Uint8Array; group: Int16Array } {
  return {
    xyz: new Float32Array(n * 3),
    shade: new Float32Array(n).fill(1),
    spark: new Uint8Array(n),
    group: new Int16Array(n),
  };
}

/** Раскладка по длине ломаной: рекурсия уже в сегментах, здесь только выборка n точек. */
function lay(segs: Seg[], n: number): { xyz: Float32Array; shade: Float32Array; spark: Uint8Array; group: Int16Array } {
  const out = blank(n);
  const len = segs.map((s) => Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1], s.b[2] - s.a[2]));
  const total = len.reduce((p, c) => p + c, 0) || 1;
  for (let i = 0; i < n; i += 1) {
    let target = ((i + 0.5) / n) * total;
    let sidx = 0;
    while (sidx < segs.length - 1 && target > len[sidx]) {
      target -= len[sidx];
      sidx += 1;
    }
    const seg = segs[sidx];
    const L = len[sidx] || 1;
    const t = Math.min(1, Math.max(0, target / L));
    out.xyz[i * 3] = seg.a[0] + (seg.b[0] - seg.a[0]) * t;
    out.xyz[i * 3 + 1] = seg.a[1] + (seg.b[1] - seg.a[1]) * t;
    out.xyz[i * 3 + 2] = seg.a[2] + (seg.b[2] - seg.a[2]) * t;
    out.shade[i] = seg.shade;
    out.group[i] = seg.group;
  }
  return out;
}

function dist2(xyz: Float32Array, i: number, j: number): number {
  const dx = xyz[i * 3] - xyz[j * 3];
  const dy = xyz[i * 3 + 1] - xyz[j * 3 + 1];
  const dz = xyz[i * 3 + 2] - xyz[j * 3 + 2];
  return dx * dx + dy * dy + dz * dz;
}

function meanSpacing(xyz: Float32Array, n: number): number {
  const step = Math.max(1, Math.floor(n / 36));
  let sum = 0;
  let c = 0;
  for (let i = 0; i < n; i += step) {
    let best = Infinity;
    for (let j = 0; j < n; j += 1) {
      if (i === j) continue;
      const d = dist2(xyz, i, j);
      if (d < best) best = d;
    }
    sum += Math.sqrt(best);
    c += 1;
  }
  return c ? sum / c : 0.2;
}

interface LinkBuild {
  links: Uint16Array;
  linkKind: Uint8Array;
}

function packLinks(pairs: number[], kinds: number[]): LinkBuild {
  return { links: new Uint16Array(pairs), linkKind: new Uint8Array(kinds) };
}

/**
 * Не больше 5 связей на частицу, только ближние (порог в мировых единицах).
 * Пары упорядочены по индексу — прореживание плотности идёт равномерно по фигуре.
 */
function knn(
  xyz: Float32Array,
  n: number,
  group: Int16Array | null,
  cutoff: number,
  cap = 5,
  kind = 0,
): LinkBuild {
  const deg = new Uint8Array(n);
  const pairs: number[] = [];
  const kinds: number[] = [];
  const seen = new Set<number>();
  const cut2 = cutoff * cutoff;
  const add = (i: number, j: number, k: number) => {
    if (i === j || deg[i] >= cap || deg[j] >= cap) return;
    const a = i < j ? i : j;
    const b = i < j ? j : i;
    const key = a * n + b;
    if (seen.has(key)) return;
    seen.add(key);
    pairs.push(a, b);
    kinds.push(k);
    deg[i] += 1;
    deg[j] += 1;
  };
  for (let i = 0; i < n; i += 1) {
    const best: { j: number; d: number }[] = [];
    for (let j = 0; j < n; j += 1) {
      if (i === j) continue;
      if (group && group[i] !== group[j]) continue;
      const d = dist2(xyz, i, j);
      if (d > cut2) continue;
      best.push({ j, d });
    }
    best.sort((p, q) => p.d - q.d);
    const take = Math.min(cap, best.length);
    for (let k = 0; k < take; k += 1) add(i, best[k].j, kind);
  }
  return packLinks(pairs, kinds);
}

function sphere(n: number): { xyz: Float32Array; shade: Float32Array; spark: Uint8Array; group: Int16Array } {
  const o = blank(n);
  const denom = Math.max(1, n - 1);
  for (let i = 0; i < n; i += 1) {
    const y = 1 - (2 * i) / denom;
    const r = Math.sqrt(Math.max(0, 1 - y * y));
    const t = GOLDEN * i;
    o.xyz[i * 3] = Math.cos(t) * r;
    o.xyz[i * 3 + 1] = y;
    o.xyz[i * 3 + 2] = Math.sin(t) * r;
  }
  return o;
}

function torus(n: number): { xyz: Float32Array; shade: Float32Array; spark: Uint8Array; group: Int16Array } {
  const o = blank(n);
  const R = 0.68;
  const r = 0.24;
  for (let i = 0; i < n; i += 1) {
    const u = 2 * Math.PI * ((i * 0.6180339887) % 1);
    const v = 2 * Math.PI * (i / n);
    o.xyz[i * 3] = (R + r * Math.cos(v)) * Math.cos(u);
    o.xyz[i * 3 + 1] = r * Math.sin(v);
    o.xyz[i * 3 + 2] = (R + r * Math.cos(v)) * Math.sin(u);
  }
  return o;
}

function disc(n: number): { xyz: Float32Array; shade: Float32Array; spark: Uint8Array; group: Int16Array } {
  const o = blank(n);
  for (let i = 0; i < n; i += 1) {
    const t = (i + 0.5) / n;
    const rad = Math.sqrt(t);
    const a = i * GOLDEN;
    o.xyz[i * 3] = rad * Math.cos(a);
    o.xyz[i * 3 + 1] = (hash01(i + 2) - 0.5) * 0.02;
    o.xyz[i * 3 + 2] = rad * Math.sin(a);
  }
  return o;
}

function helix(n: number): { xyz: Float32Array; shade: Float32Array; spark: Uint8Array; group: Int16Array } {
  const o = blank(n);
  const m = Math.max(1, Math.ceil(n / 2));
  for (let i = 0; i < n; i += 1) {
    const strand = i % 2;
    const k = Math.floor(i / 2);
    const t = m === 1 ? 0 : k / (m - 1);
    const a = t * Math.PI * 2 * 3.25 + strand * Math.PI;
    o.xyz[i * 3] = 0.36 * Math.cos(a);
    o.xyz[i * 3 + 1] = (t - 0.5) * 1.7;
    o.xyz[i * 3 + 2] = 0.36 * Math.sin(a);
    o.group[i] = strand;
  }
  return o;
}

function bundle(n: number): { xyz: Float32Array; shade: Float32Array; spark: Uint8Array; group: Int16Array } {
  const o = blank(n);
  const denom = Math.max(1, n - 1);
  for (let i = 0; i < n; i += 1) {
    const t = i / denom;
    const rad = 0.05 + 0.32 * hash01(i + 4) ** 0.55;
    const a = i * GOLDEN;
    o.xyz[i * 3] = rad * Math.cos(a);
    o.xyz[i * 3 + 1] = (t - 0.5) * 1.75;
    o.xyz[i * 3 + 2] = rad * Math.sin(a);
  }
  return o;
}

function bundleBroken(n: number): { xyz: Float32Array; shade: Float32Array; spark: Uint8Array; group: Int16Array } {
  const o = blank(n);
  const segs = 5;
  const offsets: V3[] = [
    [0, 0, 0],
    [0.42, 0, 0.06],
    [-0.08, 0, 0.4],
    [0.36, 0, -0.22],
    [-0.34, 0, -0.08],
  ];
  for (let i = 0; i < n; i += 1) {
    const f = n === 1 ? 0 : i / (n - 1);
    const seg = Math.min(segs - 1, Math.floor(f * segs));
    const local = f * segs - seg;
    const y = -0.86 + (seg + local) * (1.72 / segs);
    const rad = 0.035 + 0.15 * hash01(i + 8) ** 0.6;
    const a = i * GOLDEN;
    const off = offsets[seg];
    o.xyz[i * 3] = off[0] + Math.cos(a) * rad;
    o.xyz[i * 3 + 1] = y;
    o.xyz[i * 3 + 2] = off[2] + Math.sin(a) * rad;
    o.group[i] = seg;
    if (local < 0.08 || local > 0.92) o.spark[i] = 1;
  }
  return o;
}

function treeSegs(n: number): Seg[] {
  const depth = n >= 220 ? 4 : 3;
  const segs: Seg[] = [];
  /** pitch — угол от вертикали, yaw — вокруг ствола. Дети только наружу и вверх. */
  const rec = (level: number, x: number, y: number, z: number, yaw: number, pitch: number, len: number) => {
    const dx = Math.sin(pitch) * Math.sin(yaw);
    const dy = Math.cos(pitch);
    const dz = Math.sin(pitch) * Math.cos(yaw);
    const x1 = x + dx * len;
    const y1 = y + dy * len;
    const z1 = z + dz * len;
    segs.push({
      a: [x, y, z],
      b: [x1, y1, z1],
      shade: 0.32 + (level / depth) * 0.68,
      group: 0,
    });
    if (level === 0) return;
    const children = 3;
    for (let k = 0; k < children; k += 1) {
      const childYaw = yaw + (k - 1) * 1.25 + (depth - level) * 0.35;
      const childPitch = Math.min(1.2, pitch + 0.48);
      rec(level - 1, x1, y1, z1, childYaw, childPitch, len * 0.7);
    }
  };
  rec(depth, 0, -0.85, 0, 0, 0.08, 0.55);
  return segs;
}

/** Каждой ветви хотя бы одна точка: короткие листья не исчезают в длине ствола. */
function layEven(segs: Seg[], n: number): { xyz: Float32Array; shade: Float32Array; spark: Uint8Array; group: Int16Array } {
  const out = blank(n);
  const scored = segs.map((seg) => ({
    seg,
    len: Math.hypot(seg.b[0] - seg.a[0], seg.b[1] - seg.a[1], seg.b[2] - seg.a[2]) || 0.0001,
  }));
  const usable = scored.length > n
    ? scored.slice().sort((a, b) => b.len - a.len).slice(0, n)
    : scored;
  const total = usable.reduce((sum, item) => sum + item.len, 0);
  const quota = usable.map((item) => Math.max(1, Math.floor((item.len / total) * n)));
  let placed = quota.reduce((sum, item) => sum + item, 0);
  const rank = usable.map((item, index) => ({ index, len: item.len })).sort((a, b) => b.len - a.len);
  let turn = 0;
  while (placed < n) {
    quota[rank[turn % rank.length].index] += 1;
    placed += 1;
    turn += 1;
  }
  while (placed > n) {
    const donor = rank.find((item) => quota[item.index] > 1);
    if (!donor) break;
    quota[donor.index] -= 1;
    placed -= 1;
  }
  let cursor = 0;
  usable.forEach((item, index) => {
    const count = quota[index];
    for (let t = 0; t < count && cursor < n; t += 1) {
      const u = count === 1 ? 0.55 : (t + 0.5) / count;
      const i3 = cursor * 3;
      out.xyz[i3] = item.seg.a[0] + (item.seg.b[0] - item.seg.a[0]) * u;
      out.xyz[i3 + 1] = item.seg.a[1] + (item.seg.b[1] - item.seg.a[1]) * u;
      out.xyz[i3 + 2] = item.seg.a[2] + (item.seg.b[2] - item.seg.a[2]) * u;
      out.shade[cursor] = item.seg.shade;
      out.group[cursor] = 0;
      cursor += 1;
    }
  });
  return out;
}

function shell(n: number): { xyz: Float32Array; shade: Float32Array; spark: Uint8Array; group: Int16Array } {
  const o = blank(n);
  const radii = [0.92, 0.46, 0.23, 0.115];
  const w = radii.map((r) => r * r);
  const sum = w.reduce((p, c) => p + c, 0);
  let cursor = 0;
  radii.forEach((radius, shellIndex) => {
    const count = shellIndex === radii.length - 1
      ? n - cursor
      : Math.max(1, Math.round((w[shellIndex] / sum) * n));
    const take = Math.min(count, n - cursor);
    const denom = Math.max(1, take - 1);
    for (let k = 0; k < take; k += 1) {
      const i = cursor + k;
      const y = 1 - (2 * k) / denom;
      const rr = Math.sqrt(Math.max(0, 1 - y * y)) * radius;
      const t = GOLDEN * k;
      o.xyz[i * 3] = Math.cos(t) * rr;
      o.xyz[i * 3 + 1] = y * radius;
      o.xyz[i * 3 + 2] = Math.sin(t) * rr;
      o.shade[i] = 0.45 + shellIndex * 0.14;
      o.group[i] = shellIndex;
    }
    cursor += take;
  });
  return o;
}

function koch(depth: number, a: V3, b: V3, segs: Seg[], group: number, shade: number): void {
  if (depth === 0) {
    segs.push({ a, b, shade, group });
    return;
  }
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const p1: V3 = [a[0] + dx / 3, a[1] + dy / 3, 0];
  const p2: V3 = [a[0] + (2 * dx) / 3, a[1] + (2 * dy) / 3, 0];
  const ang = Math.atan2(dy, dx) - Math.PI / 3;
  const len = Math.hypot(dx, dy) / 3;
  const peak: V3 = [p1[0] + Math.cos(ang) * len, p1[1] + Math.sin(ang) * len, 0];
  koch(depth - 1, a, p1, segs, group, shade);
  koch(depth - 1, p1, peak, segs, group, shade * 0.92);
  koch(depth - 1, peak, p2, segs, group, shade * 0.84);
  koch(depth - 1, p2, b, segs, group, shade * 0.76);
}

function snowSegs(n: number): Seg[] {
  let depth = 1;
  while (6 * 4 ** (depth + 1) <= Math.max(n, 8) && depth < 4) depth += 1;
  if (n >= 220) depth = 4;
  else if (n >= 90) depth = 3;
  const segs: Seg[] = [];
  for (let arm = 0; arm < 6; arm += 1) {
    const a0 = (Math.PI / 3) * arm - Math.PI / 2;
    const tip: V3 = [Math.cos(a0) * 0.95, Math.sin(a0) * 0.95, 0];
    koch(depth, [0, 0, 0], tip, segs, arm, 1);
  }
  return segs;
}

function tetraSegs(depth: number, a: V3, b: V3, c: V3, d: V3, segs: Seg[], shade: number): void {
  if (depth === 0) {
    const edges: [V3, V3][] = [[a, b], [a, c], [a, d], [b, c], [b, d], [c, d]];
    edges.forEach(([p, q], idx) => {
      segs.push({ a: p, b: q, shade, group: idx });
    });
    return;
  }
  const mid = (p: V3, q: V3): V3 => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2, (p[2] + q[2]) / 2];
  const ab = mid(a, b);
  const ac = mid(a, c);
  const ad = mid(a, d);
  const bc = mid(b, c);
  const bd = mid(b, d);
  const cd = mid(c, d);
  tetraSegs(depth - 1, a, ab, ac, ad, segs, shade);
  tetraSegs(depth - 1, b, ab, bc, bd, segs, shade * 0.9);
  tetraSegs(depth - 1, c, ac, bc, cd, segs, shade * 0.82);
  tetraSegs(depth - 1, d, ad, bd, cd, segs, shade * 0.74);
}

function tetraShape(n: number): Seg[] {
  const s = 0.72;
  const verts: V3[] = [
    [s, s, s],
    [s, -s, -s],
    [-s, s, -s],
    [-s, -s, s],
  ];
  let depth = 2;
  if (n >= 80) depth = 3;
  if (n >= 200) depth = 4;
  const segs: Seg[] = [];
  tetraSegs(depth, verts[0], verts[1], verts[2], verts[3], segs, 1);
  return segs;
}

function shards(n: number): { xyz: Float32Array; shade: Float32Array; spark: Uint8Array; group: Int16Array } {
  const o = blank(n);
  const centers: V3[] = [
    [0.72, 0.12, 0.08],
    [-0.58, 0.48, -0.16],
    [0.12, -0.66, 0.42],
    [-0.18, -0.22, -0.72],
    [0.46, 0.58, -0.42],
    [-0.66, -0.42, 0.32],
  ];
  const clusters = centers.length;
  let cursor = 0;
  for (let c = 0; c < clusters; c += 1) {
    const count = c === clusters - 1 ? n - cursor : Math.floor(n / clusters);
    const g = Math.max(2, Math.ceil(Math.cbrt(count)));
    const box = 0.26;
    for (let k = 0; k < count; k += 1) {
      const i = cursor + k;
      const x = k % g;
      const y = Math.floor(k / g) % g;
      const z = Math.floor(k / (g * g));
      o.xyz[i * 3] = centers[c][0] + ((x + 0.5) / g - 0.5) * box;
      o.xyz[i * 3 + 1] = centers[c][1] + ((y + 0.5) / g - 0.5) * box;
      o.xyz[i * 3 + 2] = centers[c][2] + ((z + 0.5) / g - 0.5) * box;
      o.group[i] = c;
      o.shade[i] = 0.7 + (c % 3) * 0.1;
    }
    cursor += count;
  }
  return o;
}

function vortex(n: number): { xyz: Float32Array; shade: Float32Array; spark: Uint8Array; group: Int16Array } {
  const o = blank(n);
  const denom = Math.max(1, n - 1);
  for (let i = 0; i < n; i += 1) {
    const t = i / denom;
    const rad = 0.05 + 0.9 * t ** 1.05;
    const a = t * Math.PI * 2 * 6.5;
    o.xyz[i * 3] = rad * Math.cos(a);
    o.xyz[i * 3 + 1] = (0.5 - t) * 1.45;
    o.xyz[i * 3 + 2] = rad * Math.sin(a);
    o.shade[i] = 0.55 + (1 - t) * 0.45;
  }
  return o;
}

function lattice(n: number): Cloud {
  const o = blank(n);
  let best: [number, number, number] = [n, 1, 1];
  let score = Infinity;
  const limit = Math.ceil(Math.cbrt(n)) + 4;
  for (let x = 1; x <= Math.max(limit, 1); x += 1) {
    for (let y = 1; y <= Math.ceil(n / x); y += 1) {
      const z = Math.ceil(n / (x * y));
      const cells = x * y * z;
      if (cells < n) continue;
      const s = (cells - n) * 8 + Math.abs(x - y) + Math.abs(y - z) + Math.abs(x - z);
      if (s < score) {
        score = s;
        best = [x, y, z];
      }
    }
  }
  const [nx, ny, nz] = best;
  const index = new Int32Array(nx * ny * nz).fill(-1);
  const span = 1.45;
  let p = 0;
  for (let z = 0; z < nz && p < n; z += 1) {
    for (let y = 0; y < ny && p < n; y += 1) {
      for (let x = 0; x < nx && p < n; x += 1) {
        o.xyz[p * 3] = ((x + 0.5) / nx - 0.5) * span;
        o.xyz[p * 3 + 1] = ((y + 0.5) / ny - 0.5) * span;
        o.xyz[p * 3 + 2] = ((z + 0.5) / nz - 0.5) * span;
        index[(z * ny + y) * nx + x] = p;
        p += 1;
      }
    }
  }
  fit(o.xyz, 0.9);
  const deg = new Uint8Array(n);
  const pairs: number[] = [];
  const kinds: number[] = [];
  const add = (a: number, b: number) => {
    if (a < 0 || b < 0 || deg[a] >= 5 || deg[b] >= 5) return;
    pairs.push(a, b);
    kinds.push(2);
    deg[a] += 1;
    deg[b] += 1;
  };
  const at = (x: number, y: number, z: number) => index[(z * ny + y) * nx + x];
  for (let z = 0; z < nz; z += 1) {
    for (let y = 0; y < ny; y += 1) {
      for (let x = 0; x < nx; x += 1) {
        const a = at(x, y, z);
        if (a < 0) continue;
        if (x + 1 < nx) add(a, at(x + 1, y, z));
        if (y + 1 < ny) add(a, at(x, y + 1, z));
        if (z + 1 < nz) add(a, at(x, y, z + 1));
      }
    }
  }
  return { n, ...o, ...packLinks(pairs, kinds) };
}

function nebula(n: number): { xyz: Float32Array; shade: Float32Array; spark: Uint8Array; group: Int16Array } {
  const o = blank(n);
  for (let i = 0; i < n; i += 1) {
    const tight = hash01(i * 3 + 1) > 0.3;
    const sigma = tight ? 0.2 : 0.62;
    o.xyz[i * 3] = gauss(hash01(i * 5 + 2), hash01(i * 7 + 3)) * sigma;
    o.xyz[i * 3 + 1] = gauss(hash01(i * 11 + 4), hash01(i * 13 + 5)) * sigma * 0.8;
    o.xyz[i * 3 + 2] = gauss(hash01(i * 17 + 6), hash01(i * 19 + 7)) * sigma;
    o.shade[i] = tight ? 1 : 0.45;
  }
  return o;
}

function finish(o: { xyz: Float32Array; shade: Float32Array; spark: Uint8Array; group: Int16Array }, mode: 'knn' | 'group' | 'shard' | 'broken'): Cloud {
  const n = o.xyz.length / 3;
  fit(o.xyz, 0.9);
  const spacing = meanSpacing(o.xyz, n);
  if (mode === 'group') {
    const built = knn(o.xyz, n, o.group, spacing * 2.4, 5, 1);
    return { n, ...o, ...built };
  }
  if (mode === 'broken') {
    const built = knn(o.xyz, n, o.group, spacing * 2.6, 4, 0);
    const pairs = Array.from(built.links);
    const kinds = Array.from(built.linkKind);
    const deg = new Uint8Array(n);
    for (let i = 0; i < built.links.length; i += 2) {
      deg[built.links[i]] += 1;
      deg[built.links[i + 1]] += 1;
    }
    let sparks = 0;
    for (let i = 0; i < n && sparks < Math.max(6, Math.floor(n / 18)); i += 1) {
      if (!o.spark[i] || deg[i] >= 5) continue;
      for (let j = i + 1; j < n; j += 1) {
        if (!o.spark[j] || o.group[j] === o.group[i]) continue;
        if (Math.abs(o.group[j] - o.group[i]) !== 1) continue;
        if (deg[j] >= 5) continue;
        const d = Math.sqrt(dist2(o.xyz, i, j));
        if (d > spacing * 6) continue;
        pairs.push(i, j);
        kinds.push(4);
        deg[i] += 1;
        deg[j] += 1;
        sparks += 1;
        break;
      }
    }
    return { n, ...o, ...packLinks(pairs, kinds) };
  }
  if (mode === 'shard') {
    const built = knn(o.xyz, n, o.group, spacing * 2.8, 4, 0);
    const pairs = Array.from(built.links);
    const kinds = Array.from(built.linkKind);
    const deg = new Uint8Array(n);
    for (let i = 0; i < built.links.length; i += 2) {
      deg[built.links[i]] += 1;
      deg[built.links[i + 1]] += 1;
    }
    const heads: number[] = [];
    for (let g = 0; g < 6; g += 1) {
      for (let i = 0; i < n; i += 1) {
        if (o.group[i] === g) {
          heads.push(i);
          break;
        }
      }
    }
    for (let g = 0; g < heads.length; g += 1) {
      const a = heads[g];
      const b = heads[(g + 1) % heads.length];
      if (deg[a] >= 5 || deg[b] >= 5) continue;
      pairs.push(a, b);
      kinds.push(3);
      deg[a] += 1;
      deg[b] += 1;
    }
    return { n, ...o, ...packLinks(pairs, kinds) };
  }
  const built = knn(o.xyz, n, null, spacing * 2.15, 5, 0);
  return { n, ...o, ...built };
}

/** Собрать облако ровно из n частиц. */
export function buildCloud(id: string, n: number): Cloud {
  const count = Math.max(8, Math.floor(n));
  switch (id) {
    case 'torus':
      return finish(torus(count), 'knn');
    case 'disc':
      return finish(disc(count), 'knn');
    case 'helix':
      return finish(helix(count), 'group');
    case 'bundle':
      return finish(bundle(count), 'knn');
    case 'bundle-broken':
      return finish(bundleBroken(count), 'broken');
    case 'fractal-tree':
      return finish(layEven(treeSegs(count), count), 'knn');
    case 'fractal-shell':
      return finish(shell(count), 'group');
    case 'fractal-snowflake':
      return finish(lay(snowSegs(count), count), 'group');
    case 'fractal-tetra':
      return finish(lay(tetraShape(count), count), 'knn');
    case 'shard-field':
      return finish(shards(count), 'shard');
    case 'vortex':
      return finish(vortex(count), 'knn');
    case 'lattice-cube':
      return lattice(count);
    case 'nebula':
      return finish(nebula(count), 'knn');
    case 'sphere':
    default:
      return finish(sphere(count), 'knn');
  }
}

/** Равномерный шаг по всему набору связей: при 20% форма не обрезается с края. */
export function keepLink(index: number, total: number, density: number): boolean {
  if (total <= 0 || density <= 0) return false;
  if (density >= 0.999) return true;
  const keep = Math.max(1, Math.round(total * density));
  const prev = Math.floor((index * keep) / total);
  const next = Math.floor(((index + 1) * keep) / total);
  return next !== prev;
}
