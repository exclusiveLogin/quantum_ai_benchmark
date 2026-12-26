/**
 * topologies.ts — 14 сборщиков фигур (spec/MATH.md §6).
 * Чистые функции: без React/DOM. Морфология параметризуется данными топологии
 * (recursionDepth / jagged / litNodes из data.json), детерминизм — через seed.
 * Форма вписана в куб ≈ единичного размера (координаты в [-0.5, 0.5]).
 */

import type { TopologyId, TopologyShape } from '../types';

/** Флаги морфологии — передаются из data.json (topologies[i]), не константы в коде. */
export interface TopologyBuildOptions {
  recursionDepth?: number; // фракталы: 5 / 4 / 4 / 4
  jagged?: boolean;        // bundle-broken: сегменты смещены, «искры» на стыках
  litNodes?: boolean;      // метка lit (на отрисовку не влияет)
}

const GOLDEN = 0.6180339887498949;
const TWO_PI = Math.PI * 2;

/** Детерминированный PRNG (mulberry32): seed — из id топологии и числа частиц. */
export function makeRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

type Builder = (pos: Float32Array, lit: boolean[], p: number, rng: () => number, opts: TopologyBuildOptions) => void;

/** Сегмент отрезка — для фракталов с распределением частиц по длине ветвей. */
interface Seg { x0: number; y0: number; z0: number; x1: number; y1: number; z1: number; }

/** Раскладывает p частиц вдоль сегментов пропорционально длине (детерминированно). */
function spreadAlongSegments(pos: Float32Array, p: number, segs: Seg[], rng: () => number): void {
  if (segs.length === 0) return;
  let total = 0;
  const lens = segs.map((s) => {
    const l = Math.hypot(s.x1 - s.x0, s.y1 - s.y0, s.z1 - s.z0);
    total += l;
    return l;
  });
  let i = 0;
  for (let k = 0; k < segs.length && i < p; k++) {
    // частицы этого сегмента: минимум 1, остальное — по доле длины
    const share = Math.max(1, Math.round((lens[k] / total) * p));
    const count = Math.min(share, p - i);
    const s = segs[k];
    for (let j = 0; j < count; j++) {
      const t = count === 1 ? 0.5 : (j + 0.5) / count + (rng() - 0.5) * (0.6 / count);
      const tt = Math.min(1, Math.max(0, t));
      pos[i * 3] = s.x0 + (s.x1 - s.x0) * tt;
      pos[i * 3 + 1] = s.y0 + (s.y1 - s.y0) * tt;
      pos[i * 3 + 2] = s.z0 + (s.z1 - s.z0) * tt;
      i++;
    }
  }
  // если доля округлила в минус — добираем последние частицы на последнем сегменте
  const last = segs[segs.length - 1];
  for (; i < p; i++) {
    pos[i * 3] = last.x1;
    pos[i * 3 + 1] = last.y1;
    pos[i * 3 + 2] = last.z1;
  }
}

/** Точки на сфере по золотой спирали (равномерно, без полос) в диапазоне индексов. */
function fibonacciSphereInto(pos: Float32Array, offset: number, count: number, radius: number): void {
  for (let j = 0; j < count; j++) {
    const y = count === 1 ? 0 : 1 - (2 * (j + 0.5)) / count;
    const r = Math.sqrt(Math.max(0, 1 - y * y));
    const phi = (j + 0.5) * TWO_PI * (1 / GOLDEN - 1);
    const i = offset + j;
    pos[i * 3] = Math.cos(phi) * r * radius;
    pos[i * 3 + 1] = y * radius;
    pos[i * 3 + 2] = Math.sin(phi) * r * radius;
  }
}

/** Код Мортон (z-order) по квантованным координатам: близкие по коду — близкие в Space. */
function mortonCode(x: number, y: number, z: number, bits: number): number {
  const q = (v: number) => Math.min((1 << bits) - 1, Math.max(0, Math.floor((v + 0.5) * (1 << bits))));
  const qx = q(x), qy = q(y), qz = q(z);
  let code = 0;
  for (let b = bits - 1; b >= 0; b--) {
    code |= ((qx >>> b) & 1) << (3 * b + 2);
    code |= ((qy >>> b) & 1) << (3 * b + 1);
    code |= ((qz >>> b) & 1) << (3 * b);
  }
  return code;
}

/** Перенумеровывает точки так, чтобы соседние индексы были пространственно близки
 *  (порядок Мортон) — кластеры k=floor(i·N/P) занимают связные компактные области. */
function mortonOrder(pos: Float32Array, p: number): void {
  const codes = new Float64Array(p);
  for (let i = 0; i < p; i++) codes[i] = mortonCode(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2], 8);
  const order = Array.from({ length: p }, (_, i) => i).sort((a, b) => codes[a]! - codes[b]!);
  const tmp = Float32Array.from(pos);
  for (let i = 0; i < p; i++) {
    pos[i * 3] = tmp[order[i]! * 3];
    pos[i * 3 + 1] = tmp[order[i]! * 3 + 1];
    pos[i * 3 + 2] = tmp[order[i]! * 3 + 2];
  }
}

// ── 1. шар: равномерная поверхность сферы ──────────────────────────────────
// Точки — золотая спираль (равномерность без полос, MATH §6), но ПОРЯДОК индексов
// — мортоновский: соседние индексы соседни и по месту, чтобы кластеры
// k=floor(i·N/P) занимали связную область, а не разматывались по всей сфере.
const buildSphere: Builder = (pos, _lit, p) => {
  fibonacciSphereInto(pos, 0, p, 0.5);
  mortonOrder(pos, p);
};

// ── 2. тор: кольцо в плоскости XZ, видно как «бублик» ────────────────────────
const buildTorus: Builder = (pos, _lit, p) => {
  const R = 0.34; // радиус кольца
  const r = 0.13; // радиус трубки
  for (let i = 0; i < p; i++) {
    // по кольцу — равномерно и монотонно (соседние индексы рядом на кольце),
    // по трубке — золотое вращение (покрытие без полос)
    const u = (i / p) * TWO_PI;
    const v = i * TWO_PI * (GOLDEN + 0.1);
    const cr = R + r * Math.cos(v);
    pos[i * 3] = cr * Math.cos(u);
    pos[i * 3 + 1] = r * Math.sin(v);
    pos[i * 3 + 2] = cr * Math.sin(u);
  }
};

// ── 3. диск: плоская спираль в XZ, видна почти сверху ────────────────────────
const buildDisc: Builder = (pos, _lit, p, rng) => {
  // витков достаточно, чтобы соседние индексы были соседними и по дуге, и по радиусу
  const turns = Math.max(6, Math.round(p / 12));
  for (let i = 0; i < p; i++) {
    const t = (i + 0.5) / p;
    const rad = 0.48 * Math.sqrt(t);
    const th = t * turns * TWO_PI;
    pos[i * 3] = Math.cos(th) * rad;
    pos[i * 3 + 1] = (rng() - 0.5) * 0.012; // практически плоский
    pos[i * 3 + 2] = Math.sin(th) * rad;
  }
};

// ── 4. двойная спираль: две нити, смещённые на пол-оборота ──────────────────
const buildHelix: Builder = (pos, _lit, p) => {
  for (let i = 0; i < p; i++) {
    const strand = i < p / 2 ? 0 : 1; // непрерывный блок индексов — нить цела
    const t = (i % Math.ceil(p / 2) + 0.5) / Math.ceil(p / 2);
    const th = t * 5.5 * Math.PI + strand * Math.PI;
    pos[i * 3] = 0.26 * Math.cos(th);
    pos[i * 3 + 1] = -0.45 + 0.9 * t;
    pos[i * 3 + 2] = 0.26 * Math.sin(th);
  }
};

// ── 5. пучок: плотный рой вдоль общей оси Y ──────────────────────────────────
const FIBERS = 9;
const buildBundle: Builder = (pos, lit, p, rng, opts) => {
  for (let i = 0; i < p; i++) {
    const fiber = Math.min(FIBERS - 1, Math.floor((i * FIBERS) / p));
    const fa = (fiber / FIBERS) * TWO_PI;
    const fr = 0.11 * Math.sqrt((fiber + 0.5) / FIBERS);
    const t = (i % Math.ceil(p / FIBERS) + 0.5) / Math.ceil(p / FIBERS);
    pos[i * 3] = Math.cos(fa) * fr + (rng() - 0.5) * 0.035;
    pos[i * 3 + 1] = -0.45 + 0.9 * t;
    pos[i * 3 + 2] = Math.sin(fa) * fr + (rng() - 0.5) * 0.035;
    if (opts.litNodes) lit[i] = i % 19 === 0; // метка lit — по флагу данных
  }
};

// ── 6. ломанный пучок: сегменты смещены с оси, «искры» на стыках ────────────
const SEGMENTS = 7;
const buildBundleBroken: Builder = (pos, lit, p, rng, opts) => {
  const offs: [number, number][] = [];
  for (let s = 0; s < SEGMENTS; s++) offs.push([(rng() - 0.5) * 0.2, (rng() - 0.5) * 0.2]);
  for (let i = 0; i < p; i++) {
    const t = (i + 0.5) / p;
    const seg = Math.min(SEGMENTS - 1, Math.floor(t * SEGMENTS));
    const fiber = Math.min(FIBERS - 1, Math.floor(((i % Math.ceil(p / FIBERS)) * FIBERS) / Math.ceil(p / FIBERS)));
    const fa = (fiber / FIBERS) * TWO_PI;
    const fr = 0.09 * Math.sqrt((fiber + 0.5) / FIBERS);
    pos[i * 3] = Math.cos(fa) * fr + offs[seg][0];
    pos[i * 3 + 1] = -0.45 + 0.9 * t;
    pos[i * 3 + 2] = Math.sin(fa) * fr + offs[seg][1];
    // искры: частицы у стыков сегментов (флаг jagged из data.json)
    if (opts.jagged) {
      const f = t * SEGMENTS - seg;
      lit[i] = f < 0.08 || f > 0.92;
    }
  }
};

// ── 7. фрактальное дерево: рекурсия, ветви короче к концам ───────────────────
function treeSegments(depth: number): Seg[] {
  const segs: Seg[] = [];
  const branch = (x: number, y: number, z: number, dx: number, dy: number, dz: number, len: number, level: number) => {
    const x1 = x + dx * len;
    const y1 = y + dy * len;
    const z1 = z + dz * len;
    segs.push({ x0: x, y0: y, z0: z, x1, y1, z1 });
    if (level >= depth) return;
    // три ветви: вокруг оси ветви с азимутом 0/120/240 и раскрытием ~35°
    for (let c = 0; c < 3; c++) {
      const az = (c / 3) * TWO_PI + level * 0.7;
      // ортонормальный базис вокруг dir: e1 = normalize(cross(dir, ref))
      const ax = Math.abs(dy) < 0.9 ? 0 : 1;
      const rx = ax === 0 ? 0 : 1, ry = ax === 0 ? 1 : 0, rz = 0;
      let e1x = dy * rz - dz * ry;
      let e1y = dz * rx - dx * rz;
      let e1z = dx * ry - dy * rx;
      const cl = Math.hypot(e1x, e1y, e1z) || 1;
      e1x /= cl; e1y /= cl; e1z /= cl;
      // e2 = cross(dir, e1)
      const e2x = dy * e1z - dz * e1y;
      const e2y = dz * e1x - dx * e1z;
      const e2z = dx * e1y - dy * e1x;
      const spread = 0.62; // ~35°
      const nx = dx * Math.cos(spread) + (e1x * Math.cos(az) + e2x * Math.sin(az)) * Math.sin(spread);
      const ny = dy * Math.cos(spread) + (e1y * Math.cos(az) + e2y * Math.sin(az)) * Math.sin(spread);
      const nz = dz * Math.cos(spread) + (e1z * Math.cos(az) + e2z * Math.sin(az)) * Math.sin(spread);
      const nl = Math.hypot(nx, ny, nz) || 1;
      branch(x1, y1, z1, nx / nl, ny / nl, nz / nl, len * 0.62, level + 1);
    }
  };
  branch(0, -0.45, 0, 0, 1, 0, 0.3, 0);
  return segs;
}

function makeRecursiveSegBuilder(pick: (depth: number) => Seg[]): Builder {
  return (pos, _lit, p, rng, opts) => {
    const depth = opts.recursionDepth ?? 4;
    spreadAlongSegments(pos, p, pick(depth), rng);
  };
}

const buildFractalTree: Builder = makeRecursiveSegBuilder(treeSegments);

// ── 8. фрактальная оболочка: вложенные сферы, каждая вдвое меньше ───────────
const buildFractalShell: Builder = (pos, _lit, p) => {
  // доли частиц — по площади сфер (r^2), r_k = 0.5 / 2^k
  const shells = 4;
  let total = 0;
  const weights: number[] = [];
  for (let k = 0; k < shells; k++) {
    const w = 1 / Math.pow(4, k);
    weights.push(w);
    total += w;
  }
  let i = 0;
  for (let k = 0; k < shells; k++) {
    const count = k === shells - 1 ? p - i : Math.max(1, Math.round((weights[k] / total) * p));
    const used = Math.min(count, p - i);
    fibonacciSphereInto(pos, i, used, 0.5 / Math.pow(2, k));
    i += used;
  }
};

// ── 9. фрактальная снежинка: шестилучевая звезда с рекурсивными ветвями ─────
function snowflakeSegments(depth: number): Seg[] {
  const segs: Seg[] = [];
  const arm = (x0: number, z0: number, ang: number, len: number, level: number) => {
    const x1 = x0 + Math.cos(ang) * len;
    const z1 = z0 + Math.sin(ang) * len;
    segs.push({ x0, y0: 0, z0, x1, y1: 0, z1 });
    if (level >= depth) return;
    const bx = x0 + Math.cos(ang) * len * 0.55;
    const bz = z0 + Math.sin(ang) * len * 0.55;
    arm(bx, bz, ang + 0.72, len * 0.45, level + 1);
    arm(bx, bz, ang - 0.72, len * 0.45, level + 1);
  };
  for (let k = 0; k < 6; k++) arm(0, 0, (k / 6) * TWO_PI, 0.24, 0);
  return segs;
}

const buildFractalSnowflake: Builder = makeRecursiveSegBuilder(snowflakeSegments);

// ── 10. фрактальный тетраэдр: серпинский, chaos game (детерминированный) ────
const buildFractalTetra: Builder = (pos, _lit, p, rng, opts) => {
  const s = 0.29; // вершины правильного тетраэдра, описанная окружность ≈ 0.5
  const verts = [
    [s, s, s], [s, -s, -s], [-s, s, -s], [-s, -s, s],
  ];
  const depth = opts.recursionDepth ?? 4;
  let cx = 0, cy = 0, cz = 0;
  // прогрев: depth*3 итераций chaos game — эквивалент subdivision той же глубины
  for (let k = 0; k < depth * 3; k++) {
    const v = verts[k & 3];
    cx = (cx + v[0]) / 2; cy = (cy + v[1]) / 2; cz = (cz + v[2]) / 2;
  }
  for (let i = 0; i < p; i++) {
    const v = verts[Math.floor(rng() * 4) % 4];
    cx = (cx + v[0]) / 2; cy = (cy + v[1]) / 2; cz = (cz + v[2]) / 2;
    pos[i * 3] = cx; pos[i * 3 + 1] = cy; pos[i * 3 + 2] = cz;
  }
};

// ── 11. поле осколков: плотные сгустки + редкие точки между ними ────────────
const SHARDS = 8;
const buildShardField: Builder = (pos, _lit, p, rng) => {
  const centers: [number, number, number][] = [];
  for (let k = 0; k < SHARDS; k++) {
    const u = rng() * 2 - 1;
    const th = rng() * TWO_PI;
    const rr = 0.4 * Math.cbrt(rng());
    const q = Math.sqrt(1 - u * u);
    centers.push([rr * q * Math.cos(th), rr * u * 0.8, rr * q * Math.sin(th)]);
  }
  for (let i = 0; i < p; i++) {
    if (i % 7 === 6) {
      // редкие «межсгустковые» точки — под длинные связи
      const u = rng() * 2 - 1;
      const th = rng() * TWO_PI;
      const rr = 0.3 + 0.18 * rng();
      const q = Math.sqrt(Math.max(0, 1 - u * u));
      pos[i * 3] = rr * q * Math.cos(th);
      pos[i * 3 + 1] = rr * u;
      pos[i * 3 + 2] = rr * q * Math.sin(th);
    } else {
      const c = centers[Math.min(SHARDS - 1, Math.floor((i * SHARDS) / p))];
      // гауссов сгусток (сумма равномерных)
      const g = () => (rng() + rng() + rng() - 1.5) * 0.055;
      pos[i * 3] = c[0] + g();
      pos[i * 3 + 1] = c[1] + g();
      pos[i * 3 + 2] = c[2] + g();
    }
  }
};

// ── 12. вихрь: воронка, сходящаяся к горловине ───────────────────────────────
const buildVortex: Builder = (pos, _lit, p, rng) => {
  for (let i = 0; i < p; i++) {
    const t = (i + 0.5) / p;                    // 0 — горловина, 1 — край
    const rad = 0.05 + 0.43 * Math.pow(t, 1.55);
    const th = i * TWO_PI * 2.7 + t * 4;
    pos[i * 3] = Math.cos(th) * rad;
    pos[i * 3 + 1] = -0.45 + 0.9 * t + (rng() - 0.5) * 0.02;
    pos[i * 3 + 2] = Math.sin(th) * rad;
  }
};

// ── 13. решётка: 3D-сетка, рёбра строго по осям ──────────────────────────────
const buildLattice: Builder = (pos, _lit, p) => {
  const side = Math.max(2, Math.ceil(Math.cbrt(p)));
  const span = 0.9;
  const step = span / (side - 1);
  for (let i = 0; i < p; i++) {
    const gx = i % side;
    const gy = Math.floor(i / side) % side;
    const gz = Math.floor(i / (side * side));
    pos[i * 3] = -span / 2 + gx * step;
    pos[i * 3 + 1] = -span / 2 + Math.min(gy, side - 1) * step;
    pos[i * 3 + 2] = -span / 2 + Math.min(gz, side - 1) * step;
  }
};

// ── 14. туманность: плотное ядро, рыхлый рваный край ─────────────────────────
const buildNebula: Builder = (pos, _lit, p, rng) => {
  for (let i = 0; i < p; i++) {
    const u = (i + 0.5) / p;               // упорядочено по радиусу → кластеры = слои
    const ragged = 1 + (rng() - 0.5) * 0.7; // рваный край
    const rad = 0.5 * Math.pow(u, 2.2) * ragged;
    const ct = rng() * 2 - 1;
    const th = rng() * TWO_PI;
    const st = Math.sqrt(Math.max(0, 1 - ct * ct));
    pos[i * 3] = rad * st * Math.cos(th);
    pos[i * 3 + 1] = rad * ct * 0.85;
    pos[i * 3 + 2] = rad * st * Math.sin(th);
  }
};

const BUILDERS: Record<TopologyId, Builder> = {
  sphere: buildSphere,
  torus: buildTorus,
  disc: buildDisc,
  helix: buildHelix,
  bundle: buildBundle,
  'bundle-broken': buildBundleBroken,
  'fractal-tree': buildFractalTree,
  'fractal-shell': buildFractalShell,
  'fractal-snowflake': buildFractalSnowflake,
  'fractal-tetra': buildFractalTetra,
  'shard-field': buildShardField,
  vortex: buildVortex,
  'lattice-cube': buildLattice,
  nebula: buildNebula,
};

/**
 * Собирает фигуру топологии: позиции xyz×P и метки lit.
 * depth/jagged/litNodes приходят из data.json (Topología), не зашиты в коде.
 */
export function buildTopology(id: TopologyId, particleCount: number, opts: TopologyBuildOptions = {}): TopologyShape {
  const p = Math.max(1, Math.floor(particleCount));
  const positions = new Float32Array(p * 3);
  const lit: boolean[] = new Array(p).fill(false);
  const rng = makeRng(hashString(id) ^ Math.imul(p, 2654435761));
  BUILDERS[id](positions, lit, p, rng, opts);
  return { positions, lit };
}