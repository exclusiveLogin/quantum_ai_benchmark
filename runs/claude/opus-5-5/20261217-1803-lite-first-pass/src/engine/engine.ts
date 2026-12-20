import { hexToRgb, inkForLight, mix, rgba, type RGB } from './color';
import { apply, easeInOut, mul, rotX, rotY, rotZ, type Vec3 } from './math3d';
import { buildShape } from './topologies';
import { buildLinks, keepByStride, type LinkSet } from './links';
import type { CoreData, NodeData, TopologyData } from '../data/types';

/** Тема отрисовки сцены: тёмная — светлые частицы и гало, светлая — тёмные чернила и тень. */
export type SceneTheme = 'dark' | 'light';

/**
 * Снимок математики последнего кадра — его читают приборы (эквалайзер и локус).
 * Массивы переиспользуются между кадрами: приборы берут числа, а не копии.
 */
export interface SceneStats {
  nodeCount: number;
  particleCount: number;
  bins: number;
  /** Гистограммы глубины по узлам: [узел·bins + бин], бин 0 — ближние к камере частицы. */
  depthHist: Float32Array;
  /** Центроиды кластеров в плоскости камеры (мировые единицы, единый масштаб по осям). */
  cx: Float32Array;
  cy: Float32Array;
  /** Ковариация облака кластера: σxx, σyy, σxy. */
  sxx: Float32Array;
  syy: Float32Array;
  sxy: Float32Array;
  /** Число частиц в кластере. */
  count: Int32Array;
  /** Связей построено для топологии и сколько нарисовано в последнем кадре. */
  linkTotal: number;
  linkDrawn: number;
  /** Связей по узлам (по младшему концу): построено и нарисовано — равномерность прореживания видна числом. */
  linkTotalPerNode: Int32Array;
  linkDrawnPerNode: Int32Array;
  /** Нарисовано мягких связей выбранных узлов в последнем кадре. */
  focusLinks: number;
  /** Самая длинная нарисованная связь на экране, px (проверка «никаких верёвок через сцену»). */
  maxLinkPx: number;
  /** Порог близости связей текущей топологии (мир). */
  linkCutoff: number;
  /** Наибольшее смещение частицы от места (курсор/волна), px. */
  maxOffset: number;
  /** Живых волн от клика. */
  waves: number;
  /** Текущий наклон камеры (рад) — доворачивается к углу топологии. */
  tilt: number;
  /** Угол собственного вращения сцены (рад) — темп «дыхания» приборов берётся от него. */
  spin: number;
  /** Текущий темп вращения (рад/с). */
  spinRate: number;
  /** Прогресс морфинга 0..1 (1 — форма собрана). */
  morph: number;
  topology: string;
  frame: number;
  fps: number;
}

/** Частицы с кольцевой волной от клика. */
interface Wave {
  x: number;
  y: number;
  t0: number;
}

const BASE_SPIN = 0.42; // рад/с при скорости 1.00x — «спокойное» вращение эталона Neuronal Calm

/**
 * Движок сцены на Canvas 2D: частицы, связи, вращение, морфинг, курсор и волна.
 * Создаётся один раз на canvas; всё, что меняет интерфейс (топология, темп, плотность, выбор узлов,
 * акцент, тема, число частиц), приходит сеттерами — canvas и цикл анимации не пересоздаются.
 */
export class SceneEngine {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly cfg: CoreData['scene'];
  private nodes: NodeData[];
  private topologies: Map<string, TopologyData>;
  private n = 0;
  private from: Vec3[] = [];
  private to: Vec3[] = [];
  private home: Vec3[] = [];
  private weight: Float32Array = new Float32Array(0);
  private links: LinkSet | null = null;
  private morphStart = 0;
  private topoId = 'sphere';
  private ox = new Float32Array(0);
  private oy = new Float32Array(0);
  private vx = new Float32Array(0);
  private vy = new Float32Array(0);
  private sx = new Float32Array(0);
  private sy = new Float32Array(0);
  private sz = new Float32Array(0);
  private near = new Float32Array(0);
  private order: number[] = [];
  private speed = 1;
  private density = 0.55;
  private pulseHz = 1.2;
  private pulseGain = 0.2;
  private spin = 0;
  private tilt = 0.3;
  private roll = 0;
  private accent: RGB = hexToRgb('#00f0ff');
  private accentTarget: RGB = hexToRgb('#00f0ff');
  private tint: RGB | null = null;
  private tintCur: RGB = hexToRgb('#00f0ff');
  private selected = new Set<number>();
  private theme: SceneTheme = 'dark';
  private bg: RGB = hexToRgb('#05070c');
  private pointer: { x: number; y: number } | null = null;
  private waves: Wave[] = [];
  private raf = 0;
  private last = 0;
  private w = 0;
  private h = 0;
  private dpr = 1;
  private fpsAcc = 0;
  private fpsFrames = 0;
  private readonly ro: ResizeObserver;
  /** Вызывается при клике по сцене (звук-отклик, строка лога). */
  onShock: ((x: number, y: number) => void) | null = null;
  readonly stats: SceneStats;

  /**
   * @param canvas холст сцены (живёт всё время работы приложения)
   * @param cfg параметры сцены из data.json
   * @param nodes узлы (число кластеров, оттенки, напряжения)
   * @param topologies библиотека топологий
   * @param particleCount стартовое число частиц
   */
  constructor(canvas: HTMLCanvasElement, cfg: CoreData['scene'], nodes: NodeData[], topologies: TopologyData[], particleCount: number) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D недоступен');
    this.ctx = ctx;
    this.cfg = cfg;
    this.nodes = nodes;
    this.topologies = new Map(topologies.map((t) => [t.id, t]));
    this.topoId = cfg.topologyDefault;
    const N = nodes.length;
    const bins = cfg.depthBins;
    this.stats = {
      nodeCount: N,
      particleCount,
      bins,
      depthHist: new Float32Array(N * bins),
      cx: new Float32Array(N),
      cy: new Float32Array(N),
      sxx: new Float32Array(N),
      syy: new Float32Array(N),
      sxy: new Float32Array(N),
      count: new Int32Array(N),
      linkTotal: 0,
      linkDrawn: 0,
      linkTotalPerNode: new Int32Array(N),
      linkDrawnPerNode: new Int32Array(N),
      focusLinks: 0,
      maxLinkPx: 0,
      linkCutoff: 0,
      maxOffset: 0,
      waves: 0,
      tilt: 0,
      spin: 0,
      spinRate: 0,
      morph: 1,
      topology: this.topoId,
      frame: 0,
      fps: 0,
    };
    this.allocate(particleCount);
    const shape = this.makeShape(this.topoId, particleCount);
    this.to = shape.pos;
    this.from = shape.pos.map((p) => ({ ...p }));
    this.home = shape.pos.map((p) => ({ ...p }));
    this.weight = shape.weight;
    this.links = this.makeLinks(shape);
    this.morphStart = -1e9;
    const cam = this.topologies.get(this.topoId)?.camera;
    this.tilt = cam?.tilt ?? 0.3;
    this.roll = cam?.roll ?? 0;
    this.bindPointer();
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(canvas);
    this.resize();
  }

  /** Запускает цикл анимации (requestAnimationFrame). */
  start(): void {
    if (this.raf) return;
    this.last = performance.now();
    const loop = (t: number) => {
      this.raf = requestAnimationFrame(loop);
      this.frame(t);
    };
    this.raf = requestAnimationFrame(loop);
  }

  /** Останавливает цикл и снимает наблюдатель размера (при размонтировании). */
  destroy(): void {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.ro.disconnect();
  }

  /** Меняет топологию: частицы плавно перетекают из текущих мест в новую форму (~0.85 с). */
  setTopology(id: string): void {
    if (!this.topologies.has(id) || id === this.topoId) return;
    this.topoId = id;
    this.stats.topology = id;
    const shape = this.makeShape(id, this.n);
    this.from = this.home.map((p) => ({ ...p }));
    this.to = shape.pos;
    this.weight = shape.weight;
    this.links = this.makeLinks(shape);
    this.morphStart = performance.now();
  }

  /**
   * Меняет число частиц: новая раскладка той же топологии, стартовые места берутся из старых
   * по доле индекса (раскладка пространственная) — силуэт сохраняется, плотность меняется.
   */
  setParticleCount(count: number): void {
    if (count === this.n) return;
    const old = this.home;
    const oldN = this.n;
    this.allocate(count);
    const shape = this.makeShape(this.topoId, count);
    this.from = Array.from({ length: count }, (_, i) => ({ ...old[Math.min(oldN - 1, Math.floor((i * oldN) / count))] }));
    this.home = this.from.map((p) => ({ ...p }));
    this.to = shape.pos;
    this.weight = shape.weight;
    this.links = this.makeLinks(shape);
    this.morphStart = performance.now();
    this.stats.particleCount = count;
  }

  /** Темп вращения, множитель к базовому (1.00x). */
  setSpeed(v: number): void {
    this.speed = v;
  }

  /** Доля оставляемых связей 0..1 (равномерное прореживание). */
  setDensity(v: number): void {
    this.density = v;
  }

  /** Частота пульса яркости сцены, Гц. На приборы не влияет. */
  setPulse(hz: number, gain: number): void {
    this.pulseHz = hz;
    this.pulseGain = gain;
  }

  /** Акцент интерфейса: им красятся связи, фон-свечение, волна и кольцо курсора (с плавным переходом). */
  setAccent(hex: string): void {
    this.accentTarget = hexToRgb(hex);
  }

  /** Оттенок выбранного узла для сценических акцентов (свечение фона, кольцо, волна); null — акцент. */
  setSceneTint(hex: string | null): void {
    this.tint = hex ? hexToRgb(hex) : null;
  }

  /** Выбранные в инспекторе узлы: светятся своим цветом, их связи пульсируют пунктиром. */
  setSelected(sel: ReadonlySet<number>): void {
    this.selected = new Set(sel);
  }

  /** Тема и цвет фона сцены. */
  setTheme(theme: SceneTheme, bgHex: string): void {
    this.theme = theme;
    this.bg = hexToRgb(bgHex);
  }

  /** Узел частицы: непрерывный блок индексов floor(i·N/n) — кластер пространственно связный. */
  nodeOf(i: number): number {
    return Math.floor((i * this.nodes.length) / this.n);
  }

  private allocate(count: number): void {
    this.n = count;
    this.ox = new Float32Array(count);
    this.oy = new Float32Array(count);
    this.vx = new Float32Array(count);
    this.vy = new Float32Array(count);
    this.sx = new Float32Array(count);
    this.sy = new Float32Array(count);
    this.sz = new Float32Array(count);
    this.near = new Float32Array(count);
    this.order = Array.from({ length: count }, (_, i) => i);
  }

  private makeShape(id: string, count: number) {
    return buildShape(id, count, this.topologies.get(id)?.recursionDepth);
  }

  private makeLinks(shape: ReturnType<typeof buildShape>): LinkSet {
    const topo = this.topologies.get(this.topoId);
    const set = buildLinks(shape, topo?.linkCutoff ?? 0.42, this.cfg.links.maxPerNode);
    const N = this.nodes.length;
    const n = shape.pos.length;
    this.stats.linkTotal = set.count;
    this.stats.linkCutoff = set.cutoff;
    this.stats.linkTotalPerNode.fill(0);
    for (let j = 0; j < set.count; j++) this.stats.linkTotalPerNode[Math.floor((set.a[j] * N) / n)]++;
    return set;
  }

  private bindPointer(): void {
    const local = (e: PointerEvent) => {
      const r = this.canvas.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    this.canvas.addEventListener('pointermove', (e) => {
      this.pointer = local(e);
    });
    this.canvas.addEventListener('pointerleave', () => {
      this.pointer = null;
    });
    this.canvas.addEventListener('pointerdown', (e) => {
      const p = local(e);
      this.waves.push({ x: p.x, y: p.y, t0: performance.now() });
      if (this.waves.length > 6) this.waves.shift();
      this.onShock?.(p.x, p.y);
    });
  }

  private resize(): void {
    const r = this.canvas.getBoundingClientRect();
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.w = Math.max(1, r.width);
    this.h = Math.max(1, r.height);
    const W = Math.round(this.w * this.dpr), H = Math.round(this.h * this.dpr);
    if (this.canvas.width !== W || this.canvas.height !== H) {
      this.canvas.width = W;
      this.canvas.height = H;
    }
  }

  /** Один кадр: физика, проекция, статистика для приборов, отрисовка. */
  private frame(now: number): void {
    const dt = Math.min(1 / 30, Math.max(0.001, (now - this.last) / 1000));
    this.last = now;
    this.fpsAcc += dt;
    this.fpsFrames++;
    if (this.fpsAcc > 0.5) {
      this.stats.fps = this.fpsFrames / this.fpsAcc;
      this.fpsAcc = 0;
      this.fpsFrames = 0;
    }
    const t = now / 1000;
    const n = this.n;
    const N = this.nodes.length;

    // Плавные переходы: акцент, оттенок сцены, наклон камеры к «своему» углу топологии.
    const k = 1 - Math.exp(-dt * 5);
    this.accent = mix(this.accent, this.accentTarget, k);
    this.tintCur = mix(this.tintCur, this.tint ?? this.accent, k);
    const cam = this.topologies.get(this.topoId)?.camera ?? { tilt: 0.3, roll: 0 };
    const kc = 1 - Math.exp(-dt * 2.4);
    this.tilt += (cam.tilt - this.tilt) * kc;
    this.roll += (cam.roll - this.roll) * kc;
    this.stats.tilt = this.tilt;
    const spinRate = BASE_SPIN * this.speed;
    this.spin += spinRate * dt;
    this.stats.spin = this.spin;
    this.stats.spinRate = spinRate;

    // Морфинг: ease-in-out от снимка «откуда» к форме «куда».
    const mt = Math.min(1, (now - this.morphStart) / this.cfg.morphMs);
    const e = easeInOut(mt);
    this.stats.morph = mt;
    for (let i = 0; i < n; i++) {
      const a = this.from[i], b = this.to[i], h = this.home[i];
      const wob = 0.008 * Math.sin(t * 0.9 + i * 1.7);
      h.x = a.x + (b.x - a.x) * e + wob;
      h.y = a.y + (b.y - a.y) * e + 0.008 * Math.cos(t * 0.7 + i * 2.3);
      h.z = a.z + (b.z - a.z) * e;
    }

    // Камера: вращение вокруг вертикали, затем наклон и крен; перспектива — деление на глубину.
    const M = mul(rotZ(this.roll), mul(rotX(this.tilt), rotY(this.spin)));
    const camDist = this.cfg.cameraDistance;
    const focal = camDist - 0.4;
    const scale = Math.min(this.w, this.h) * 0.46;
    const cx = this.w / 2, cy = this.h / 2;
    const v: Vec3 = { x: 0, y: 0, z: 0 };
    const st = this.stats;
    const bins = st.bins;
    st.depthHist.fill(0);
    st.cx.fill(0); st.cy.fill(0); st.sxx.fill(0); st.syy.fill(0); st.sxy.fill(0); st.count.fill(0);
    const rx = new Float32Array(n), ry = new Float32Array(n);

    // Курсор: отталкивание (1 − d/R)²·F/d, пружина возврата с затуханием; волна от клика.
    const cur = this.cfg.cursor;
    const R = cur.radius;
    const omega = cur.spring;
    const zeta = cur.damping;
    const wcfg = this.cfg.wave;
    this.waves = this.waves.filter((w) => now - w.t0 < wcfg.lifeMs);
    this.stats.waves = this.waves.length;
    let maxOff = 0;

    for (let i = 0; i < n; i++) {
      const h = this.home[i];
      apply(M, h.x, h.y, h.z, v);
      const p = focal / (camDist + v.z);
      const bx = cx + v.x * p * scale;
      const by = cy - v.y * p * scale;
      let ax = 0, ay = 0;
      if (this.pointer) {
        const dx = bx + this.ox[i] - this.pointer.x, dy = by + this.oy[i] - this.pointer.y;
        const d = Math.hypot(dx, dy);
        if (d < R && d > 0.5) {
          const f = (1 - d / R) * (1 - d / R) * cur.force / d * cur.gain;
          ax += (dx / d) * f;
          ay += (dy / d) * f;
        }
      }
      for (const w of this.waves) {
        const age = Math.max(0, now - w.t0) / 1000;
        const r = wcfg.speed * age;
        const dx = bx + this.ox[i] - w.x, dy = by + this.oy[i] - w.y;
        const d = Math.hypot(dx, dy) || 1;
        const band = Math.abs(d - r);
        if (band < wcfg.band) {
          const f = wcfg.impulse * (1 - band / wcfg.band) * (1 - (age * 1000) / wcfg.lifeMs);
          ax += (dx / d) * f;
          ay += (dy / d) * f;
        }
      }
      ax += -omega * omega * this.ox[i] - 2 * zeta * omega * this.vx[i];
      ay += -omega * omega * this.oy[i] - 2 * zeta * omega * this.vy[i];
      this.vx[i] += ax * dt;
      this.vy[i] += ay * dt;
      this.ox[i] += this.vx[i] * dt;
      this.oy[i] += this.vy[i] * dt;
      maxOff = Math.max(maxOff, Math.hypot(this.ox[i], this.oy[i]));
      this.sx[i] = bx + this.ox[i];
      this.sy[i] = by + this.oy[i];
      this.sz[i] = v.z;
      const nr = Math.min(1, Math.max(0, (0.95 - v.z) / 1.9));
      this.near[i] = nr;
      rx[i] = v.x;
      ry[i] = v.y;
      const node = Math.floor((i * N) / n);
      const bin = Math.min(bins - 1, Math.floor((1 - nr) * bins));
      st.depthHist[node * bins + bin] += 1;
      st.count[node] += 1;
      st.cx[node] += v.x;
      st.cy[node] += v.y;
    }
    for (let k2 = 0; k2 < N; k2++) {
      const c = st.count[k2] || 1;
      st.cx[k2] /= c;
      st.cy[k2] /= c;
    }
    for (let i = 0; i < n; i++) {
      const node = Math.floor((i * N) / n);
      const dx = rx[i] - st.cx[node], dy = ry[i] - st.cy[node];
      st.sxx[node] += dx * dx;
      st.syy[node] += dy * dy;
      st.sxy[node] += dx * dy;
    }
    for (let k2 = 0; k2 < N; k2++) {
      const c = st.count[k2] || 1;
      st.sxx[k2] /= c;
      st.syy[k2] /= c;
      st.sxy[k2] /= c;
    }
    st.maxOffset = maxOff;
    st.frame++;
    this.draw(t, now);
  }

  private draw(t: number, now: number): void {
    const ctx = this.ctx;
    const n = this.n;
    const N = this.nodes.length;
    const light = this.theme === 'light';
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = rgba(this.bg, 1);
    ctx.fillRect(0, 0, this.w, this.h);

    // Фоновое свечение сцены в цвете акцента (или выбранного узла): глубина через прозрачность.
    const tint = this.tintCur;
    const g = ctx.createRadialGradient(this.w / 2, this.h / 2, 0, this.w / 2, this.h / 2, Math.max(this.w, this.h) * 0.6);
    g.addColorStop(0, rgba(tint, light ? 0.025 : 0.11));
    g.addColorStop(1, rgba(tint, 0));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, this.w, this.h);

    const anySel = this.selected.size > 0;
    const linkCol = light ? inkForLight(this.accent) : this.accent;
    const alphaK = light ? 2.2 : 1.0;
    const links = this.links;
    let drawn = 0;
    let focus = 0;
    let maxPx = 0;
    const perNode = this.stats.linkDrawnPerNode;
    perNode.fill(0);
    if (links) {
      const maxLen = links.cutoff * 1.25;
      ctx.lineCap = 'round';
      // Проход 1: обычные связи — тонкие, градиент прозрачности к середине, своё мерцание.
      for (let j = 0; j < links.count; j++) {
        if (!keepByStride(j, this.density)) continue;
        const a = links.a[j], b = links.b[j];
        const ha = this.home[a], hb = this.home[b];
        const len = Math.hypot(ha.x - hb.x, ha.y - hb.y, ha.z - hb.z);
        if (len > maxLen) continue; // «только близкие» — и во время морфинга тоже
        const sel = anySel && (this.selected.has(Math.floor((a * N) / n)) || this.selected.has(Math.floor((b * N) / n)));
        if (sel) continue;
        const depth = (this.near[a] + this.near[b]) / 2;
        const flick = 0.62 + 0.38 * Math.sin(t * links.rate[j] + links.phase[j]);
        let alpha = (light ? 0.2 + 0.55 * depth * depth : 0.1 + 0.5 * depth * depth) * flick * alphaK;
        let col = linkCol;
        let width = this.cfg.links.width;
        const kind = links.kind[j];
        if (kind === 1) {
          // Искра на стыке ломанного пучка: связь рвётся и вспыхивает.
          const flash = Math.pow(Math.max(0, Math.sin(t * 5.5 + links.phase[j])), 12);
          alpha = (0.04 + 0.9 * flash) * alphaK;
          col = light ? linkCol : mix(this.accent, { r: 255, g: 255, b: 255 }, 0.6 * flash);
          width = 0.6 + 0.8 * flash;
          if (flash > 0.35) {
            const mx = (this.sx[a] + this.sx[b]) / 2, my = (this.sy[a] + this.sy[b]) / 2;
            ctx.fillStyle = rgba(col, Math.min(1, flash));
            ctx.beginPath();
            ctx.arc(mx, my, 1.1 + 1.2 * flash, 0, Math.PI * 2);
            ctx.fill();
          }
        } else if (kind === 2) {
          alpha *= 0.7;
          width *= 0.8;
        }
        if (anySel) alpha *= this.cfg.links.dimOthers;
        if (alpha < 0.008) continue;
        const x1 = this.sx[a], y1 = this.sy[a], x2 = this.sx[b], y2 = this.sy[b];
        const gr = ctx.createLinearGradient(x1, y1, x2, y2);
        gr.addColorStop(0, rgba(col, alpha));
        gr.addColorStop(0.5, rgba(col, alpha * 0.12));
        gr.addColorStop(1, rgba(col, alpha));
        ctx.strokeStyle = gr;
        ctx.lineWidth = width;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
        drawn++;
        perNode[Math.floor((a * N) / n)]++;
        maxPx = Math.max(maxPx, Math.hypot(x2 - x1, y2 - y1));
      }
      // Проход 2: связи выбранных узлов — мягко: альфа 0.15–0.42 с пульсом, текущий пунктир, слабое свечение.
      if (anySel) {
        const [lo, hi] = this.cfg.links.focusAlpha;
        ctx.setLineDash(this.cfg.links.dash);
        ctx.lineDashOffset = -t * 22;
        ctx.lineWidth = this.cfg.links.focusWidth;
        for (let j = 0; j < links.count; j++) {
          if (!keepByStride(j, this.density)) continue;
          const a = links.a[j], b = links.b[j];
          const na = Math.floor((a * N) / n), nb = Math.floor((b * N) / n);
          const owner = this.selected.has(na) ? na : this.selected.has(nb) ? nb : -1;
          if (owner < 0) continue;
          const ha = this.home[a], hb = this.home[b];
          if (Math.hypot(ha.x - hb.x, ha.y - hb.y, ha.z - hb.z) > maxLen) continue;
          const pulse = 0.5 + 0.5 * Math.sin(this.spin * 3 + links.phase[j] * 0.3);
          const alpha = lo + (hi - lo) * pulse;
          const hue = hexToRgb(this.nodes[owner].hue);
          const col = light ? inkForLight(hue) : hue;
          ctx.strokeStyle = rgba(col, Math.min(1, alpha * (light ? 1.6 : 1)));
          ctx.shadowColor = light ? 'rgba(0,0,0,0.25)' : rgba(hue, 0.6);
          ctx.shadowBlur = 3;
          ctx.beginPath();
          ctx.moveTo(this.sx[a], this.sy[a]);
          ctx.lineTo(this.sx[b], this.sy[b]);
          ctx.stroke();
          drawn++;
          focus++;
          perNode[Math.floor((a * N) / n)]++;
          maxPx = Math.max(maxPx, Math.hypot(this.sx[b] - this.sx[a], this.sy[b] - this.sy[a]));
        }
        ctx.setLineDash([]);
        ctx.shadowBlur = 0;
      }
    }
    this.stats.linkDrawn = drawn;
    this.stats.focusLinks = focus;
    this.stats.maxLinkPx = maxPx;

    // Частицы: от дальних к ближним; глубина — яркость и размер монотонно; свечение только у выбранных.
    const order = this.order;
    order.sort((p, q) => this.sz[q] - this.sz[p]);
    // Светлая тема: чернила тёмные (акцент, уведённый к графиту), а не светлое гало на белом.
    const base = light ? inkForLight(mix(this.accent, { r: 16, g: 22, b: 34 }, 0.55)) : mix(this.accent, { r: 255, g: 255, b: 255 }, 0.45);
    const vmax = Math.max(...this.nodes.map((nd) => nd.voltage));
    const sizeK = Math.max(0.8, Math.min(this.w, this.h) / 520);
    for (const i of order) {
      const node = Math.floor((i * N) / n);
      const nr = this.near[i];
      const phase = t * this.pulseHz + node * 0.06;
      const pulse = Math.exp(-(phase - Math.floor(phase)) * 7) * this.pulseGain;
      const isSel = this.selected.has(node);
      let r = (0.75 + 1.35 * nr) * sizeK * (1 + pulse * 0.5);
      let alpha = (0.28 + 0.72 * nr) * this.weight[i] * (1 + pulse * 0.6);
      let col = base;
      if (isSel) {
        const nd = this.nodes[node];
        const hue = hexToRgb(nd.hue);
        const lit = 0.55 + 0.45 * (nd.voltage / vmax);
        col = light ? inkForLight(hue) : mix({ r: 0, g: 0, b: 0 }, hue, lit);
        r *= 1.7;
        alpha = Math.min(1, 0.55 + 0.45 * nr + pulse * 0.4);
        // Мягкое свечение — радиальный градиент без контура (никаких колец вокруг точки).
        const halo = ctx.createRadialGradient(this.sx[i], this.sy[i], 0, this.sx[i], this.sy[i], r * 4.2);
        halo.addColorStop(0, light ? 'rgba(10,20,40,0.22)' : rgba(hue, 0.42 * lit));
        halo.addColorStop(1, light ? 'rgba(10,20,40,0)' : rgba(hue, 0));
        ctx.fillStyle = halo;
        ctx.beginPath();
        ctx.arc(this.sx[i], this.sy[i], r * 4.2, 0, Math.PI * 2);
        ctx.fill();
      } else if (anySel) {
        alpha *= this.cfg.links.dimOthers;
      }
      if (light) alpha = Math.min(1, alpha * 1.9);
      ctx.fillStyle = rgba(col, Math.min(1, alpha));
      ctx.beginPath();
      ctx.arc(this.sx[i], this.sy[i], r, 0, Math.PI * 2);
      ctx.fill();
    }

    // Волна клика: расходящееся кольцо, гаснет за lifeMs.
    for (const w of this.waves) {
      // Метка кадра rAF может быть чуть раньше метки события клика — возраст волны не бывает отрицательным.
      const ms = Math.max(0, now - w.t0);
      const age = ms / this.cfg.wave.lifeMs;
      const rr = (this.cfg.wave.speed * ms) / 1000;
      const a = Math.pow(1 - age, 2);
      const col = light ? inkForLight(tint) : tint;
      ctx.strokeStyle = rgba(col, 0.55 * a);
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(w.x, w.y, rr, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = rgba(col, 0.16 * a);
      ctx.lineWidth = 7;
      ctx.beginPath();
      ctx.arc(w.x, w.y, Math.max(0, rr - 6), 0, Math.PI * 2);
      ctx.stroke();
    }

    // Кольцо-подсказка под курсором: мягкое, граница радиуса влияния едва видна.
    if (this.pointer) {
      const col = light ? inkForLight(tint) : tint;
      ctx.strokeStyle = rgba(col, 0.38);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(this.pointer.x, this.pointer.y, 16, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = rgba(col, 0.09);
      ctx.setLineDash([3, 6]);
      ctx.beginPath();
      ctx.arc(this.pointer.x, this.pointer.y, this.cfg.cursor.radius, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }
}
