import type { TopologyDef } from '../types';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/**
 * Детерминированный ГПСЧ (mulberry32): формы воспроизводимы кадр за кадром и запуск за запуском —
 * «случайность» здесь — параметр распределения, а не источник неопределённости.
 */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const GOLDEN = Math.PI * (3 - Math.sqrt(5));

interface Seg {
  a: Vec3;
  b: Vec3;
  /** уровень ветвления: 0 — ствол, больше — тоньше и тусклее к листьям */
  level: number;
  /** принадлежность «ветке» (для связей по ветвям/рукам) */
  group: number;
  len: number;
  /** вес плотности: на низких уровнях частиц на единицу длины больше — ствол читается и при 60 частицах */
  w: number;
}

const norm3 = (v: Vec3): Vec3 => {
  const m = Math.hypot(v.x, v.y, v.z) || 1;
  return { x: v.x / m, y: v.y / m, z: v.z / m };
};
const cross3 = (a: Vec3, b: Vec3): Vec3 => ({
  x: a.y * b.z - a.z * b.y,
  y: a.z * b.x - a.x * b.z,
  z: a.x * b.y - a.y * b.x,
});

/**
 * Одно поддерево (для кластера узла): ствол + 2 уровня ветвления.
 * Корневое направление задаётся углом кластера — 8 деревьев расходятся
 * из общего основания секторами, каждое занимает свой сектор пространства.
 */
function buildSubtree(rng: () => number, a0: number): Seg[] {
  const segs: Seg[] = [];
  const tilt = 0.6; // наклон ствола от вертикали
  const dir0 = norm3({
    x: Math.cos(a0) * Math.sin(tilt),
    y: Math.cos(tilt),
    z: Math.sin(a0) * Math.sin(tilt),
  });
  const weight = (len: number, level: number): number =>
    len * (level === 0 ? 3 : level === 1 ? 1.5 : 1);
  const grow = (origin: Vec3, dir: Vec3, len: number, level: number): void => {
    if (level > 2 || len < 0.04) return;
    const end: Vec3 = { x: origin.x + dir.x * len, y: origin.y + dir.y * len, z: origin.z + dir.z * len };
    segs.push({ a: origin, b: end, level, group: 0, len, w: weight(len, level) });
    const up: Vec3 = Math.abs(dir.y) < 0.9 ? { x: 0, y: 1, z: 0 } : { x: 1, y: 0, z: 0 };
    const p1 = norm3(cross3(dir, up));
    const p2 = cross3(dir, p1);
    for (let c = 0; c < (level === 0 ? 2 : 1); c++) {
      const spread = 0.45 + rng() * 0.55;
      const azim = rng() * Math.PI * 2;
      const d = norm3({
        x: dir.x * Math.cos(spread) + (p1.x * Math.cos(azim) + p2.x * Math.sin(azim)) * Math.sin(spread),
        y: dir.y * Math.cos(spread) + (p1.y * Math.cos(azim) + p2.y * Math.sin(azim)) * Math.sin(spread),
        z: dir.z * Math.cos(spread) + (p1.z * Math.cos(azim) + p2.z * Math.sin(azim)) * Math.sin(spread),
      });
      grow(end, d, len * (0.6 + rng() * 0.1), level + 1);
    }
  };
  grow({ x: 0, y: -0.84, z: 0 }, dir0, 0.52, 0);
  return segs;
}

/**
 * Одна рука снежинки: главная ветвь + боковые под 60° (рекурсия до 2-го уровня).
 * 8 рук по 45° — по одной на кластер узла; плоская фигура, но вращается в 3D.
 */
function buildSubArm(rng: () => number, a0: number): Seg[] {
  const segs: Seg[] = [];
  const weight = (len: number, level: number): number =>
    len * (level === 0 ? 2.5 : level === 1 ? 1.4 : 1);
  const grow = (origin: Vec3, angle: number, len: number, level: number): void => {
    if (level > 2 || len < 0.03) return;
    const end: Vec3 = {
      x: origin.x + Math.cos(angle) * len,
      y: origin.y + Math.sin(angle) * len,
      z: (rng() - 0.5) * 0.012,
    };
    segs.push({ a: origin, b: end, level, group: 0, len, w: weight(len, level) });
    if (level < 2) {
      grow(end, angle + Math.PI / 3, len * 0.5, level + 1);
      grow(end, angle - Math.PI / 3, len * 0.5, level + 1);
    }
  };
  grow({ x: 0, y: 0, z: 0 }, a0, 0.8, 0);
  return segs;
}

/** Точка на цепочке сегментов: d01 — доля от суммарного веса; джиттер растёт к листьям. */
function pointAlong(segs: Seg[], d01: number, rng: () => number, jit: number): Vec3 {
  const total = segs.reduce((s, x) => s + x.w, 0) || 1;
  let d = Math.min(1, Math.max(0, d01)) * total;
  for (const s of segs) {
    if (d <= s.w) {
      const k = d / s.w;
      const j = (rng() - 0.5) * (jit + 0.008 * s.level);
      return {
        x: s.a.x + (s.b.x - s.a.x) * k + j,
        y: s.a.y + (s.b.y - s.a.y) * k + j,
        z: s.a.z + (s.b.z - s.a.z) * k + j * 0.3,
      };
    }
    d -= s.len;
  }
  const last = segs[segs.length - 1];
  return last ? { ...last.b } : { x: 0, y: 0, z: 0 };
}

/**
 * Кластер узла частицы i: непрерывный блок индексов `k = floor(i * K / n)`
 * (канон: settings.json → nodeClusters.mapping). u — нормированная позиция частицы
 * внутри своего блока (0…1), границы блоков совпадают с назначением узлов в движке.
 */
function blockOf(i: number, n: number, K: number): { k: number; u: number } {
  const k = Math.min(K - 1, Math.floor((i * K) / n));
  const b0 = (k * n) / K;
  const span = Math.min(n, (k + 1) * n / K) - b0;
  const u = Math.max(0, Math.min(0.9999, (i + 0.5 - b0) / span));
  return { k, u };
}

interface Shard {
  center: Vec3;
  verts: Vec3[]; // вершины «гранёного» октаэдра
}

/** Поле осколков: плотные гранёные кластеры; их центры — каркас редких длинных связей. */
function buildShards(rng: () => number): Shard[] {
  const shards: Shard[] = [];
  const R = 0.58;
  for (let k = 0; k < 8; k++) {
    // центры — по золотой спирали на сфере: равномерно, детерминированно
    const y = 1 - (k / 7) * 2;
    const r = Math.sqrt(1 - y * y);
    const th = GOLDEN * k * 3.7;
    const center: Vec3 = { x: Math.cos(th) * r * R, y: y * R * 0.8, z: Math.sin(th) * r * R };
    const s = 0.17;
    const verts: Vec3[] = [];
    for (let v = 0; v < 6; v++) {
      const ang = (v / 6) * Math.PI * 2 + rng() * 0.5;
      const rr = s * (0.75 + rng() * 0.5);
      verts.push({
        x: center.x + Math.cos(ang) * rr,
        y: center.y + (v % 2 === 0 ? s * 0.8 : -s * 0.8) * (0.7 + rng() * 0.5),
        z: center.z + Math.sin(ang) * rr,
      });
    }
    shards.push({ center, verts });
  }
  return shards;
}

/** Вершины правильного тетраэдра (для Серпинского), центрированы, масштаб s. */
function tetraVerts(s: number): Vec3[] {
  return [
    { x: s, y: s, z: s },
    { x: s, y: -s, z: -s },
    { x: -s, y: s, z: -s },
    { x: -s, y: -s, z: s },
  ];
}

export interface TopologyContext {
  /** число частиц — параметр, форма обязана читаться при любом значении */
  n: number;
  top: TopologyDef;
  /** индекс частицы (кластеры узлов — непрерывные блоки индексов) */
  i: number;
}

/**
 * Точка фигуры для частицы i из n. Все фигуры вписаны в куб примерно единичного размера.
 * Фракталы и ломанные — рекурсия по глубине, а не случайный шум.
 */
export function topologyPoint(id: string, i: number, n: number, depth: number): Vec3 {
  const rng = mulberry32(0x9e37 + i * 7919);
  const t = n > 1 ? i / (n - 1) : 0;

  switch (id) {
    case 'sphere': {
      // Фибоначчи-сфера, разрезанная на 8 горизонтальных «этажей» (широтных поясов) —
      // по одному на кластер узла: непрерывный блок индексов = связный пояс, этажи идут
      // один за другим сверху вниз, ярусы цвета читаются на силуэте. Центроиды кластеров
      // расходятся по высоте, и локус приборов читается как вертикальная ось.
      const { k, u } = blockOf(i, n, 8);
      const band = 2 / 8;
      const yTop = 1 - k * band;
      const yBot = 1 - (k + 1) * band;
      let y = yTop - u * band;
      y += (rng() - 0.5) * band * 0.45; // лёгкий джиттер: край этажа мягкий, но не выходит за его пределы
      y = Math.min(yTop - 0.001, Math.max(yBot + 0.001, y));
      const r = Math.sqrt(Math.max(0, 1 - y * y)) * 0.98;
      const th = GOLDEN * i + k * 0.9; // золотой угол — равномерный пояс, «шов» не совпадает у этажей
      return { x: Math.cos(th) * r, y, z: Math.sin(th) * r };
    }

    case 'torus': {
      // Тор в плоскости XZ: главное кольцо лежит в XZ, при вращении вокруг Y читается «бубликом»
      const u = t * Math.PI * 2;
      const v = (i * 2.399963229) % (Math.PI * 2); // золотой угол — плотное заполнение трубки
      const R = 0.6;
      const r = 0.3 + (rng() - 0.5) * 0.04;
      return {
        x: (R + r * Math.cos(v)) * Math.cos(u),
        y: r * Math.sin(v) * 0.9,
        z: (R + r * Math.cos(v)) * Math.sin(u),
      };
    }

    case 'disc': {
      // Плоский диск в XZ, спиральное заполнение: радиус ~ sqrt(t) — равномерная плотность по площади
      const rad = 0.9 * Math.sqrt(t);
      const ang = t * 22 * Math.PI + (rng() - 0.5) * 0.25;
      return { x: Math.cos(ang) * rad, y: (rng() - 0.5) * 0.035, z: Math.sin(ang) * rad };
    }

    case 'helix': {
      // Двойная спираль: две нити со сдвигом 180° вокруг вертикальной оси Y.
      // Нить выбирается по кластеру (не по i % 2): непрерывный блок индексов остаётся
      // на одной нити — кластер пространственно связная дуга, а не два разрыва.
      const { k } = blockOf(i, n, 8);
      const strand = k % 2;
      const ang = t * 7.5 * Math.PI + strand * Math.PI;
      return {
        x: Math.cos(ang) * 0.48,
        y: (t - 0.5) * 1.75,
        z: Math.sin(ang) * 0.48,
      };
    }

    case 'bundle': {
      // Пучок: плотный рой вокруг общей вертикальной оси
      const g = () => (rng() + rng() + rng() - 1.5) / 1.5; // сглаженный шум ~гаусс
      const rad = 0.16 * Math.sqrt(rng());
      const a = rng() * Math.PI * 2;
      return { x: Math.cos(a) * rad + g() * 0.05, y: (t - 0.5) * 1.7 + g() * 0.03, z: Math.sin(a) * rad + g() * 0.05 };
    }

    case 'bundle-broken': {
      // Ломанный пучок: тот же рой, но разорван на 4 сегмента со смещёнными осями (зигзаг).
      // Силуэт «сломанный»: на стыках связи рвутся (см. links.ts), там же — искры (engine).
      const segs = 4;
      const seg = Math.min(segs - 1, Math.floor(t * segs));
      const local = (t * segs) % 1;
      const g = () => (rng() + rng() + rng() - 1.5) / 1.5;
      const dir = seg % 2 === 0 ? 1 : -1;
      const off = (seg - (segs - 1) / 2) * 0.34 * dir;
      const rad = 0.15 * Math.sqrt(rng());
      const a = rng() * Math.PI * 2;
      const y = (t - 0.5) * 1.7;
      // у самой границы сегмента рой сжимается — читается разрыв
      const edge = Math.min(local, 1 - local);
      const squeeze = 0.55 + 0.45 * Math.min(1, edge * 9);
      return {
        x: off + Math.cos(a) * rad * squeeze + g() * 0.04,
        y: y + g() * 0.025,
        z: Math.sin(a) * rad * squeeze + g() * 0.04,
      };
    }

    case 'fractal-tree': {
      // 8 поддеревьев — по одному на кластер узла: частицы кластера живут
      // в своём секторе, ствол читается, центроиды расходятся от общего корня.
      const { k, u } = blockOf(i, n, 8);
      const segs = buildSubtree(mulberry32(0x7a11 + k * 131 + depth * 17), (k * Math.PI) / 4);
      return pointAlong(segs, u, rng, 0.012);
    }

    case 'fractal-shell': {
      // Вложенные сферы: 4 слоя, каждый следующий примерно вдвое меньше.
      // Слой — непрерывный блок индексов: кластер — полу-сфера своего слоя
      // (первая половина блока — верхняя, вторая — нижняя), центроиды расходятся по Y.
      const layers = 4;
      const { k, u } = blockOf(i, n, layers);
      const radius = 0.9 * Math.pow(0.52, k);
      const y = 1 - u * 2;
      const r = Math.sqrt(Math.max(0, 1 - y * y));
      const th = GOLDEN * i + k * 1.7;
      const rr = radius * (1 + (rng() - 0.5) * 0.06);
      return { x: Math.cos(th) * r * rr, y: y * rr, z: Math.sin(th) * r * rr };
    }

    case 'fractal-snowflake': {
      // 8 рук по 45° — по одной на кластер узла: рука не рвётся между кластерами
      const { k, u } = blockOf(i, n, 8);
      const segs = buildSubArm(mulberry32(0x5678 + k * 977 + depth * 13), (k * Math.PI) / 4 + Math.PI / 16);
      return pointAlong(segs, u, rng, 0.014);
    }

    case 'fractal-tetra': {
      // Тетраэдр Серпинского: 2 уровня рекурсии — 16 угловых под-тетраэдров.
      // Кластер узла k занимает свой под-тетраэдр (каждый второй) —
      // кластеры пространственно разделены, дырчатая структура читается.
      const verts = tetraVerts(0.56);
      let all: Vec3[][] = [verts];
      for (let lv = 0; lv < 2; lv++) {
        const next: Vec3[][] = [];
        for (const tet of all) {
          for (let c = 0; c < 4; c++) {
            const v = tet[c];
            next.push(tet.map((w) => ({
              x: v.x + (w.x - v.x) * 0.5,
              y: v.y + (w.y - v.y) * 0.5,
              z: v.z + (w.z - v.z) * 0.5,
            })));
          }
        }
        all = next;
      }
      const tet = all[(Math.min(7, Math.floor((i * 8) / n)) * 2) % all.length];
      const sub = rng();
      if (sub < 0.5) {
        const v = tet[Math.floor(rng() * 4)];
        return { x: v.x + (rng() - 0.5) * 0.01, y: v.y + (rng() - 0.5) * 0.01, z: v.z + (rng() - 0.5) * 0.01 };
      }
      const e = Math.floor(rng() * 6);
      const [va, vb] = [
        [tet[0], tet[1]],
        [tet[0], tet[2]],
        [tet[0], tet[3]],
        [tet[1], tet[2]],
        [tet[1], tet[3]],
        [tet[2], tet[3]],
      ][e];
      const k = rng();
      return {
        x: va.x + (vb.x - va.x) * k,
        y: va.y + (vb.y - va.y) * k,
        z: va.z + (vb.z - va.z) * k,
      };
    }

    case 'shard-field': {
      const shards = buildShards(mulberry32(0xabcd));
      // осколок k совпадает с кластером узла k (непрерывный блок индексов) — локус осмысленный
      const k = Math.min(shards.length - 1, Math.floor((i * shards.length) / n));
      const sh = shards[k];
      // точка внутри октаэдра: выпуклое сочетание вершин
      const w = [rng(), rng(), rng(), rng(), rng(), rng()];
      const wsum = w.reduce((a, b) => a + b, 0) || 1;
      let x = 0;
      let y = 0;
      let z = 0;
      for (let v = 0; v < sh.verts.length; v++) {
        x += sh.verts[v].x * (w[v] / wsum);
        y += sh.verts[v].y * (w[v] / wsum);
        z += sh.verts[v].z * (w[v] / wsum);
      }
      return { x, y, z };
    }

    case 'vortex': {
      // Воронка: спираль с сужением и закруткой к горловине (внизу)
      const rad = 0.88 * (1 - 0.72 * t) + 0.02;
      const ang = t * 9.5 * Math.PI;
      return {
        x: Math.cos(ang) * rad,
        y: 0.62 - t * 1.35,
        z: Math.sin(ang) * rad,
      };
    }

    case 'lattice-cube': {
      // Кубическая решётка 2h x 2h x 2h; октант решётки = кластер узла (непрерывный
      // блок индексов), поэтому центроиды кластеров — центры октантов.
      const h = Math.max(1, Math.round(Math.cbrt(Math.max(8, n) / 8)));
      const g = h * 2;
      const cellCount = h * h * h;
      const { k, u } = blockOf(i, n, 8);
      const l = Math.min(cellCount - 1, Math.floor(u * cellCount));
      const bx = k & 1;
      const by = (k >> 1) & 1;
      const bz = (k >> 2) & 1;
      const gx = bx ? h + (l % h) : l % h;
      const gy = by ? h + (Math.floor(l / h) % h) : Math.floor(l / h) % h;
      const gz = bz ? h + Math.floor(l / (h * h)) : Math.floor(l / (h * h));
      const s = 1.7 / (g - 1);
      const jit = 0.012;
      return {
        x: (gx - (g - 1) / 2) * s + (rng() - 0.5) * jit,
        y: (gy - (g - 1) / 2) * s + (rng() - 0.5) * jit,
        z: (gz - (g - 1) / 2) * s + (rng() - 0.5) * jit,
      };
    }

    case 'nebula': {
      // Облако: 8 плотных под-облаков — по одному на кластер узла, расходящихся от общего
      // ядра по направлениям вершин куба. Каждое под-облако пространственно связное
      // (центроиды не совпадают, локус читается); в сумме — плотное ядро и разреженная
      // рваная периферия (хвосты гауссовых под-облаков рвут край).
      const { k } = blockOf(i, n, 8);
      const V = [
        [1, 1, 1], [1, 1, -1], [1, -1, 1], [1, -1, -1],
        [-1, 1, 1], [-1, 1, -1], [-1, -1, 1], [-1, -1, -1],
      ][k];
      const cm = Math.sqrt(3);
      const dx = V[0] / cm, dy = V[1] / cm, dz = V[2] / cm;
      const g = () => (rng() + rng() + rng() - 1.5) / 1.5; // сглаженный шум ~гаусс
      const d0 = 0.18 + 0.32 * Math.pow(rng(), 1.5); // центр под-облака: от ядра наружу
      const sp = 0.22 + 0.14 * rng(); // разброс: хвосты рвут периферию
      return {
        x: dx * d0 + g() * sp,
        y: (dy * d0 + g() * sp) * 0.78,
        z: dz * d0 + g() * sp,
      };
    }

    default:
      return { x: 0, y: 0, z: 0 };
  }
}

/**
 * Служебные метки топологии для движка: искры на стыках ломаного пучка и
 * центры осколков (для редких длинных связей).
 */
export function topologyMarks(id: string): { sparks: Vec3[]; anchors: Vec3[] } {
  if (id === 'bundle-broken') {
    const segs = 4;
    const sparks: Vec3[] = [];
    for (let s = 1; s < segs; s++) {
      const t = s / segs;
      const dir = (s - 1) % 2 === 0 ? 1 : -1;
      const off = (s - (segs - 1) / 2) * 0.34 * dir;
      const y = (t - 0.5) * 1.7;
      sparks.push({ x: off, y, z: 0 });
    }
    return { sparks, anchors: [] };
  }
  if (id === 'shard-field') {
    const shards = buildShards(mulberry32(0xabcd));
    return { sparks: [], anchors: shards.map((s) => s.center) };
  }
  return { sparks: [], anchors: [] };
}
