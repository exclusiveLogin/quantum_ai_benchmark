import { useEffect, useRef } from 'react';
import { sceneSnapshot, resetSnapshot, DepthHistogram } from '../lib/sceneStore';

interface SceneData {
  nodes: Array<{ id: string; name: string; voltage: number; load: number; hue: number; hex?: string }>;
  scene: { particleCount: { default: number }; cursorRadiusPx?: number; cursorForce?: number; springK?: number; morphMs?: number };
  topologies?: Array<{ id: string; label: string; family: string; camera?: string; links?: string; plane?: string; jagged?: boolean }>;
}
interface SceneParams {
  speed: number; linkDensity: number; pulseHz: number; particleCount: number;
  activeTopology: string; activePresetId: string; accentHex: string; theme: 'dark' | 'light';
}
interface SceneCanvasProps { data: SceneData; selectedNodes: Set<string>; sceneParams: SceneParams }

/* ── Утилиты ── */

/** Преобразовать hex (#00f0ff) → [h, s%, l%]. */
function hexToHsl(hex: string): [number, number, number] {
  const r = parseInt(hex.slice(1, 3), 16) / 255;
  const g = parseInt(hex.slice(3, 5), 16) / 255;
  const b = parseInt(hex.slice(5, 7), 16) / 255;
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
  return [h, s * 100, l * 100];
}

/** Цвет покоя: из акцентного hex. В светлой теме — тёмные насыщенные чернила. */
function restColor(accentHex: string, theme: 'dark' | 'light'): string {
  const [h, s, l] = hexToHsl(accentHex);
  if (theme === 'light') return `hsl(${h}, ${Math.min(s * 1.1, 100)}%, ${Math.max(l * 0.45, 12)}%)`;
  return `hsl(${h}, ${s}%, ${Math.min(l, 85)}%)`;
}

/** ease-in-out для морфинга. */
function easeInOut(t: number): number {
  return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
}

/** Угол камеры (наклон вокруг X) для каждой топологии. */
const CAMERA_TILT: Record<string, number> = {
  sphere: 0.3, torus: 0.8, disc: 1.2, helix: 0.0, bundle: 0.0, 'bundle-broken': 0.6,
  'fractal-tree': 0.5, 'fractal-shell': 0.4, 'fractal-snowflake': 0.3, 'fractal-tetra': 0.6,
  'shard-field': 0.5, vortex: 1.0, 'lattice-cube': 0.6, nebula: 0.4,
};

/* ── Топологии (14 штук по MATH.md §6) ── */

function fibonacciSphere(n: number): Array<[number, number, number]> {
  const pts: Array<[number, number, number]> = [];
  const phi = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < n; i++) {
    const y = 1 - (i / (n - 1)) * 2;
    const r = Math.sqrt(1 - y * y);
    pts.push([Math.cos(phi * i) * r, y, Math.sin(phi * i) * r]);
  }
  return pts;
}

function torusPoints(n: number): Array<[number, number, number]> {
  const R = 0.6, r = 0.25;
  const pts: Array<[number, number, number]> = [];
  for (let i = 0; i < n; i++) {
    const t1 = (i / n) * Math.PI * 2;
    const t2 = ((i / n) * 37) % (Math.PI * 2);
    pts.push([(R + r * Math.cos(t1)) * Math.cos(t2), r * Math.sin(t1), (R + r * Math.cos(t1)) * Math.sin(t2)]);
  }
  return pts;
}

function discSpiral(n: number): Array<[number, number, number]> {
  const pts: Array<[number, number, number]> = [];
  for (let i = 0; i < n; i++) {
    const f = i / n;
    const r = Math.sqrt(f);
    const a = f * Math.PI * 2 * 5.3;
    pts.push([Math.cos(a) * r, 0, Math.sin(a) * r]);
  }
  return pts;
}

function doubleHelix(n: number): Array<[number, number, number]> {
  const pts: Array<[number, number, number]> = [];
  for (let i = 0; i < n; i++) {
    const t = (i / n) * Math.PI * 6;
    const strand = i % 2 === 0 ? 1 : -1;
    pts.push([Math.cos(t) * 0.5, Math.sin(t) * strand * 0.1, t / (Math.PI * 3)]);
  }
  return pts;
}

/** Плотный пучок вдоль общей оси (цилиндр). */
function bundlePoints(n: number): Array<[number, number, number]> {
  const pts: Array<[number, number, number]> = [];
  for (let i = 0; i < n; i++) {
    const t = i / n;
    const z = (t - 0.5) * 1.8;
    const angle = t * Math.PI * 2 * 4;
    const r = 0.12 * (0.8 + 0.4 * Math.sin(t * Math.PI));
    pts.push([Math.cos(angle) * r, Math.sin(angle) * r, z]);
  }
  return pts;
}

/** Пучок с разорванными сегментами + искры на стыках. */
function bundleBrokenPoints(n: number): Array<[number, number, number]> {
  const segments = 5;
  const perSeg = Math.floor(n / segments);
  const pts: Array<[number, number, number]> = [];
  for (let s = 0; s < segments; s++) {
    const z0 = (s / segments - 0.5) * 1.8;
    const z1 = ((s + 1) / segments - 0.5) * 1.8;
    const offset = ((s * 0.7) % 1 - 0.5) * 0.5;
    for (let i = 0; i < perSeg; i++) {
      const t = i / perSeg;
      const z = z0 + (z1 - z0) * t;
      const angle = t * Math.PI * 2 * 4;
      const r = 0.1 * (0.8 + 0.4 * Math.sin(t * Math.PI));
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

/** Вихрь — спиральная фуннель, сходящаяся к горловине. */
function vortexPoints(n: number): Array<[number, number, number]> {
  const pts: Array<[number, number, number]> = [];
  for (let i = 0; i < n; i++) {
    const t = i / n;
    const r = 0.7 * (1 - t * 0.8);
    const angle = t * Math.PI * 2 * 5;
    const z = (t - 0.5) * 1.5;
    pts.push([Math.cos(angle) * r, Math.sin(angle) * r, z]);
  }
  return pts;
}

/** Фрактальное дерево — рекурсивное ветвление, 5 уровней. */
function fractalTreePoints(n: number): Array<[number, number, number]> {
  const pts: Array<[number, number, number]> = [];
  let remaining = n;
  function branch(pos: [number, number, number], dir: [number, number, number], len: number, depth: number): void {
    if (depth <= 0 || remaining <= 0) return;
    pts.push([...pos]); remaining--;
    const newLen = len * 0.6;
    for (let b = 0; b < 3; b++) {
      const a = (b - 1) * 0.45;
      const [dx, dy] = [dir[0] * Math.cos(a) - dir[1] * Math.sin(a), dir[0] * Math.sin(a) + dir[1] * Math.cos(a)];
      const next: [number, number, number] = [pos[0] + dx * newLen, pos[1] + dy * newLen, pos[2]];
      branch(next, [dx, dy, 0], newLen, depth - 1);
    }
  }
  branch([0, -0.8, 0], [0, 1, 0], 0.5, 5);
  while (pts.length < n) pts.push([0, 0, 0]);
  return pts.slice(0, n);
}

/** Фрактальная оболочка — вложенные сферы, каждая ~вдвое меньше. */
function fractalShellPoints(n: number): Array<[number, number, number]> {
  const pts: Array<[number, number, number]> = [];
  const shells = 4;
  const perShell = Math.floor(n / shells);
  const phi = Math.PI * (3 - Math.sqrt(5));
  for (let s = 0; s < shells; s++) {
    const r = 0.7 * (1 - s * 0.22);
    for (let i = 0; i < perShell; i++) {
      const y = 1 - (i / (perShell - 1)) * 2;
      const rad = Math.sqrt(1 - y * y);
      pts.push([Math.cos(phi * i) * rad * r, y * r, Math.sin(phi * i) * rad * r]);
    }
  }
  while (pts.length < n) pts.push([0, 0, 0]);
  return pts.slice(0, n);
}

/** Фрактальная снежинка — шестилистая звезда с рекурсивными ветвями. */
function fractalSnowflakePoints(n: number): Array<[number, number, number]> {
  const pts: Array<[number, number, number]> = [];
  let remaining = n;
  function arm(start: [number, number, number], dir: [number, number, number], len: number, depth: number): void {
    if (depth <= 0 || remaining <= 0) return;
    pts.push([...start]); remaining--;
    const newLen = len * 0.45;
    for (let b = 0; b < 2; b++) {
      const a = (b === 0 ? 0.35 : -0.35);
      const [dx, dy] = [dir[0] * Math.cos(a) - dir[1] * Math.sin(a), dir[0] * Math.sin(a) + dir[1] * Math.cos(a)];
      const next: [number, number, number] = [start[0] + dx * newLen, start[1] + dy * newLen, 0];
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

/** Силовой тетраэдр (Sierpinski) — рекурсивная подпалка тетраэдра. */
function fractalTetraPoints(n: number): Array<[number, number, number]> {
  const pts: Array<[number, number, number]> = [];
  let remaining = n;
  const s3 = 1 / Math.sqrt(3);
  const v1: [number, number, number] = [0.7, 0, -0.7 * s3];
  const v2: [number, number, number] = [-0.7, 0, -0.7 * s3];
  const v3: [number, number, number] = [0, 0.7, 0.7 * s3];
  const v4: [number, number, number] = [0, -0.7, 0.7 * s3];
  function tetra(p1, p2, p3, p4, depth): void {
    if (depth <= 0 || remaining <= 0) { if (remaining > 0) { pts.push([...p1]); remaining--; } return; }
    const mid = (a, b) => [(a[0]+b[0])/2, (a[1]+b[1])/2, (a[2]+b[2])/2];
    const m12 = mid(p1,p2), m13 = mid(p1,p3), m14 = mid(p1,p4);
    const m23 = mid(p2,p3), m24 = mid(p2,p4), m34 = mid(p3,p4);
    tetra(p1, m12, m13, m14, depth-1);
    tetra(p2, m12, m23, m24, depth-1);
    tetra(p3, m13, m23, m34, depth-1);
    tetra(p4, m14, m24, m34, depth-1);
  }
  tetra(v1, v2, v3, v4, 4);
  while (pts.length < n) pts.push([0, 0, 0]);
  return pts.slice(0, n);
}

/** Поле осколков — плотные сгустки с редкими длинными связями. */
function shardFieldPoints(n: number): Array<[number, number, number]> {
  const pts: Array<[number, number, number]> = [];
  const shards = 6;
  const perShard = Math.floor(n / shards);
  for (let s = 0; s < shards; s++) {
    const cx = (s / shards * 2 - 1) * 0.6;
    const cy = (((s * 0.7) % 1) * 2 - 1) * 0.5;
    const cz = (((s * 1.3) % 1) * 2 - 1) * 0.5;
    for (let i = 0; i < perShard; i++) {
      const r = 0.08 * Math.sqrt(Math.random());
      const ang = Math.random() * Math.PI * 2;
      pts.push([cx + Math.cos(ang) * r, cy + Math.sin(ang) * r, cz + (Math.random() - 0.5) * 0.1]);
    }
  }
  while (pts.length < n) pts.push([0, 0, 0]);
  return pts.slice(0, n);
}

/** Трёхмерная решётка с рёбрами строго по осям. */
function latticeCubePoints(n: number): Array<[number, number, number]> {
  const pts: Array<[number, number, number]> = [];
  const side = Math.ceil(Math.cbrt(n));
  for (let i = 0; i < side && pts.length < n; i++) {
    for (let j = 0; j < side && pts.length < n; j++) {
      for (let k = 0; k < side && pts.length < n; k++) {
        pts.push([(i / (side-1) - 0.5) * 1.4, (j / (side-1) - 0.5) * 1.4, (k / (side-1) - 0.5) * 1.4]);
      }
    }
  }
  while (pts.length < n) pts.push([0, 0, 0]);
  return pts.slice(0, n);
}

/** Туманность — плотное ядро, рыхлый рваный край. */
function nebulaPoints(n: number): Array<[number, number, number]> {
  const pts: Array<[number, number, number]> = [];
  for (let i = 0; i < n; i++) {
    const u = Math.random(); const v = Math.random();
    const r = 0.7 * Math.pow(u, 2.5); // плотно в центре, редко снаружи
    const theta = Math.acos(2 * u - 1);
    const phi = v * Math.PI * 2;
    pts.push([r * Math.sin(theta) * Math.cos(phi), r * Math.cos(theta), r * Math.sin(theta) * Math.sin(phi)]);
  }
  return pts;
}

/** Сборщик топологий по id (14 штук). */
function buildTopology(n: number, topology: string): Array<[number, number, number]> {
  switch (topology) {
    case 'sphere':          return fibonacciSphere(n);
    case 'torus':           return torusPoints(n);
    case 'disc':            return discSpiral(n);
    case 'helix':           return doubleHelix(n);
    case 'bundle':          return bundlePoints(n);
    case 'bundle-broken':   return bundleBrokenPoints(n);
    case 'vortex':          return vortexPoints(n);
    case 'fractal-tree':    return fractalTreePoints(n);
    case 'fractal-shell':   return fractalShellPoints(n);
    case 'fractal-snowflake': return fractalSnowflakePoints(n);
    case 'fractal-tetra':   return fractalTetraPoints(n);
    case 'shard-field':     return shardFieldPoints(n);
    case 'lattice-cube':    return latticeCubePoints(n);
    case 'nebula':          return nebulaPoints(n);
    default:                return fibonacciSphere(n);
  }
}

/** Сцена Canvas 2D — частицы по топологии, связи с градиентом и мерцанием. */
export default function SceneCanvas({ data, selectedNodes, sceneParams }: SceneCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  /* ── Рефы для состояния, доступного из обработчиков событий (без замыканий) ── */
  const cursorPosRef = useRef({ x: -999, y: -999 });
  const cursorInRef = useRef(false);
  const wavesRef = useRef<Array<{ x: number; y: number; age: number }>>([]);

  /* ── Состояние морфинга ── */
  const morphFromRef = useRef<Array<[number, number, number]> | null>(null);
  const morphToRef = useRef<Array<[number, number, number]> | null>(null);
  const morphStartRef = useRef<number>(0);
  const morphDurationRef = useRef<number>(850);
  const currentPointsRef = useRef<Array<[number, number, number]>>([]);

  /* ── Параметры камеры ── */
  const angleXRef = useRef<number>(0);
  const angleYRef = useRef<number>(0);

  /* ── Фазы и смещения ── */
  const offsetsRef = useRef<Array<{ x: number; y: number }>>([]);
  const linkPhasesRef = useRef<number[]>([]);

  /* ── Предыдущие параметры для детекции смены топологии ── */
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

    /* ── Инициализация точек топологии ── */
    const particleCount = sceneParams.particleCount || data.scene.particleCount.default || 150;
    const topologyId = sceneParams.activeTopology || 'sphere';
    const points = buildTopology(particleCount, topologyId);
    currentPointsRef.current = points;

    /* ── Инициализация фаз и смещений ── */
    offsetsRef.current = points.map(() => ({ x: 0, y: 0 }));
    linkPhasesRef.current = [];
    for (let i = 0; i < particleCount * 3; i++) linkPhasesRef.current.push(Math.random() * Math.PI * 2);

    prevTopologyRef.current = topologyId;
    prevParticleCountRef.current = particleCount;

    /* ── Цвета из акцента ── */
    const accentHsl = hexToHsl(sceneParams.accentHex || '#00f0ff');
    const restColorStr = restColor(sceneParams.accentHex || '#00f0ff', sceneParams.theme);

    const camZ = 4;
    const R = data.scene.cursorRadiusPx || 160;

    /* ── Вспомогательные функции ── */
    const project = ([x, y, z]: [number, number, number]): [number, number] => {
      const s = (canvas.offsetWidth / 2) / (camZ + z);
      return [x * s, y * s];
    };

    const dist3 = (a: [number, number, number], b: [number, number, number]): number =>
      Math.hypot(a[0]-b[0], a[1]-b[1], a[2]-b[2]);

    const nodeCount = data.nodes.length;
    const nodeOfParticle = (i: number, pc: number): number =>
      Math.floor(i * nodeCount / pc);

    let time = 0;
    let frameId: number;

    const render = () => {
      time += 1 / 60;
      const pc = sceneParams.particleCount || 150;

      /* ── Морфинг: переключение топологии с плавной интерполяцией 850мс ── */
      const newTopology = sceneParams.activeTopology || 'sphere';
      if (newTopology !== prevTopologyRef.current || pc !== prevParticleCountRef.current) {
        const targetPoints = buildTopology(pc, newTopology);
        const curPoints = currentPointsRef.current.length === pc
          ? currentPointsRef.current
          : buildTopology(pc, prevTopologyRef.current);

        if (newTopology !== prevTopologyRef.current && pc === prevParticleCountRef.current) {
          // Плавный морфинг — 850мс ease-in-out
          morphFromRef.current = curPoints;
          morphToRef.current = targetPoints;
          morphStartRef.current = time;
        } else {
          // Мгентный сброс (см. число частиц)
          currentPointsRef.current = targetPoints;
          morphFromRef.current = null;
          morphToRef.current = null;
        }
        prevTopologyRef.current = newTopology;
        prevParticleCountRef.current = pc;
      }

      /* ── Интерполяция морфинга ── */
      const morphT = morphFromRef.current ? (time - morphStartRef.current) / (morphDurationRef.current / 1000) : 1;
      const morphProgress = Math.min(morphT, 1);
      const eased = easeInOut(morphProgress);

      let pts: Array<[number, number, number]>;
      if (morphFromRef.current && morphProgress < 1) {
        pts = morphFromRef.current.map((p, i) => [
          p[0] + (morphToRef.current![i][0] - p[0]) * eased,
          p[1] + (morphToRef.current![i][1] - p[1]) * eased,
          p[2] + (morphToRef.current![i][2] - p[2]) * eased,
        ] as [number, number, number]);
        currentPointsRef.current = pts;
      } else {
        pts = currentPointsRef.current;
        morphFromRef.current = null;
      }

      /* ── Плавный поворот камеры к целевому наклону топологии ── */
      const targetTilt = CAMERA_TILT[newTopology] ?? 0.3;
      angleXRef.current += (targetTilt - angleXRef.current) * 0.012;

      /* ── Непрерывное вращение ── */
      angleYRef.current += 0.003 * sceneParams.speed;

      const fov = canvas.offsetWidth / 2;

      /* ── Очистка канваса (светлый/тёмный фон) ── */
      if (sceneParams.theme === 'light') {
        ctx.fillStyle = '#e9eef7';
      } else {
        ctx.fillStyle = '#05070c';
      }
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.save(); ctx.translate(canvas.offsetWidth / 2, canvas.offsetHeight / 2);

      /* ── Координаты курсора в сцене ── */
      const rect = canvas.getBoundingClientRect();
      const cx = (cursorPosRef.current.x - rect.left - canvas.offsetWidth / 2) * 0.3;
      const cy = (cursorPosRef.current.y - rect.top - canvas.offsetHeight / 2) * 0.3;
      const cursorActive = cursorInRef.current && cursorPosRef.current.x >= 0;

      /* ── Сортировка по Z ── */
      const cosX = Math.cos(angleXRef.current), sinX = Math.sin(angleXRef.current);
      const cosY = Math.cos(angleYRef.current), sinY = Math.sin(angleYRef.current);

      const rotated = pts.map((p): [number, number, number, number, number, number] => {
        // Поворот Y → X (камера)
        const ry: [number, number, number] = [
          cosY * p[0] - sinY * p[2], p[1],
          sinY * p[0] + cosY * p[2]
        ];
        const rx: [number, number, number] = [
          ry[0], cosX * ry[1] - sinX * ry[2], sinX * ry[1] + cosX * ry[2]
        ];
        return [rx[0], rx[1], rx[2], 0, 0, 0]; // scratch
      });

      const ordered = rotated.map((r, i) => ({ ...r, i })).sort((a, b) => a[2] - b[2]);

      /* ── Сброс sceneSnapshot ── */
      resetSnapshot();
      sceneSnapshot.frameTime = time;
      sceneSnapshot.selectedCount = selectedNodes.size;

      /* ── Рендер частиц ── */
      for (const item of ordered) {
        const i = item.i;
        const nodeIdx = nodeOfParticle(i, pc);
        const nodeId = `NX-${String(nodeIdx + 1).padStart(2, '0')}`;
        const isSelected = selectedNodes.has(nodeId);

        /* Сила курсора: (1-d/R)²·F/d с монотонным затуханием к границе R */
        const dx = item[0] - cx;
        const dy = item[1] - cy;
        const d = Math.hypot(dx, dy);

        let fx = 0, fy = 0;
        if (d < R && d > 0.1 && cursorActive) {
          const strength = ((1 - d / R) ** 2) * (data.scene.cursorForce || 5200) / d;
          fx += dx * strength; fy += dy * strength;
        }

        /* Пружина возврата */
        const k = data.scene.springK || 3.4;
        const off = offsetsRef.current[i];
        off.x = off.x * 0.85 - fx * 0.0005 + off.x * (1 - 0.85);
        off.y = off.y * 0.85 - fy * 0.0005 + off.y * (1 - 0.85);

        const screen = project([item[0], item[1], item[2]]);
        const depthFactor = Math.max(0, 1 - (camZ + item[2]) / (camZ + 1.5));
        const size = Math.max(1.8, 2.8 * depthFactor);

        /* Цвет: покой → акцент, выбор → оттенок узла */
        const restColorFinal = selectedNodes.size > 0 && !isSelected
          ? restColor(sceneParams.accentHex, sceneParams.theme).replace(/[^,]+(?=%)/, '0.32')
          : restColorStr;

        ctx.fillStyle = isSelected
          ? `hsl(${data.nodes[nodeIdx]?.hue ?? 200}, 95%, ${65 + depthFactor * 20}%)`
          : restColorFinal;

        if (isSelected) {
          ctx.shadowBlur = 10;
          ctx.shadowColor = sceneParams.theme === 'light'
            ? `hsl(${data.nodes[nodeIdx]?.hue ?? 200}, 95%, ${Math.max((data.nodes[nodeIdx]?.hue ?? 200) * 0.45, 15)}%)`
            : `hsl(${data.nodes[nodeIdx]?.hue ?? 200}, 95%, 80%)`;
        } else if (selectedNodes.size > 0) {
          ctx.globalAlpha = 0.32;
        }

        if (depthFactor > 0) {
          ctx.beginPath();
          ctx.arc(screen[0] + off.x, screen[1] + off.y, size / 2, 0, Math.PI * 2);
          ctx.fill();
        }

        /* ── Сбор статистики для приборов (EQ + Locus) ── */
        const hist = sceneSnapshot.depthHistograms[nodeIdx];
        if (hist) {
          const depthBin = Math.min(5, Math.max(0, Math.floor((5 * (item[2] + 1) / 2))));
          hist.bins[depthBin]++;
        }

        const stats = sceneSnapshot.nodeStats[nodeIdx];
        if (stats && depthFactor > 0) {
          stats.centroid[0] += screen[0] + off.x;
          stats.centroid[1] += screen[1] + off.y;
          stats.count++;
          stats.hue = data.nodes[nodeIdx]?.hue ?? 200;
          stats.energy = (data.nodes[nodeIdx]?.load || 0) * (data.nodes[nodeIdx]?.voltage || 0) * (stats.count);
        }
      }

      ctx.shadowBlur = 0; ctx.globalAlpha = 1;

      /* ── Финализация статистики (центроиды, дисперсия, эллипс) ── */
      for (let ni = 0; ni < nodeCount; ni++) {
        const s = sceneSnapshot.nodeStats[ni];
        if (s.count > 1) {
          s.centroid = [s.centroid[0] / s.count, s.centroid[1] / s.count] as [number, number];
          // Второй проход: вычислить дисперсию и ковариацию
          let sumX2 = 0, sumY2 = 0, sumXY = 0;
          for (const item of ordered) {
            const ni2 = nodeOfParticle(item.i, pc);
            if (ni2 !== ni) continue;
            const screen = project([item[0], item[1], item[2]]);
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

      /* ── Связи: градиентная прозрачность + мерцание ── */
      const densityCutoff = sceneParams.linkDensity * 1.0;
      let linkIdx = 0;
      ctx.globalCompositeOperation = 'lighter';

      for (let i = 0; i < pts.length; i++) {
        if (dist3(pts[i], [cx, cy, 0]) > R * 2.2) continue;
        for (let j = i + 1; j < Math.min(i + 6, pts.length); j++) {
          const d3 = dist3(pts[i], pts[j]);
          if (d3 >= densityCutoff) continue;

          const si = project(pts[i]);
          const sj = project(pts[j]);
          const piNodeIdx = nodeOfParticle(i, pc);

          /* Цвет связи: покой → акцент, выбор → оттенок узла */
          let linkColor: string;
          if (selectedNodes.size > 0 && selectedNodes.has(`NX-${String(piNodeIdx + 1).padStart(2, '0')}`)) {
            const hue = data.nodes[piNodeIdx]?.hue ?? 200;
            linkColor = `hsla(${hue}, 85%, 75%, `;
          } else {
            linkColor = `hsla(${accentHsl[0]}, ${accentHsl[1]}%, ${sceneParams.theme === 'light' ? Math.max(accentHsl[2] * 0.45, 12) : accentHsl[2]}%, `;
          }

          const alpha = 0.42 * (1 - d3 / densityCutoff) + Math.sin(time * sceneParams.pulseHz + linkPhasesRef.current[linkIdx]) * 0.04;

          const grad = ctx.createLinearGradient(si[0], si[1], sj[0], sj[1]);
          grad.addColorStop(0,   `${linkColor}${Math.max(alpha, 0)})`);
          grad.addColorStop(0.5, `${linkColor}${alpha * 0.25})`);
          grad.addColorStop(1,   `${linkColor}${Math.max(alpha, 0)})`);

          ctx.strokeStyle = grad; ctx.lineWidth = 1.2;
          ctx.beginPath(); ctx.moveTo(si[0], si[1]); ctx.lineTo(sj[0], sj[1]); ctx.stroke();
          linkIdx++;
        }
      }

      /* ── Фоновое свечение (на акценте) ── */
      if (!cursorActive) {
        const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, 300);
        grad.addColorStop(0, `hsla(${accentHsl[0]}, ${accentHsl[1]}%, ${sceneParams.theme === 'light' ? '20' : '60'}%, 0.06)`);
        grad.addColorStop(1, `hsla(${accentHsl[0]}, ${accentHsl[1]}%, ${sceneParams.theme === 'light' ? '12' : '30'}%, 0)`);
        ctx.fillStyle = grad;
        ctx.fillRect(-canvas.offsetWidth / 2, -canvas.offsetHeight / 2, canvas.offsetWidth, canvas.offsetHeight);
        ctx.globalCompositeOperation = 'source-over';
      }

      /* ── Кольцо-подсказка курсора (на акценте) ── */
      if (cursorActive) {
        const ringRadius = Math.min(R, 120);
        const pulse = 1 + Math.sin(time * 2) * 0.03;
        ctx.strokeStyle = `hsla(${accentHsl[0]}, ${accentHsl[1]}%, ${sceneParams.theme === 'light' ? Math.max(accentHsl[2] * 0.45, 12) : accentHsl[2]}%, 0.45)`;
        ctx.lineWidth = 1;
        ctx.setLineDash([2, 4]);
        ctx.beginPath();
        ctx.arc(cx, cy, ringRadius * pulse, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      /* ── Ударная волна (на акценте, ~0.7с) ── */
      for (let k = wavesRef.current.length - 1; k >= 0; k--) {
        const w = wavesRef.current[k];
        w.age += 1 / 60;
        const life = 0.7;
        if (w.age > life) { wavesRef.current.splice(k, 1); continue; }

        const progress = w.age / life;
        const radius = w.age * 320 * (1 - progress * 0.9);
        const alpha = (1 - progress) * 0.35;
        const wcx = w.x - rect.left - canvas.offsetWidth / 2;
        const wcy = w.y - rect.top - canvas.offsetHeight / 2;

        ctx.strokeStyle = `hsla(${accentHsl[0]}, ${accentHsl[1]}%, ${sceneParams.theme === 'light' ? Math.max(accentHsl[2] * 0.45, 12) : '75'}%, ${alpha})`;
        ctx.lineWidth = 1.5;
        ctx.setLineDash([3, 5]);
        ctx.beginPath();
        ctx.arc(wcx, wcy, radius, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      ctx.restore();
      frameId = requestAnimationFrame(render);
    };

    render();
    return () => { window.removeEventListener('resize', resize); cancelAnimationFrame(frameId); };
  }, [data, selectedNodes, sceneParams]);

  /* ── Обработчики курсора и клика (через рефы — без замыканий) ── */
  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return;
    cursorPosRef.current = { x: e.clientX, y: e.clientY };
    cursorInRef.current = true;
  };

  const handlePointerLeave = () => { cursorInRef.current = false; };

  const handleClick = (e: React.PointerEvent<HTMLCanvasElement>) => {
    wavesRef.current.push({ x: e.clientX, y: e.clientY, age: 0 });
  };

  return (
    <main className="qnc-scene" onPointerMove={handlePointerMove} onPointerLeave={handlePointerLeave} onClick={handleClick}>
      <canvas ref={canvasRef} className="qnc-canvas-2d" />
    </main>
  );
}
