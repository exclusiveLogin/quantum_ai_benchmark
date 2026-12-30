/**
 * Генераторы топологий — 14 чистых функций (particleCount, seed) → Vec3[].
 *
 * Точки лежат в единичном кубе [-0.5, 0.5]³ (фигура вписана по самому длинному
 * измерению, с запасом ~6%). Все функции детерминированы при фиксированном
 * seed: один и тот же вызов даёт одну и ту же раскладку (чистота — без DOM,
 * React и побочных эффектов).
 *
 * Точки упорядочены по ключу Мортона: соседние по пространству точки получают
 * соседние индексы, поэтому сплошной блок индексов k = floor(i * nodeCount /
 * particleCount) соответствует связной области фигуры (кластер узла). Без
 * этой сортировки кластеры перемешивались бы и приборы показывали бы чушь.
 *
 * ids функций и реестра совпадают с data.json / spec/settings.json (fractal-tetra
 * — id тетраэдра; «sierpinski-tetra» — это его подпись, не id).
 */
import type { TopologyId, TopologyGenerator, Vec3 } from './types';

const TAU = Math.PI * 2;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

/** Детерминированный PRNG (mulberry32): один seed даёт одну раскладку. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Длина отрезка от → to. */
function segmentLength(from: Vec3, to: Vec3): number {
  return Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z);
}

/**
 * Приведение точек к единичному кубу: сдвиг в центр, единичный масштаб по
 * самому длинному измерению (0.94 — запас ~6% от границы куба).
 */
function fitToUnitCube(points: Vec3[]): Vec3[] {
  if (points.length === 0) return points;
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
    if (p.z < minZ) minZ = p.z;
    if (p.z > maxZ) maxZ = p.z;
  }
  const span = Math.max(maxX - minX, maxY - minY, maxZ - minZ);
  const scale = span > 0 ? 0.94 / span : 1;
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const cz = (minZ + maxZ) / 2;
  return points.map((p) => ({
    x: (p.x - cx) * scale,
    y: (p.y - cy) * scale,
    z: (p.z - cz) * scale,
  }));
}

/**
 * Ключ Мортона: точки рядом в пространстве получают близкие ключи.
 * Квантование до [0, 2^10) по каждой оси, биты чередуются (x, y, z).
 */
function mortonKey(p: Vec3): number {
  const bits = 10;
  const scale = (1 << bits) - 1;
  const toQ = (v: number): number => {
    const n = Math.round(((v + 0.5) / 1) * scale);
    return Math.max(0, Math.min(scale, n));
  };
  const qx = toQ(p.x);
  const qy = toQ(p.y);
  const qz = toQ(p.z);
  let key = 0;
  for (let i = 0; i < bits; i++) {
    key |= ((qx >> i) & 1) << (3 * i);
    key |= ((qy >> i) & 1) << (3 * i + 1);
    key |= ((qz >> i) & 1) << (3 * i + 2);
  }
  return key;
}

/** Сортировка точек по ключу Мортона: индексные блоки = связные области. */
function orderPoints(points: Vec3[]): Vec3[] {
  return points.slice().sort((a, b) => mortonKey(a) - mortonKey(b));
}

/** Финальный шаг каждого генератора: вписать в куб и упорядочить. */
function finalize(points: Vec3[]): Vec3[] {
  return orderPoints(fitToUnitCube(points));
}

/**
 * Распределение частиц по отрезкам (ветви, сегменты) с весом по длине:
 * крупнейший остаток — остаток точек уходит в отрезки с наибольшей дробной частью.
 */
function distributeAlongSegments(
  segments: { from: Vec3; to: Vec3 }[],
  particleCount: number,
): Vec3[] {
  const lengths = segments.map((s) => segmentLength(s.from, s.to));
  const total = lengths.reduce((sum, l) => sum + l, 0);
  if (total <= 0 || particleCount <= 0) return [];
  const counts = lengths.map((l) => Math.floor((l / total) * particleCount));
  let assigned = counts.reduce((sum, c) => sum + c, 0);
  let remaining = particleCount - assigned;
  const order = lengths
    .map((l, i) => ({ i, frac: (l / total) * particleCount - counts[i] }))
    .sort((a, b) => b.frac - a.frac);
  for (let k = 0; k < remaining; k++) counts[order[k % order.length].i]++;

  const points: Vec3[] = [];
  for (let i = 0; i < segments.length; i++) {
    const n = counts[i];
    for (let j = 0; j < n; j++) {
      const t = (j + 0.5) / n;
      points.push({
        x: segments[i].from.x + (segments[i].to.x - segments[i].from.x) * t,
        y: segments[i].from.y + (segments[i].to.y - segments[i].from.y) * t,
        z: segments[i].from.z + (segments[i].to.z - segments[i].from.z) * t,
      });
    }
  }
  return points;
}

/** Случайный вектор, перпендикулярный dir (для поворота ветвей). */
function randomPerpendicular(dir: Vec3, rand: () => number): Vec3 {
  const rx = rand() * 2 - 1;
  const ry = rand() * 2 - 1;
  const rz = rand() * 2 - 1;
  const cx = dir.y * rz - dir.z * ry;
  const cy = dir.z * rx - dir.x * rz;
  const cz = dir.x * ry - dir.y * rx;
  const len = Math.hypot(cx, cy, cz);
  if (len < 1e-6) return { x: 1, y: 0, z: 0 };
  return { x: cx / len, y: cy / len, z: cz / len };
}

/** Поворот вектора вокруг оси (формула Родрига). */
function rotateAroundAxis(v: Vec3, axis: Vec3, angle: number): Vec3 {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const dot = axis.x * v.x + axis.y * v.y + axis.z * v.z;
  const crossX = axis.y * v.z - axis.z * v.y;
  const crossY = axis.z * v.x - axis.x * v.z;
  const crossZ = axis.x * v.y - axis.y * v.x;
  return {
    x: v.x * c + crossX * s + axis.x * dot * (1 - c),
    y: v.y * c + crossY * s + axis.y * dot * (1 - c),
    z: v.z * c + crossZ * s + axis.z * dot * (1 - c),
  };
}

/** Равномерная точка внутри тетраэдра (барицентрическая модель). */
function sampleTetra(verts: [Vec3, Vec3, Vec3, Vec3], rand: () => number): Vec3 {
  const u = Math.cbrt(rand());
  const s = Math.sqrt(rand() * (1 - u));
  const w = rand();
  const a = 1 - u;
  const b = u * (1 - s);
  const c = u * s * (1 - w);
  const d = u * s * w;
  return {
    x: a * verts[0].x + b * verts[1].x + c * verts[2].x + d * verts[3].x,
    y: a * verts[0].y + b * verts[1].y + c * verts[2].y + d * verts[3].y,
    z: a * verts[0].z + b * verts[1].z + c * verts[2].z + d * verts[3].z,
  };
}

/* ------------------------------------------------------------------ */
/* sphere — Fibonacci sphere: равномерная поверхность сферы            */
/* ------------------------------------------------------------------ */

/**
 * Шар — частицы равномерно по поверхности (золотая спираль по широте),
 * без полос и сгустков. Сфера radius 0.47 (вписана в куб с запасом).
 * Форма детерминирована — seed не используется.
 */
export function sphere(particleCount: number, _seed: number): Vec3[] {
  const points: Vec3[] = [];
  const radius = 0.47;
  for (let i = 0; i < particleCount; i++) {
    const y = 1 - (2 * (i + 0.5)) / particleCount;
    const r = Math.sqrt(Math.max(0, 1 - y * y));
    const theta = GOLDEN_ANGLE * i;
    points.push({
      x: Math.cos(theta) * r * radius,
      y: y * radius,
      z: Math.sin(theta) * r * radius,
    });
  }
  return finalize(points);
}

/* ------------------------------------------------------------------ */
/* torus — кольцо в плоскости XZ                                       */
/* ------------------------------------------------------------------ */

/**
 * Тор — кольцо-«бублик» в плоскости XZ: большой радиус 0.30, трубка 0.15.
 * Частицы распределяются по трубке золотой спиралью. Форма детерминирована.
 */
export function torus(particleCount: number, _seed: number): Vec3[] {
  const points: Vec3[] = [];
  const major = 0.30;
  const minor = 0.15;
  for (let i = 0; i < particleCount; i++) {
    const u = (i / particleCount) * TAU;
    const v = GOLDEN_ANGLE * i;
    const ringR = major + minor * Math.cos(v);
    points.push({
      x: ringR * Math.cos(u),
      y: minor * Math.sin(v),
      z: ringR * Math.sin(u),
    });
  }
  return finalize(points);
}

/* ------------------------------------------------------------------ */
/* disc — плоская спираль в плоскости XZ                                */
/* ------------------------------------------------------------------ */

/**
 * Диск — плоская Архимеда-спираль в плоскости XZ (y = 0), видна почти
 * сверху. 6 оборотов от 0.05 до 0.46. Форма детерминирована.
 */
export function disc(particleCount: number, _seed: number): Vec3[] {
  const points: Vec3[] = [];
  const turns = 6;
  for (let i = 0; i < particleCount; i++) {
    const t = particleCount === 1 ? 0 : i / (particleCount - 1);
    const radius = 0.05 + t * 0.41;
    const angle = t * turns * TAU;
    points.push({ x: radius * Math.cos(angle), y: 0, z: radius * Math.sin(angle) });
  }
  return finalize(points);
}

/* ------------------------------------------------------------------ */
/* helix — двойная спираль вдоль оси Y                                 */
/* ------------------------------------------------------------------ */

/**
 * Двойная спираль — две нити вдоль вертикальной оси Y, смещённые на пол-оборота
 * (π). 3.5 оборота, радиус 0.24, высота 0.88. Форма детерминирована.
 */
export function helix(particleCount: number, _seed: number): Vec3[] {
  const points: Vec3[] = [];
  const turns = 3.5;
  const radius = 0.24;
  const halfHeight = 0.44;
  for (let i = 0; i < particleCount; i++) {
    const t = particleCount === 1 ? 0 : i / (particleCount - 1);
    const y = -halfHeight + t * 2 * halfHeight;
    const strand = i % 2;
    const angle = t * turns * TAU + strand * Math.PI;
    points.push({ x: radius * Math.cos(angle), y, z: radius * Math.sin(angle) });
  }
  return finalize(points);
}

/* ------------------------------------------------------------------ */
/* bundle — плотный рой вдоль оси Y                                    */
/* ------------------------------------------------------------------ */

/**
 * Пучок — плотный рой вдоль вертикальной оси Y (радиус 0.16, сужение к концам).
 * Шум по seed: разброс по азимуту и радиусу (sqrt — равномерно по диску).
 */
export function bundle(particleCount: number, seed: number): Vec3[] {
  const rand = mulberry32(seed);
  const points: Vec3[] = [];
  const halfHeight = 0.44;
  const radius = 0.16;
  for (let i = 0; i < particleCount; i++) {
    const t = particleCount === 1 ? 0 : i / (particleCount - 1);
    const y = -halfHeight + t * 2 * halfHeight;
    const angle = rand() * TAU;
    // сужение к концам (полусфера по вертикали)
    const taper = 0.55 + 0.45 * (1 - Math.abs(t * 2 - 1));
    const r = radius * taper * Math.sqrt(rand());
    points.push({ x: r * Math.cos(angle), y, z: r * Math.sin(angle) });
  }
  return finalize(points);
}

/* ------------------------------------------------------------------ */
/* bundle-broken — ломанный пучок с искрами на стыках                   */
/* ------------------------------------------------------------------ */

/**
 * Ломанный пучок — 5 сегментов вдоль оси Y, каждый смещён с оси на ±0.12;
 * на стыках — искры (отдельно разлетающиеся точки на радиусе 0.18…0.36).
 * Шум по seed: смещения сегментов, разброс и позиции искр.
 */
export function bundleBroken(particleCount: number, seed: number): Vec3[] {
  const rand = mulberry32(seed);
  const points: Vec3[] = [];
  const segments = 5;
  const sparksPerJoint = 3;
  const sparkTotal = (segments - 1) * sparksPerJoint;
  const bodyCount = Math.max(0, particleCount - sparkTotal);
  const halfHeight = 0.44;
  const radius = 0.15;
  const segHeight = (2 * halfHeight) / segments;

  const base = Math.floor(bodyCount / segments);
  const extra = bodyCount - base * segments;

  for (let s = 0; s < segments; s++) {
    const segCount = base + (s < extra ? 1 : 0);
    const offsetX = (rand() * 2 - 1) * 0.12;
    const offsetZ = (rand() * 2 - 1) * 0.12;
    const y0 = -halfHeight + s * segHeight;
    for (let i = 0; i < segCount; i++) {
      const t = rand();
      const y = y0 + t * segHeight;
      const angle = rand() * TAU;
      const r = radius * Math.sqrt(rand());
      points.push({ x: offsetX + r * Math.cos(angle), y, z: offsetZ + r * Math.sin(angle) });
    }
    if (s < segments - 1) {
      const jointY = y0 + segHeight;
      for (let k = 0; k < sparksPerJoint; k++) {
        const angle = rand() * TAU;
        const r = 0.18 + rand() * 0.18;
        points.push({
          x: offsetX + r * Math.cos(angle),
          y: jointY + (rand() - 0.5) * 0.05,
          z: offsetZ + r * Math.sin(angle),
        });
      }
    }
  }
  return finalize(points);
}

/* ------------------------------------------------------------------ */
/* fractal-tree — ветвление рекурсией, 5 уровней                       */
/* ------------------------------------------------------------------ */

interface Branch { from: Vec3; to: Vec3; depth: number }

function buildFractalTree(
  depth: number,
  from: Vec3,
  dir: Vec3,
  len: number,
  rand: () => number,
  out: Branch[],
): void {
  const to = { x: from.x + dir.x * len, y: from.y + dir.y * len, z: from.z + dir.z * len };
  out.push({ from, to, depth });
  if (depth >= 5) return;
  for (let c = 0; c < 2; c++) {
    const axis = randomPerpendicular(dir, rand);
    const angle = 0.30 + rand() * 0.20;
    const sign = c === 0 ? 1 : -1;
    const newDir = rotateAroundAxis(dir, axis, sign * angle);
    buildFractalTree(depth + 1, to, newDir, len * 0.70, rand, out);
  }
}

/**
 * Фрактальное дерево — ветвление рекурсией (5 уровней), ветви короче к концам
 * (×0.70), повороты в случайных плоскостях. Частицы распределяются по ветвям
 * с весом по длине (крупнейший остаток).
 */
export function fractalTree(particleCount: number, seed: number): Vec3[] {
  const rand = mulberry32(seed);
  const branches: Branch[] = [];
  const rootFrom = { x: 0, y: -0.44, z: 0 };
  const rootDir = { x: 0, y: 1, z: 0 };
  buildFractalTree(0, rootFrom, rootDir, 0.34, rand, branches);
  return finalize(distributeAlongSegments(branches, particleCount));
}

/* ------------------------------------------------------------------ */
/* fractal-shell — вложенные сферы, каждая вдвое меньше                */
/* ------------------------------------------------------------------ */

/**
 * Фрактальная оболочка — 4 вложенные сферы (радиусы 0.44, 0.22, 0.11, 0.055,
 * каждая примерно вдвое меньше), частицы равномерно по каждой поверхности
 * (золотая спираль). Форма детерминирована — seed не используется.
 */
export function fractalShell(particleCount: number, _seed: number): Vec3[] {
  const points: Vec3[] = [];
  const radii = [0.44, 0.22, 0.11, 0.055];
  const base = Math.floor(particleCount / radii.length);
  const extra = particleCount - base * radii.length;
  for (let s = 0; s < radii.length; s++) {
    const n = base + (s < extra ? 1 : 0);
    const r = radii[s];
    for (let j = 0; j < n; j++) {
      const y = 1 - (2 * (j + 0.5)) / Math.max(n, 1);
      const rr = Math.sqrt(Math.max(0, 1 - y * y));
      const theta = GOLDEN_ANGLE * j;
      points.push({
        x: Math.cos(theta) * rr * r,
        y: y * r,
        z: Math.sin(theta) * rr * r,
      });
    }
  }
  return finalize(points);
}

/* ------------------------------------------------------------------ */
/* fractal-snowflake — шестилучевая звезда с рекурсивными ветвями      */
/* ------------------------------------------------------------------ */

function buildSnowflakeArm(
  len: number,
  depth: number,
  from: Vec3,
  dir: Vec3,
  out: { from: Vec3; to: Vec3 }[],
): void {
  const to = { x: from.x + dir.x * len, y: from.y + dir.y * len, z: 0 };
  out.push({ from, to });
  if (depth >= 4) return;
  const rotations = [-0.55, 0.55];
  for (let i = 0; i < rotations.length; i++) {
    const newAngle = Math.atan2(dir.y, dir.x) + rotations[i];
    const newDir = { x: Math.cos(newAngle), y: Math.sin(newAngle), z: 0 };
    buildSnowflakeArm(len * 0.60, depth + 1, to, newDir, out);
  }
}

/**
 * Фрактальная снежинка — 6 лучей (по 60°) в плоскости XY, каждый луч
 * рекурсивно ветвится (×0.60 по длине, ±31°) на 4 уровня. Частицы
 * распределяются по ветвям с весом по длине. Форма детерминирована.
 */
export function fractalSnowflake(particleCount: number, _seed: number): Vec3[] {
  const segments: { from: Vec3; to: Vec3 }[] = [];
  for (let arm = 0; arm < 6; arm++) {
    const angle = (arm / 6) * TAU;
    const dir = { x: Math.cos(angle), y: Math.sin(angle), z: 0 };
    buildSnowflakeArm(0.46, 0, { x: 0, y: 0, z: 0 }, dir, segments);
  }
  return finalize(distributeAlongSegments(segments, particleCount));
}

/* ------------------------------------------------------------------ */
/* fractal-tetra — тетраэдр, подразбитый рекурсией                     */
/* ------------------------------------------------------------------ */

/** Четыре угловых подтетраэдра тетраэдра (каждая половина ребра). */
function sierpinskiSubTetrahedra(
  v: [Vec3, Vec3, Vec3, Vec3],
  depth: number,
): [Vec3, Vec3, Vec3, Vec3][] {
  if (depth === 0) return [v];
  const out: [Vec3, Vec3, Vec3, Vec3][] = [];
  for (let c = 0; c < 4; c++) {
    const others = [0, 1, 2, 3].filter((i) => i !== c);
    const mid = (i: number, j: number): Vec3 => ({
      x: (v[i].x + v[j].x) / 2,
      y: (v[i].y + v[j].y) / 2,
      z: (v[i].z + v[j].z) / 2,
    });
    const sub: [Vec3, Vec3, Vec3, Vec3] = [
      v[c],
      mid(c, others[0]),
      mid(c, others[1]),
      mid(c, others[2]),
    ];
    out.push(...sierpinskiSubTetrahedra(sub, depth - 1));
  }
  return out;
}

/**
 * Фрактальный тетраэдр (Sierpinski) — 4 уровня рекурсии (256 угловых
 * подтетраэдров), точки равномерно внутри подтетраэдров (случайный
 * выбор подтетраэдра, чтобы точки не сваливались в первые углы).
 */
export function fractalTetra(particleCount: number, seed: number): Vec3[] {
  const rand = mulberry32(seed);
  const root: [Vec3, Vec3, Vec3, Vec3] = [
    { x: 1, y: 1, z: 1 },
    { x: 1, y: -1, z: -1 },
    { x: -1, y: 1, z: -1 },
    { x: -1, y: -1, z: 1 },
  ];
  const subs = sierpinskiSubTetrahedra(root, 4);
  // случайный порядок подтетраэдров — точки не сваливаются в первые углы
  const order = subs.map((_, i) => i);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const tmp = order[i];
    order[i] = order[j];
    order[j] = tmp;
  }
  const points: Vec3[] = [];
  for (let i = 0; i < particleCount; i++) {
    points.push(sampleTetra(subs[order[i % subs.length]], rand));
  }
  return finalize(points);
}

/* ------------------------------------------------------------------ */
/* shard-field — плотные сгустки осколков                               */
/* ------------------------------------------------------------------ */

/**
 * Поле осколков — 4 плотных сгустка (ядра radius ~0.13) в случайных
 * местах сцены, каждая точка вытянута вдоль случайного направления
 * (рваные осколки). Между сгустками — редкие длинные связи (рисунок связей
 * — дело сцены; здесь только геометрия точек).
 */
export function shardField(particleCount: number, seed: number): Vec3[] {
  const rand = mulberry32(seed);
  const points: Vec3[] = [];
  const clusters = 4;
  const base = Math.floor(particleCount / clusters);
  const extra = particleCount - base * clusters;
  for (let c = 0; c < clusters; c++) {
    const cx = (rand() * 2 - 1) * 0.30;
    const cy = (rand() * 2 - 1) * 0.30;
    const cz = (rand() * 2 - 1) * 0.30;
    const n = base + (c < extra ? 1 : 0);
    for (let i = 0; i < n; i++) {
      const angle = rand() * TAU;
      const tilt = rand() * Math.PI - Math.PI / 2;
      const dir = {
        x: Math.cos(angle) * Math.cos(tilt),
        y: Math.sin(tilt),
        z: Math.sin(angle) * Math.cos(tilt),
      };
      const along = (rand() - 0.5) * 0.16;
      points.push({
        x: cx + dir.x * along + (rand() - 0.5) * 0.05,
        y: cy + dir.y * along + (rand() - 0.5) * 0.05,
        z: cz + dir.z * along + (rand() - 0.5) * 0.05,
      });
    }
  }
  return finalize(points);
}

/* ------------------------------------------------------------------ */
/* vortex — воронка, сходящаяся к горловине                            */
/* ------------------------------------------------------------------ */

/**
 * Вихрь — воронка, сходящаяся к горловине внизу: радиус растёт от 0.05
 * (горловина, y = -0.44) до 0.44 (широкий край, y = +0.44), частицы
 * спиралевидно поднимаются вверх (3 оборота вдоль воронки).
 * Форма детерминирована — seed не используется.
 */
export function vortex(particleCount: number, _seed: number): Vec3[] {
  const points: Vec3[] = [];
  for (let i = 0; i < particleCount; i++) {
    const t = particleCount === 1 ? 0 : i / (particleCount - 1);
    const y = -0.44 + t * 0.88;
    const radius = 0.05 + t * 0.39;
    const angle = GOLDEN_ANGLE * i + t * 3 * TAU;
    points.push({ x: radius * Math.cos(angle), y, z: radius * Math.sin(angle) });
  }
  return finalize(points);
}

/* ------------------------------------------------------------------ */
/* lattice-cube — трёхмерная сетка                                     */
/* ------------------------------------------------------------------ */

/**
 * Решётка — трёхмерная сетка с рёбрами строго по осям. Размеры сетки
 * (n_x, n_y, n_z) ищутся так, чтобы n_x * n_y * n_z == particleCount и сетка
 * была как можно более кубической (разница размеров минимальна).
 * Форма детерминирована — seed не используется.
 */
export function latticeCube(particleCount: number, _seed: number): Vec3[] {
  let best: [number, number, number] | null = null;
  let bestScore = Infinity;
  for (let nZ = 2; nZ <= 40; nZ++) {
    const rem = particleCount / nZ;
    if (!Number.isInteger(rem) || rem < 1) continue;
    for (let nX = 2; nX <= 40; nX++) {
      const nY = rem / nX;
      if (!Number.isInteger(nY) || nY < 1 || nY > 40) continue;
      const dims = [nX, nY, nZ];
      const score = Math.max(...dims) - Math.min(...dims);
      if (score < bestScore) {
        bestScore = score;
        best = [nX, nY, nZ];
      }
    }
  }
  // fallback: кубическая сетка (число точек может не совпасть точно)
  const [nX, nY, nZ] = best ?? [Math.ceil(Math.cbrt(particleCount)), Math.ceil(Math.cbrt(particleCount)), Math.ceil(Math.cbrt(particleCount))];

  const points: Vec3[] = [];
  const half = 0.45;
  for (let ix = 0; ix < nX; ix++) {
    for (let iy = 0; iy < nY; iy++) {
      for (let iz = 0; iz < nZ; iz++) {
        const x = nX === 1 ? 0 : -half + (2 * half * ix) / (nX - 1);
        const y = nY === 1 ? 0 : -half + (2 * half * iy) / (nY - 1);
        const z = nZ === 1 ? 0 : -half + (2 * half * iz) / (nZ - 1);
        points.push({ x, y, z });
      }
    }
  }
  return finalize(points);
}

/* ------------------------------------------------------------------ */
/* nebula — плотное ядро, рыхлый рваный край                           */
/* ------------------------------------------------------------------ */

/**
 * Туманность — плотное ядро и рыхлый рваный край: радиус ~0.46 * pow(rand, 2.5)
 * (большинство точек у ядра), с рваным фактором 0.72…1.27 для крайних точек.
 * Направления равномерны по сфере. Шум по seed.
 */
export function nebula(particleCount: number, seed: number): Vec3[] {
  const rand = mulberry32(seed);
  const points: Vec3[] = [];
  for (let i = 0; i < particleCount; i++) {
    const u = rand() * 2 - 1;
    const theta = rand() * TAU;
    const r = Math.sqrt(Math.max(0, 1 - u * u));
    const dir = { x: r * Math.cos(theta), y: u, z: r * Math.sin(theta) };
    const core = Math.pow(rand(), 2.5);
    const ragged = 0.72 + rand() * 0.55;
    const radius = 0.46 * core * ragged;
    points.push({ x: dir.x * radius, y: dir.y * radius, z: dir.z * radius });
  }
  return finalize(points);
}

/* ------------------------------------------------------------------ */
/* Реестр по ids из data.json                                          */
/* ------------------------------------------------------------------ */

/**
 * Реестр генераторов по TopologyId — id совпадают с data.json / settings.json.
 * Record с 14 ключами гарантирует, что все топологии зарегистрированы (компиляция
 * не пройдёт, если какой-то id потеряется).
 */
export const generators: Record<TopologyId, TopologyGenerator> = {
  sphere,
  torus,
  disc,
  helix,
  bundle,
  'bundle-broken': bundleBroken,
  'fractal-tree': fractalTree,
  'fractal-shell': fractalShell,
  'fractal-snowflake': fractalSnowflake,
  'fractal-tetra': fractalTetra,
  'shard-field': shardField,
  vortex,
  'lattice-cube': latticeCube,
  nebula,
};
