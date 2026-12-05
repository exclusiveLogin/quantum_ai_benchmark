import type { SceneData } from '../types';
import { topologyGenerators, isAxisAligned, rng, type Vec3 } from './topologies';

/**
 * Движок сцены: частицы на топологиях, собственные повороты X/Y/Z + перспектива,
 * морфинг, реакции на курсор и клик, связи и статистика для приборов.
 * Физика смещений — в экранном пространстве (проще и визуально корректнее),
 * геометрия формы — в мире.
 */

export interface EngineParams {
  particleCount: number;
  speed: number;
  linkDensity: number;
  pulseHz: number;
  topologyId: string;
  accentHex: string;
  selection: Set<number>;
  logMood: string;
}

/** Статистика кластера узла для локуса: моменты облака частиц. */
export interface LocusStat {
  node: number;
  cx: number;
  cy: number;
  /** Ковариация 2x2 в экранном пространстве. */
  cxx: number;
  cyy: number;
  cxy: number;
  /** Наклон главной оси эллипса 1σ. */
  angle: number;
  /** Полуоси эллипса 1σ. */
  ax: number;
  ay: number;
  count: number;
  energy: number;
}

export interface EngineStats {
  fps: number;
  /** eq[node][bin] — сколько частиц узла в слое глубины (bin 0 — ближние). */
  eq: number[][];
  locus: LocusStat[];
  pulsePhase: number;
}

interface Particle {
  base: Vec3;
  /** Экранное смещение (реакции) и его скорость. */
  ox: number;
  oy: number;
  vx: number;
  vy: number;
  node: number;
  phase: number;
}

interface Wave {
  x: number;
  y: number;
  t: number;
}

interface Link {
  a: number;
  b: number;
  d: number;
  phase: number;
}

const EASE = (t: number) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);

export class SceneEngine {
  private data: SceneData;
  private params: EngineParams;
  private particles: Particle[] = [];
  private morphFrom: Vec3[] = [];
  private morphTo: Vec3[] = [];
  private morphT = 1;
  private rotY = 0;
  private tiltX = 0.18;
  private targetTiltX = 0.18;
  private tiltY = 0;
  private targetTiltY = 0;
  private time = 0;
  private waves: Wave[] = [];
  private links: Link[] = [];
  private linkTimer = 0;
  private cursor: { x: number; y: number } | null = null;
  private w = 800;
  private h = 600;
  private fpsEma = 60;
  private stats: EngineStats = { fps: 60, eq: [], locus: [], pulsePhase: 0 };
  private nodeHues: number[] = [];
  private rand = rng(1234);

  constructor(data: SceneData) {
    this.data = data;
    this.params = {
      particleCount: data.scene.particleCount.default,
      speed: data.sliders.speed.default,
      linkDensity: data.sliders.linkDensity.default,
      pulseHz: data.sliders.pulseHz.default,
      topologyId: data.scene.topologyDefault,
      accentHex: '#00f0ff',
      selection: new Set(),
      logMood: 'calm',
    };
    for (let i = 0; i < data.nodes.length; i++) {
      this.nodeHues.push(data.nodeHueBase + data.nodeHueStep * i);
    }
    this.rebuild(true);
  }

  setParams(p: Partial<EngineParams>): void {
    const prevCount = this.params.particleCount;
    const prevTopo = this.params.topologyId;
    Object.assign(this.params, p);
    if (p.particleCount !== undefined && p.particleCount !== prevCount) {
      this.rebuild(true);
    }
    if (p.topologyId !== undefined && p.topologyId !== prevTopo) {
      this.startMorph(p.topologyId);
    }
  }

  getParams(): Readonly<EngineParams> {
    return this.params;
  }

  resize(w: number, h: number): void {
    this.w = w;
    this.h = h;
  }

  setCursor(x: number | null, y?: number): void {
    this.cursor = x === null || y === undefined ? null : { x, y };
  }

  /** Ударная волна по клику: кольцо расходится и затухает ~1 с. */
  click(x: number, y: number): void {
    this.waves.push({ x, y, t: 0 });
    if (this.waves.length > 6) this.waves.shift();
  }

  /** Пересборка частиц под текущее число (форма не рассыпается: та же топология). */
  private rebuild(instant: boolean): void {
    const n = this.params.particleCount;
    const gen = topologyGenerators[this.params.topologyId] ?? topologyGenerators.sphere;
    const targets = gen(n);
    const nodeCount = this.data.nodes.length;
    if (instant || this.particles.length === 0) {
      this.particles = targets.map((p, i) => ({
        base: p,
        ox: 0,
        oy: 0,
        vx: 0,
        vy: 0,
        // Сплошные блоки индексов: кластер узла связен в пространстве.
        node: Math.min(nodeCount - 1, Math.floor((i * nodeCount) / n)),
        phase: this.rand() * Math.PI * 2,
      }));
      this.morphFrom = targets.map((p) => [...p] as Vec3);
      this.morphTo = targets.map((p) => [...p] as Vec3);
      this.morphT = 1;
    } else {
      // Сохраняем смещения и фазы существующих частиц.
      const old = this.particles;
      this.particles = targets.map((p, i) => ({
        base: p,
        ox: old[i]?.ox ?? 0,
        oy: old[i]?.oy ?? 0,
        vx: 0,
        vy: 0,
        node: Math.min(nodeCount - 1, Math.floor((i * nodeCount) / n)),
        phase: old[i]?.phase ?? this.rand() * Math.PI * 2,
      }));
      this.morphFrom = targets.map((p) => [...p] as Vec3);
      this.morphTo = targets.map((p) => [...p] as Vec3);
      this.morphT = 1;
    }
    this.links = [];
  }

  /** Смена топологии: плавный морфинг ~850 мс + камера доворачивается к наклону. */
  private startMorph(id: string): void {
    const gen = topologyGenerators[id] ?? topologyGenerators.sphere;
    const n = this.params.particleCount;
    this.morphFrom = this.particles.map((p) => [...p.base] as Vec3);
    this.morphTo = gen(n);
    this.morphT = 0;
    const topo = this.data.topologies.find((t) => t.id === id);
    if (topo) {
      this.targetTiltX = topo.camera.tiltX;
      this.targetTiltY = topo.camera.tiltY;
    }
  }

  /** Один кадр: физика, морфинг, вращение, отрисовка. */
  frame(dt: number, ctx: CanvasRenderingContext2D): void {
    const clamped = Math.min(dt, 0.05);
    this.time += clamped;
    this.fpsEma = this.fpsEma * 0.92 + (1 / Math.max(clamped, 1e-4)) * 0.08;
    this.rotY += clamped * this.params.speed * 0.5;
    // Камера плавно догоняет целевой наклон топологии.
    this.tiltX += (this.targetTiltX - this.tiltX) * Math.min(1, clamped * 2.2);
    this.tiltY += (this.targetTiltY - this.tiltY) * Math.min(1, clamped * 2.2);
    if (this.morphT < 1) {
      this.morphT = Math.min(1, this.morphT + clamped * 1000 / this.data.scene.morphMs);
      const e = EASE(this.morphT);
      for (let i = 0; i < this.particles.length; i++) {
        const a = this.morphFrom[i] ?? this.morphTo[i];
        const b = this.morphTo[i] ?? a;
        this.particles[i].base = [
          a[0] + (b[0] - a[0]) * e,
          a[1] + (b[1] - a[1]) * e,
          a[2] + (b[2] - a[2]) * e,
        ];
      }
    }
    this.updatePhysics(clamped);
    this.linkTimer += clamped;
    if (this.linkTimer > 0.066) {
      this.linkTimer = 0;
      this.rebuildLinks();
    }
    this.render(ctx);
    this.computeStats();
  }

  /** Пружина: смещения затухают и не расходятся; курсор и волны подталкивают. */
  private updatePhysics(dt: number): void {
    const R = Math.min(this.w, this.h) * 0.18;
    const scale = this.projScale();
    const cx = this.w / 2;
    const cy = this.h / 2;
    const cosY = Math.cos(this.rotY + this.tiltY);
    const sinY = Math.sin(this.rotY + this.tiltY);
    const cosX = Math.cos(this.tiltX);
    const sinX = Math.sin(this.tiltX);
    const k = 26; // жёсткость пружины
    const damp = 5.2; // затухание
    for (const p of this.particles) {
      const [x, y, z] = p.base;
      // Поворот Y затем X (собственные матрицы, без движков).
      const x1 = x * cosY - z * sinY;
      const z1 = x * sinY + z * cosY;
      const y1 = y * cosX - z1 * sinX;
      const z2 = y * sinX + z1 * cosX;
      const f = 2.6;
      const s = f / (f + z2);
      const sx = cx + x1 * s * scale + p.ox;
      const sy = cy - y1 * s * scale + p.oy;
      let ax = -k * p.ox - damp * p.vx;
      let ay = -k * p.oy - damp * p.vy;
      // Курсор: сила растёт к курсору, падает до нуля на границе (квадратично).
      if (this.cursor) {
        const dx = sx - this.cursor.x;
        const dy = sy - this.cursor.y;
        const d = Math.hypot(dx, dy);
        if (d < R && d > 0.001) {
          const fall = 1 - d / R;
          const force = fall * fall * 2600;
          ax += (dx / d) * force;
          ay += (dy / d) * force;
        }
      }
      // Ударные волны: кольцо расходящееся, частицы в полосе отталкиваются.
      for (const wv of this.waves) {
        const wr = wv.t * Math.min(this.w, this.h) * 0.75;
        const dx = sx - wv.x;
        const dy = sy - wv.y;
        const d = Math.hypot(dx, dy);
        const band = Math.abs(d - wr);
        if (band < 46 && d > 0.001) {
          const fall = 1 - band / 46;
          const force = fall * fall * 3400 * Math.max(0, 1 - wv.t);
          ax += (dx / d) * force;
          ay += (dy / d) * force;
        }
      }
      p.vx += ax * dt;
      p.vy += ay * dt;
      p.ox += p.vx * dt;
      p.oy += p.vy * dt;
    }
    for (const wv of this.waves) wv.t += dt;
    this.waves = this.waves.filter((wv) => wv.t < 1.1);
  }

  private projScale(): number {
    return Math.min(this.w, this.h) * 0.42;
  }

  /** Проекция частицы в экран: [sx, sy, depth, scale]. */
  private project(p: Particle): [number, number, number, number] {
    const [x, y, z] = p.base;
    const cosY = Math.cos(this.rotY + this.tiltY);
    const sinY = Math.sin(this.rotY + this.tiltY);
    const cosX = Math.cos(this.tiltX);
    const sinX = Math.sin(this.tiltX);
    const x1 = x * cosY - z * sinY;
    const z1 = x * sinY + z * cosY;
    const y1 = y * cosX - z1 * sinX;
    const z2 = y * sinX + z1 * cosX;
    const f = 2.6;
    const s = f / (f + z2);
    const scale = this.projScale();
    return [
      this.w / 2 + x1 * s * scale + p.ox,
      this.h / 2 - y1 * s * scale + p.oy,
      z2,
      s,
    ];
  }

  /**
   * Связи: только близкие частицы, максимум ~5 на частицу.
   * Прореживание плотности — равномерный шаг по всему набору (форма не перекашивается).
   */
  private rebuildLinks(): void {
    const n = this.particles.length;
    if (n === 0) {
      this.links = [];
      return;
    }
    const axis = isAxisAligned(this.params.topologyId);
    const cutoff = 0.42;
    const cutoff2 = cutoff * cutoff;
    const collected: Link[] = [];
    if (axis) {
      // Решётка: связи строго по осям сетки. Порядок генерации: x — старший
      // разряд, z — младший (индекс = x·side² + y·side + z). Соседство проверяем
      // декодированием координат: шаг в сетке должен быть ровно 1 (по одной оси),
      // иначе переносы разрядов (z→y, y→x) дадут «верёвки» через весь куб.
      const side = Math.ceil(Math.cbrt(n));
      const ss = side * side;
      const gx = (k: number) => Math.floor(k / ss);
      const gy = (k: number) => Math.floor((k % ss) / side);
      const gz = (k: number) => k % side;
      const seen = new Set<number>();
      for (let i = 0; i < n; i++) {
        for (const j of [i + 1, i + side, i + ss]) {
          if (j >= n) continue;
          const gridDist =
            Math.abs(gx(i) - gx(j)) + Math.abs(gy(i) - gy(j)) + Math.abs(gz(i) - gz(j));
          if (gridDist !== 1) continue;
          const key = i * n + j;
          if (seen.has(key)) continue;
          seen.add(key);
          collected.push({ a: i, b: j, d: 0, phase: this.rand() * Math.PI * 2 });
        }
      }
    } else {
      // Сеточный хеш в мире: соседи по расстоянию.
      const cell = cutoff;
      const grid = new Map<string, number[]>();
      const key = (x: number, y: number, z: number) =>
        `${Math.floor(x / cell)},${Math.floor(y / cell)},${Math.floor(z / cell)}`;
      for (let i = 0; i < n; i++) {
        const [x, y, z] = this.particles[i].base;
        const k = key(x, y, z);
        const arr = grid.get(k);
        if (arr) arr.push(i);
        else grid.set(k, [i]);
      }
      const perCount = new Array<number>(n).fill(0);
      const cand: Link[] = [];
      for (let i = 0; i < n; i++) {
        const [x, y, z] = this.particles[i].base;
        const bx = Math.floor(x / cell);
        const by = Math.floor(y / cell);
        const bz = Math.floor(z / cell);
        for (let dx = -1; dx <= 1; dx++) {
          for (let dy = -1; dy <= 1; dy++) {
            for (let dz = -1; dz <= 1; dz++) {
              const arr = grid.get(`${bx + dx},${by + dy},${bz + dz}`);
              if (!arr) continue;
              for (const j of arr) {
                if (j <= i) continue;
                const d2 =
                  (x - this.particles[j].base[0]) ** 2 +
                  (y - this.particles[j].base[1]) ** 2 +
                  (z - this.particles[j].base[2]) ** 2;
                if (d2 < cutoff2) {
                  cand.push({ a: i, b: j, d: d2, phase: this.rand() * Math.PI * 2 });
                }
              }
            }
          }
        }
      }
      // Сортировка по близости и лимит ~5 связей на частицу.
      cand.sort((l1, l2) => l1.d - l2.d);
      for (const l of cand) {
        if (perCount[l.a] >= 5 || perCount[l.b] >= 5) continue;
        perCount[l.a]++;
        perCount[l.b]++;
        collected.push(l);
      }
    }
    // Равномерное прореживание: каждый k-й из набора (k = 1/density), а не
    // отрезание хвоста — форма читается по всему объёму при любой плотности.
    const density = Math.max(0.05, Math.min(1, this.params.linkDensity));
    if (density >= 1) {
      this.links = collected;
    } else {
      const step = 1 / density;
      this.links = [];
      let acc = 0;
      for (let i = 0; i < collected.length; i++) {
        acc += 1;
        if (acc >= step) {
          acc = 0;
          this.links.push(collected[i]);
        }
      }
      if (this.links.length === 0 && collected.length > 0) this.links = [collected[0]];
    }
  }

  private render(ctx: CanvasRenderingContext2D): void {
    const { w, h } = this;
    ctx.clearRect(0, 0, w, h);
    const dark = document.documentElement.dataset.theme !== 'light';
    const sel = this.params.selection;
    const hasSel = sel.size > 0;
    const pulse = Math.sin(this.time * Math.PI * 2 * this.params.pulseHz);
    // CLICK-MAP §3: при выбранном узле акцент СЦЕНЫ перекрашивается под его цвет
    // (UI-акцент не трогается — перекрашивается только сцена: связи, волна, фон).
    const accent = hasSel ? this.nodeColor(Math.max(...sel)) : this.params.accentHex;

    // Фоновое свечение ядра — в цвете акцента, очень слабое.
    const bg = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, Math.min(w, h) * 0.55);
    bg.addColorStop(0, this.hexA(accent, dark ? 0.07 : 0.05));
    bg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // Проецируем все частицы один раз.
    const proj: [number, number, number, number][] = new Array(this.particles.length);
    for (let i = 0; i < this.particles.length; i++) {
      proj[i] = this.project(this.particles[i]);
    }

    // Связи: тонкие, градиентные (ярче у концов), мерцают.
    ctx.lineWidth = 0.8;
    for (const l of this.links) {
      const pa = proj[l.a];
      const pb = proj[l.b];
      if (!pa || !pb) continue;
      const na = this.particles[l.a].node;
      const nb = this.particles[l.b].node;
      const focused = sel.has(na) || sel.has(nb);
      const flick = 0.72 + 0.28 * Math.sin(this.time * 1.7 + l.phase);
      const depthFade = Math.min(pa[3], pb[3]);
      let alpha: number;
      if (focused) {
        // Связь выбранного узла: мягкая, пульсирующая, не закрывает сцену.
        alpha = (0.15 + 0.12 * (0.5 + 0.5 * pulse)) * flick;
        ctx.setLineDash([6, 7]);
        ctx.lineDashOffset = -this.time * 12;
        ctx.strokeStyle = this.hexA(this.nodeColor(na), alpha * (dark ? 1 : 1.4));
      } else {
        if (hasSel) {
          // При фокусе узла прочие связи гаснут.
          alpha = 0.1 * flick * depthFade;
        } else {
          alpha = 0.3 * flick * depthFade;
        }
        ctx.setLineDash([]);
        ctx.strokeStyle = this.hexA(accent, alpha * (dark ? 1 : 1.6));
      }
      // Градиентная прозрачность: ярче у концов, почти прозрачна в середине.
      const mx = (pa[0] + pb[0]) / 2;
      const my = (pa[1] + pb[1]) / 2;
      ctx.beginPath();
      ctx.moveTo(pa[0], pa[1]);
      ctx.lineTo(mx, my);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(mx, my);
      ctx.lineTo(pb[0], pb[1]);
      ctx.stroke();
      // Яркие концы.
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(pa[0], pa[1]);
      ctx.lineTo(pa[0] + (mx - pa[0]) * 0.35, pa[1] + (my - pa[1]) * 0.35);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(pb[0], pb[1]);
      ctx.lineTo(pb[0] + (mx - pb[0]) * 0.35, pb[1] + (my - pb[1]) * 0.35);
      ctx.stroke();
      ctx.lineWidth = 0.8;
    }
    ctx.setLineDash([]);

    // Частицы: глубина через размер/прозрачность; свечение ТОЛЬКО у выбранных узлов.
    // Обводок-колец нет ни у кого.
    const order = proj
      .map((_, i) => i)
      .sort((i, j) => proj[j][2] - proj[i][2]); // дальние первыми
    for (const i of order) {
      const p = this.particles[i];
      const [sx, sy, , s] = proj[i];
      const depthT = Math.max(0, Math.min(1, (s - 0.72) / 0.56)); // 0 — далеко, 1 — близко
      const nodeSel = sel.has(p.node);
      const glow = nodeSel;
      const pulseB = 1 + 0.22 * pulse * (nodeSel ? 1 : 0.35);
      // CLICK-MAP §3: «кластер загорается цветом узла, яркость от напряжения».
      const voltage = this.data.nodes[p.node]?.voltage ?? 1;
      const size = (0.9 + depthT * 2.1) * pulseB * (glow ? 1.7 : 1);
      let color: string;
      let alpha: number;
      if (glow) {
        color = this.nodeColor(p.node);
        alpha = Math.min(1, (0.8 + depthT * 0.2) * (0.7 + voltage * 0.3));
      } else if (hasSel) {
        color = dark ? '#9fb4c8' : '#41535f';
        alpha = (0.35 + depthT * 0.25) * 0.9;
      } else {
        color = dark ? '#cfe6f5' : '#2c3a45';
        alpha = 0.5 + depthT * 0.5;
      }
      if (glow) {
        ctx.shadowBlur = 18;
        ctx.shadowColor = this.nodeColor(p.node);
      } else {
        ctx.shadowBlur = 0;
      }
      ctx.fillStyle = this.hexA(color, alpha);
      ctx.beginPath();
      ctx.arc(sx, sy, Math.max(0.4, size), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.shadowBlur = 0;

    // Кольцо-подсказка курсора.
    if (this.cursor) {
      const R = Math.min(this.w, this.h) * 0.18;
      ctx.strokeStyle = this.hexA(accent, dark ? 0.22 : 0.35);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(this.cursor.x, this.cursor.y, R * 0.55, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = this.hexA(accent, dark ? 0.1 : 0.18);
      ctx.beginPath();
      ctx.arc(this.cursor.x, this.cursor.y, R, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Ударные волны: расходящиеся кольца, затухают.
    for (const wv of this.waves) {
      const wr = wv.t * Math.min(this.w, this.h) * 0.75;
      const a = Math.max(0, 1 - wv.t) * 0.5;
      ctx.strokeStyle = this.hexA(accent, a);
      ctx.lineWidth = 1.6 * (1 - wv.t) + 0.4;
      ctx.beginPath();
      ctx.arc(wv.x, wv.y, wr, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  /** Статистика для приборов: гистограмма глубины по узлам и моменты облаков. */
  private computeStats(): void {
    const n = this.particles.length;
    const nodeCount = this.data.nodes.length;
    const bins = 6;
    const eq: number[][] = Array.from({ length: nodeCount }, () => new Array(bins).fill(0));
    const sums = Array.from({ length: nodeCount }, () => ({
      x: 0, y: 0, xx: 0, yy: 0, xy: 0, c: 0,
    }));
    let zMin = Infinity;
    let zMax = -Infinity;
    const pts: [number, number, number, number][] = new Array(n);
    for (let i = 0; i < n; i++) {
      const pr = this.project(this.particles[i]);
      pts[i] = pr;
      if (pr[2] < zMin) zMin = pr[2];
      if (pr[2] > zMax) zMax = pr[2];
    }
    const zSpan = Math.max(1e-6, zMax - zMin);
    for (let i = 0; i < n; i++) {
      const p = this.particles[i];
      const [sx, sy, z] = pts[i];
      // bin 0 — ближние к камере: depth z максимален ближе? В нашей проекции
      // z2 больше = дальше. Значит ближние — минимальный z.
      const b = Math.min(bins - 1, Math.floor(((z - zMin) / zSpan) * bins));
      eq[p.node][bins - 1 - b]++;
      const s = sums[p.node];
      s.x += sx;
      s.y += sy;
      s.xx += sx * sx;
      s.yy += sy * sy;
      s.xy += sx * sy;
      s.c++;
    }
    const locus: LocusStat[] = [];
    for (let nd = 0; nd < nodeCount; nd++) {
      const s = sums[nd];
      if (s.c === 0) {
        locus.push({ node: nd, cx: 0, cy: 0, cxx: 0, cyy: 0, cxy: 0, angle: 0, ax: 0, ay: 0, count: 0, energy: 0 });
        continue;
      }
      const mx = s.x / s.c;
      const my = s.y / s.c;
      const cxx = Math.max(0, s.xx / s.c - mx * mx);
      const cyy = Math.max(0, s.yy / s.c - my * my);
      const cxy = s.xy / s.c - mx * my;
      // Эллипс 1σ из ковариации: собственные числа и наклон.
      const tr = cxx + cyy;
      const det = cxx * cyy - cxy * cxy;
      const disc = Math.sqrt(Math.max(0, (tr * tr) / 4 - det));
      const l1 = tr / 2 + disc;
      const l2 = Math.max(0, tr / 2 - disc);
      const angle = cxy === 0 && cxx >= cyy ? 0 : 0.5 * Math.atan2(2 * cxy, cxx - cyy);
      const node = this.data.nodes[nd];
      const energy = node.load * node.voltage * s.c;
      locus.push({
        node: nd,
        cx: mx,
        cy: my,
        cxx,
        cyy,
        cxy,
        angle,
        ax: Math.sqrt(l1),
        ay: Math.sqrt(l2),
        count: s.c,
        energy,
      });
    }
    this.stats = {
      fps: this.fpsEma,
      eq,
      locus,
      pulsePhase: this.time * Math.PI * 2 * this.params.pulseHz,
    };
  }

  getStats(): EngineStats {
    return this.stats;
  }

  /**
   * Диагностика связей (для приёмки): число связей и максимальная длина
   * в мировом и экранном пространстве. «Верёвок» быть не должно: мировая
   * длина ограничена порогом топологии, экранная — перспективой близких точек.
   */
  debugLinkStats(): { count: number; maxWorld: number; maxScreen: number } {
    let maxWorld = 0;
    let maxScreen = 0;
    for (const l of this.links) {
      const a = this.particles[l.a];
      const b = this.particles[l.b];
      if (!a || !b) continue;
      const dw = Math.hypot(
        a.base[0] - b.base[0],
        a.base[1] - b.base[1],
        a.base[2] - b.base[2],
      );
      const pa = this.project(a);
      const pb = this.project(b);
      const ds = Math.hypot(pa[0] - pb[0], pa[1] - pb[1]);
      if (dw > maxWorld) maxWorld = dw;
      if (ds > maxScreen) maxScreen = ds;
    }
    return { count: this.links.length, maxWorld, maxScreen };
  }

  /** Оттенок узла — его идентичность; акцент его не меняет. */
  nodeColor(node: number): string {
    const hue = this.nodeHues[node] ?? 196;
    return `hsl(${hue}, 85%, 62%)`;
  }

  private hexA(hex: string, a: number): string {
    // hsl(h, s%, l%) → hsla(h, s%, l%, a): легаси-синтаксис с запятой.
    // Смешивать запятые с «/ alpha» нельзя — addColorStop бросит SyntaxError.
    if (hex.startsWith('hsl(')) {
      return hex.replace('hsl(', 'hsla(').replace(')', `, ${a})`);
    }
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    return `rgba(${r},${g},${b},${a})`;
  }
}