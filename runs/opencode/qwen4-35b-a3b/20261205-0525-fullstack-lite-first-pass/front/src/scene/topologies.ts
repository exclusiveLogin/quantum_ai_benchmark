/**
 * Генераторы 14 топологий: позиции частиц в кубе единичного размера (~[-1,1]).
 * Каждая форма — своя математика (фракталы — настоящая рекурсия), частицы
 * нумеруются так, что кластеры узлов (сплошные блоки индексов) получаются
 * пространственно связными: k = floor(i * nodeCount / particleCount).
 */

export type Vec3 = [number, number, number];

/** Детерминированный ГПСЧ (mulberry32) — формы воспроизводимы между кадрами. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Fibonacci-сфера: равномерная раскладка по золотому сечению. */
function fibonacciSphere(n: number): Vec3[] {
  const pts: Vec3[] = [];
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < n; i++) {
    const y = 1 - (2 * i) / (n - 1 || 1);
    const r = Math.sqrt(Math.max(0, 1 - y * y));
    const th = golden * i;
    pts.push([Math.cos(th) * r * 0.9, y * 0.9, Math.sin(th) * r * 0.9]);
  }
  return pts;
}

/** Тор в плоскости XZ (в XY схлопывался бы в ленту при вращении вокруг Y). */
function torus(n: number): Vec3[] {
  const pts: Vec3[] = [];
  const R = 0.62;
  const r = 0.26;
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < n; i++) {
    const u = golden * i;
    const v = i * 2.399963;
    pts.push([
      (R + r * Math.cos(v)) * Math.cos(u),
      r * Math.sin(v) * 0.8,
      (R + r * Math.cos(v)) * Math.sin(u),
    ]);
  }
  return pts;
}

/** Плоский диск в XZ: спираль-заполнение от центра к краю. */
function disc(n: number): Vec3[] {
  const pts: Vec3[] = [];
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < n; i++) {
    const t = (i + 0.5) / n;
    const rad = Math.sqrt(t) * 0.88;
    const th = golden * i * 6;
    pts.push([Math.cos(th) * rad, (Math.sin(i * 0.7) * 0.02), Math.sin(th) * rad]);
  }
  return pts;
}

/** Двойная спираль: две нити со сдвигом 180°. */
function helix(n: number): Vec3[] {
  const pts: Vec3[] = [];
  const turns = 3.2;
  for (let i = 0; i < n; i++) {
    const t = i / n;
    const strand = i % 2 === 0 ? 0 : Math.PI;
    const ang = t * turns * Math.PI * 2 + strand;
    const rad = 0.42 + 0.1 * Math.sin(t * Math.PI);
    pts.push([Math.cos(ang) * rad, (t - 0.5) * 1.7, Math.sin(ang) * rad]);
  }
  return pts;
}

/** Пучок: плотный рой вокруг общей оси Y. */
function bundle(n: number, seed = 7): Vec3[] {
  const rand = rng(seed);
  const pts: Vec3[] = [];
  for (let i = 0; i < n; i++) {
    const t = i / n;
    const y = (t - 0.5) * 1.6;
    const rad = 0.3 * Math.sqrt(rand()) * (1 - 0.35 * Math.abs(t - 0.5) * 2);
    const ang = rand() * Math.PI * 2 + t * 4;
    pts.push([Math.cos(ang) * rad, y, Math.sin(ang) * rad]);
  }
  return pts;
}

/** Ломанный пучок: сегменты пучка со смещёнными осями (зигзаг). */
function bundleBroken(n: number): Vec3[] {
  const segs = 5;
  const per = Math.ceil(n / segs);
  const pts: Vec3[] = [];
  const rand = rng(21);
  for (let s = 0; s < segs; s++) {
    const cx = (s % 2 === 0 ? 1 : -1) * 0.16 * s;
    const cz = (s % 2 === 0 ? -1 : 1) * 0.1 * s;
    const y0 = (s / segs - 0.5) * 1.6;
    for (let j = 0; j < per && pts.length < n; j++) {
      const rad = 0.24 * Math.sqrt(rand());
      const ang = rand() * Math.PI * 2;
      pts.push([
        cx + Math.cos(ang) * rad,
        y0 + rand() * (1.6 / segs),
        cz + Math.sin(ang) * rad,
      ]);
    }
  }
  return pts;
}

/** Фрактальное дерево: рекурсивное ветвление, толщина падает к листьям. */
function fractalTree(n: number): Vec3[] {
  const pts: Vec3[] = [];
  const branches: { from: Vec3; to: Vec3; depth: number }[] = [];
  const grow = (from: Vec3, dir: Vec3, len: number, depth: number) => {
    if (depth === 0 || pts.length >= n) return;
    const to: Vec3 = [from[0] + dir[0] * len, from[1] + dir[1] * len, from[2] + dir[2] * len];
    branches.push({ from, to, depth });
    const spread = 0.55;
    for (let k = 0; k < 3; k++) {
      const ang = (k / 3) * Math.PI * 2 + depth;
      const nd: Vec3 = [
        dir[0] * 0.6 + Math.cos(ang) * spread,
        0.85,
        dir[2] * 0.6 + Math.sin(ang) * spread,
      ];
      const m = Math.hypot(nd[0], nd[1], nd[2]);
      grow(to, [nd[0] / m, nd[1] / m, nd[2] / m], len * 0.62, depth - 1);
    }
  };
  grow([0, -0.85, 0], [0, 1, 0], 0.5, 5);
  // Раскладываем частицы вдоль ветвей: у более глубоких (ближе к стволу) — плотнее.
  for (const b of branches) {
    const cnt = Math.max(1, Math.round((n / branches.length) * (b.depth / 5 + 0.4)));
    for (let j = 0; j < cnt && pts.length < n; j++) {
      const t = (j + 0.5) / cnt;
      pts.push([
        b.from[0] + (b.to[0] - b.from[0]) * t,
        b.from[1] + (b.to[1] - b.from[1]) * t,
        b.from[2] + (b.to[2] - b.from[2]) * t,
      ]);
    }
  }
  while (pts.length < n) {
    const b = branches[pts.length % branches.length];
    pts.push([...b.to] as Vec3);
  }
  return pts.slice(0, n);
}

/** Фрактальная оболочка: вложенные сферы убывающего радиуса. */
function fractalShell(n: number): Vec3[] {
  const pts: Vec3[] = [];
  const layers = 4;
  const per = Math.floor(n / layers);
  for (let l = 0; l < layers; l++) {
    const rad = 0.85 / (l + 1);
    const sub = fibonacciSphere(Math.max(3, per));
    for (const p of sub) {
      if (pts.length >= n) break;
      pts.push([p[0] * rad, p[1] * rad, p[2] * rad]);
    }
  }
  while (pts.length < n) pts.push(fibonacciSphere(n)[pts.length % n]);
  return pts.slice(0, n);
}

/** Фрактальная снежинка: шестилучевая звезда с рекурсивными ветвями, вращается в 3D. */
function fractalSnowflake(n: number): Vec3[] {
  const pts: Vec3[] = [];
  const arms = 6;
  const perArm = Math.floor(n / arms);
  for (let a = 0; a < arms; a++) {
    const ang = (a / arms) * Math.PI * 2;
    const dirX = Math.cos(ang);
    const dirZ = Math.sin(ang);
    const branch = (t0: number, t1: number, depth: number) => {
      if (depth === 0) return;
      const cnt = Math.max(2, Math.round(perArm / (depth * 2)));
      for (let j = 0; j < cnt; j++) {
        if (pts.length >= n) return;
        const t = t0 + ((t1 - t0) * (j + 0.5)) / cnt;
        const wig = depth === 1 ? 0 : Math.sin(t * 20) * 0.03;
        pts.push([dirX * t - dirZ * wig, wig * 0.5, dirZ * t + dirX * wig]);
      }
      if (depth > 1) {
        const mid = (t0 + t1) / 2;
        branch(mid, t1, depth - 1);
        const side = ang + Math.PI / 3;
        const sx = Math.cos(side) * 0.18;
        const sz = Math.sin(side) * 0.18;
        for (let j = 0; j < 4 && pts.length < n; j++) {
          const t = mid + (j / 4) * 0.15;
          pts.push([dirX * t + sx * (t - mid) * 4, 0, dirZ * t + sz * (t - mid) * 4]);
        }
      }
    };
    branch(0.08, 0.88, 3);
  }
  while (pts.length < n) pts.push([0, 0, 0]);
  return pts.slice(0, n);
}

/** Тетраэдр Серпинского: рекурсивное деление, вершины-частицы. */
function fractalTetra(n: number): Vec3[] {
  const verts: Vec3[] = [
    [0, 0.9, 0],
    [0.85, -0.45, 0.5],
    [-0.85, -0.45, 0.5],
    [0, -0.45, -0.85],
  ];
  const pts: Vec3[] = [];
  const subdivide = (a: Vec3, b: Vec3, c: Vec3, d: Vec3, depth: number) => {
    if (depth === 0) {
      const steps = 6;
      for (let i = 0; i <= steps; i++) {
        for (let j = 0; i + j <= steps; j++) {
          if (pts.length >= n) return;
          const k = (steps - i - j) / steps;
          const p: Vec3 = [
            a[0] + ((b[0] - a[0]) * i + (c[0] - a[0]) * j + (d[0] - a[0]) * k) / steps,
            a[1] + ((b[1] - a[1]) * i + (c[1] - a[1]) * j + (d[1] - a[1]) * k) / steps,
            a[2] + ((b[2] - a[2]) * i + (c[2] - a[2]) * j + (d[2] - a[2]) * k) / steps,
          ];
          pts.push(p);
        }
      }
      return;
    }
    const m = (p: Vec3, q: Vec3): Vec3 => [
      (p[0] + q[0]) / 2,
      (p[1] + q[1]) / 2,
      (p[2] + q[2]) / 2,
    ];
    const ab = m(a, b), ac = m(a, c), ad = m(a, d);
    const bc = m(b, c), bd = m(b, d), cd = m(c, d);
    subdivide(a, ab, ac, ad, depth - 1);
    subdivide(ab, b, bc, bd, depth - 1);
    subdivide(ac, bc, c, cd, depth - 1);
    subdivide(ad, bd, cd, d, depth - 1);
  };
  subdivide(verts[0], verts[1], verts[2], verts[3], 3);
  while (pts.length < n) {
    const v = verts[pts.length % 4];
    pts.push([v[0] * 0.98, v[1] * 0.98, v[2] * 0.98]);
  }
  return pts.slice(0, n);
}

/** Поле осколков: плотные кластеры с резкими гранями, между ними редко. */
function shardField(n: number): Vec3[] {
  const rand = rng(33);
  const clusters = 6;
  const centers: Vec3[] = [];
  for (let c = 0; c < clusters; c++) {
    centers.push([
      (rand() - 0.5) * 1.5,
      (rand() - 0.5) * 1.1,
      (rand() - 0.5) * 1.5,
    ]);
  }
  const pts: Vec3[] = [];
  for (let i = 0; i < n; i++) {
    const c = i % clusters;
    const ctr = centers[c];
    // Осколок: вытянутая вдоль случайной оси щётка — резкие грани.
    const shard = Math.floor(rand() * 3);
    const t = rand();
    const spread = 0.09;
    const p: Vec3 = [
      ctr[0] + (shard === 0 ? t * 0.3 : (rand() - 0.5) * spread),
      ctr[1] + (shard === 1 ? t * 0.3 - 0.15 : (rand() - 0.5) * spread),
      ctr[2] + (shard === 2 ? t * 0.3 - 0.15 : (rand() - 0.5) * spread),
    ];
    pts.push(p);
  }
  return pts;
}

/** Воронка: спираль с сужением и закруткой к центру. */
function vortex(n: number): Vec3[] {
  const pts: Vec3[] = [];
  const turns = 4.5;
  for (let i = 0; i < n; i++) {
    const t = i / n;
    const ang = t * turns * Math.PI * 2;
    const rad = 0.12 + t * 0.76;
    const y = 0.55 - t * 1.1 + Math.sin(t * 9) * 0.04;
    pts.push([Math.cos(ang) * rad, y, Math.sin(ang) * rad]);
  }
  return pts;
}

/** Кубическая решётка: 3D-сетка, связи строго по осям (задаёт linkMode). */
function latticeCube(n: number): Vec3[] {
  const side = Math.ceil(Math.cbrt(n));
  const pts: Vec3[] = [];
  for (let x = 0; x < side && pts.length < n; x++) {
    for (let y = 0; y < side && pts.length < n; y++) {
      for (let z = 0; z < side && pts.length < n; z++) {
        pts.push([
          (x / (side - 1 || 1) - 0.5) * 1.5,
          (y / (side - 1 || 1) - 0.5) * 1.5,
          (z / (side - 1 || 1) - 0.5) * 1.5,
        ]);
      }
    }
  }
  return pts;
}

/** Туманность: плотное ядро, рыхлый рваный край. */
function nebula(n: number): Vec3[] {
  const rand = rng(55);
  const pts: Vec3[] = [];
  for (let i = 0; i < n; i++) {
    // Смесь гауссова ядра и редкой периферии.
    const core = rand() < 0.7;
    const rad = core ? Math.pow(rand(), 2.2) * 0.5 : 0.5 + rand() * 0.45;
    const th = rand() * Math.PI * 2;
    const ph = Math.acos(2 * rand() - 1);
    pts.push([
      rad * Math.sin(ph) * Math.cos(th),
      rad * Math.sin(ph) * Math.sin(th) * 0.7,
      rad * Math.cos(ph),
    ]);
  }
  return pts;
}

/** Все генераторы по id из data.json. */
export const topologyGenerators: Record<string, (n: number) => Vec3[]> = {
  sphere: fibonacciSphere,
  torus,
  disc,
  helix,
  bundle: (n) => bundle(n),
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

/** Решётка связывается строго по осям — для неё свой режим связей. */
export function isAxisAligned(id: string): boolean {
  return id === 'lattice-cube';
}