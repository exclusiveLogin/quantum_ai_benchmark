// Библиотека топологий: 14 форм, каждая — своя математика (без движков).
// Форма вписана в куб ~единичного размера; число частиц — параметр, все билдеры принимают n.

import type { TopologyDatum } from './types';
import { clamp } from './math3d';

export interface ShapeResult {
  positions: Float32Array; // n*3
  edges: Array<[number, number]>; // структурные связи (ветви, рёбра); пусто — если только близость
}

/** Детерминированный генератор (mulberry32): форма воспроизводима от прогона к прогону. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

function fibSphere(n: number, radius: number, out: Float32Array, offset = 0): void {
  for (let i = 0; i < n; i += 1) {
    const y = 1 - (i / Math.max(1, n - 1)) * 2;
    const r = Math.sqrt(Math.max(0, 1 - y * y));
    const theta = GOLDEN_ANGLE * i;
    out[(offset + i) * 3] = Math.cos(theta) * r * radius;
    out[(offset + i) * 3 + 1] = y * radius;
    out[(offset + i) * 3 + 2] = Math.sin(theta) * r * radius;
  }
}

function sphere(n: number): ShapeResult {
  const p = new Float32Array(n * 3);
  fibSphere(n, 0.92, p);
  return { positions: p, edges: [] };
}

function torus(n: number): ShapeResult {
  const p = new Float32Array(n * 3);
  const R = 0.68;
  const r = 0.245;
  for (let i = 0; i < n; i += 1) {
    const u = GOLDEN_ANGLE * i * 7.0;
    const v = GOLDEN_ANGLE * i * 3.0 + i * 0.31;
    const rr = R + r * Math.cos(v);
    p[i * 3] = rr * Math.cos(u);
    p[i * 3 + 1] = r * Math.sin(v);
    p[i * 3 + 2] = rr * Math.sin(u); // кольцо в плоскости XZ
  }
  return { positions: p, edges: [] };
}

function disc(n: number): ShapeResult {
  const p = new Float32Array(n * 3);
  const rand = rng(11);
  for (let i = 0; i < n; i += 1) {
    const t = (i + 0.5) / n;
    const rad = Math.sqrt(t) * 0.94; // спиральное заполнение площади
    const a = GOLDEN_ANGLE * i * 2.0;
    p[i * 3] = Math.cos(a) * rad;
    p[i * 3 + 1] = (rand() - 0.5) * 0.035;
    p[i * 3 + 2] = Math.sin(a) * rad;
  }
  return { positions: p, edges: [] };
}

function helix(n: number): ShapeResult {
  const p = new Float32Array(n * 3);
  const edges: Array<[number, number]> = [];
  const perStrand = Math.ceil(n / 2);
  for (let s = 0; s < 2; s += 1) {
    let prev = -1;
    for (let k = 0; k < perStrand; k += 1) {
      const i = s * perStrand + k;
      if (i >= n) break;
      const t = k / Math.max(1, perStrand - 1);
      const y = -0.92 + 1.84 * t;
      const a = t * Math.PI * 3.2 + s * Math.PI; // вторая нить смещена на 180°
      p[i * 3] = Math.cos(a) * 0.46;
      p[i * 3 + 1] = y;
      p[i * 3 + 2] = Math.sin(a) * 0.46;
      if (prev >= 0) edges.push([prev, i]);
      prev = i;
    }
  }
  return { positions: p, edges };
}

function bundle(n: number): ShapeResult {
  const p = new Float32Array(n * 3);
  const rand = rng(23);
  for (let i = 0; i < n; i += 1) {
    const t = i / Math.max(1, n - 1);
    const bulge = 0.1 + 0.24 * Math.sin(Math.PI * t); // плотный рой вокруг оси Y
    const rad = bulge * Math.sqrt(rand());
    const a = GOLDEN_ANGLE * i * 5.0;
    p[i * 3] = Math.cos(a) * rad;
    p[i * 3 + 1] = -0.95 + 1.9 * t;
    p[i * 3 + 2] = Math.sin(a) * rad;
  }
  return { positions: p, edges: [] };
}

function bundleBroken(n: number): ShapeResult {
  const p = new Float32Array(n * 3);
  const rand = rng(37);
  const segments = Math.max(3, Math.round(Math.cbrt(n) * 1.6)); // секций больше при большем n — зигзаг читается всегда
  const perSeg = Math.ceil(n / segments);
  for (let s = 0; s < segments; s += 1) {
    const axisX = Math.sin(s * 1.9) * 0.34; // каждая секция — со своей смещённой осью
    const axisZ = Math.cos(s * 2.4) * 0.34;
    for (let k = 0; k < perSeg; k += 1) {
      const i = s * perSeg + k;
      if (i >= n) break;
      const t = k / Math.max(1, perSeg - 1);
      const rad = 0.075 * Math.sqrt(rand());
      const a = GOLDEN_ANGLE * i * 4.0;
      p[i * 3] = axisX + Math.cos(a) * rad;
      p[i * 3 + 1] = -0.95 + (1.9 / segments) * (s + t);
      p[i * 3 + 2] = axisZ + Math.sin(a) * rad;
    }
  }
  return { positions: p, edges: [] };
}

/** Рекурсивный рост по очереди (BFS): настоящая рекурсия по глубине, а не шум. */
function growTree(n: number, seed: number, spread: number, flatness: number): ShapeResult {
  const p = new Float32Array(n * 3);
  const edges: Array<[number, number]> = [];
  const rand = rng(seed);
  interface Branch { x: number; y: number; z: number; dx: number; dy: number; dz: number; len: number; depth: number }
  const nodes: Branch[] = [{ x: 0, y: -0.92, z: 0, dx: 0, dy: 1, dz: 0, len: 0.46, depth: 0 }];
  p[0] = 0; p[1] = -0.92; p[2] = 0;

  let head = 0;
  while (head < nodes.length && nodes.length < n) {
    const parent = nodes[head];
    head += 1;
    const children = parent.depth < 1 ? 3 : parent.depth < 3 ? 2 : rand() < 0.55 ? 2 : 1;

    // ортонормированный базис вокруг направления ветви
    const ax = Math.abs(parent.dy) < 0.9 ? 0 : 1;
    const ay = Math.abs(parent.dy) < 0.9 ? 1 : 0;
    let ux = parent.dy * 0 - parent.dz * ay;
    let uy = parent.dz * ax - parent.dx * 0;
    let uz = parent.dx * ay - parent.dy * ax;
    if (Math.abs(parent.dy) < 0.9) { ux = parent.dy * 1 - parent.dz * 0; uy = 0; uz = -parent.dx; }
    const ul = Math.hypot(ux, uy, uz) || 1;
    ux /= ul; uy /= ul; uz /= ul;
    const vx = parent.dy * uz - parent.dz * uy;
    const vy = parent.dz * ux - parent.dx * uz;
    const vz = parent.dx * uy - parent.dy * ux;

    for (let c = 0; c < children && nodes.length < n; c += 1) {
      const bend = (0.42 + rand() * 0.5) * spread; // угол ветвления от родительского направления
      const rot = Math.PI * 2 * (c / children + rand() * 0.3);
      const sideX = Math.cos(rot) * ux + Math.sin(rot) * vx;
      const sideY = Math.cos(rot) * uy + Math.sin(rot) * vy;
      const sideZ = Math.cos(rot) * uz + Math.sin(rot) * vz;

      let nx = Math.cos(bend) * parent.dx + Math.sin(bend) * sideX;
      let ny = (Math.cos(bend) * parent.dy + Math.sin(bend) * sideY) * flatness + 0.35; // тяга вверх
      let nz = Math.cos(bend) * parent.dz + Math.sin(bend) * sideZ;
      const nl = Math.hypot(nx, ny, nz) || 1;
      nx /= nl; ny /= nl; nz /= nl;

      const len = parent.len * (0.72 - rand() * 0.08); // ветви короче к концам
      const child: Branch = {
        x: clamp(parent.x + nx * len, -0.98, 0.98),
        y: clamp(parent.y + ny * len, -0.98, 0.98),
        z: clamp(parent.z + nz * len, -0.98, 0.98),
        dx: nx, dy: ny, dz: nz,
        len,
        depth: parent.depth + 1,
      };
      edges.push([head - 1, nodes.length]);
      nodes.push(child);
      p[nodes.length * 3 - 3] = child.x;
      p[nodes.length * 3 - 2] = child.y;
      p[nodes.length * 3 - 1] = child.z;
    }
  }
  return { positions: p, edges };
}

function fractalShell(n: number): ShapeResult {
  const p = new Float32Array(n * 3);
  const radii = [0.94, 0.47, 0.235, 0.118]; // каждая следующая примерно вдвое меньше
  const weights = [0.46, 0.28, 0.17, 0.09];
  let offset = 0;
  for (let layer = 0; layer < radii.length && offset < n; layer += 1) {
    const count = layer === radii.length - 1 ? n - offset : Math.round(n * weights[layer]);
    fibSphere(count, radii[layer], p, offset);
    for (let i = 0; i < count; i += 1) {
      p[(offset + i) * 3] += layer * 0.02; // сдвиг слоёв — вложенность читается
      p[(offset + i) * 3 + 1] -= layer * 0.06;
    }
    offset += count;
  }
  return { positions: p, edges: [] };
}

function fractalSnowflake(n: number): ShapeResult {
  const p = new Float32Array(n * 3);
  const edges: Array<[number, number]> = [];
  const rand = rng(71);
  interface Arm { x: number; y: number; z: number; ang: number; len: number }
  const arms: Arm[] = [{ x: 0, y: 0, z: 0, ang: 0, len: 0.34 }];
  p[0] = 0; p[1] = 0; p[2] = 0;
  for (let a = 0; a < 6 && arms.length < n; a += 1) { // шесть лучей
    const ang = (Math.PI * 2 * a) / 6;
    const x = Math.cos(ang) * 0.3;
    const y = Math.sin(ang) * 0.3;
    arms.push({ x, y, z: 0, ang, len: 0.34 });
    p[arms.length * 3 - 3] = x;
    p[arms.length * 3 - 2] = y;
    p[arms.length * 3 - 1] = 0;
    edges.push([0, arms.length]);
  }
  let head = 0;
  while (head < arms.length && arms.length < n) {
    const parent = arms[head];
    head += 1;
    for (let c = 0; c < 2 && arms.length < n; c += 1) {
      const side = c === 0 ? 1 : -1;
      const ang = parent.ang + side * (Math.PI / 4 + rand() * 0.25);
      const len = parent.len * 0.56;
      const arm: Arm = {
        x: clamp(parent.x + Math.cos(ang) * len, -0.98, 0.98),
        y: clamp(parent.y + Math.sin(ang) * len, -0.98, 0.98),
        z: (rand() - 0.5) * 0.12, // объёмность: снежинка вращается как 3D-фигура
        ang,
        len,
      };
      edges.push([head - 1, arms.length]);
      arms.push(arm);
      p[arms.length * 3 - 3] = arm.x;
      p[arms.length * 3 - 2] = arm.y;
      p[arms.length * 3 - 1] = arm.z;
    }
  }
  return { positions: p, edges };
}

function fractalTetra(n: number): ShapeResult {
  const verts: Array<[number, number, number]> = [];
  const seen = new Set<string>();
  const push = (v: [number, number, number]): void => {
    const k = `${v[0].toFixed(4)},${v[1].toFixed(4)},${v[2].toFixed(4)}`;
    if (!seen.has(k)) {
      seen.add(k);
      verts.push(v);
    }
  };
  type V3 = [number, number, number];
  const mid = (u: V3, v: V3): V3 => [(u[0] + v[0]) / 2, (u[1] + v[1]) / 2, (u[2] + v[2]) / 2];
  const sub = (a: V3, b: V3, c: V3, d: V3, depth: number): void => {
    if (depth === 0) {
      push(a); push(b); push(c); push(d);
      return;
    }
    const ab = mid(a, b), ac = mid(a, c), ad = mid(a, d);
    const bc = mid(b, c), bd = mid(b, d), cd = mid(c, d);
    sub(a, ab, ac, ad, depth - 1);
    sub(ab, b, bc, bd, depth - 1);
    sub(ac, bc, c, cd, depth - 1);
    sub(ad, bd, cd, d, depth - 1);
  };
  const s = 0.95 / Math.sqrt(3);
  sub([s, s, s], [-s, -s, s], [-s, s, -s], [s, -s, -s], 4);

  // равномерная выборка n вершин из решётки: структура сохраняется при любом n
  const stride = verts.length / n;
  const p = new Float32Array(n * 3);
  for (let i = 0; i < n; i += 1) {
    const v = verts[Math.floor(i * stride) % verts.length];
    p[i * 3] = v[0];
    p[i * 3 + 1] = v[1];
    p[i * 3 + 2] = v[2];
  }
  return { positions: p, edges: [] };
}

function shardField(n: number): ShapeResult {
  const p = new Float32Array(n * 3);
  const rand = rng(101);
  const shards = 6;
  const centers: Array<[number, number, number]> = [];
  for (let s = 0; s < shards; s += 1) {
    const a = (Math.PI * 2 * s) / shards + 0.4;
    const rad = s === 0 ? 0 : 0.58;
    centers.push([Math.cos(a) * rad, Math.sin(a * 1.7) * 0.42, Math.sin(a) * rad]);
  }
  for (let i = 0; i < n; i += 1) {
    const c = centers[i % shards];
    const face = Math.floor(rand() * 3); // точка на грани осколка — резкие плоскости
    const u = (rand() - 0.5) * 0.34;
    const v = (rand() - 0.5) * 0.34;
    const w = (rand() < 0.2 ? 1 : 0) * 0.16 * Math.sign(rand() - 0.5);
    p[i * 3] = clamp(c[0] + (face === 0 ? u : face === 1 ? v : w), -0.98, 0.98);
    p[i * 3 + 1] = clamp(c[1] + (face === 0 ? w : face === 1 ? u : v), -0.98, 0.98);
    p[i * 3 + 2] = clamp(c[2] + (face === 0 ? v : face === 1 ? w : u), -0.98, 0.98);
  }
  return { positions: p, edges: [] };
}

function vortex(n: number): ShapeResult {
  const p = new Float32Array(n * 3);
  for (let i = 0; i < n; i += 1) {
    const t = i / Math.max(1, n - 1);
    const rad = 0.92 * Math.pow(1 - t, 1.35) + 0.045; // сужение к горловине
    const a = t * Math.PI * 6.2;
    p[i * 3] = Math.cos(a) * rad;
    p[i * 3 + 1] = -0.9 + 1.8 * t;
    p[i * 3 + 2] = Math.sin(a) * rad;
  }
  return { positions: p, edges: [] };
}

function latticeCube(n: number): ShapeResult {
  // решётка подбирается под n: слои по z достраиваются, шаг остаётся равномерным
  const nx = 5, ny = 5;
  const nz = Math.max(2, Math.ceil(n / (nx * ny)));
  const p = new Float32Array(n * 3);
  const idx = (x: number, y: number, z: number): number => x + y * nx + z * nx * ny;
  let count = 0;
  for (let z = 0; z < nz && count < n; z += 1) {
    for (let y = 0; y < ny && count < n; y += 1) {
      for (let x = 0; x < nx && count < n; x += 1) {
        p[count * 3] = (x / (nx - 1)) * 1.7 - 0.85;
        p[count * 3 + 1] = (y / (ny - 1)) * 1.7 - 0.85;
        p[count * 3 + 2] = nz === 1 ? 0 : (z / (nz - 1)) * 1.7 - 0.85;
        count += 1;
      }
    }
  }
  const edges: Array<[number, number]> = [];
  for (let z = 0; z < nz; z += 1) {
    for (let y = 0; y < ny; y += 1) {
      for (let x = 0; x < nx; x += 1) {
        const a = idx(x, y, z);
        if (a >= n) continue;
        if (x + 1 < nx && idx(x + 1, y, z) < n) edges.push([a, idx(x + 1, y, z)]);
        if (y + 1 < ny && idx(x, y + 1, z) < n) edges.push([a, idx(x, y + 1, z)]);
        if (z + 1 < nz && idx(x, y, z + 1) < n) edges.push([a, idx(x, y, z + 1)]);
      }
    }
  }
  return { positions: p, edges };
}

function nebula(n: number): ShapeResult {
  const p = new Float32Array(n * 3);
  const rand = rng(151);
  for (let i = 0; i < n; i += 1) {
    const core = rand() < 0.62; // плотное ядро + рваная периферия
    const g = (): number => (rand() + rand() + rand()) / 3 - 0.5;
    const scale = core ? 0.3 : 0.95;
    let x = g() * scale * 2;
    const y = g() * scale * 1.7;
    let z = g() * scale * 2;
    if (!core) {
      const a = rand() * Math.PI * 2;
      const r = 0.5 + rand() * 0.48;
      x += Math.cos(a) * r;
      z += Math.sin(a) * r;
    }
    p[i * 3] = clamp(x, -0.98, 0.98);
    p[i * 3 + 1] = clamp(y, -0.98, 0.98);
    p[i * 3 + 2] = clamp(z, -0.98, 0.98);
  }
  return { positions: p, edges: [] };
}

const BUILDERS: Record<string, (n: number) => ShapeResult> = {
  sphere,
  torus,
  disc,
  helix,
  bundle,
  'bundle-broken': bundleBroken,
  'fractal-tree': (n) => growTree(n, 41, 1.0, 0.75),
  'fractal-shell': fractalShell,
  'fractal-snowflake': fractalSnowflake,
  'fractal-tetra': fractalTetra,
  'shard-field': shardField,
  vortex,
  'lattice-cube': latticeCube,
  nebula,
};

export function buildShape(topology: TopologyDatum, n: number): ShapeResult {
  const builder = BUILDERS[topology.id] ?? sphere;
  return builder(n);
}
