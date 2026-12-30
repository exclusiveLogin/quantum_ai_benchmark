import { useEffect, useRef } from 'react';
import { sceneSnapshot, resetSnapshot } from '../lib/sceneStore';

type P3 = [number, number, number];

interface SceneData {
  nodes: Array<{ id: string; name: string; voltage: number; load: number; hue: number; hex?: string }>;
  scene: { particleCount: { default: number }; cursorRadiusPx?: number; cursorForce?: number; springK?: number; morphMs?: number };
  topologies?: Array<{ id: string; label: string; family: string; camera?: string; links?: string; plane?: string; jagged?: boolean }>;
  linkStyle?: { maxPerNode?: number };
}
interface SceneParams {
  speed: number; linkDensity: number; pulseHz: number; particleCount: number;
  activeTopology: string; activePresetId: string; accentHex: string; theme: 'dark' | 'light';
}
interface SceneCanvasProps { data: SceneData; selectedNodes: Set<string>; sceneParams: SceneParams }

/* ── Утилиты цвета ── */

/** Число → безопасное: NaN/±∞ → запасное значение. */
function safeNum(v: number, fallback: number): number {
  return Number.isFinite(v) ? v : fallback;
}

/** Преобразовать hex (#00f0ff) → [h, s%, l%]; невалидный hex → безопасный циан. */
function hexToHsl(hex: string | undefined): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex ?? '');
  if (!m) return [187, 100, 50];
  const raw = m[1];
  const r = parseInt(raw.slice(0, 2), 16) / 255;
  const g = parseInt(raw.slice(2, 4), 16) / 255;
  const b = parseInt(raw.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  let h = 0, s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
    else if (max === g) h = ((b - r) / d + 2) * 60;
    else h = ((r - g) / d + 4) * 60;
  }
  if (!Number.isFinite(h) || !Number.isFinite(s) || !Number.isFinite(l)) return [187, 100, 50];
  return [h, s * 100, l * 100];
}

/** hsla-строка с проверкой: h→[0;360), s/l→[0;100], a→[0;1]; NaN/±∞ наружу не проходят. */
function hslaStr(h: number, s: number, l: number, a: number): string {
  const hNorm = ((safeNum(h, 187) % 360) + 360) % 360;
  const sNorm = Math.min(100, Math.max(0, safeNum(s, 100)));
  const lNorm = Math.min(100, Math.max(0, safeNum(l, 50)));
  const aNorm = Math.min(1, Math.max(0, safeNum(a, 0.42)));
  return `hsla(${Math.round(hNorm * 10) / 10}, ${Math.round(sNorm)}%, ${Math.round(lNorm)}%, ${Math.round(aNorm * 1000) / 1000})`;
}

/** Цвет покоя: из акцентного hex. В светлой теме — тёмные насыщенные чернила (темнее для контраста на светлом фоне). */
function restColor(accentHex: string, theme: 'dark' | 'light'): string {
  const [h, s, l] = hexToHsl(accentHex);
  if (theme === 'light') return hslaStr(h, Math.min(s * 1.15, 100), Math.max(l * 0.38, 8), 1);
  return hslaStr(h, s, Math.min(l, 85), 1);
}

/** ease-in-out для морфинга. */
function easeInOut(t: number): number {
  return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
}

/** Угол камеры (наклон вокруг X) для каждой топологии. Осевые формы (helix/bundle/
   bundle-broken/vortex) смотрят почти вбок: анфас вдоль оси превращает цилиндр/воронку
   в «концентрические окружности», форма не читается (MATH.md §6). */
const CAMERA_TILT: Record<string, number> = {
  sphere: 0.3, torus: 0.8, disc: 1.2, helix: 1.25, bundle: 1.2, 'bundle-broken': 1.2,
  'fractal-tree': 0.5, 'fractal-shell': 0.4, 'fractal-snowflake': 0.3, 'fractal-tetra': 0.6,
  /* Вихрь — косой ракурс: видно устье-эллипс и сужение к горловине; прежний 1.15
     почти «сбоку» превращал коническую спираль в зигзаг-пружину. */
  'shard-field': 0.5, vortex: 0.6, 'lattice-cube': 0.6, nebula: 0.4,
};

/** Мировой радиус после нормализации (подгонка под ≈50–60 % зоны сцены:
   проекция зависит от силуэта формы — дереву/воронке нужен больший множитель).
   Подобран численно (topo-sim3): медиана экранного bbox по обороту камеры ∈ [52;57] %.
   Для shard/lattice множитель согласован ещё и со структурой связей (cutoff 0.55). */
const TOPO_SCALE: Record<string, number> = {
  sphere: 1.14, torus: 1.27, disc: 1.25, helix: 1.21, bundle: 1.29, 'bundle-broken': 1.24,
  vortex: 1.37, 'fractal-tree': 1.29, 'fractal-shell': 1.14, 'fractal-snowflake': 1.19,
  'fractal-tetra': 1.25, 'shard-field': 1.2, 'lattice-cube': 1.28, nebula: 1.41,
};

/* Геометрия тора: радиус осевого кольца и трубки — нужны и генератору, и порогу «дырки». */
const TORUS_R = 0.62;
const TORUS_TUBE = 0.27;

/* Порог «дырки» для кольцевых топологий: связь не рисуется, если отрезок в плоскости XZ
   проходит ближе этого радиуса к оси фигуры (в нормализованных единицах — тех же, что
   и cutoff связей). torus — радиус отверстия бублика (R−r)/(R+r)·масштаб: хорды
   внутреннего кольца заходили в отверстие; disc — четверть радиуса: у спирали дырки
   нет, но прямые-диаметры через центр не рисуем. */
const HOLE_AXIS_RADIUS: Record<string, number> = {
  torus: ((TORUS_R - TORUS_TUBE) / (TORUS_R + TORUS_TUBE)) * (TOPO_SCALE.torus ?? 1.27),
  disc: 0.25 * (TOPO_SCALE.disc ?? 1.25),
};

/** Центрирование по bbox (сдвиг формы в начало координат) + изотропный масштаб:
   max-norm точек → targetRadius. Гарантирует для любой топологии центр в зоне
   сцены и одинаковый масштаб по всем осям (никакой сплющенности/растяжения). */
function normalizeTopology(pts: P3[], targetRadius: number): P3[] {
  if (pts.length === 0) return pts;
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (const p of pts) {
    for (let a = 0; a < 3; a++) {
      if (p[a] < min[a]) min[a] = p[a];
      if (p[a] > max[a]) max[a] = p[a];
    }
  }
  const cx = (min[0] + max[0]) / 2;
  const cy = (min[1] + max[1]) / 2;
  const cz = (min[2] + max[2]) / 2;
  let maxNorm = 0.001;
  for (const p of pts) {
    maxNorm = Math.max(maxNorm, Math.hypot(p[0] - cx, p[1] - cy, p[2] - cz));
  }
  const k = targetRadius / maxNorm;
  return pts.map(p => [(p[0] - cx) * k, (p[1] - cy) * k, (p[2] - cz) * k] as P3);
}

/* ── Топологии (14 штук по MATH.md §6) ── */

function fibonacciSphere(n: number): P3[] {
  const pts: P3[] = [];
  const phi = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < n; i++) {
    const y = 1 - (i / (n - 1)) * 2;
    const r = Math.sqrt(1 - y * y);
    pts.push([Math.cos(phi * i) * r, y, Math.sin(phi * i) * r]);
  }
  return pts;
}

function torusPoints(n: number): P3[] {
  const pts: P3[] = [];
  /* Структурированная решётка NR×6 на поверхности тора: угол трубки НЕ функция азимута
     (раньше b=1.618·a — все точки ложились на одномерную «волнистую окружность»,
     бублик читался тонким эллипсом без толщины). Соседи по кольцу (дуга 0.16) и по
     трубке (0.28) внутри cutoff 0.55 — связи образуют сетку по поверхности бублика. */
  const NT = 6;
  const NR = Math.max(3, Math.ceil(n / NT));
  for (let i = 0; i < n; i++) {
    const ir = i % NR;
    const it = Math.floor(i / NR) % NT;
    const a = (ir / NR) * Math.PI * 2;
    const b = (it / NT) * Math.PI * 2;
    const ring = TORUS_R + TORUS_TUBE * Math.cos(b);
    pts.push([ring * Math.cos(a), TORUS_TUBE * Math.sin(b), ring * Math.sin(a)]);
  }
  return pts;
}

function discSpiral(n: number): P3[] {
  const pts: P3[] = [];
  /* Золотая спираль r=f, 1.618 витка: радиальный шаг между пересечениями луча
     равен 1/1.618 = 0.62 > cutoff 0.55 — межвитковая цепочка звеньев не образуется,
     прямая-артефакт через весь диск исчезает. Сама спираль читается сплошной
     яркой линией (шаг точек вдоль arms ~0.03), межвитковых связей нет вовсе. */
  for (let i = 0; i < n; i++) {
    const f = i / (n - 1);
    const r = f;
    const a = f * Math.PI * 2 * 1.618;
    pts.push([Math.cos(a) * r, 0, Math.sin(a) * r]);
  }
  return pts;
}

function doubleHelix(n: number): P3[] {
  const pts: P3[] = [];
  for (let i = 0; i < n; i++) {
    const t = (i / n) * Math.PI * 6;
    /* Две нити с шагом фазы π. Виток КРУГЛЫЙ (одинаковый радиус по x и y — раньше
       y-амплитуда была 0.1 против x 0.5, форма проецировалась сплющенным «блином»),
       ось z центрирована (t/3π−1 ∈ [−1;1) — раньше [0;2) и форма уезжала в сторону). */
    const strand = i % 2 === 0 ? 0 : Math.PI;
    const a = t + strand;
    pts.push([Math.cos(a) * 0.5, Math.sin(a) * 0.5, t / (Math.PI * 3) - 1]);
  }
  return pts;
}

/** Плотный пучок вдоль общей оси (цилиндр). Толще и короче прежнего (r 0.12→0.26,
    длина 1.8→1.1): длинный тонкий цилиндр проецируется «линией/блином» вне окна масштаба. */
function bundlePoints(n: number): P3[] {
  const pts: P3[] = [];
  for (let i = 0; i < n; i++) {
    const t = i / n;
    const z = (t - 0.5) * 1.1;
    const angle = t * Math.PI * 2 * 4;
    const r = 0.26 * (0.8 + 0.4 * Math.sin(t * Math.PI));
    pts.push([Math.cos(angle) * r, Math.sin(angle) * r, z]);
  }
  return pts;
}

/** Пучок с разорванными сегментами + искры на стыках (та же толщина/длина, что и bundle). */
function bundleBrokenPoints(n: number): P3[] {
  const segments = 5;
  const perSeg = Math.max(1, Math.floor(n / segments));
  const pts: P3[] = [];
  for (let s = 0; s < segments; s++) {
    const z0 = (s / segments - 0.5) * 1.1;
    const z1 = ((s + 1) / segments - 0.5) * 1.1;
    const offset = ((s * 0.7) % 1 - 0.5) * 0.5;
    for (let i = 0; i < perSeg; i++) {
      const t = i / perSeg;
      const z = z0 + (z1 - z0) * t;
      const angle = t * Math.PI * 2 * 4;
      const r = 0.24 * (0.8 + 0.4 * Math.sin(t * Math.PI));
      pts.push([Math.cos(angle) * r + offset, Math.sin(angle) * r, z]);
    }
    // Искра на стыке — отдельная выделенная точка
    if (s < segments - 1) {
      pts.push([offset, offset, z1]);
    }
  }
  while (pts.length < n) pts.push([0, 0, 0]);
  return pts.slice(0, n);
}

/** Вихрь — воронка, сходящаяся к горловине (MATH.md §6). Профиль вогнутый:
    широкое устье, стенки круто сходят к узкой горловине (r ~ (1−t)^0.75), витков 3
    (прежде 6 при ~25 точках на виток): в боковом ракурсе коническая спираль читалась
    зигзаг-пружиной; 3 витка по ~50 точек дают гладкие вложенные кольца, стянутые
    к горловине, а косой наклон камеры показывает устье и сужение. */
function vortexPoints(n: number): P3[] {
  const pts: P3[] = [];
  const turns = 3;
  const rMouth = 0.55, rThroat = 0.06, height = 1.7;
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    const r = rThroat + (rMouth - rThroat) * Math.pow(1 - t, 0.75);
    const angle = t * Math.PI * 2 * turns;
    const z = (t - 0.5) * height;
    pts.push([Math.cos(angle) * r, Math.sin(angle) * r, z]);
  }
  return pts;
}

/** Фрактальное дерево — рекурсивное ветвление, 5 уровней, ветви короче к концам
    (MATH.md §6). Читается деревом, а не веером: у каждой ветви лидер почти продолжает
    её направление (стволовая линия), боковые ветви отходят шире и расходятся по азимуту
    (объём, не плоский fan); точки лежат ВДОЛЬ ветвей — распределены по суммарной дуге
    сегментов пропорционально длине. Прежде точками были только узлы рекурсии: крона
    рассыпалась точками, добивка рисовала прямую-«ручку» — форма читалась «зонтом». */
function fractalTreePoints(n: number): P3[] {
  const segs: Array<{ a: P3; b: P3; len: number }> = [];
  const grow = (pos: P3, dir: P3, len: number, depth: number): void => {
    const end: P3 = [pos[0] + dir[0] * len, pos[1] + dir[1] * len, pos[2] + dir[2] * len];
    segs.push({ a: pos, b: end, len });
    if (depth <= 1) return; // 5 уровней сегментов: ствол + 4 порядка ветвления
    /* Ортонормальный базис поперёк ветви — разворот детей по азимуту вокруг направления */
    const ref: P3 = Math.abs(dir[1]) < 0.85 ? [0, 1, 0] : [1, 0, 0];
    let p1: P3 = [
      dir[1] * ref[2] - dir[2] * ref[1],
      dir[2] * ref[0] - dir[0] * ref[2],
      dir[0] * ref[1] - dir[1] * ref[0],
    ];
    const p1n = Math.hypot(p1[0], p1[1], p1[2]) || 1;
    p1 = [p1[0] / p1n, p1[1] / p1n, p1[2] / p1n];
    const p2: P3 = [
      dir[1] * p1[2] - dir[2] * p1[1],
      dir[2] * p1[0] - dir[0] * p1[2],
      dir[0] * p1[1] - dir[1] * p1[0],
    ];
    /* Дети: лидер почти продолжает ветвь, боковые — шире и в разные стороны по азимуту.
       Прежние ±0.35 симметрично в плоскости = веер; у дерева есть продолжение ствола. */
    const kids: Array<[number, number]> = [
      [0.12, 0],
      [0.55, Math.PI * 0.62],
      [-0.5, -Math.PI * 0.66],
    ];
    const newLen = len * 0.62; // ветви короче к концам
    for (const [ang, az] of kids) {
      const ca = Math.cos(ang), sa = Math.sin(ang);
      const cz = Math.cos(az), sz = Math.sin(az);
      grow(end, [
        dir[0] * ca + (p1[0] * cz + p2[0] * sz) * sa,
        dir[1] * ca + (p1[1] * cz + p2[1] * sz) * sa,
        dir[2] * ca + (p1[2] * cz + p2[2] * sz) * sa,
      ], newLen, depth - 1);
    }
  };
  grow([0, -1, 0], [0, 1, 0], 0.5, 5);

  /* n точек равномерно по суммарной дуге сегментов: густота пропорциональна длине —
     ствол и толстые ветви несут больше точек, тонкие концы — меньше. */
  const totalLen = segs.reduce((s, g) => s + g.len, 0) || 1;
  const cum: number[] = [];
  let acc = 0;
  for (const g of segs) { acc += g.len; cum.push(acc); }
  const pts: P3[] = [];
  let seg = 0;
  for (let m = 0; m < n; m++) {
    const target = ((m + 0.5) / n) * acc;
    while (seg < cum.length - 1 && cum[seg] < target) seg++;
    const g = segs[seg];
    const local = Math.min(1, Math.max(0, (target - (cum[seg] - g.len)) / g.len));
    pts.push([
      g.a[0] + (g.b[0] - g.a[0]) * local,
      g.a[1] + (g.b[1] - g.a[1]) * local,
      g.a[2] + (g.b[2] - g.a[2]) * local,
    ]);
  }
  return pts;
}

/** Фрактальная оболочка — вложенные сферы, каждая ~вдвое меньше. */
function fractalShellPoints(n: number): P3[] {
  const pts: P3[] = [];
  /* Радиусы делятся пополам (0.7/0.35/0.175/0.09), доли точек 50/25/15/10 % —
     прежде убывали линейно (0.7/0.55/0.4/0.26) и внутренние сферы сливались
     в сплошной шар, вложенность не читалась. */
  const radii = [0.7, 0.35, 0.175, 0.09];
  const fractions = [0.5, 0.25, 0.15, 0.1];
  const phi = Math.PI * (3 - Math.sqrt(5));
  let idx = 0;
  for (let s = 0; s < 4; s++) {
    const cnt = Math.max(4, Math.round(n * fractions[s]));
    const r = radii[s];
    for (let i = 0; i < cnt && idx < n; i++, idx++) {
      const y = 1 - (i / Math.max(1, cnt - 1)) * 2;
      const rad = Math.sqrt(Math.max(0, 1 - y * y));
      pts.push([Math.cos(phi * i) * rad * r, y * r, Math.sin(phi * i) * rad * r]);
    }
  }
  while (pts.length < n) pts.push([0, 0, 0]);
  return pts.slice(0, n);
}

/** Фрактальная снежинка — шестилистая звезда с рекурсивными ветвями. */
function fractalSnowflakePoints(n: number): P3[] {
  const pts: P3[] = [];
  let remaining = n;
  function arm(start: P3, dir: P3, len: number, depth: number): void {
    if (depth <= 0 || remaining <= 0) return;
    pts.push([start[0], start[1], start[2]]); remaining--;
    const newLen = len * 0.45;
    for (let b = 0; b < 2; b++) {
      const a = (b === 0 ? 0.35 : -0.35);
      const dx = dir[0] * Math.cos(a) - dir[1] * Math.sin(a);
      const dy = dir[0] * Math.sin(a) + dir[1] * Math.cos(a);
      const next: P3 = [start[0] + dx * newLen, start[1] + dy * newLen, 0];
      arm(next, [dx, dy, 0], newLen, depth - 1);
      start = [start[0] + dir[0] * newLen, start[1] + dir[1] * newLen, 0];
    }
  }
  for (let a = 0; a < 6; a++) {
    const ang = a * Math.PI / 3;
    arm([0, 0, 0], [Math.cos(ang), Math.sin(ang), 0], 0.6, 4);
  }
  while (pts.length < n) pts.push([0, 0, 0]);
  return pts.slice(0, n);
}

/** Силовой тетраэдр (Sierpinski) — рекурсивная подпалка тетраэдра, 4 уровня.
    Прежде точками были углы ТЕРМИНАЛЬНЫХ подтетраэдров с капом remaining: DFS
    успевал покрыть только ветви v1/v2 (и краешек v3) — угол v4 оставался пустым,
    облако съезжало и не дотягивало до гейта размера (42–43 % зоны против 53–62).
    Теперь собираются ВСЕ углы терминальных подтетраэдров (4^4 = 256), из них n
    берутся равномерно по списку — покрытие полное и симметричное, детерминированно. */
function fractalTetraPoints(n: number): P3[] {
  const s3 = 1 / Math.sqrt(3);
  const v1: P3 = [0.7, 0, -0.7 * s3];
  const v2: P3 = [-0.7, 0, -0.7 * s3];
  const v3: P3 = [0, 0.7, 0.7 * s3];
  const v4: P3 = [0, -0.7, 0.7 * s3];
  const corners: P3[] = [];
  const mid = (a: P3, b: P3): P3 => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
  function tetra(p1: P3, p2: P3, p3: P3, p4: P3, depth: number): void {
    if (depth <= 0) { corners.push([p1[0], p1[1], p1[2]]); return; }
    const m12 = mid(p1, p2), m13 = mid(p1, p3), m14 = mid(p1, p4);
    const m23 = mid(p2, p3), m24 = mid(p2, p4), m34 = mid(p3, p4);
    tetra(p1, m12, m13, m14, depth - 1);
    tetra(p2, m12, m23, m24, depth - 1);
    tetra(p3, m13, m23, m34, depth - 1);
    tetra(p4, m14, m24, m34, depth - 1);
  }
  tetra(v1, v2, v3, v4, 4);
  const pts: P3[] = [];
  for (let i = 0; i < n; i++) {
    const c = corners[Math.floor(((i + 0.5) * corners.length) / n) % corners.length];
    pts.push([c[0], c[1], c[2]]);
  }
  return pts;
}

/** Поле осколков — 9 плотных сгустков по золотой спирали + редкие длинные связи.
    Сгустки на сфере R=0.55 при радиусе сгустка 0.18: после нормализации зазор между
    ближайшими парами ≈0.47 < cutoff 0.55 (связываются 2-3 ближайшие пары — «редкие
    длинные связи» из §6), остальные пары — за cutoff. Прежняя цепочка сгустков по линии
    давала разнобойные точки без связей. Детерминированный ГПСЧ — воспроизводимость кадров. */
function shardFieldPoints(n: number): P3[] {
  const shards = 9, R = 0.55, cr = 0.18;
  let seed = 42;
  const rnd = (): number => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const phi = Math.PI * (3 - Math.sqrt(5));
  const centers: P3[] = [];
  for (let s = 0; s < shards; s++) {
    const y = 1 - (2 * s + 1) / shards;
    const r = Math.sqrt(1 - y * y);
    const g = phi * s;
    centers.push([r * Math.cos(g) * R, y * R, r * Math.sin(g) * R]);
  }
  const ball = (c: P3): P3 => {
    const rr = cr * Math.cbrt(rnd());
    const th = Math.acos(2 * rnd() - 1);
    const ph = rnd() * Math.PI * 2;
    return [c[0] + rr * Math.sin(th) * Math.cos(ph), c[1] + rr * Math.cos(th), c[2] + rr * Math.sin(th) * Math.sin(ph)];
  };
  const pts: P3[] = [];
  for (const c of centers) {
    for (let i = 0; i < Math.floor(n / shards); i++) pts.push(ball(c));
  }
  while (pts.length < n) pts.push(ball(centers[Math.floor(rnd() * shards)]));
  return pts.slice(0, n);
}

/** Ближайшая-кубическая упаковка сетки: a·b·c = n (кубичность, аспект ≤2.6), иначе
    a×a×c с частичным верхним слоем. Прежний ceil(cbrt) оставлял до 30 % пустых узлов
    (150 точек в сетке 6×6×6) — решётка читалась дырявой. Шаг 1 (мировой): после
    нормализации TOPO_SCALE 1.28 → шаг ≈0.34 < cutoff 0.55, рёбра по осям связываются,
    диагонали (0.48 и 0.59) — почти нет (α≤0.06). */
function latticeDims(n: number): [number, number, number] {
  let best: [number, number, number] | null = null;
  let bestQ = -1;
  for (let a = Math.floor(Math.cbrt(n)) + 1; a >= 2; a--) {
    if (n % a !== 0) continue;
    const m = n / a;
    for (let b = a; b <= m && b * b <= m * 2 + 1; b++) {
      if (m % b !== 0) continue;
      const c = m / b;
      if (c < b || c / b > 2.6) continue;
      const q = a / c; // кубичность: чем ближе a к c, тем «кубичнее» коробка
      if (q > bestQ) { bestQ = q; best = [a, b, c]; }
    }
  }
  if (best) return best;
  const a = Math.max(2, Math.round(Math.cbrt(n)));
  return [a, a, Math.ceil(n / (a * a))];
}

/** Трёхмерная решётка с рёбрами строго по осям. */
function latticeCubePoints(n: number): P3[] {
  const [A, B, C] = latticeDims(n);
  const pts: P3[] = [];
  for (let k = 0; k < C && pts.length < n; k++) {
    for (let j = 0; j < B && pts.length < n; j++) {
      for (let i = 0; i < A && pts.length < n; i++) {
        pts.push([i - (A - 1) / 2, j - (B - 1) / 2, k - (C - 1) / 2]);
      }
    }
  }
  return pts;
}

/** Туманность — плотное ядро, рыхлый рваный край. Отдельные случайные числа на радиус
    и направление: прежде u шёл и в r, и в полярный угол — ядро корреляцией стягивалось
    к полюсу (яркий узел сбоку, ядро не в центре). ГПСЧ детерминирован — кадры воспроизводимы. */
function nebulaPoints(n: number): P3[] {
  const pts: P3[] = [];
  let seed = 7;
  const rnd = (): number => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  for (let i = 0; i < n; i++) {
    const u1 = rnd();
    const u2 = rnd();
    const v = rnd();
    const r = 0.7 * Math.pow(u1, 2.2); // плотно в центре, редко снаружи
    const theta = Math.acos(2 * u2 - 1);
    const phi = v * Math.PI * 2;
    pts.push([r * Math.sin(theta) * Math.cos(phi), r * Math.cos(theta), r * Math.sin(theta) * Math.sin(phi)]);
  }
  return pts;
}

/** Сборщик топологий по id (14 штук). Каждая форма центрируется и приводится
    к единому мировому радиусу (TOPO_SCALE[id]) — все топологии в центре зоны
    и в окне ≈50–60 % её ширины независимо от силуэта генератора. */
function buildTopology(n: number, topology: string): P3[] {
  let raw: P3[];
  switch (topology) {
    case 'sphere':          raw = fibonacciSphere(n); break;
    case 'torus':           raw = torusPoints(n); break;
    case 'disc':            raw = discSpiral(n); break;
    case 'helix':           raw = doubleHelix(n); break;
    case 'bundle':          raw = bundlePoints(n); break;
    case 'bundle-broken':   raw = bundleBrokenPoints(n); break;
    case 'vortex':          raw = vortexPoints(n); break;
    case 'fractal-tree':    raw = fractalTreePoints(n); break;
    case 'fractal-shell':   raw = fractalShellPoints(n); break;
    case 'fractal-snowflake': raw = fractalSnowflakePoints(n); break;
    case 'fractal-tetra':   raw = fractalTetraPoints(n); break;
    case 'shard-field':     raw = shardFieldPoints(n); break;
    case 'lattice-cube':    raw = latticeCubePoints(n); break;
    case 'nebula':          raw = nebulaPoints(n); break;
    default:                raw = fibonacciSphere(n); break;
  }
  return normalizeTopology(raw, TOPO_SCALE[topology] ?? 1.14);
}

/** Сцена Canvas 2D — частицы по топологии, связи с градиентом и мерцанием, курсор, клик-волна. */
export default function SceneCanvas({ data, selectedNodes, sceneParams }: SceneCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  /* ── Рефы для состояния, доступного из обработчиков событий (без замыканий) ── */
  const cursorPosRef = useRef({ x: -999, y: -999 });
  const cursorInRef = useRef(false);
  const wavesRef = useRef<Array<{ x: number; y: number; age: number }>>([]);

  /* ── Состояние морфинга (таймер на performance.now — живёт через перезапуски эффекта) ── */
  const morphFromRef = useRef<P3[] | null>(null);
  const morphToRef = useRef<P3[] | null>(null);
  const morphStartRef = useRef<number>(0);
  const currentPointsRef = useRef<P3[]>([]);

  /* ── Параметры камеры ── */
  const angleXRef = useRef<number>(0);
  const angleYRef = useRef<number>(0);

  /* ── Фазы и смещения ── */
  const offsetsRef = useRef<Array<{ x: number; y: number }>>([]);
  const linkPhasesRef = useRef<number[]>([]);

  /* ── Предыдущие параметры для детекции смены топологии (только первый вход) ── */
  const prevTopologyRef = useRef<string>('');
  const prevParticleCountRef = useRef<number>(0);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    /* ── Ресайз под DPR ── */
    const resize = () => {
      const dpr = window.devicePixelRatio || 1;
      canvas.width = canvas.offsetWidth * dpr;
      canvas.height = canvas.offsetHeight * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener('resize', resize);

    /* ── Точки создаются один раз: смена топологии → морфинг, смена числа → сброс (в render) ── */
    if (currentPointsRef.current.length === 0) {
      const pc0 = sceneParams.particleCount || data.scene.particleCount.default || 150;
      const topo0 = sceneParams.activeTopology || 'sphere';
      currentPointsRef.current = buildTopology(pc0, topo0);
      offsetsRef.current = currentPointsRef.current.map(() => ({ x: 0, y: 0 }));
      prevTopologyRef.current = topo0;
      prevParticleCountRef.current = pc0;
    }
    /* ── Фазы связей: запас с запасом (до 6 связей на частицу), добор при росте числа частиц ── */
    const phasesNeed = Math.max(sceneParams.particleCount, 256) * 6;
    while (linkPhasesRef.current.length < phasesNeed) {
      linkPhasesRef.current.push(Math.random() * Math.PI * 2);
    }

    /* ── Цвета из акцента (пересчитываются на каждом входе эффекта — смена темы/акцента перекрашивает канвас) ── */
    const accentHsl = hexToHsl(sceneParams.accentHex || '#00f0ff');
    const restColorStr = restColor(sceneParams.accentHex || '#00f0ff', sceneParams.theme);
    const lightInk = (l: number) => Math.max(l * 0.35, 9);

    const camZ = 4;
    /* Масштаб сцены: облако занимает заметную часть зоны, а не малую центральную
       область. Точный размер (≈50–60 % зоны) держит нормализация топологий
       (normalizeTopology + TOPO_SCALE), SCENE_SCALE — базовая единица проекции. */
    const SCENE_SCALE = 1.9;
    const R = data.scene.cursorRadiusPx || 160;
    const cursorForce = data.scene.cursorForce || 5200;
    /* Пружина возврата: коэффициент из данных (springK) → доля гашения смещения за кадр */
    const retain = 1 - 0.03 * (data.scene.springK || 3.4);
    const pushGain = 0.02;

    /* ── Вспомогательные функции ── */
    const project = ([x, y, z]: P3): [number, number] => {
      const s = ((canvas.offsetWidth / 2) * SCENE_SCALE) / (camZ + z);
      return [x * s, y * s];
    };

    const dist3 = (a: P3, b: P3): number =>
      Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

    const nodeCount = data.nodes.length;
    const nodeOfParticle = (i: number, pc: number): number =>
      Math.floor(i * nodeCount / pc);

    let time = 0;
    let frameId = 0;

    const render = () => {
      time += 1 / 60;
      const pc = sceneParams.particleCount || data.scene.particleCount.default || 150;

      /* ── Морфинг: смена топологии при том же числе частиц → 850 мс ease-in-out, смена числа → мгновенный сброс ── */
      const newTopology = sceneParams.activeTopology || 'sphere';
      if (newTopology !== prevTopologyRef.current || pc !== prevParticleCountRef.current) {
        const targetPoints = buildTopology(pc, newTopology);
        if (pc !== prevParticleCountRef.current) {
          currentPointsRef.current = targetPoints;
          offsetsRef.current = targetPoints.map(() => ({ x: 0, y: 0 }));
          morphFromRef.current = null;
          morphToRef.current = null;
        } else {
          const from = currentPointsRef.current.length === pc
            ? currentPointsRef.current
            : buildTopology(pc, prevTopologyRef.current || newTopology);
          morphFromRef.current = from.map(p => [p[0], p[1], p[2]] as P3);
          morphToRef.current = targetPoints;
          morphStartRef.current = performance.now();
          /* Экранные смещения (отталкивание курсором) не наследуются новой форме:
             сбрасываем, иначе накопленные сдвиги тянут частицы «хвостом» за старую фигуру. */
          offsetsRef.current = offsetsRef.current.map(() => ({ x: 0, y: 0 }));
        }
        prevTopologyRef.current = newTopology;
        prevParticleCountRef.current = pc;
      }

      /* ── Интерполяция морфинга (~850 мс из scene.morphMs) ── */
      const morphMs = Math.max(1, data.scene.morphMs || 850);
      const morphProgress = morphFromRef.current
        ? Math.min(1, (performance.now() - morphStartRef.current) / morphMs)
        : 1;
      const eased = easeInOut(morphProgress);

      let pts: P3[];
      if (morphFromRef.current && morphToRef.current && morphProgress < 1) {
        pts = morphFromRef.current.map((p, i) => {
          const t = morphToRef.current![i] ?? p;
          return [
            p[0] + (t[0] - p[0]) * eased,
            p[1] + (t[1] - p[1]) * eased,
            p[2] + (t[2] - p[2]) * eased,
          ] as P3;
        });
        currentPointsRef.current = pts;
      } else {
        pts = currentPointsRef.current;
        morphFromRef.current = null;
        morphToRef.current = null;
      }

      /* Смещения всегда в размерности точек */
      if (offsetsRef.current.length !== pts.length) {
        offsetsRef.current = pts.map(() => ({ x: 0, y: 0 }));
      }

      /* ── Плавный доворот камеры к наклону топологии + непрерывное вращение ──
         Коэффициент 0.11/кадр (60 fps): остаток exp(−6.6·t) — 10 % за ~0.35 с,
         2 % за ~0.59 с. Медленный лерп (0.012 ≈ 1.4 с до половины перехода) ловил
         кадр пробы в переходном/осевом ракурсе: helix/bundle/vortex читались
         концентрическими кольцами, в torus/disc связи прорисовывались через отверстие. */
      const targetTilt = CAMERA_TILT[newTopology] ?? 0.3;
      angleXRef.current += (targetTilt - angleXRef.current) * 0.11;
      angleYRef.current += 0.003 * sceneParams.speed;

      /* ── Очистка канваса (светлый/тёмный фон) ── */
      ctx.fillStyle = sceneParams.theme === 'light' ? '#e9eef7' : '#05070c';
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.save();
      ctx.translate(canvas.offsetWidth / 2, canvas.offsetHeight / 2);

      /* ── Курсор: экранные координаты канваса и координаты после translate(центр) ── */
      const rect = canvas.getBoundingClientRect();
      const mx = cursorPosRef.current.x - rect.left;
      const my = cursorPosRef.current.y - rect.top;
      const cursorActive = cursorInRef.current && mx >= 0 && my >= 0
        && mx <= canvas.offsetWidth && my <= canvas.offsetHeight;
      const mcx = mx - canvas.offsetWidth / 2;
      const mcy = my - canvas.offsetHeight / 2;

      /* ── Сортировка по Z ── */
      const cosX = Math.cos(angleXRef.current), sinX = Math.sin(angleXRef.current);
      const cosY = Math.cos(angleYRef.current), sinY = Math.sin(angleYRef.current);

      const rotated: P3[] = pts.map((p) => {
        const ry: P3 = [cosY * p[0] - sinY * p[2], p[1], sinY * p[0] + cosY * p[2]];
        return [ry[0], cosX * ry[1] - sinX * ry[2], sinX * ry[1] + cosX * ry[2]] as P3;
      });
      const order = Array.from(rotated.keys()).sort((a, b) => rotated[a][2] - rotated[b][2]);

      /* ── Сброс снимка приборов ── */
      resetSnapshot();
      sceneSnapshot.frameTime = time;
      sceneSnapshot.selectedCount = selectedNodes.size;

      /* ── Рендер частиц: глубина монотонно (ближние крупнее/ярче); в светлой теме базовая альфа выше ── */
      const baseAlpha = sceneParams.theme === 'light' ? 0.72 : 0.55;
      for (const i of order) {
        const item = rotated[i];
        const nodeIdx = nodeOfParticle(i, pc);
        const nodeId = `NX-${String(nodeIdx + 1).padStart(2, '0')}`;
        const isSelected = selectedNodes.has(nodeId);

        const screen = project(item);
        const off = offsetsRef.current[i];

        /* Отталкивание курсором: (1-d/R)²·F/d от курсора, монотонно к 0 на границе R;
           сравнение в экранных координатах — одни единицы у частиц и курсора */
        const dxp = screen[0] + off.x - mcx;
        const dyp = screen[1] + off.y - mcy;
        const d = Math.hypot(dxp, dyp);
        let fx = 0, fy = 0;
        if (cursorActive && d < R && d > 0.001) {
          const falloff = 1 - d / R;
          const push = falloff * falloff * cursorForce / Math.max(d, 24);
          fx = (dxp / d) * push;
          fy = (dyp / d) * push;
        }
        /* Пружина возврата к нулю + отталкивание */
        off.x = (off.x + fx * pushGain) * retain;
        off.y = (off.y + fy * pushGain) * retain;

        const depthNorm = Math.min(1, Math.max(0, (item[2] + 1.6) / 3.6));
        const size = 3.2 + depthNorm * 2.0; // 3.2..5.2 px
        const nodeHue = data.nodes[nodeIdx]?.hue ?? 200;
        const anySelected = selectedNodes.size > 0;

        ctx.globalAlpha = anySelected && !isSelected ? 0.32 : baseAlpha + depthNorm * (1 - baseAlpha);
        ctx.fillStyle = isSelected ? hslaStr(nodeHue, 95, 65 + depthNorm * 20, 1) : restColorStr;
        if (isSelected) {
          ctx.shadowBlur = 10;
          ctx.shadowColor = sceneParams.theme === 'light'
            ? hslaStr(nodeHue, 95, Math.max(nodeHue * 0.45, 15), 1)
            : hslaStr(nodeHue, 95, 80, 1);
        } else {
          ctx.shadowBlur = 0;
        }
        ctx.beginPath();
        ctx.arc(screen[0] + off.x, screen[1] + off.y, size / 2, 0, Math.PI * 2);
        ctx.fill();

        /* ── Сбор статистики для приборов (EQ + Locus) ── */
        const hist = sceneSnapshot.depthHistograms[nodeIdx];
        if (hist) {
          const depthBin = Math.min(5, Math.max(0, Math.floor((5 * (item[2] + 1) / 2))));
          hist.bins[depthBin]++;
        }
        const stats = sceneSnapshot.nodeStats[nodeIdx];
        if (stats) {
          stats.centroid[0] += screen[0] + off.x;
          stats.centroid[1] += screen[1] + off.y;
          stats.count++;
          stats.hue = nodeHue;
          stats.energy = (data.nodes[nodeIdx]?.load || 0) * (data.nodes[nodeIdx]?.voltage || 0) * stats.count;
        }
      }

      ctx.shadowBlur = 0;
      ctx.globalAlpha = 1;

      /* ── Финализация статистики (центроиды, дисперсия, эллипс) ── */
      for (let ni = 0; ni < nodeCount; ni++) {
        const s = sceneSnapshot.nodeStats[ni];
        if (s.count > 1) {
          s.centroid = [s.centroid[0] / s.count, s.centroid[1] / s.count] as [number, number];
          let sumX2 = 0, sumY2 = 0, sumXY = 0;
          for (const i of order) {
            if (nodeOfParticle(i, pc) !== ni) continue;
            const screen = project(rotated[i]);
            const dx = screen[0] - s.centroid[0];
            const dy = screen[1] - s.centroid[1];
            sumX2 += dx * dx; sumY2 += dy * dy; sumXY += dx * dy;
          }
          const varX = sumX2 / s.count, varY = sumY2 / s.count, covXY = sumXY / s.count;
          const diff = varX - varY;
          const disc = Math.sqrt(diff * diff + 4 * covXY * covXY);
          const lambda1 = (varX + varY + disc) / 2;
          const lambda2 = (varX + varY - disc) / 2;
          s.rms = Math.sqrt((varX + varY) / 2);
          s.majorAxis = Math.sqrt(Math.max(lambda1, 0.001));
          s.minorAxis = Math.sqrt(Math.max(lambda2, 0.001));
          s.orientation = 0.5 * Math.atan2(2 * covXY, diff);
        }
      }

      /* ── Связи: градиентная прозрачность + мерцание ──
         cutoff ≥ 0.001 (защита от деления на ноль при плотности 0),
         alpha клампится в [0;1] внутри hslaStr — NaN не доходит до addColorStop. */
      // На тёмном фоне аддитивное сложение даёт свечение; на светлом оно «съедает» тёмные
      // чернила связей — в светлой теме рисуем обычным композитингом.
      ctx.globalCompositeOperation = sceneParams.theme === 'light' ? 'source-over' : 'lighter';
      const densityCutoff = Math.max(sceneParams.linkDensity, 0.001);
      const maxPerNode = Math.max(1, Math.min(8, data.linkStyle?.maxPerNode ?? 5));
      const phases = linkPhasesRef.current;
      let linkIdx = 0;
      /* Дырочные топологии (HOLE_AXIS_RADIUS — torus/disc): связь не рисуется, если ОТРЕЗОК
         в плоскости XZ (модельные координаты до поворота камеры) проходит ближе порога к
         оси фигуры. torus — порог = радиус отверстия бублика: хорды внутреннего кольца
         (все 90 при R=0.62, r=0.27, n=150) заходили в отверстие насквозь, а экранный
         порог 0.25·R_проек их не ловил — связи торуса идут по кольцам трубки и до центра
         экрана не доехали; disc — четверть радиуса: прямые-диаметры через центр спирали.
         Модельное пространство — порог не зависит от наклона камеры и перспективы. */
      const holeAxisR = HOLE_AXIS_RADIUS[newTopology] ?? 0;

      for (let i = 0; i < pts.length; i++) {
        const jEnd = Math.min(i + 1 + maxPerNode, pts.length);
        for (let j = i + 1; j < jEnd; j++) {
          const d3 = dist3(pts[i], pts[j]);
          if (d3 >= densityCutoff) continue;

          /* Связи — из тех же повёрнутых точек, что и частицы (rotated).
             Прежнее project(pts[i]) рисовало связи без поворота камеры: у torus
             кольца b=0/b=π (y=0) и у disc все связи (y≡0) схлопывались в прямую
             через центр, у helix/bundle/vortex связи выглядели кольцами. */
          const si = project(rotated[i]);
          const sj = project(rotated[j]);

          /* Guard отверстия: отрезок ближе порога к оси (в плоскости XZ) → без связи */
          if (holeAxisR > 0) {
            const ax = pts[i][0], az = pts[i][2];
            const dxa = pts[j][0] - ax, dza = pts[j][2] - az;
            const l2 = dxa * dxa + dza * dza;
            let tC = l2 > 0 ? -(ax * dxa + az * dza) / l2 : 0;
            tC = Math.max(0, Math.min(1, tC));
            if (Math.hypot(ax + dxa * tC, az + dza * tC) < holeAxisR) continue;
          }
          const piNodeIdx = nodeOfParticle(i, pc);
          const isSelectedLink = selectedNodes.size > 0
            && selectedNodes.has(`NX-${String(piNodeIdx + 1).padStart(2, '0')}`);

          const lh = isSelectedLink ? (data.nodes[piNodeIdx]?.hue ?? 200) : accentHsl[0];
          const ls = isSelectedLink ? 85 : accentHsl[1];
          const ll = isSelectedLink ? 75 : (sceneParams.theme === 'light' ? lightInk(accentHsl[2]) : accentHsl[2]);

          const phase = phases.length > 0 ? phases[linkIdx % phases.length] : 0;
          const alpha = 0.55 * (1 - d3 / densityCutoff) + Math.sin(time * sceneParams.pulseHz + phase) * 0.04;
          const aMid = Math.min(1, Math.max(0, alpha * 0.25));

          const grad = ctx.createLinearGradient(si[0], si[1], sj[0], sj[1]);
          grad.addColorStop(0, hslaStr(lh, ls, ll, alpha));
          grad.addColorStop(0.5, hslaStr(lh, ls, ll, aMid));
          grad.addColorStop(1, hslaStr(lh, ls, ll, alpha));

          ctx.strokeStyle = grad;
          ctx.lineWidth = 1.2;
          ctx.beginPath(); ctx.moveTo(si[0], si[1]); ctx.lineTo(sj[0], sj[1]); ctx.stroke();
          linkIdx++;
        }
      }
      ctx.globalCompositeOperation = 'source-over';

      /* ── Фоновое свечение (на акценте) ── */
      const glowL = sceneParams.theme === 'light' ? 20 : 60;
      const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, 300);
      grad.addColorStop(0, hslaStr(accentHsl[0], accentHsl[1], glowL, 0.06));
      grad.addColorStop(1, hslaStr(accentHsl[0], accentHsl[1], glowL, 0));
      ctx.fillStyle = grad;
      ctx.fillRect(-canvas.offsetWidth / 2, -canvas.offsetHeight / 2, canvas.offsetWidth, canvas.offsetHeight);

      /* ── Кольцо-подсказка курсора (на акценте) ── */
      if (cursorActive) {
        const ringRadius = Math.min(R, 120);
        const pulse = 1 + Math.sin(time * 2) * 0.03;
        ctx.strokeStyle = hslaStr(accentHsl[0], accentHsl[1], sceneParams.theme === 'light' ? lightInk(accentHsl[2]) : accentHsl[2], 0.45);
        ctx.lineWidth = 1;
        ctx.setLineDash([2, 4]);
        ctx.beginPath();
        ctx.arc(mcx, mcy, ringRadius * pulse, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      /* ── Ударная волна по клику (~0.7 с, от точки клика, на акценте) ── */
      for (let k = wavesRef.current.length - 1; k >= 0; k--) {
        const w = wavesRef.current[k];
        w.age += 1 / 60;
        const life = 0.7;
        if (w.age > life) { wavesRef.current.splice(k, 1); continue; }

        const p = w.age / life;
        const radius = 8 + p * R * 1.1;      // растёт от точки клика
        const alpha = (1 - p) * 0.5;          // затухает до нуля
        const wcx = w.x - rect.left - canvas.offsetWidth / 2;
        const wcy = w.y - rect.top - canvas.offsetHeight / 2;

        ctx.strokeStyle = hslaStr(accentHsl[0], accentHsl[1], sceneParams.theme === 'light' ? lightInk(accentHsl[2]) : 75, alpha);
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(wcx, wcy, radius, 0, Math.PI * 2);
        ctx.stroke();
      }

      ctx.restore();
      frameId = requestAnimationFrame(render);
    };

    render();
    return () => { window.removeEventListener('resize', resize); cancelAnimationFrame(frameId); };
  }, [data, selectedNodes, sceneParams]);

  /* ── Обработчики курсора и клика — на самом canvas ── */
  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    cursorPosRef.current = { x: e.clientX, y: e.clientY };
    cursorInRef.current = true;
  };

  const handlePointerLeave = () => { cursorInRef.current = false; };

  const handleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    wavesRef.current.push({ x: e.clientX, y: e.clientY, age: 0 });
    if (wavesRef.current.length > 12) wavesRef.current.splice(0, wavesRef.current.length - 12);
  };

  return (
    <main className="qnc-scene">
      <canvas
        ref={canvasRef}
        className="qnc-canvas-2d"
        onPointerMove={handlePointerMove}
        onPointerLeave={handlePointerLeave}
        onClick={handleClick}
      />
    </main>
  );
}
