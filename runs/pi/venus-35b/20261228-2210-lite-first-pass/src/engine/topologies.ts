/**
 * Морфология 14 топологий (spec/MATH.md §6).
 *
 * Каждая функция раскладывает n частиц в фигуру единичного размера
 * (вписана в куб [-1,1]). Раскладки детерминированы по (topologyId, i):
 * один и тот же частица занимает одну и ту же точку — за счёт этого
 * морфинг является плавной интерполяцией, а не перескоком.
 *
 * Фракталы (дерево, снежинка, тетраэдр) — настоящая рекурсия:
 * порождаются сегменты/вершины по глубине, а не случайным разбросом.
 */
import { TAU, GOLDEN_ANGLE, hash3 } from './color';
import type { Vec3 } from './scene-math';

/** Раскладка одной топологии; out заполняется по индексу i из n. */
export function shapePosition(topologyId: string, i: number, n: number, out: Vec3): Vec3 {
  switch (topologyId) {
    case 'sphere': return sphere(i, n, out);
    case 'torus': return torus(i, n, out);
    case 'disc': return disc(i, n, out);
    case 'helix': return helix(i, n, out);
    case 'bundle': return bundle(i, n, out, false);
    case 'bundle-broken': return bundle(i, n, out, true);
    case 'fractal-tree': return fractalTree(i, n, out);
    case 'fractal-shell': return fractalShell(i, n, out);
    case 'fractal-snowflake': return fractalSnowflake(i, n, out);
    case 'fractal-tetra': return fractalTetra(i, n, out);
    case 'shard-field': return shardField(i, n, out);
    case 'vortex': return vortex(i, n, out);
    case 'lattice-cube': return lattice(i, n, out);
    case 'nebula': return nebula(i, n, out);
    default: return sphere(i, n, out);
  }
}

// ---------- базовые ----------

/** Равномерная сфера по золотому углу (без полос и сгустков). */
function sphere(i: number, n: number, out: Vec3): Vec3 {
  const y = 1 - (2 * (i + 0.5)) / n;
  const r = Math.sqrt(Math.max(0, 1 - y * y));
  const a = i * GOLDEN_ANGLE;
  out[0] = r * Math.cos(a);
  out[1] = y;
  out[2] = r * Math.sin(a);
  return out;
}

/** Тор в плоскости XZ: при вращении вокруг Y читается как бублик. */
function torus(i: number, _n: number, out: Vec3): Vec3 {
  const R = 0.74;
  const r = 0.33;
  const u = i * GOLDEN_ANGLE * 1.017;
  const v = i * GOLDEN_ANGLE * 3.713;
  const w = R + r * Math.cos(v);
  out[0] = w * Math.cos(u);
  out[1] = r * Math.sin(v) * 0.9;
  out[2] = w * Math.sin(u);
  return out;
}

/** Плоская спираль (диск), почти сверху. */
function disc(i: number, n: number, out: Vec3): Vec3 {
  const t = (i + 0.5) / n;
  // золотой угол: 2.618*GOLDEN_ANGLE ≈ 2π — спираль вырождалась в отрезок
  const a = i * GOLDEN_ANGLE;
  const r = 0.12 + 0.88 * Math.sqrt(t);
  out[0] = r * Math.cos(a);
  out[1] = 0.02 * Math.sin(i * 1.7);
  out[2] = r * Math.sin(a);
  return out;
}

/** Двойная спираль: две нити, смещённые на пол-оборота. */
function helix(i: number, n: number, out: Vec3): Vec3 {
  const strand = i % 2;
  const k = (i - strand) / 2;
  const half = Math.max(1, Math.floor(n / 2));
  const t = k / half;
  const a = t * Math.PI * 7 + strand * Math.PI;
  const r = 0.4 + 0.1 * Math.sin(t * Math.PI * 3);
  out[0] = r * Math.cos(a);
  out[1] = -1 + 2 * t;
  out[2] = r * Math.sin(a);
  return out;
}

/** Плотный рой вытянут вдоль оси Y; broken=true — сегменты смещены с оси. */
function bundle(i: number, _n: number, out: Vec3, broken: boolean): Vec3 {
  const y = -0.95 + 1.9 * ((i * 0.6180339887) % 1);
  const ang = hash3(i, 7, 1) * TAU;
  const rad = 0.3 * Math.sqrt(hash3(i, 3, 5));
  let x = rad * Math.cos(ang) + 0.08 * Math.sin(y * 2.2);
  let z = rad * Math.sin(ang);
  if (broken) {
    const seg = Math.floor(((i * 0.6180339887) % 1) * 6);
    const off = (seg % 2 === 0 ? 1 : -1) * 0.17 * (0.6 + 0.4 * hash3(seg, 11, 3));
    x += off;
    z += off * 0.4;
  }
  out[0] = x;
  out[1] = y;
  out[2] = z;
  return out;
}

// ---------- фракталы ----------

interface Seg { a: Vec3; b: Vec3; len: number }

/** Рекурсивный TREE: ветви короче к концам, 5 уровней. */
function buildTree(segments: Seg[], a: Vec3, dir: Vec3, len: number, depth: number, spread: number): void {
  if (depth <= 0 || len < 0.05) return;
  const b: Vec3 = [a[0] + dir[0] * len, a[1] + dir[1] * len, a[2] + dir[2] * len];
  segments.push({ a: [...a] as Vec3, b, len });
  const children = depth >= 4 ? 3 : 2;
  for (let c = 0; c < children; c++) {
    const tilt = spread * (c / (children - 1) - 0.5) * 2;
    const nd: Vec3 = [
      dir[0] + tilt * 0.55,
      dir[1] + 0.22,
      dir[2] + (c === 1 ? -1 : c === 0 ? 1 : 0.2) * spread * 0.5,
    ];
    const nl = Math.hypot(nd[0], nd[1], nd[2]);
    nd[0] /= nl; nd[1] /= nl; nd[2] /= nl;
    buildTree(segments, b, nd, len * (0.66 + 0.06 * ((c % 2))), depth - 1, spread * 0.92);
  }
}

let TREE_SEGS: Seg[] | null = null;
function treeSegments(): Seg[] {
  if (!TREE_SEGS) {
    TREE_SEGS = [];
    buildTree(TREE_SEGS, [0, -1, 0], [0, 1, 0], 0.62, 5, 1.0);
  }
  return TREE_SEGS;
}

function fractalTree(i: number, n: number, out: Vec3): Vec3 {
  const segs = treeSegments();
  let total = 0;
  for (const s of segs) total += s.len;
  let target = ((i + 0.37) / n) * total;
  let s = segs[0];
  for (const cand of segs) {
    if (target <= cand.len) { s = cand; break; }
    target -= cand.len;
  }
  const t = s.len > 0 ? target / s.len : 0;
  const j = 0.025;
  out[0] = s.a[0] + (s.b[0] - s.a[0]) * t + (hash3(i, 1, 2) - 0.5) * j;
  out[1] = s.a[1] + (s.b[1] - s.a[1]) * t + (hash3(i, 2, 3) - 0.5) * j;
  out[2] = s.a[2] + (s.b[2] - s.a[2]) * t + (hash3(i, 3, 4) - 0.5) * j;
  return out;
}

/** Вложенные сферы: r_k = 2^-k, вес каждой — площадь поверхности. */
function fractalShell(i: number, n: number, out: Vec3): Vec3 {
  const shells = 4;
  const weights: number[] = [];
  let sum = 0;
  for (let k = 0; k < shells; k++) {
    const r = Math.pow(0.5, k);
    weights.push(r * r);
    sum += r * r;
  }
  let pick = hash3(i, 5, 9) * sum;
  let k = 0;
  while (k < shells - 1 && pick > weights[k]) { pick -= weights[k]; k++; }
  const r = Math.pow(0.5, k);
  const y = 1 - (2 * (i + 0.5)) / n;
  const rr = Math.sqrt(Math.max(0, 1 - y * y));
  const a = i * GOLDEN_ANGLE + k * 1.3;
  out[0] = rr * Math.cos(a) * r;
  out[1] = y * r;
  out[2] = rr * Math.sin(a) * r;
  return out;
}

/** Шестилучевая звезда с рекурсивными ветвями (глубина 4). */
let SNOW_SEGS: Seg[] | null = null;
function buildSnow(depth: number, a: Vec3, dir: Vec3, len: number, out: Seg[]): void {
  if (depth <= 0 || len < 0.06) return;
  const b: Vec3 = [a[0] + dir[0] * len, a[1] + dir[1] * len, a[2] + dir[2] * len];
  out.push({ a: [...a] as Vec3, b, len });
  const side: Vec3 = [-dir[1], dir[0], 0];
  for (const s of [1, -1]) {
    const d: Vec3 = [
      dir[0] * 0.55 + side[0] * 0.75 * s,
      dir[1] * 0.55 + side[1] * 0.75 * s,
      0,
    ];
    const nl = Math.hypot(d[0], d[1], d[2]);
    buildSnow(depth - 1, b, [d[0] / nl, d[1] / nl, 0], len * 0.45, out);
  }
  buildSnow(depth - 1, b, [dir[0] * 0.94, dir[1] * 0.94, 0], len * 0.5, out);
}
function snowSegments(): Seg[] {
  if (!SNOW_SEGS) {
    SNOW_SEGS = [];
    for (let arm = 0; arm < 6; arm++) {
      const a = (arm * TAU) / 6;
      buildSnow(4, [0, 0, 0], [Math.cos(a), Math.sin(a), 0], 0.42, SNOW_SEGS);
    }
  }
  return SNOW_SEGS;
}

function fractalSnowflake(i: number, n: number, out: Vec3): Vec3 {
  const segs = snowSegments();
  let total = 0;
  for (const s of segs) total += s.len;
  let target = ((i + 0.41) / n) * total;
  let s = segs[0];
  for (const cand of segs) {
    if (target <= cand.len) { s = cand; break; }
    target -= cand.len;
  }
  const t = s.len > 0 ? target / s.len : 0;
  out[0] = s.a[0] + (s.b[0] - s.a[0]) * t;
  out[1] = s.a[1] + (s.b[1] - s.a[1]) * t;
  out[2] = (hash3(i, 8, 2) - 0.5) * 0.03;
  return out;
}

/** Тетраэдр Серпинского: 4^depth малых тетраэдров, рекурсивная схема. */
const TETRA_V: Vec3[] = [
  [0, 1.05, 0],
  [-0.95, -0.55, 0.78],
  [0.95, -0.55, 0.78],
  [0, -0.55, -1.05],
];
interface TetraRef { c: Vec3; v: Vec3[] }
let TETRA_REFS: TetraRef[] | null = null;
function tetraRefs(): TetraRef[] {
  if (!TETRA_REFS) {
    TETRA_REFS = [{ c: [0, 0, 0], v: TETRA_V.map((p) => [...p] as Vec3) }];
    for (let d = 1; d <= 4; d++) {
      const next: TetraRef[] = [];
      for (const t of TETRA_REFS) {
        for (let k = 0; k < 4; k++) {
          // вершины малого тетраэдра — серые середины рёбер от вершин t.v[k] к его центру
          const verts: Vec3[] = [];
          for (let e = 0; e < 4; e++) {
            const corner = t.v[e];
            verts.push([(corner[0] + t.v[k][0]) / 2, (corner[1] + t.v[k][1]) / 2, (corner[2] + t.v[k][2]) / 2]);
          }
          const center: Vec3 = [0, 0, 0];
          for (const vv of verts) { center[0] += vv[0] / 4; center[1] += vv[1] / 4; center[2] += vv[2] / 4; }
          next.push({ c: center, v: verts });
        }
      }
      TETRA_REFS = next;
    }
  }
  return TETRA_REFS;
}

function fractalTetra(i: number, _n: number, out: Vec3): Vec3 {
  const refs = tetraRefs();
  const idx = Math.floor(hash3(i, 13, 7) * refs.length) % refs.length;
  const t = refs[idx];
  // случайная барицентрическая точка внутри малого тетраэдра
  let a = hash3(i, 17, 3), b = hash3(i, 19, 5), c = hash3(i, 23, 7);
  if (a + b + c > 1) { a = 1 - a; b = 1 - b; c = 1 - c; }
  const d = 1 - a - b - c;
  out[0] = t.v[0][0] * d + t.v[1][0] * a + t.v[2][0] * b + t.v[3][0] * c;
  out[1] = t.v[0][1] * d + t.v[1][1] * a + t.v[2][1] * b + t.v[3][1] * c;
  out[2] = t.v[0][2] * d + t.v[1][2] * a + t.v[2][2] * b + t.v[3][2] * c;
  return out;
}

// ---------- прочее ----------

/** Плотные сгустки осколков + редкие длинные связи. */
function shardField(i: number, _n: number, out: Vec3): Vec3 {
  const clusters = 7;
  const c = Math.floor(hash3(i, 31, 11) * clusters) % clusters;
  const ca = (c * TAU) / clusters + 0.4;
  const cr = 0.35 + 0.45 * hash3(c, 7, 2);
  const cx = Math.cos(ca) * cr;
  const cz = Math.sin(ca) * cr;
  const cy = (hash3(c, 5, 3) - 0.5) * 0.9;
  const spread = 0.05 + 0.1 * hash3(i, 2, 5);
  out[0] = cx + (hash3(i, 41, 1) - 0.5) * 2 * spread;
  out[1] = cy + (hash3(i, 43, 2) - 0.5) * 2 * spread;
  out[2] = cz + (hash3(i, 47, 3) - 0.5) * 2 * spread;
  return out;
}

/** Воронка, сходящаяся к горловине. */
function vortex(i: number, n: number, out: Vec3): Vec3 {
  const t = (i + 0.5) / n;
  const a = i * GOLDEN_ANGLE * 2.317 + t * 5;
  const r = 0.06 + 0.94 * Math.pow(t, 1.55);
  const y = -0.95 + 1.9 * t;
  out[0] = r * Math.cos(a);
  out[1] = y + 0.05 * Math.sin(a * 2);
  out[2] = r * Math.sin(a);
  return out;
}

/** Трёхмерная сетка с рёбрами по осям. */
function lattice(i: number, n: number, out: Vec3): Vec3 {
  const g = Math.max(4, Math.round(Math.cbrt(n)));
  const gx = i % g;
  const gy = Math.floor(i / g) % g;
  const gz = Math.floor(i / (g * g)) % g;
  const s = 1.55 / (g - 1);
  out[0] = (gx - (g - 1) / 2) * s;
  out[1] = (gy - (g - 1) / 2) * s;
  out[2] = (gz - (g - 1) / 2) * s;
  return out;
}

/** Плотное ядро и рыхлый рваный край. */
function nebula(i: number, _n: number, out: Vec3): Vec3 {
  const u = hash3(i, 61, 13);
  const r = 0.12 + 0.92 * u * u;
  const theta = hash3(i, 67, 17) * TAU;
  const phi = Math.acos(2 * hash3(i, 71, 19) - 1);
  out[0] = r * Math.sin(phi) * Math.cos(theta);
  out[1] = r * Math.cos(phi) * 0.72;
  out[2] = r * Math.sin(phi) * Math.sin(theta);
  return out;
}

/** Искры для «ломаного пучка»: точки на стыках сегментов. */
export function sparkPositions(i: number, n: number, out: Vec3): Vec3 {
  const t = (i + 0.5) / n;
  const y = -0.95 + 1.9 * ((Math.floor(t * 6) + 0.5) / 6);
  const seg = Math.floor(t * 6);
  const off = (seg % 2 === 0 ? 1 : -1) * 0.17 * (0.6 + 0.4 * hash3(seg, 11, 3));
  const a = hash3(i, 91, 7) * TAU;
  const rad = 0.3 * Math.sqrt(hash3(i, 93, 9));
  out[0] = rad * Math.cos(a) + 0.08 * Math.sin(y * 2.2) + off;
  out[1] = y;
  out[2] = rad * Math.sin(a) + off * 0.4;
  return out;
}
