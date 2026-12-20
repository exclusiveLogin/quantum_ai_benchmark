/**
 * Генераторы 14 топологий библиотеки (T7). Фигура вписана примерно в куб
 * единичного размера (координаты до ~1.1 по главной оси). Контракт генератора:
 * positions(count) возвращает РОВНО count точек на всём диапазоне 60…400,
 * силуэт читается на любом P. Детерминированность: без Math.random, только
 * дешёвый хеш и золотой угол — одинаковый прогон даёт одинаковую фигуру.
 */

export interface Skeleton {
  /** Вершины каркаса xyz. */
  verts: number[][];
  /** Рёбра парами индексов вершин; общие вершины не дублируются. */
  edges: Array<[number, number]>;
}

/** Золотой угол — база фибоначчи-раскладок без полос и сгустков. */
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
const TWO_PI = Math.PI * 2;

/** Детерминированный хеш [0..1) — замена случайности. */
function h1(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
}

/** Фибоначчи-сфера радиуса r: равномерная поверхность без полос. */
function fibonacciSphere(count: number, radius: number): Float32Array {
  const pos = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    // Доли по широте берём из центра «пояса» точки — равномерность без полос.
    const y = 1 - ((2 * i + 1) / count);
    const r = Math.sqrt(Math.max(0, 1 - y * y));
    const theta = GOLDEN_ANGLE * i;
    pos[i * 3] = Math.cos(theta) * r * radius;
    pos[i * 3 + 1] = y * radius;
    pos[i * 3 + 2] = Math.sin(theta) * r * radius;
  }
  return pos;
}

/**
 * Каркас → ровно count точек. Вершины каркаса сохраняются как общие точки,
 * вдоль рёбер бюджет внутренних точек делится пропорционально длине ребра
 * методом наибольших остатков (сумма ровно budget), связи — цепочки по рёбрам.
 * Так фрактал живёт на любом P от 60 до 400 без пустот и дублей вершин.
 */
function skeletonToCloud(
  skel: Skeleton,
  count: number,
): { pos: Float32Array; pairs: Array<[number, number]> } {
  const V = skel.verts.length;
  const pos = new Float32Array(count * 3);
  const pairs: Array<[number, number]> = [];
  const vN = Math.min(V, count);
  for (let v = 0; v < vN; v++) {
    pos[v * 3] = skel.verts[v][0];
    pos[v * 3 + 1] = skel.verts[v][1];
    pos[v * 3 + 2] = skel.verts[v][2];
  }
  if (count <= V) {
    // Обрезанный каркас: связи среди видимых вершин.
    for (const [a, b] of skel.edges) if (a < vN && b < vN) pairs.push([a, b]);
    return { pos, pairs };
  }

  const lens = skel.edges.map(([a, b]) => {
    const [x1, y1, z1] = skel.verts[a];
    const [x2, y2, z2] = skel.verts[b];
    return Math.hypot(x2 - x1, y2 - y1, z2 - z1);
  });
  const total = lens.reduce((s, l) => s + l, 0) || 1;
  const budget = count - V;

  // Наибольшие остатки: целые части + раздача дробного хвоста по убыванию
  // доли — сумма ровно budget, длинные рёбра получают больше точек.
  const raw = lens.map((l) => (l / total) * budget);
  const perEdge = raw.map((r) => Math.floor(r));
  let left = budget - perEdge.reduce((s, n) => s + n, 0);
  const byFrac = raw
    .map((_, e) => e)
    .sort((p, q) => raw[q] - Math.floor(raw[q]) - (raw[p] - Math.floor(raw[p])));
  for (let i = 0; left > 0; i = (i + 1) % byFrac.length) {
    perEdge[byFrac[i]]++;
    left--;
  }

  // Точки вдоль рёбер: цепочка от вершины a к вершине b, концы — сами вершины.
  let cursor = V;
  skel.edges.forEach(([a, b], e) => {
    const n = perEdge[e];
    const [x1, y1, z1] = skel.verts[a];
    const [x2, y2, z2] = skel.verts[b];
    let prev = a;
    for (let k = 1; k <= n && cursor < count; k++) {
      const t = k / (n + 1);
      pos[cursor * 3] = x1 + (x2 - x1) * t;
      pos[cursor * 3 + 1] = y1 + (y2 - y1) * t;
      pos[cursor * 3 + 2] = z1 + (z2 - z1) * t;
      pairs.push([prev, cursor]);
      prev = cursor;
      cursor++;
    }
    pairs.push([prev, b]);
  });
  return { pos, pairs };
}

/** Рекурсивное дерево: ствол вверх, дети с разворотом вокруг вертикали. */
function treeSkeleton(depth: number): Skeleton {
  const verts: number[][] = [];
  const edges: Array<[number, number]> = [];
  function grow(
    x: number, y: number, z: number,
    dx: number, dy: number, dz: number,
    len: number, level: number, parent: number, az: number,
  ): void {
    const idx = verts.length;
    verts.push([x, y, z]);
    if (parent >= 0) edges.push([parent, idx]);
    if (level <= 0) return;
    for (const s of [-1, 1]) {
      let ndx: number;
      let ndy: number;
      let ndz: number;
      const nextAz = az + s * 2.4;
      if (Math.hypot(dx, dz) < 1e-6) {
        // Вертикальный ствол: дети расходятся наклоном по азимуту.
        ndx = Math.sin(0.55) * Math.cos(nextAz);
        ndz = Math.sin(0.55) * Math.sin(nextAz);
        ndy = Math.cos(0.55);
      } else {
        // Разворот направления вокруг вертикали + тяга кверху.
        const ang = 0.55 * s;
        ndx = dx * Math.cos(ang) - dz * Math.sin(ang);
        ndz = dx * Math.sin(ang) + dz * Math.cos(ang);
        ndy = dy + 0.22;
        const nl = Math.hypot(ndx, ndy, ndz);
        ndx /= nl;
        ndy /= nl;
        ndz /= nl;
      }
      grow(
        x + dx * len, y + dy * len, z + dz * len,
        ndx, ndy, ndz,
        len * 0.7, level - 1, idx, nextAz,
      );
    }
  }
  grow(0, -1, 0, 0, 1, 0, 0.62, depth, -1, 0);
  return { verts, edges };
}

/** Плоская рекурсивная звезда: шесть arms с раздвоением в плоскости XY. */
function snowflakeSkeleton(depth: number): Skeleton {
  const verts: number[][] = [[0, 0, 0]];
  const edges: Array<[number, number]> = [];
  function grow(
    x: number, y: number, dx: number, dy: number,
    len: number, level: number, parent: number,
  ): void {
    const tx = x + dx * len;
    const ty = y + dy * len;
    const idx = verts.length;
    verts.push([tx, ty, 0]);
    edges.push([parent, idx]);
    if (level <= 0) return;
    for (const s of [-1, 1]) {
      const ang = 0.42 * s;
      grow(
        tx, ty,
        dx * Math.cos(ang) - dy * Math.sin(ang),
        dx * Math.sin(ang) + dy * Math.cos(ang),
        len * 0.52, level - 1, idx,
      );
    }
  }
  for (let a = 0; a < 6; a++) {
    const ang = (a / 6) * TWO_PI;
    grow(0, 0, Math.cos(ang), Math.sin(ang), 0.55, depth - 1, 0);
  }
  return { verts, edges };
}

/** Тетраэдр Серпинского: рекурсивное деление на 4 угловых под-тетраэдра. */
function sierpinskiSkeleton(levels: number): Skeleton {
  const verts: number[][] = [];
  const keyMap = new Map<string, number>();
  const edgeKeys = new Set<string>();
  const edges: Array<[number, number]> = [];
  // Ключ с запасом по точности: глубина 4 даёт рёбра ~0.11, шаг 1/64 не сливает.
  const vid = (p: number[]): number => {
    const key = `${Math.round(p[0] * 64)},${Math.round(p[1] * 64)},${Math.round(p[2] * 64)}`;
    let id = keyMap.get(key);
    if (id === undefined) {
      id = verts.length;
      verts.push(p);
      keyMap.set(key, id);
    }
    return id;
  };
  function sub(a: number, b: number, c: number, d: number, level: number): void {
    for (const [p, q] of [[a, b], [a, c], [a, d], [b, c], [b, d], [c, d]] as Array<[number, number]>) {
      const key = `${Math.min(p, q)}-${Math.max(p, q)}`;
      if (!edgeKeys.has(key)) {
        edgeKeys.add(key);
        edges.push([p, q]);
      }
    }
    if (level <= 0) return;
    // Середины рёбер от вершины: угловые под-тетраэдры при общей вершине.
    const mid = (p: number, q: number): number =>
      vid([
        (verts[p][0] + verts[q][0]) / 2,
        (verts[p][1] + verts[q][1]) / 2,
        (verts[p][2] + verts[q][2]) / 2,
      ]);
    for (const corner of [a, b, c, d]) {
      const m = [a, b, c, d].filter((v) => v !== corner).map((o) => mid(corner, o));
      sub(corner, m[0], m[1], m[2], level - 1);
    }
  }
  // Базовый тетраэдр: вершины куба с чередующимся знаком — правильный.
  const base = [
    [1, 1, 1], [1, -1, -1], [-1, 1, -1], [-1, -1, 1],
  ].map((p) => p.map((v) => v * 0.62));
  const ids = base.map(vid);
  sub(ids[0], ids[1], ids[2], ids[3], levels - 1);
  return { verts, edges };
}

/** Число вершин каркаса на уровне — для подгонки глубины под число частиц. */
function treeVertsAt(d: number): number {
  return 2 ** (d + 1) - 1;
}
function snowflakeVertsAt(d: number): number {
  // Центр + 6 рукавов, каждый — бинарное дерево глубины d-1.
  const arm = 2 ** d - 1;
  return 1 + 6 * arm;
}
function sierpinskiVertsAt(levels: number): number {
  // Уровень 0 — базовый тетраэдр; деление добавляет 6 середин на ветвление.
  let v = 4;
  for (let l = 1; l < levels; l++) v += 6 * 4 ** (l - 1) * 1;
  return v;
}

/** Эффективная глубина рекурсии под число частиц: каркас не съедает облако. */
function fitDepth(
  vertsAt: (d: number) => number,
  maxDepth: number,
  count: number,
  factor = 0.55,
): number {
  let d = maxDepth;
  while (d > 2 && vertsAt(d) > count * factor) d--;
  return d;
}

/** Слои фрактальной оболочки: радиусы и точный делёж count по весу r². */
const SHELL_RADII = [1, 0.55, 0.3, 0.16];
function shellShares(count: number): number[] {
  const w = SHELL_RADII.map((r) => r * r);
  const sum = w.reduce((s, v) => s + v, 0);
  const raw = w.map((v) => (count * v) / sum);
  const shares = raw.map((r) => Math.floor(r));
  let left = count - shares.reduce((s, n) => s + n, 0);
  const byFrac = raw
    .map((_, i) => i)
    .sort((p, q) => raw[q] - Math.floor(raw[q]) - (raw[p] - Math.floor(raw[p])));
  for (let i = 0; left > 0; i = (i + 1) % byFrac.length) {
    shares[byFrac[i]]++;
    left--;
  }
  return shares;
}

/** Ячейки решётки: куб n³ с точным отбором count ячеек по детерминированному
 *  хешу — «дырки» рассыпаны равносильно, порядок точек стабильный. */
function latticeCells(count: number): Array<[number, number, number]> {
  const n = Math.max(4, Math.min(8, Math.ceil(Math.cbrt(count))));
  const cells: Array<[number, number, number, number]> = [];
  for (let x = 0; x < n; x++) {
    for (let y = 0; y < n; y++) {
      for (let z = 0; z < n; z++) {
        cells.push([x, y, z, h1(x * 31 + y * 17 + z * 7 + 5)]);
      }
    }
  }
  // n³ ≥ count по построению: лишние ячейки уходим по хешу — равномерно.
  const kept = cells
    .sort((p, q) => p[3] - q[3])
    .slice(0, count)
    .map(([x, y, z]) => [x, y, z] as [number, number, number])
    .sort((p, q) => p[0] - q[0] || p[1] - q[1] || p[2] - q[2]);
  return kept;
}

/**
 * Реестр форм. Каждая форма даёт позиции(P); при необходимости — свой рисунок
 * связей парами индексов и отдельный список «искр» (стыки рваного пучка).
 * Формы без linkPairs рисуются радиусным отбором из links.ts.
 */
export interface ShapeDef {
  positions(count: number): Float32Array;
  linkPairs?(count: number): Array<[number, number]>;
  sparkPairs?(count: number): Array<[number, number]>;
}

/** Цепочка «каждый сосед через step» — база кольцевых и спиральных рисунков. */
function chainPairs(count: number, step: number): Array<[number, number]> {
  const pairs: Array<[number, number]> = [];
  for (let i = 0; i + step < count; i += step) pairs.push([i, i + step]);
  return pairs;
}

export const shapes: Record<string, ShapeDef> = {
  sphere: {
    positions: (count) => fibonacciSphere(count, 1),
  },

  torus: {
    // Кольцо в XZ с трёхкратной обмоткой трубки — сосед по индексу лежит рядом.
    positions(count) {
      const pos = new Float32Array(count * 3);
      const R = 0.72;
      const r = 0.30;
      for (let i = 0; i < count; i++) {
        const u = (i / count) * TWO_PI;
        const v = u * 3;
        const ringR = R + r * Math.cos(v);
        pos[i * 3] = Math.cos(u) * ringR;
        pos[i * 3 + 1] = r * Math.sin(v);
        pos[i * 3 + 2] = Math.sin(u) * ringR;
      }
      return pos;
    },
    // Кольцо + редкие перемычки через трубку.
    linkPairs(count) {
      const pairs = chainPairs(count, 1);
      for (let i = 0; i < count; i += 5) {
        pairs.push([i, (i + Math.floor(count / 6)) % count]);
      }
      return pairs;
    },
  },

  disc: {
    // Площадь-равномерный диск со спиральным заполнением в XZ.
    positions(count) {
      const pos = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) {
        const t = Math.sqrt((i + 0.5) / count);
        const ang = GOLDEN_ANGLE * i + t * 4.2;
        const r = t * 0.95;
        pos[i * 3] = Math.cos(ang) * r;
        pos[i * 3 + 1] = (h1(i) - 0.5) * 0.05;
        pos[i * 3 + 2] = Math.sin(ang) * r;
      }
      return pos;
    },
  },

  helix: {
    // Две нити со сдвигом 180°, чётные/нечётные индексы чередуются.
    positions(count) {
      const pos = new Float32Array(count * 3);
      const turns = 2.75;
      const H = 1.7;
      const R = 0.34;
      for (let i = 0; i < count; i++) {
        const s = i % 2;
        const t = Math.floor(i / 2) / Math.max(1, Math.ceil(count / 2) - 1);
        const phi = t * turns * TWO_PI + s * Math.PI;
        pos[i * 3] = Math.cos(phi) * R;
        pos[i * 3 + 1] = (t - 0.5) * H;
        pos[i * 3 + 2] = Math.sin(phi) * R;
      }
      return pos;
    },
    // Нити: сосед по своей нити через шаг 2; перекладины между нитями.
    linkPairs(count) {
      const pairs: Array<[number, number]> = [];
      for (let i = 0; i + 2 < count; i += 2) pairs.push([i, i + 2]);
      for (let i = 1; i + 2 < count; i += 2) pairs.push([i, i + 2]);
      const rung = Math.max(4, Math.floor(count / 14));
      for (let i = 0; i + 1 < count; i += rung) pairs.push([i, i + 1]);
      return pairs;
    },
  },

  bundle: {
    // Плотный рой вокруг общей вертикальной оси.
    positions(count) {
      const pos = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) {
        const t = i / count;
        const rho = 0.10 + 0.26 * Math.sqrt(h1(i * 3 + 1));
        const ang = GOLDEN_ANGLE * i;
        pos[i * 3] = Math.cos(ang) * rho;
        pos[i * 3 + 1] = (t - 0.5) * 1.8;
        pos[i * 3 + 2] = Math.sin(ang) * rho;
      }
      return pos;
    },
  },

  'bundle-broken': {
    // Пучок, порванный на пять сегментов со смещёнными осями-зигзагом.
    positions(count) {
      const pos = new Float32Array(count * 3);
      const SEG = 5;
      for (let i = 0; i < count; i++) {
        const seg = Math.floor((i / count) * SEG);
        const t = (i / count) * SEG - seg;
        const y = -0.9 + ((seg + t) / SEG) * 1.8;
        const ox = Math.sin(seg * 2.3) * 0.22;
        const oz = Math.cos(seg * 1.7) * 0.22;
        const rho = 0.07 + 0.16 * Math.sqrt(h1(i * 5 + 2));
        const ang = GOLDEN_ANGLE * i;
        pos[i * 3] = ox + Math.cos(ang) * rho;
        pos[i * 3 + 1] = y;
        pos[i * 3 + 2] = oz + Math.sin(ang) * rho;
      }
      return pos;
    },
    // Цепочка по сегментам; стыки — отдельные «искры».
    linkPairs(count) {
      const pairs: Array<[number, number]> = [];
      for (let i = 1; i < count; i++) pairs.push([i - 1, i]);
      return pairs;
    },
    sparkPairs(count) {
      const sparks: Array<[number, number]> = [];
      const SEG = 5;
      for (let s = 1; s < SEG; s++) {
        const joint = Math.floor((count * s) / SEG);
        if (joint > 0 && joint < count) sparks.push([joint - 1, joint]);
      }
      return sparks;
    },
  },

  'fractal-tree': {
    positions(count) {
      const depth = fitDepth(treeVertsAt, 5, count);
      const cloud = skeletonToCloud(treeSkeleton(depth), count);
      treePairsCache = cloud.pairs;
      return cloud.pos;
    },
    linkPairs() {
      return treePairsCache ?? [];
    },
  },

  'fractal-shell': {
    // Вложенные сферы убывающего радиуса, точки по площади слоёв.
    positions(count) {
      const pos = new Float32Array(count * 3);
      let cursor = 0;
      shellShares(count).forEach((n, L) => {
        const layer = fibonacciSphere(n, SHELL_RADII[L]);
        pos.set(layer, cursor * 3);
        cursor += n;
      });
      return pos;
    },
    // Слои-поверхности: цепочки внутри слоя + спицы между слоями.
    linkPairs(count) {
      const pairs: Array<[number, number]> = [];
      const starts: number[] = [];
      let start = 0;
      for (const n of shellShares(count)) {
        starts.push(start);
        for (let i = 0; i + 1 < n; i++) pairs.push([start + i, start + i + 1]);
        start += n;
      }
      for (let L = 1; L < starts.length; L++) pairs.push([starts[L - 1], starts[L]]);
      return pairs;
    },
  },

  'fractal-snowflake': {
    positions(count) {
      const depth = fitDepth(snowflakeVertsAt, 4, count);
      const cloud = skeletonToCloud(snowflakeSkeleton(depth), count);
      snowflakePairsCache = cloud.pairs;
      return cloud.pos;
    },
    linkPairs() {
      return snowflakePairsCache ?? [];
    },
  },

  'fractal-tetra': {
    positions(count) {
      // Глубина из данных (4) — потолок; подгонка под P держит каркас живым.
      const levels = fitDepth(sierpinskiVertsAt, 4, count, 1.05);
      const cloud = skeletonToCloud(sierpinskiSkeleton(levels), count);
      tetraPairsCache = cloud.pairs;
      return cloud.pos;
    },
    linkPairs() {
      return tetraPairsCache ?? [];
    },
  },

  'shard-field': {
    // Кластеры-осколки с резкими гранями: плоские плотные ромбами группы.
    positions(count) {
      const pos = new Float32Array(count * 3);
      const SHARDS = 7;
      for (let i = 0; i < count; i++) {
        const shard = Math.floor((i / count) * SHARDS);
        // Центры осколков — рваная россыпь вокруг центра кадра.
        const cx = Math.sin(shard * 2.7 + 1.3) * 0.55;
        const cy = Math.cos(shard * 1.9 - 0.4) * 0.45;
        const cz = Math.sin(shard * 3.3 + 0.8) * 0.5;
        // Грань осколка: плоский ромб с острым углом; редкие длинные грани.
        const t = h1(i * 7 + 3);
        const u = (h1(i * 11 + 5) - 0.5) * 0.34;
        const v = (t - 0.5) * 0.34 * (t > 0.8 ? 2.4 : 1);
        pos[i * 3] = cx + u;
        pos[i * 3 + 1] = cy + v;
        pos[i * 3 + 2] = cz + (h1(i * 13 + 7) - 0.5) * 0.12;
      }
      return pos;
    },
    // Редкие длинные связи между осколками + цепочки внутри.
    linkPairs(count) {
      const pairs: Array<[number, number]> = [];
      const SHARDS = 7;
      for (let i = 1; i < count; i++) {
        const shard = Math.floor((i / count) * SHARDS);
        const prev = Math.floor(((i - 1) / count) * SHARDS);
        if (shard === prev && h1(i * 17 + 1) < 0.5) pairs.push([i - 1, i]);
      }
      for (let s = 0; s < SHARDS; s++) {
        const a = Math.floor((count * s) / SHARDS);
        const b = Math.floor((count * ((s + 2) % SHARDS)) / SHARDS);
        if (a !== b && a < count && b < count) pairs.push([a, b]);
      }
      return pairs;
    },
  },

  vortex: {
    // Воронка: спираль вниз к горловине, радиус растёт от устья.
    positions(count) {
      const pos = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) {
        const t = i / count; // 0 — горловина, 1 — устье
        const r = 0.12 + Math.pow(t, 1.6) * 0.85;
        const ang = GOLDEN_ANGLE * i + (1 - t) * 9.5;
        pos[i * 3] = Math.cos(ang) * r;
        pos[i * 3 + 1] = (t - 0.14) * 1.15;
        pos[i * 3 + 2] = Math.sin(ang) * r;
      }
      return pos;
    },
    // Спиральная воронка: цепочка по закрутке.
    linkPairs(count) {
      return chainPairs(count, 1);
    },
  },

  'lattice-cube': {
    positions(count) {
      const cells = latticeCells(count);
      const n = Math.max(4, Math.min(8, Math.ceil(Math.cbrt(count))));
      const pos = new Float32Array(count * 3);
      const step = 1.7 / (n - 1 || 1);
      cells.forEach(([x, y, z], i) => {
        pos[i * 3] = (x - (n - 1) / 2) * step;
        pos[i * 3 + 1] = (y - (n - 1) / 2) * step;
        pos[i * 3 + 2] = (z - (n - 1) / 2) * step;
      });
      return pos;
    },
    // Связи строго по осям: сосед на расстоянии 1 вдоль одной оси.
    linkPairs(count) {
      const cells = latticeCells(count);
      const at = new Map<string, number>();
      cells.forEach(([x, y, z], i) => at.set(`${x},${y},${z}`, i));
      const pairs: Array<[number, number]> = [];
      cells.forEach(([x, y, z], i) => {
        for (const [dx, dy, dz] of [[1, 0, 0], [0, 1, 0], [0, 0, 1]] as const) {
          const j = at.get(`${x + dx},${y + dy},${z + dz}`);
          if (j !== undefined) pairs.push([i, j]);
        }
      });
      return pairs;
    },
  },

  nebula: {
    // Плотное ядро и разреженная периферия: радиус по степенному закону.
    positions(count) {
      const pos = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) {
        const u = h1(i * 19 + 11);
        const r = 0.14 + Math.pow(u, 1.9) * 0.92;
        // Направление по золотому углу с наклоном — облако сплюснуто.
        const ang = GOLDEN_ANGLE * i;
        const y = (h1(i * 23 + 5) - 0.5) * (0.9 - r * 0.55);
        pos[i * 3] = Math.cos(ang) * r;
        pos[i * 3 + 1] = y;
        pos[i * 3 + 2] = Math.sin(ang) * r;
      }
      return pos;
    },
  },
};

// Кэши пар связей фракталов: генератор позиций вызывается раньше linkPairs,
// каркас считается один раз на смену формы или числа частиц.
let treePairsCache: Array<[number, number]> | null = null;
let snowflakePairsCache: Array<[number, number]> | null = null;
let tetraPairsCache: Array<[number, number]> | null = null;
