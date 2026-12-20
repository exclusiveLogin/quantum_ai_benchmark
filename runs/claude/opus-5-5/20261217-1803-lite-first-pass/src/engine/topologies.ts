import { rng, type Vec3 } from './math3d';

/**
 * Генераторы 14 топологий сцены. Каждая функция раскладывает ровно `n` частиц так, чтобы
 * соседние индексы лежали рядом в пространстве: тогда кластер узла `floor(i·N/n)` — связная
 * область фигуры, а не россыпь (иначе центроиды совпадут и приборы покажут чушь).
 *
 * Рисунок связей у каждой формы свой: генератор отдаёт явные связи по структуре (ветви, нити,
 * рёбра решётки) и/или разрешает поиск ближайших соседей с ограничением по группе.
 */

/** Описание формы: позиции и подсказки построителю связей. */
export interface Shape {
  pos: Vec3[];
  /** Группа частицы (нить, слой, луч, осколок, сегмент); -1 — без группы. */
  group: Int32Array;
  /** Множитель яркости «чернил» частицы (дерево тускнеет к листьям). Не свечение. */
  weight: Float32Array;
  /** Явные связи по структуре: [i, j, вид]; вид 0 — обычная, 1 — искра на стыке, 2 — редкая длинная. */
  explicit: Array<[number, number, number]>;
  /** Добирать ли связи поиском ближайших соседей. */
  knn: boolean;
  /** Ближайшие соседи — только внутри одной группы. */
  knnSameGroup: boolean;
  /** Порог близости для поиска соседей (если не задан — порог топологии). */
  knnCutoff?: number;
  /** Порог соседей строгий (не расширяется по медианному шагу): рёбра решётки/тетраэдра. */
  knnStrict?: boolean;
  /** Индивидуальный предел связей частицы (рыхлый край туманности — меньше). */
  maxDeg?: Uint8Array;
}

const GOLDEN = Math.PI * (3 - Math.sqrt(5));

function emptyShape(n: number): Shape {
  return {
    pos: [],
    group: new Int32Array(n).fill(-1),
    weight: new Float32Array(n).fill(1),
    explicit: [],
    knn: true,
    knnSameGroup: false,
  };
}

/**
 * Вписывает фигуру: центр — по габариту, единый масштаб по всем осям так, чтобы самая дальняя
 * частица лежала на радиусе target. Вписывание по радиусу, а не по кубу: углы решётки и вершины
 * тетраэдра иначе выходят к камере и перспектива выносит их за кадр.
 */
function fit(pos: Vec3[], target = 0.95): void {
  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (const p of pos) {
    minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
    minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z);
  }
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2, cz = (minZ + maxZ) / 2;
  let rad = 0;
  for (const p of pos) rad = Math.max(rad, Math.hypot(p.x - cx, p.y - cy, p.z - cz));
  const k = target / (rad || 1);
  for (const p of pos) {
    p.x = (p.x - cx) * k;
    p.y = (p.y - cy) * k;
    p.z = (p.z - cz) * k;
  }
}

/** Fibonacci-сфера: равномерно, без полос и сгустков; порядок — сверху вниз (кластеры = пояса). */
function fibSphere(n: number, r = 1, rot = 0): Vec3[] {
  const out: Vec3[] = [];
  for (let i = 0; i < n; i++) {
    const y = 1 - (2 * (i + 0.5)) / n;
    const rad = Math.sqrt(Math.max(0, 1 - y * y));
    const th = i * GOLDEN + rot;
    out.push({ x: Math.cos(th) * rad * r, y: y * r, z: Math.sin(th) * rad * r });
  }
  return out;
}

function sphere(n: number): Shape {
  const s = emptyShape(n);
  s.pos = fibSphere(n, 0.95);
  return s;
}

/** Тор в плоскости XZ (вокруг вертикали): при вращении вокруг Y остаётся кольцом. */
function torus(n: number): Shape {
  const s = emptyShape(n);
  const R = 0.68, r = 0.27;
  // Сетка «колец»: nv точек на малой окружности, кольца идут по большой; соседние кольца сдвинуты
  // на полшага — поверхность «бублика» читается, а порядок по большому углу даёт связные кластеры.
  const nv = Math.max(5, Math.round(Math.sqrt((n * r) / R) * 1.2));
  const nu = Math.ceil(n / nv);
  for (let i = 0; i < n; i++) {
    const ui = Math.floor(i / nv), vi = i % nv;
    const u = (2 * Math.PI * (ui + 0.5)) / nu;
    const v = (2 * Math.PI * (vi + (ui % 2) * 0.5)) / nv;
    const rr = R + r * Math.cos(v);
    s.pos.push({ x: rr * Math.cos(u), y: r * Math.sin(v), z: rr * Math.sin(u) });
  }
  fit(s.pos);
  return s;
}

/** Плоский диск в XZ, заполненный подсолнечной спиралью; кластеры — секторы. */
function disc(n: number): Shape {
  const s = emptyShape(n);
  const pts: Array<{ p: Vec3; a: number }> = [];
  for (let i = 0; i < n; i++) {
    const r = 0.95 * Math.sqrt((i + 0.5) / n);
    const th = i * GOLDEN;
    const p = { x: r * Math.cos(th), y: 0.03 * Math.sin(r * 9), z: r * Math.sin(th) };
    pts.push({ p, a: (Math.atan2(p.z, p.x) + 2 * Math.PI) % (2 * Math.PI) });
  }
  pts.sort((a, b) => a.a - b.a);
  s.pos = pts.map((q) => q.p);
  return s;
}

/** Двойная спираль: две нити со сдвигом 180°, перекладины между ними. */
function helix(n: number): Shape {
  const s = emptyShape(n);
  s.knn = false;
  const per = Math.ceil(n / 2);
  const turns = 2.25;
  for (let i = 0; i < n; i++) {
    const strand = i % 2;
    const k = Math.floor(i / 2);
    const t = per > 1 ? k / (per - 1) : 0.5;
    const a = t * turns * 2 * Math.PI + strand * Math.PI;
    s.pos.push({ x: 0.46 * Math.cos(a), y: -1 + 2 * t, z: 0.46 * Math.sin(a) });
    s.group[i] = strand;
    if (i >= 2) s.explicit.push([i - 2, i, 0]);
    if (strand === 1 && k % 3 === 0) s.explicit.push([i - 1, i, 0]);
  }
  fit(s.pos);
  return s;
}

/**
 * Пучок: плотный рой нитей вдоль оси X с лёгкой закруткой. `breaks` > 0 рвёт его на сегменты
 * со смещёнными осями (зигзаг) — это ломанный пучок; связи на стыках становятся «искрами».
 */
function bundle(n: number, breaks: number, seed: number): Shape {
  const s = emptyShape(n);
  s.knn = true;
  s.knnSameGroup = true;
  const R = rng(seed);
  const strands = 7;
  const per = Math.ceil(n / strands);
  const segs = breaks + 1;
  const offY = [0.0, 0.14, -0.13, 0.12, -0.12];
  const offZ = [0.0, -0.1, 0.11, -0.08, 0.09];
  const tiltZ = [0.0, 0.22, -0.2, 0.18, -0.2];
  const strandAngle: number[] = [];
  const strandR: number[] = [];
  for (let k = 0; k < strands; k++) {
    strandAngle.push(k === 0 ? 0 : ((k - 1) / (strands - 1)) * 2 * Math.PI);
    strandR.push(k === 0 ? 0 : 0.17 + R() * 0.05);
  }
  const segOf: number[] = [];
  for (let i = 0; i < n; i++) {
    const strand = i % strands;
    const k = Math.floor(i / strands);
    const t = per > 1 ? k / (per - 1) : 0.5;
    let x = -1 + 2 * t;
    const a = strandAngle[strand] + t * 1.1;
    let y = strandR[strand] * Math.cos(a) + (R() - 0.5) * 0.03;
    let z = strandR[strand] * Math.sin(a) + (R() - 0.5) * 0.03;
    const seg = breaks > 0 ? Math.min(segs - 1, Math.floor(t * segs)) : 0;
    if (breaks > 0) {
      // Сегмент смещается с оси и поворачивается: силуэт «сломанный», зигзаг.
      const mid = -1 + (2 * (seg + 0.5)) / segs;
      const lx = x - mid;
      const c = Math.cos(tiltZ[seg % 5]), sn = Math.sin(tiltZ[seg % 5]);
      const rx = lx * c - y * sn;
      const ry = lx * sn + y * c;
      x = mid + rx + (seg - (segs - 1) / 2) * 0.05;
      y = ry + offY[seg % 5];
      z = z + offZ[seg % 5];
    }
    segOf.push(seg);
    s.group[i] = seg;
    s.pos.push({ x, y, z });
    const prev = i - strands;
    if (prev >= 0) {
      const kind = segOf[prev] !== seg ? 1 : 0;
      s.explicit.push([prev, i, kind]);
    }
  }
  s.knnCutoff = 0.2;
  fit(s.pos);
  return s;
}

/** Отрезок фрактала: начало, конец, уровень рекурсии, родитель и группа (луч/поддерево). */
interface Seg {
  a: Vec3;
  b: Vec3;
  level: number;
  parent: number;
  group: number;
}

/**
 * Раскладывает n частиц по набору отрезков равным шагом по суммарной длине (в порядке обхода).
 * Связи: соседние точки одного отрезка и первая точка отрезка — с ближайшей точкой родителя.
 */
function sampleSegments(segs: Seg[], n: number, s: Shape, fadeByLevel: boolean, maxLevel: number, levelDensity?: number[]): void {
  // Плотность по уровню: у снежинки главные лучи гуще боковых ветвей, чтобы звезда читалась с кадра.
  const dens = (lvl: number) => (levelDensity ? levelDensity[Math.min(lvl, levelDensity.length - 1)] : 1);
  const lens = segs.map((g) => Math.hypot(g.b.x - g.a.x, g.b.y - g.a.y, g.b.z - g.a.z) * dens(g.level));
  const total = lens.reduce((a, b) => a + b, 0);
  const step = total / n;
  const segPoints: number[][] = segs.map(() => []);
  let acc = 0;
  let si = 0;
  for (let i = 0; i < n; i++) {
    const target = (i + 0.5) * step;
    while (si < segs.length - 1 && acc + lens[si] < target) {
      acc += lens[si];
      si++;
    }
    const g = segs[si];
    const t = Math.min(1, Math.max(0, (target - acc) / (lens[si] || 1)));
    s.pos.push({ x: g.a.x + (g.b.x - g.a.x) * t, y: g.a.y + (g.b.y - g.a.y) * t, z: g.a.z + (g.b.z - g.a.z) * t });
    s.group[i] = g.group;
    if (fadeByLevel) s.weight[i] = 1 - 0.55 * (g.level / Math.max(1, maxLevel));
    segPoints[si].push(i);
  }
  segs.forEach((g, k) => {
    const pts = segPoints[k];
    for (let j = 1; j < pts.length; j++) s.explicit.push([pts[j - 1], pts[j], 0]);
    if (pts.length && g.parent >= 0) {
      // Стык с родителем: ближайшая точка родительского отрезка (или его предков).
      let p = g.parent;
      while (p >= 0 && segPoints[p].length === 0) p = segs[p].parent;
      if (p >= 0) {
        const first = s.pos[pts[0]];
        let best = -1, bd = Infinity;
        for (const q of segPoints[p]) {
          const d = Math.hypot(s.pos[q].x - first.x, s.pos[q].y - first.y, s.pos[q].z - first.z);
          if (d < bd) { bd = d; best = q; }
        }
        if (best >= 0) s.explicit.push([best, pts[0], 0]);
      }
    }
  });
}

/** Фрактальное дерево: бинарное ветвление рекурсией (5 уровней), плоскость ветвления поворачивается на каждом уровне. */
function fractalTree(n: number, depth: number): Shape {
  const s = emptyShape(n);
  s.knn = false;
  const segs: Seg[] = [];
  const grow = (a: Vec3, dir: Vec3, len: number, level: number, parent: number, plane: number, group: number) => {
    const b = { x: a.x + dir.x * len, y: a.y + dir.y * len, z: a.z + dir.z * len };
    const idx = segs.length;
    segs.push({ a, b, level, parent, group });
    if (level + 1 >= depth) return;
    const spread = 0.52;
    for (const sign of [-1, 1]) {
      // Поворот направления на ±spread в плоскости, которая крутится на 90° с каждым уровнем.
      const ang = plane + level * (Math.PI / 2);
      const ax = { x: Math.cos(ang), y: 0, z: Math.sin(ang) };
      const c = Math.cos(spread * sign), sn = Math.sin(spread * sign);
      const nd = { x: dir.x * c + ax.x * sn, y: dir.y * c + ax.y * sn, z: dir.z * c + ax.z * sn };
      const m = Math.hypot(nd.x, nd.y, nd.z);
      grow(b, { x: nd.x / m, y: nd.y / m, z: nd.z / m }, len * 0.7, level + 1, idx, plane, level === 0 ? (sign < 0 ? 0 : 1) : group);
    }
  };
  grow({ x: 0, y: -1, z: 0 }, { x: 0, y: 1, z: 0 }, 0.62, 0, -1, 0.3, 0);
  sampleSegments(segs, n, s, true, depth - 1);
  fit(s.pos);
  return s;
}

/** Фрактальная оболочка: вложенные Fibonacci-сферы, каждая следующая вдвое меньше. */
function fractalShell(n: number, depth: number): Shape {
  const s = emptyShape(n);
  s.knnSameGroup = true;
  const radii = Array.from({ length: depth }, (_, k) => 0.95 / Math.pow(2, k));
  const w = radii.map((r) => Math.pow(r, 0.75));
  const sw = w.reduce((a, b) => a + b, 0);
  const counts = w.map((x) => Math.max(8, Math.round((n * x) / sw)));
  let diff = n - counts.reduce((a, b) => a + b, 0);
  counts[0] += diff;
  diff = 0;
  let i = 0;
  radii.forEach((r, k) => {
    for (const p of fibSphere(counts[k], r, k * 0.7)) {
      s.pos.push(p);
      s.group[i++] = k;
    }
  });
  return s;
}

/**
 * Фрактальная снежинка: шесть лучей, у каждого рекурсивные боковые ветви под ±60°.
 * Лежит в плоскости XZ: при вращении вокруг вертикали звезда крутится в своей плоскости, а наклон
 * камеры (почти фронтально к звезде) показывает её объёмный поворот, а не ребро.
 */
function fractalSnowflake(n: number, depth: number): Shape {
  const s = emptyShape(n);
  s.knn = false;
  const segs: Seg[] = [];
  const arm = (a: Vec3, ang: number, len: number, level: number, parent: number, group: number) => {
    const b = { x: a.x + Math.cos(ang) * len, y: 0, z: a.z + Math.sin(ang) * len };
    const idx = segs.length;
    segs.push({ a, b, level, parent, group });
    if (level + 1 >= depth) return;
    for (const f of [0.5]) {
      const p = { x: a.x + (b.x - a.x) * f, y: 0, z: a.z + (b.z - a.z) * f };
      const sub = len * 0.38;
      arm(p, ang + Math.PI / 3, sub, level + 1, idx, group);
      arm(p, ang - Math.PI / 3, sub, level + 1, idx, group);
    }
  };
  for (let k = 0; k < 6; k++) arm({ x: 0, y: 0, z: 0 }, (k * Math.PI) / 3 + Math.PI / 2, 0.95, 0, -1, k);
  sampleSegments(segs, n, s, false, depth - 1, [1, 0.5, 0.32, 0.22]);
  // Лучи сходятся в центре: связываем ближайшие к центру точки соседних лучей, чтобы звезда была цельной.
  const inner: number[] = [];
  for (let i = 0; i < n; i++) {
    const g = s.group[i];
    const r = Math.hypot(s.pos[i].x, s.pos[i].z);
    if (inner[g] === undefined || r < Math.hypot(s.pos[inner[g]].x, s.pos[inner[g]].z)) inner[g] = i;
  }
  for (let k = 0; k < 6; k++) {
    const a = inner[k], b = inner[(k + 1) % 6];
    if (a !== undefined && b !== undefined) s.explicit.push([a, b, 0]);
  }
  fit(s.pos);
  return s;
}

/** Тетраэдр Серпинского: вершины рекурсивного деления, связи — по рёбрам под-тетраэдров. */
function fractalTetra(n: number, maxDepth: number): Shape {
  const s = emptyShape(n);
  const base: Vec3[] = [
    { x: 1, y: 1, z: 1 },
    { x: -1, y: -1, z: 1 },
    { x: -1, y: 1, z: -1 },
    { x: 1, y: -1, z: -1 },
  ];
  const mid = (a: Vec3, b: Vec3): Vec3 => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2 });
  /** Уникальные вершины уровня d в порядке обхода в глубину (под-пирамиды идут блоками). */
  const verts = (d: number): Vec3[] => {
    const out: Vec3[] = [];
    const seen = new Set<string>();
    const rec = (t: Vec3[], lvl: number) => {
      if (lvl === d) {
        for (const v of t) {
          const key = `${v.x.toFixed(4)},${v.y.toFixed(4)},${v.z.toFixed(4)}`;
          if (!seen.has(key)) { seen.add(key); out.push(v); }
        }
        return;
      }
      for (let k = 0; k < 4; k++) rec(t.map((v) => mid(v, t[k])), lvl + 1);
    };
    rec(base, 0);
    return out;
  };
  let d = 0;
  while (d < maxDepth && 2 * Math.pow(4, d + 1) + 2 <= n) d++;
  const coarse = verts(d);
  const fine = d < maxDepth ? verts(d + 1) : coarse;
  const key = (v: Vec3) => `${v.x.toFixed(4)},${v.y.toFixed(4)},${v.z.toFixed(4)}`;
  const coarseSet = new Set(coarse.map(key));
  const extra = fine.filter((v) => !coarseSet.has(key(v)));
  const need = n - coarse.length;
  const chosen = new Set<string>(coarse.map(key));
  // Добираем середины рёбер равномерным шагом по обходу, чтобы детализация росла по всему объёму.
  for (let k = 0; k < need && extra.length; k++) chosen.add(key(extra[Math.floor(((k + 0.5) * extra.length) / need)]));
  const ordered = fine.filter((v) => chosen.has(key(v)));
  for (const v of coarse) if (!ordered.some((o) => key(o) === key(v))) ordered.push(v);
  s.pos = ordered.slice(0, n).map((v) => ({ ...v }));
  while (s.pos.length < n) s.pos.push({ ...coarse[s.pos.length % coarse.length] });
  // Ребро под-тетраэдра уровня d до вписывания; вписывание по радиусу (вершины на √3) масштабирует его так же.
  const edge = ((2 * Math.SQRT2) / Math.pow(2, d)) * (0.95 / Math.sqrt(3));
  fit(s.pos);
  // Порог — длина ребра под-тетраэдра уровня d (после вписывания в куб).
  s.knnCutoff = edge * 1.04;
  s.knnStrict = true;
  return s;
}

/** Поле осколков: плотные кристаллы с резкими гранями; между соседними — по одной редкой длинной связи. */
function shardField(n: number, seed: number): Shape {
  const s = emptyShape(n);
  s.knnSameGroup = true;
  s.knnCutoff = 0.17;
  const R = rng(seed);
  const centers: Vec3[] = [
    { x: -0.62, y: 0.38, z: 0.15 },
    { x: 0.0, y: 0.62, z: -0.35 },
    { x: 0.62, y: 0.3, z: 0.25 },
    { x: 0.55, y: -0.4, z: -0.3 },
    { x: -0.05, y: -0.62, z: 0.35 },
    { x: -0.62, y: -0.3, z: -0.4 },
    { x: 0.02, y: 0.02, z: 0.05 },
  ];
  const K = centers.length;
  let idx = 0;
  for (let k = 0; k < K; k++) {
    const cnt = Math.floor(n / K) + (k < n % K ? 1 : 0);
    // Осколок — вытянутый октаэдр со случайной ориентацией, частицы на его гранях (резкие плоскости).
    const ax = R() * Math.PI, ay = R() * Math.PI;
    const L = 0.28 + R() * 0.08, W = 0.1 + R() * 0.04;
    const v: Vec3[] = [
      { x: 0, y: L, z: 0 }, { x: 0, y: -L, z: 0 },
      { x: W, y: 0, z: 0 }, { x: -W, y: 0, z: 0 },
      { x: 0, y: 0, z: W * 1.4 }, { x: 0, y: 0, z: -W * 1.4 },
    ];
    const faces = [[0, 2, 4], [0, 4, 3], [0, 3, 5], [0, 5, 2], [1, 2, 4], [1, 4, 3], [1, 3, 5], [1, 5, 2]];
    const pts: Vec3[] = [];
    for (let j = 0; j < cnt; j++) {
      const f = faces[j % faces.length];
      let u = R(), w = R();
      if (u + w > 1) { u = 1 - u; w = 1 - w; }
      const a = v[f[0]], b = v[f[1]], c = v[f[2]];
      pts.push({ x: a.x + (b.x - a.x) * u + (c.x - a.x) * w, y: a.y + (b.y - a.y) * u + (c.y - a.y) * w, z: a.z + (b.z - a.z) * u + (c.z - a.z) * w });
    }
    // Порядок внутри осколка — сверху вниз, чтобы блок индексов был связным.
    pts.sort((p, q) => q.y - p.y);
    for (const p of pts) {
      const cx = Math.cos(ax), sx = Math.sin(ax), cy = Math.cos(ay), sy = Math.sin(ay);
      const y1 = p.y * cx - p.z * sx, z1 = p.y * sx + p.z * cx;
      const x2 = p.x * cy + z1 * sy, z2 = -p.x * sy + z1 * cy;
      s.pos.push({ x: centers[k].x + x2, y: centers[k].y + y1, z: centers[k].z + z2 });
      s.group[idx++] = k;
    }
  }
  // Редкие длинные связи: между каждой парой соседних осколков — одна, по ближайшим точкам.
  for (let a = 0; a < K; a++)
    for (let b = a + 1; b < K; b++) {
      let best: [number, number] | null = null, bd = Infinity;
      for (let i = 0; i < n; i++) {
        if (s.group[i] !== a) continue;
        for (let j = 0; j < n; j++) {
          if (s.group[j] !== b) continue;
          const d = Math.hypot(s.pos[i].x - s.pos[j].x, s.pos[i].y - s.pos[j].y, s.pos[i].z - s.pos[j].z);
          if (d < bd) { bd = d; best = [i, j]; }
        }
      }
      if (best && bd < 0.6) s.explicit.push([best[0], best[1], 2]);
    }
  return s;
}

/** Воронка: три рукава спирали сужаются и закручиваются к горловине; кластеры — пояса воронки. */
function vortex(n: number): Shape {
  const s = emptyShape(n);
  const arms = 3;
  const per = Math.ceil(n / arms);
  for (let i = 0; i < n; i++) {
    const arm = i % arms;
    const k = Math.floor(i / arms);
    const t = per > 1 ? k / (per - 1) : 0.5;
    const r = 0.1 + 0.88 * Math.pow(1 - t, 1.5);
    const a = (arm * 2 * Math.PI) / arms + t * 2.4 * 2 * Math.PI;
    s.pos.push({ x: r * Math.cos(a), y: 0.95 - 1.9 * t, z: r * Math.sin(a) });
    s.group[i] = arm;
    if (i >= arms) s.explicit.push([i - arms, i, 0]);
  }
  fit(s.pos);
  return s;
}

/** Кубическая решётка a×b×c ≈ n узлов, связи строго по осям. */
function latticeCube(n: number): Shape {
  const s = emptyShape(n);
  s.knn = false;
  let best = [1, 1, n], bestScore = Infinity;
  for (let a = 2; a <= 12; a++)
    for (let b = a; b <= 12; b++)
      for (let c = b; c <= 14; c++) {
        const p = a * b * c;
        if (p < n) continue;
        const score = (p - n) * 3 + (c - a) * 4;
        if (score < bestScore) { bestScore = score; best = [a, b, c]; }
      }
  const [A, B, C] = best;
  const coord: Array<[number, number, number]> = [];
  for (let x = 0; x < C && coord.length < n; x++)
    for (let y = 0; y < B && coord.length < n; y++)
      for (let z = 0; z < A && coord.length < n; z++) coord.push([x, y, z]);
  const step = 1.9 / Math.max(C - 1, 1);
  const index = new Map<string, number>();
  coord.forEach(([x, y, z], i) => {
    s.pos.push({ x: x * step, y: y * step, z: z * step });
    s.group[i] = x;
    index.set(`${x},${y},${z}`, i);
  });
  coord.forEach(([x, y, z], i) => {
    for (const [dx, dy, dz] of [[1, 0, 0], [0, 1, 0], [0, 0, 1]]) {
      const j = index.get(`${x + dx},${y + dy},${z + dz}`);
      if (j !== undefined) s.explicit.push([i, j, 0]);
    }
  });
  fit(s.pos);
  return s;
}

/** Туманность: плотное ядро, рыхлый рваный край; кластеры — клинья по азимуту. */
function nebula(n: number, seed: number): Shape {
  const s = emptyShape(n);
  const R = rng(seed);
  const pts: Array<{ p: Vec3; a: number; r: number }> = [];
  for (let i = 0; i < n; i++) {
    const u = R();
    const z = 2 * R() - 1;
    const ph = 2 * Math.PI * R();
    const sr = Math.sqrt(1 - z * z);
    const dir = { x: sr * Math.cos(ph), y: z * 0.75, z: sr * Math.sin(ph) };
    // Рваный край: радиус модулируется «шумом» направления; ядро — степенное сгущение к центру.
    const rag = 1 + 0.38 * Math.sin(dir.x * 5.1 + dir.y * 3.3) * Math.cos(dir.z * 4.7 - dir.x * 2.1);
    const r = 0.95 * Math.pow(u, 1.35) * rag;
    const p = { x: dir.x * r, y: dir.y * r, z: dir.z * r };
    pts.push({ p, a: (Math.atan2(p.z, p.x) + 2 * Math.PI) % (2 * Math.PI), r });
  }
  pts.sort((a, b) => a.a - b.a);
  s.pos = pts.map((q) => q.p);
  s.maxDeg = new Uint8Array(pts.map((q) => (q.r < 0.3 ? 5 : q.r < 0.55 ? 3 : 1)));
  fit(s.pos);
  return s;
}

/**
 * Строит форму топологии по id.
 * @param id идентификатор из библиотеки (data.json → topologies)
 * @param n число частиц
 * @param depth глубина рекурсии для фракталов (из данных)
 */
export function buildShape(id: string, n: number, depth?: number): Shape {
  switch (id) {
    case 'torus': return torus(n);
    case 'disc': return disc(n);
    case 'helix': return helix(n);
    case 'bundle': return bundle(n, 0, 11);
    case 'bundle-broken': return bundle(n, 3, 11);
    case 'fractal-tree': return fractalTree(n, depth ?? 5);
    case 'fractal-shell': return fractalShell(n, depth ?? 4);
    case 'fractal-snowflake': return fractalSnowflake(n, depth ?? 4);
    case 'fractal-tetra': return fractalTetra(n, depth ?? 4);
    case 'shard-field': return shardField(n, 7);
    case 'vortex': return vortex(n);
    case 'lattice-cube': return latticeCube(n);
    case 'nebula': return nebula(n, 5);
    case 'sphere':
    default: return sphere(n);
  }
}
