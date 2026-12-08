/** Генераторы топологий: по id и числу частиц возвращают целевые позиции {x,y,z} в кубе ~[-1,1].
 *  Инвариант: positions[i] близк к positions[i±1] (локальность индекса). Тогда непрерывные блоки
 *  индексов = пространственные кластеры узлов (clusterNode), и приборы показывают осмысленное.
 *  Формулы и распределения — на усмотрение агента; читаемость силуэта и связность кластеров — обязательны. */

import { fibonacciSphere, GOLDEN_ANGLE, cameraTiltFor } from './math';

export interface Vec3 { x: number; y: number; z: number; }

/** Детерминированный «шум» по индексу (без Math.random) — для объёма пучка/облака, воспроизводимо. */
function detJitter(i: number): number {
  // быстрая хеш-функция -> [-1,1]; соседние индексы дают близкие значения (гладкий шум)
  const s = Math.sin(i * 12.9898 + 78.233) * 43758.5453;
  const f = s - Math.floor(s);
  return (f * 2 - 1);
}

/** Плавная интерполяция с smoothstep, чтобы переходы по полосам не были рывками. */
function smooth(t: number): number {
  return t * t * (3 - 2 * t);
}

export type TopologyFn = (count: number) => Vec3[];

/** Сфера — база и старт. Fibonacci, локальность индекса обеспечена. */
const sphere: TopologyFn = (n) => Array.from({ length: n }, (_, i) => fibonacciSphere(i, n, 1));

/** Тор в плоскости XZ (при XY схлопывается в ленту). Тубус заполнен золотым углом. */
const torus: TopologyFn = (n) => {
  const R = 0.7, r = 0.25;
  return Array.from({ length: n }, (_, i) => {
    const t = (i / n) * Math.PI * 2;
    const phi = GOLDEN_ANGLE * i;
    return { x: (R + r * Math.cos(phi)) * Math.cos(t), y: r * Math.sin(phi), z: (R + r * Math.cos(phi)) * Math.sin(t) };
  });
};

/** Диск в XZ, спиральное заполнение (видна сверху). */
const disc: TopologyFn = (n) => {
  return Array.from({ length: n }, (_, i) => {
    const t = i / n;
    const rad = Math.sqrt(t) * 0.95;
    const theta = GOLDEN_ANGLE * i * 0.6;
    return { x: Math.cos(theta) * rad, y: 0.02 * detJitter(i), z: Math.sin(theta) * rad };
  });
};

/** Двойная спираль: первые индексы — нить A, вторые — нить B (сдвиг π). Блоки узлов остаются на одной нити. */
const helix: TopologyFn = (n) => {
  const R = 0.5, turns = 3;
  const half = Math.floor(n / 2);
  return Array.from({ length: n }, (_, i) => {
    const s = i < half ? i / half : (i - half) / half;
    const strand = i < half ? 0 : Math.PI;
    const y = 1 - smooth(s) * 2;
    const theta = s * Math.PI * 2 * turns + strand;
    return { x: Math.cos(theta) * R, y, z: Math.sin(theta) * R };
  });
};

/** Пучок: плотный рой вокруг оси Y. Радиус растёт к краям, объём — детерминированным шумом. */
const bundle: TopologyFn = (n) => {
  return Array.from({ length: n }, (_, i) => {
    const t = i / n;
    const y = 1 - t * 2;
    const rho = (0.22 + 0.18 * Math.abs(y)) * (1 + 0.3 * detJitter(i));
    const theta = GOLDEN_ANGLE * i;
    return { x: Math.cos(theta) * rho, y, z: Math.sin(theta) * rho };
  });
};

/** Ломанный пучок: тот же рой, но сегменты по Y сдвинуты попеременно (зигзаг). На стыках — «искры» (связи). */
const bundleBroken: TopologyFn = (n) => {
  const segs = 4;
  return Array.from({ length: n }, (_, i) => {
    const t = i / n;
    const y = 1 - t * 2;
    const seg = Math.floor(t * segs);
    const offset = (seg % 2 === 0 ? 1 : -1) * 0.22 * smooth((t * segs) % 1);
    const rho = 0.24 * (1 + 0.3 * detJitter(i));
    const theta = GOLDEN_ANGLE * i;
    return { x: Math.cos(theta) * rho + offset, y, z: Math.sin(theta) * rho };
  });
};

/** Воронка: спираль с сужением и закруткой к горловине (низ). */
const vortex: TopologyFn = (n) => {
  return Array.from({ length: n }, (_, i) => {
    const t = i / n;
    const y = 1 - t * 2;                 // верх широк, низ (горловина) узко
    const rad = (0.15 + 0.8 * (1 - smooth(t))) * (1 + 0.15 * detJitter(i));
    const theta = GOLDEN_ANGLE * i * 1.4 + (1 - t) * Math.PI;
    return { x: Math.cos(theta) * rad, y, z: Math.sin(theta) * rad };
  });
};

/** Кубическая решётка: 3D-сетка, связи по осям. Порядок заполнения — змейка (локальность). */
const latticeCube: TopologyFn = (n) => {
  const side = Math.round(Math.cbrt(n));
  const step = 2 / side;
  return Array.from({ length: n }, (_, i) => {
    // змейка: по внутренней оси (X) вперёд/назад в каждом слое — соседние i близки
    let a = Math.floor(i / (side * side));
    const bRem = i % (side * side);
    const b = Math.floor(bRem / side);
    let c = bRem % side;
    if (a % 2 === 1) c = side - 1 - c;   // змейка по X в нечётных слоях
    const x = -1 + (c + 0.5) * step;
    const y = -1 + (b + 0.5) * step;
    const z = -1 + (a + 0.5) * step;
    return { x: x * 0.9, y: y * 0.9, z: z * 0.9 };
  });
};

/** Поле осколков: несколько плотных кластеров с разными центрами; между ними редкие длинные связи. */
const shardField: TopologyFn = (n) => {
  const shards = 5;
  return Array.from({ length: n }, (_, i) => {
    const s = Math.floor(i / (n / shards));      // непрерывный блок -> один осколок
    const local = (i - s * (n / shards)) / (n / shards);
    const angle = GOLDEN_ANGLE * s;
    const center = { x: Math.cos(angle) * 0.5, y: (s / shards) * 1.2 - 0.6, z: Math.sin(angle) * 0.5 };
    const rad = 0.22 * (0.6 + 0.6 * local);
    const li = Math.min(39, Math.floor(i - s * (n / shards)));
    const p = fibonacciSphere(li, 40, rad);
    return { x: center.x + p.x, y: center.y + p.y * rad, z: center.z + p.z };
  });
};

/** Туманность: плотное ядро, рыхлый рваный край (плотность падает с радиусом). */
const nebula: TopologyFn = (n) => {
  return Array.from({ length: n }, (_, i) => {
    const t = i / n;
    // ядро первые ~40%, периферия дальше (непрерывный блок по радиусу)
    const rad = Math.min(1, Math.sqrt(t) * (0.4 + 0.9 * t));
    const p = fibonacciSphere(i, n, rad);
    return { x: p.x * (1 - 0.15 * t), y: p.y * (1 - 0.15 * t), z: p.z };
  });
};

/** Фрактальное дерево: рекурсивное ветвление в DFS-порядке (соседние i — на близких ветвях). */
const fractalTree: TopologyFn = (n) => {
  const depth = 5;
  const branches: Vec3[] = [];
  // рекурсивно собираем точки вдоль ветвей; DFS сохраняет локальность индекса
  function grow(x: number, y: number, z: number, len: number, d: number, ax: number, ay: number, az: number) {
    if (d <= 0 || len < 0.04) {
      branches.push({ x, y, z });
      return;
    }
    const ex = x + ax * len, ey = y + ay * len, ez = z + az * len;
    // разветвление: две-три дочерние ветви с углом
    const splits = d >= 2 ? 2 : 1;
    for (let k = 0; k < splits; k++) {
      const spread = 0.6;
      const nx = ax + (detJitter(d * 10 + k) * spread);
      const ny = ay + 0.5 + Math.abs(detJitter(d * 10 + k)) * 0.2;
      const nz = az + (detJitter(d * 10 + k + 3) * spread);
      const nl = len * 0.68;
      grow(ex, ey, ez, nl, d - 1, nx, ny, nz);
    }
    branches.push({ x: ex, y: ey, z: ez });
  }
  grow(0, -1, 0, 0.5, depth, 0, 1, 0);
  // нормируем и распределяем n частиц по собранным точкам (повторяя при нехватке)
  const maxLen = Math.max(1, ...branches.flatMap((b) => [Math.abs(b.y), Math.abs(b.z)]));
  return Array.from({ length: n }, (_, i) => {
    const b = branches[Math.floor((i / n) * branches.length)];
    // слегка размазываем по близким точкам, чтобы частиц было ровно n
    const j = detJitter(i) * 0.05;
    return { x: b.x + j, y: b.y / maxLen, z: b.z / maxLen };
  });
};

/** Фрактальная оболочка: вложенные сферы убывающего радиуса (~вдвое). Блоки — по слоям. */
const fractalShell: TopologyFn = (n) => {
  const layers = 4;
  return Array.from({ length: n }, (_, i) => {
    const layer = Math.floor(i / (n / layers));
    const radius = Math.pow(0.5, layer);
    const local = (i - layer * (n / layers)) / (n / layers);
    const li = Math.min(36, Math.floor(local * 37));
    const p = fibonacciSphere(li, 37, 1);
    return { x: p.x * radius, y: p.y * radius, z: p.z * radius };
  });
};

/** Фрактальная снежинка: плоская шестилучевая звезда с рекурсивными ветвями (вращается в 3D). */
const fractalSnowflake: TopologyFn = (n) => {
  const arms = 6;
  const depth = 4;
  const pts: Vec3[] = [];
  function KochArm(start: Vec3, dir: Vec3, len: number, d: number) {
    if (d <= 0 || len < 0.03) { pts.push({ x: start.x + dir.x * len, y: start.y, z: start.z + dir.z * len }); return; }
    // упрощённый «кох»: разбиваем на сегменты со скосами
    const thirds = len / 3;
    const a = start;
    const b = { x: start.x + dir.x * thirds, y: start.y, z: start.z + dir.z * thirds };
    const apex = { x: start.x + dir.x * thirds + dir.z * thirds * 0.866, y: start.y, z: start.z + dir.x * thirds * 0.866 };
    const c = { x: start.x + dir.x * thirds * 2, y: start.y, z: start.z + dir.z * thirds * 2 };
    KochArm(a, { x: b.x - a.x, y: 0, z: b.z - a.z }, thirds, d - 1);
    KochArm(b, { x: apex.x - b.x, y: 0, z: apex.z - b.z }, thirds, d - 1);
    KochArm(apex, { x: c.x - apex.x, y: 0, z: c.z - apex.z }, thirds, d - 1);
    KochArm(c, { x: (start.x + dir.x * len) - c.x, y: 0, z: (start.z + dir.z * len) - c.z }, thirds, d - 1);
  }
  for (let a = 0; a < arms; a++) {
    const angle = (a / arms) * Math.PI * 2;
    const dir = { x: Math.cos(angle), y: 0, z: Math.sin(angle) };
    KochArm({ x: 0, y: 0, z: 0 }, dir, 0.9, depth);
  }
  return Array.from({ length: n }, (_, i) => {
    const p = pts[Math.floor((i / n) * pts.length)];
    const j = detJitter(i) * 0.03;
    return { x: p.x + j, y: p.y, z: p.z + j };
  });
};

/** Тетраэдр Серпинского: рекурсивное деление тетраэдра. */
const fractalTetra: TopologyFn = (n) => {
  const depth = 4;
  const V: Vec3[] = [
    { x: 0, y: 1, z: 0 },
    { x: 1, y: -0.5, z: 0.6 },
    { x: -1, y: -0.5, z: 0.6 },
    { x: 0, y: -0.5, z: -1 },
  ];
  const pts: Vec3[] = [];
  function sub(a: Vec3, b: Vec3, c: Vec3, d: Vec3, lvl: number) {
    if (lvl <= 0) { pts.push(a, b, c, d); return; }
    const ab = mid(a, b), ac = mid(a, c), ad = mid(a, d), bc = mid(b, c), bd = mid(b, d), cd = mid(c, d);
    sub(a, ab, ac, ad, lvl - 1);
    sub(ab, b, bc, bd, lvl - 1);
    sub(ac, bc, c, cd, lvl - 1);
    sub(ad, bd, cd, d, lvl - 1);
  }
  function mid(p: Vec3, q: Vec3): Vec3 { return { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2, z: (p.z + q.z) / 2 }; }
  sub(V[0], V[1], V[2], V[3], depth);
  return Array.from({ length: n }, (_, i) => {
    const p = pts[Math.floor((i / n) * pts.length)];
    const j = detJitter(i) * 0.04;
    return { x: p.x + j, y: p.y, z: p.z + j };
  });
};

/** Таблица генераторов по id. */
export const TOPOLOGY_GENERATORS: Record<string, TopologyFn> = {
  sphere, torus, disc, helix, bundle, "bundle-broken": bundleBroken,
  "fractal-tree": fractalTree, "fractal-shell": fractalShell,
  "fractal-snowflake": fractalSnowflake, "fractal-tetra": fractalTetra,
  "shard-field": shardField, vortex, "lattice-cube": latticeCube, nebula,
};

/** Сгенерировать позиции для топологии. Неизвестный id → сфера (безопасный fallback). */
export function generateTopology(id: string, count: number): Vec3[] {
  return (TOPOLOGY_GENERATORS[id] ?? sphere)(count);
}

/** Наклон камеры для топологии (повтор math, чтобы модуль был самодостаточен при вызове из UI). */
export function tiltFor(id: string, family?: string): number {
  return cameraTiltFor(family, id);
}
