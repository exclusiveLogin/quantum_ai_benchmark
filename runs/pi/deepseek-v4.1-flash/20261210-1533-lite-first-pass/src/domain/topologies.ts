/**
 * Генераторы топологий: 14 форм, каждая — чистая математика без 3D-движков.
 *
 * Почему так: канон требует, чтобы форма читалась с одного кадра, а фракталы были настоящей
 * рекурсией по глубине, а не шумом. Поэтому у каждой формы свой генератор: сфера — золотое
 * сечение, дерево/снежинка/тетраэдр — рекурсивное деление, решётка — регулярная сетка.
 *
 * Порядок частиц в массиве осмысленный: индексы идут вдоль структуры (по слоям, ветвям, осям),
 * потому что кластеры узлов берутся непрерывными блоками индексов — иначе центроиды слипнутся
 * в одну точку и приборы покажут чушь.
 */

import type { TopologyId } from '../types';

const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

/**
 * Детерминированный генератор: форма одинаковая в каждом запуске и на каждой сборке.
 * @param seed зерно
 * @returns функция, дающая число 0…1
 */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Приводит произвольный набор точек к ровно `count` частицам.
 *
 * Рекурсивные формы дают «сколько получилось» (ветви, вершины) — а число частиц задаёт слайдер.
 * Поэтому набор равномерно прореживается, а при нехватке точки дублируются с малым дрожанием,
 * чтобы силуэт остался тем же, а плотность — предсказуемой.
 * @param points плоский массив x,y,z
 * @param count нужное число частиц
 * @returns плоский массив ровно на count точек
 */
function fit(points: number[], count: number): Float32Array {
  const total = points.length / 3;
  const out = new Float32Array(count * 3);
  if (total === 0) return out;
  const jitterRng = rng(0x5eed);
  if (total >= count) {
    for (let i = 0; i < count; i++) {
      const src = Math.floor((i * total) / count);
      out[i * 3] = points[src * 3];
      out[i * 3 + 1] = points[src * 3 + 1];
      out[i * 3 + 2] = points[src * 3 + 2];
    }
    return out;
  }
  for (let i = 0; i < count; i++) {
    const src = i % total;
    const j = 0.004;
    out[i * 3] = points[src * 3] + (jitterRng() - 0.5) * j;
    out[i * 3 + 1] = points[src * 3 + 1] + (jitterRng() - 0.5) * j;
    out[i * 3 + 2] = points[src * 3 + 2] + (jitterRng() - 0.5) * j;
  }
  return out;
}

/** Ветвь фрактальной формы: начало, направление, длина и уровень рекурсии. */
interface Branch {
  x: number;
  y: number;
  z: number;
  dx: number;
  dy: number;
  dz: number;
  len: number;
  level: number;
}

/**
 * Раскладывает частицы вдоль ветвей пропорционально их длине.
 *
 * Почему не «равномерно по всем точкам рекурсии»: у дерева 3^5 листьев и один ствол, поэтому
 * равномерная выборка оставляет ствол почти без частиц и форма превращается в «шапку». Выборка
 * по длине ветвей держит и ствол, и ветви, и листья.
 * @param branches собранные ветви в порядке обхода
 * @param count нужное число частиц
 * @returns плоский массив точек
 */
function distributeAlong(branches: Branch[], count: number): number[] {
  const total = branches.reduce((sum, branch) => sum + branch.len, 0) || 1;
  const pts: number[] = [];
  let cursor = 0;
  for (let i = 0; i < count; i++) {
    const target = ((i + 0.5) / count) * total;
    while (cursor < branches.length - 1) {
      const acc = branches
        .slice(0, cursor + 1)
        .reduce((sum, branch) => sum + branch.len, 0);
      if (acc >= target) break;
      cursor += 1;
    }
    const branch = branches[Math.min(cursor, branches.length - 1)];
    const t = Math.min(1, Math.max(0.15, (i * 0.37 + 0.13) % 1));
    pts.push(
      branch.x + branch.dx * branch.len * t,
      branch.y + branch.dy * branch.len * t,
      branch.z + branch.dz * branch.len * t,
    );
  }
  return pts;
}

/**
 * Вписывает облако точек в куб ~0.95 и центрирует его.
 *
 * Рекурсивные формы дают точки «как получилось»: без нормировки дерево уезжает за пределы фигуры,
 * а снежинка занимает половину куба. Канон требует, чтобы фигура была вписана в куб примерно
 * единичного размера, поэтому нормировка — часть генератора, а не подгонка в движке.
 * @param points плоский массив x,y,z
 * @returns плоский массив, вписанный в куб 0.95 и отцентрованный
 */
function normalizeCloud(points: number[]): number[] {
  if (points.length === 0) return points;
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < points.length; i += 3) {
    minX = Math.min(minX, points[i]);
    maxX = Math.max(maxX, points[i]);
    minY = Math.min(minY, points[i + 1]);
    maxY = Math.max(maxY, points[i + 1]);
    minZ = Math.min(minZ, points[i + 2]);
    maxZ = Math.max(maxZ, points[i + 2]);
  }
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const cz = (minZ + maxZ) / 2;
  const extent = Math.max(maxX - minX, maxY - minY, maxZ - minZ, 0.0001);
  const k = 0.95 / extent;
  for (let i = 0; i < points.length; i += 3) {
    points[i] = (points[i] - cx) * k;
    points[i + 1] = (points[i + 1] - cy) * k;
    points[i + 2] = (points[i + 2] - cz) * k;
  }
  return points;
}

/** Равномерная сфера по золотому сечению — эталон и стартовая топология. */
function sphere(count: number, radius = 0.5): Float32Array {
  const out = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const y = 1 - ((i + 0.5) * 2) / count;
    const r = Math.sqrt(Math.max(0, 1 - y * y));
    const a = GOLDEN_ANGLE * i;
    out[i * 3] = radius * r * Math.cos(a);
    out[i * 3 + 1] = radius * y;
    out[i * 3 + 2] = radius * r * Math.sin(a);
  }
  return out;
}

/** Тор в плоскости XZ: при вращении вокруг Y читается «бубликом», а не лентой. */
function torus(count: number): Float32Array {
  const out = new Float32Array(count * 3);
  const R = 0.34;
  const r = 0.14;
  for (let i = 0; i < count; i++) {
    const u = GOLDEN_ANGLE * i;
    const v = 1.7 * i;
    const rr = R + r * Math.cos(v);
    out[i * 3] = rr * Math.cos(u);
    out[i * 3 + 1] = r * Math.sin(v);
    out[i * 3 + 2] = rr * Math.sin(u);
  }
  return out;
}

/** Плоский диск: спиральное заполнение в XZ, взгляд почти сверху. */
function disc(count: number): Float32Array {
  const out = new Float32Array(count * 3);
  const rr = rng(11);
  for (let i = 0; i < count; i++) {
    const r = 0.48 * Math.sqrt((i + 0.5) / count);
    const a = GOLDEN_ANGLE * i * 3;
    out[i * 3] = r * Math.cos(a);
    out[i * 3 + 1] = (rr() - 0.5) * 0.014;
    out[i * 3 + 2] = r * Math.sin(a);
  }
  return out;
}

/** Двойная спираль: индексы идут нить за нитью, чтобы кластеры остались связными. */
function helix(count: number): Float32Array {
  const out = new Float32Array(count * 3);
  const half = Math.floor(count / 2);
  const rad = 0.24;
  for (let i = 0; i < count; i++) {
    const strand = i < half ? 0 : 1;
    const local = strand === 0 ? i : i - half;
    const span = strand === 0 ? half : count - half;
    const t = span <= 1 ? 0 : local / (span - 1);
    const y = -0.46 + 0.92 * t;
    const a = t * Math.PI * 4 + strand * Math.PI;
    out[i * 3] = rad * Math.cos(a);
    out[i * 3 + 1] = y;
    out[i * 3 + 2] = rad * Math.sin(a);
  }
  return out;
}

/** Пучок: плотный рой вокруг оси Y с закруткой — «буря» из связей. */
function bundle(count: number): Float32Array {
  const out = new Float32Array(count * 3);
  const rr = rng(23);
  for (let i = 0; i < count; i++) {
    const y = -0.48 + 0.96 * rr();
    const radius = 0.2 * Math.sqrt(rr());
    const a = rr() * Math.PI * 2 + y * 5;
    out[i * 3] = radius * Math.cos(a);
    out[i * 3 + 1] = y;
    out[i * 3 + 2] = radius * Math.sin(a);
  }
  return out;
}

/** Ломанный пучок: тот же рой, разорванный на сегменты со сдвинутыми осями. */
function bundleBroken(count: number): Float32Array {
  const out = new Float32Array(count * 3);
  const rr = rng(29);
  const segments = 5;
  for (let i = 0; i < count; i++) {
    const seg = Math.floor((i * segments) / count);
    const segT = (i * segments) / count - seg;
    const y = -0.46 + (0.92 * (seg + 0.18 + segT * 0.64)) / segments;
    const zig = (seg % 2 === 0 ? 1 : -1) * 0.15;
    const radius = 0.1 * Math.sqrt(rr());
    const a = rr() * Math.PI * 2;
    out[i * 3] = zig + radius * Math.cos(a);
    out[i * 3 + 1] = y;
    out[i * 3 + 2] = (seg - (segments - 1) / 2) * 0.06 + radius * Math.sin(a);
  }
  return out;
}

/**
 * Фрактальное дерево: настоящее рекурсивное ветвление по полярным углам.
 *
 * Почему углы, а не повороты в плоскости: при плоских поворотах ветви уезжают в сторону и дерево
 * превращается в «полосу». Полярные координаты (θ от вертикали, φ азимут) дают объёмный куст,
 * а раскладка частиц вдоль ветвей сохраняет и ствол, и листья.
 */
function fractalTree(count: number): Float32Array {
  const branches: Branch[] = [];
  const grow = (
    x: number,
    y: number,
    z: number,
    theta: number,
    phi: number,
    len: number,
    level: number,
  ): void => {
    const dx = Math.sin(theta) * Math.cos(phi);
    const dy = Math.cos(theta);
    const dz = Math.sin(theta) * Math.sin(phi);
    branches.push({ x, y, z, dx, dy, dz, len, level });
    if (level <= 0) return;
    const children = level >= 4 ? 3 : 2;
    for (let b = 0; b < children; b++) {
      const childPhi = phi + (b * 2 * Math.PI) / children + level * 0.5;
      const childTheta = Math.min(0.85, theta + 0.3 + level * 0.02);
      grow(
        x + dx * len,
        y + dy * len,
        z + dz * len,
        childTheta,
        childPhi,
        len * 0.72,
        level - 1,
      );
    }
  };
  grow(0, -0.45, 0, 0.05, 0, 0.3, 5);
  return fit(normalizeCloud(distributeAlong(branches, count)), count);
}

/** Фрактальная оболочка: вложенные сферы, каждая следующая вдвое меньше. */
function fractalShell(count: number): Float32Array {
  const layers = [0.5, 0.25, 0.125, 0.0625];
  const weights = layers.map((r) => r * r);
  const totalWeight = weights.reduce((s, v) => s + v, 0);
  const pts: number[] = [];
  let used = 0;
  layers.forEach((radius, layerIndex) => {
    const share =
      layerIndex === layers.length - 1 ? count - used : Math.max(6, Math.round((count * weights[layerIndex]) / totalWeight));
    used += share;
    const layer = sphere(share, radius);
    for (let i = 0; i < share; i++) {
      pts.push(layer[i * 3], layer[i * 3 + 1], layer[i * 3 + 2]);
    }
  });
  return fit(pts, count);
}

/**
 * Фрактальная снежинка: шесть лучей с рекурсивными ответвлениями в плоскости XY.
 * Частицы раскладываются вдоль ветвей — иначе лучи «растворяются» в листьях третьего уровня.
 */
function fractalSnowflake(count: number): Float32Array {
  const branches: Branch[] = [];
  const addArm = (x: number, y: number, ang: number, len: number, level: number): void => {
    const dx = Math.cos(ang);
    const dy = Math.sin(ang);
    branches.push({ x, y, z: 0, dx, dy, dz: 0, len, level });
    if (level <= 0) return;
    const ex = x + dx * len;
    const ey = y + dy * len;
    addArm(ex, ey, ang + 0.55, len * 0.55, level - 1);
    addArm(ex, ey, ang - 0.55, len * 0.55, level - 1);
  };
  for (let k = 0; k < 6; k++) {
    addArm(0, 0, (k * Math.PI) / 3, 0.4, 3);
  }
  return fit(normalizeCloud(distributeAlong(branches, count)), count);
}

/** Тетраэдр Серпинского: рекурсивное деление тетраэдра, вершины — частицы. */
function fractalTetra(count: number): Float32Array {
  const pts: number[] = [];
  const a: [number, number, number] = [0, 0.5, 0];
  const b: [number, number, number] = [-0.44, -0.25, 0.25];
  const c: [number, number, number] = [0.44, -0.25, 0.25];
  const d: [number, number, number] = [0, -0.25, -0.5];
  const mid = (
    p: [number, number, number],
    q: [number, number, number],
  ): [number, number, number] => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2, (p[2] + q[2]) / 2];
  const split = (
    p1: [number, number, number],
    p2: [number, number, number],
    p3: [number, number, number],
    p4: [number, number, number],
    level: number,
  ): void => {
    if (level === 0) {
      pts.push(p1[0], p1[1], p1[2], p2[0], p2[1], p2[2], p3[0], p3[1], p3[2], p4[0], p4[1], p4[2]);
      return;
    }
    const m12 = mid(p1, p2);
    const m13 = mid(p1, p3);
    const m14 = mid(p1, p4);
    const m23 = mid(p2, p3);
    const m24 = mid(p2, p4);
    const m34 = mid(p3, p4);
    split(p1, m12, m13, m14, level - 1);
    split(m12, p2, m23, m24, level - 1);
    split(m13, m23, p3, m34, level - 1);
    split(m14, m24, m34, p4, level - 1);
  };
  split(a, b, c, d, 4);
  return fit(normalizeCloud(pts), count);
}

/** Поле осколков: несколько плотных кластеров с резкими гранями и разреженной сетью. */
function shardField(count: number): Float32Array {
  const rr = rng(41);
  const clusters = 5;
  const centers: [number, number, number][] = [];
  for (let k = 0; k < clusters; k++) {
    const ang = (k / clusters) * Math.PI * 2 + 0.5;
    const tilt = (k % 2 === 0 ? 1 : -1) * 0.22;
    centers.push([Math.cos(ang) * 0.34, tilt, Math.sin(ang) * 0.34]);
  }
  const pts: number[] = [];
  for (let i = 0; i < count; i++) {
    const k = Math.floor((i * clusters) / count);
    const center = centers[k];
    const sharp = rr() < 0.35;
    const scale = sharp ? 0.24 : 0.14;
    pts.push(
      center[0] + (rr() - 0.5) * scale,
      center[1] + (rr() - 0.5) * scale,
      center[2] + (rr() - 0.5) * scale,
    );
  }
  return fit(pts, count);
}

/** Воронка: спираль с сужением и закруткой к горловине. */
function vortex(count: number): Float32Array {
  const out = new Float32Array(count * 3);
  const rr = rng(53);
  for (let i = 0; i < count; i++) {
    const t = (i + 0.5) / count;
    const radius = 0.06 + 0.42 * Math.pow(t, 0.9);
    const a = t * Math.PI * 7;
    const wobble = (rr() - 0.5) * 0.03 * (1 - t);
    out[i * 3] = radius * Math.cos(a) + wobble;
    out[i * 3 + 1] = 0.44 - 0.88 * t;
    out[i * 3 + 2] = radius * Math.sin(a) + wobble;
  }
  return out;
}

/** Кубическая решётка: регулярная 3D-сетка, связи сами ложатся по осям. */
function latticeCube(count: number): Float32Array {
  const side = Math.max(2, Math.ceil(Math.cbrt(count)));
  const pts: number[] = [];
  const span = 0.9;
  const step = side <= 1 ? 0 : span / (side - 1);
  for (let x = 0; x < side; x++) {
    for (let y = 0; y < side; y++) {
      for (let z = 0; z < side; z++) {
        pts.push(-span / 2 + x * step, -span / 2 + y * step, -span / 2 + z * step);
      }
    }
  }
  return fit(pts, count);
}

/** Туманность: плотное ядро и рыхлый рваный край. */
function nebula(count: number): Float32Array {
  const out = new Float32Array(count * 3);
  const rr = rng(67);
  for (let i = 0; i < count; i++) {
    const u = rr();
    const radius = 0.5 * Math.pow(u, 1.7);
    const theta = rr() * Math.PI * 2;
    const phi = Math.acos(2 * rr() - 1);
    let x = radius * Math.sin(phi) * Math.cos(theta);
    let y = radius * Math.cos(phi);
    let z = radius * Math.sin(phi) * Math.sin(theta);
    if (rr() < 0.12) {
      const spike = 1.35;
      x *= spike;
      y *= spike;
      z *= spike;
    }
    out[i * 3] = x;
    out[i * 3 + 1] = y;
    out[i * 3 + 2] = z;
  }
  return out;
}

/**
 * Строит раскладку частиц для топологии.
 * @param id идентификатор топологии
 * @param count число частиц (параметр UI, а не константа)
 * @returns плоский массив координат x,y,z длиной count*3, фигура вписана в куб ~1
 */
export function buildTopology(id: TopologyId, count: number): Float32Array {
  switch (id) {
    case 'torus':
      return torus(count);
    case 'disc':
      return disc(count);
    case 'helix':
      return helix(count);
    case 'bundle':
      return bundle(count);
    case 'bundle-broken':
      return bundleBroken(count);
    case 'fractal-tree':
      return fractalTree(count);
    case 'fractal-shell':
      return fractalShell(count);
    case 'fractal-snowflake':
      return fractalSnowflake(count);
    case 'fractal-tetra':
      return fractalTetra(count);
    case 'shard-field':
      return shardField(count);
    case 'vortex':
      return vortex(count);
    case 'lattice-cube':
      return latticeCube(count);
    case 'nebula':
      return nebula(count);
    case 'sphere':
    default:
      return sphere(count);
  }
}
