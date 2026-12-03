// Движок сцены: 60…400 частиц, собственные повороты X/Y/Z + перспектива, морфинг топологий,
// реакции на курсор и клик, статистика для приборов. Canvas 2D, без 3D-движков.

import { buildShape } from './topology';
import { buildLinks, type LinkGraph } from './links';
import {
  matMul, matRotX, matRotY, matApply, clamp, lerp, easeInOut,
  nodeRgb, accentRgb, rgba,
} from './math3d';
import type { NodeDatum, TopologyDatum, ThemeName, EngineStats, ParticleParam } from './types';

export interface SceneConfig {
  particleCount: ParticleParam;
  morphMs: number;
  camera: { distance: number; fov: number; spinBaseRadPerSec: number };
  physics: {
    cursorRadiusPx: number; cursorForce: number; springK: number; damping: number;
    waveLifeMs: number; waveSpeedPxPerSec: number; waveWidthPx: number; waveForcePx: number;
  };
  linkStyle: {
    maxPerNode: number; widthPx: number; flickerSpeed: number; dimOthersAlpha: number; focusFadeBand: number;
    focusLink: { alphaMin: number; alphaMax: number; dashFlow: [number, number]; lineWidthPx: number; glowBlur: number };
  };
  particleStyle: {
    baseRadiusPx: number; selectedRadiusPx: number; depthNearBoost: number; glowBlurSelected: number; fadeMs: number;
  };
  themes: Record<ThemeName, { inkMultiplier: number; lineAlphaBoost: number; gridAlpha: number; glowAsShadow: boolean; sceneBg: string }>;
}

export interface EngineParams {
  speed: number;
  density: number;
  pulseHz: number;
  particleCount: number;
  topologyId: string;
  selected: number[];
  accentHex: string;
  theme: ThemeName;
}

interface Wave { x: number; y: number; t0: number }
interface Retiree { x: number; y: number; z: number; alpha: number; hue: number; selected: boolean }

/** Полос эквалайзера на узел — закон «узлов × 6»; согласован с прибором и приёмкой. */
const EQ_BINS_PER_NODE = 6;

export class SceneEngine {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly cfg: SceneConfig;
  private readonly nodes: NodeDatum[];
  private readonly topologies: TopologyDatum[];
  private readonly capacity: number;

  // буферы под максимальное число частиц — пересоздания canvas и аллокаций на каждое значение нет
  private basePos: Float32Array;
  private prevPos: Float32Array;
  private lastWorld: Float32Array;
  private readonly dispX: Float32Array;
  private readonly dispY: Float32Array;
  private readonly velX: Float32Array;
  private readonly velY: Float32Array;
  private readonly fade: Float32Array;

  // links назначается в applyShape(), который вызывается из конструктора
  private links!: LinkGraph;
  private clusterOf = new Int32Array(0);

  private n: number;
  private morphStart = 0;
  private morphMs = 850;
  private rotationY = 0;
  private tiltX = -0.18;
  private targetTiltX = -0.18;
  private zoom = 1;
  /** Параметры последней проекции: дотухающие частицы рисуются в той же системе координат. */
  private cam = { cx: 0, cy: 0, scale: 1 };

  private params: EngineParams;
  private selectedSet = new Set<number>();

  private cursor = { x: 0, y: 0, active: false };
  private waves: Wave[] = [];
  private retirees: Retiree[] = [];
  private audioOn = false;

  private raf = 0;
  private lastFrameTs = 0;
  private fps = 60;
  private running = false;

  // наблюдаемое для приборов и приёмки
  private eqBins: number[][] = [];
  private eqPeak: number[][] = [];
  private locus = { nodes: 0, energySum: 0 };
  private scopePeaks = { ch1: 0, ch2: 0 };
  private loadPercent = 0;
  private spectrumMean = 0;

  constructor(
    canvas: HTMLCanvasElement,
    cfg: SceneConfig,
    nodes: NodeDatum[],
    topologies: TopologyDatum[],
    initial: EngineParams,
  ) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D недоступен');
    this.ctx = ctx;
    this.cfg = cfg;
    this.nodes = nodes;
    this.topologies = topologies;
    this.capacity = cfg.particleCount.max;

    const cap3 = this.capacity * 3;
    this.basePos = new Float32Array(cap3);
    this.prevPos = new Float32Array(cap3);
    this.lastWorld = new Float32Array(cap3);
    this.dispX = new Float32Array(this.capacity);
    this.dispY = new Float32Array(this.capacity);
    this.velX = new Float32Array(this.capacity);
    this.velY = new Float32Array(this.capacity);
    this.fade = new Float32Array(this.capacity);

    this.n = clamp(initial.particleCount, cfg.particleCount.min, cfg.particleCount.max);
    this.params = { ...initial };
    this.selectedSet = new Set(initial.selected);

    const topo = this.topologyById(initial.topologyId);
    this.tiltX = topo.tiltX;
    this.targetTiltX = topo.tiltX;
    this.zoom = topo.zoom;
    this.applyShape(topo, this.n, 0); // стартовая форма без морфинга
    this.morphStart = -1;

    const bins = new Array<number>(EQ_BINS_PER_NODE).fill(0);
    this.eqBins = this.nodes.map(() => [...bins]);
    this.eqPeak = this.nodes.map(() => [...bins]);
  }

  // ---------- публичный API ----------

  start(): void {
    if (this.running) return;
    this.running = true;
    this.lastFrameTs = performance.now();
    const loop = (ts: number): void => {
      if (!this.running) return;
      this.frame(ts);
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  stop(): void {
    this.running = false;
    cancelAnimationFrame(this.raf);
  }

  setParams(next: EngineParams): void {
    const prevTopo = this.params.topologyId;
    const prevCount = this.n;
    this.params = { ...next };
    this.selectedSet = new Set(next.selected);

    if (next.particleCount !== prevCount) {
      const target = clamp(next.particleCount, this.cfg.particleCount.min, this.cfg.particleCount.max);
      this.setParticleCount(target);
    } else if (next.topologyId !== prevTopo) {
      this.applyShape(this.topologyById(next.topologyId), this.n, this.cfg.morphMs);
    }
  }

  pointerMove(x: number, y: number): void {
    this.cursor.x = x;
    this.cursor.y = y;
    this.cursor.active = true;
  }

  /** Экранные координаты клиента → пиксели canvas (dpr), чтобы реакции совпадали с картинкой. */
  toLocal(clientX: number, clientY: number): [number, number] {
    const rect = this.canvas.getBoundingClientRect();
    const scaleX = this.canvas.width / Math.max(1, rect.width);
    const scaleY = this.canvas.height / Math.max(1, rect.height);
    return [(clientX - rect.left) * scaleX, (clientY - rect.top) * scaleY];
  }

  pointerLeave(): void {
    this.cursor.active = false;
  }

  /** Клик по сцене — ударная волна. */
  pointerDown(x: number, y: number): void {
    this.waves.push({ x, y, t0: performance.now() });
    if (this.waves.length > 6) this.waves.shift();
  }

  /** Флаг состояния звука — только для наблюдаемой статистики. */
  setAudio(on: boolean): void {
    this.audioOn = on;
  }

  getStats(): EngineStats {
    const linkLens = this.visibleLinkLengthsPx();
    return {
      particleCount: this.n,
      particleParam: this.cfg.particleCount,
      nodeCount: this.nodes.length,
      topology: this.params.topologyId,
      morphProgress: this.morphStart < 0 ? 1 : clamp((performance.now() - this.morphStart) / this.morphMs, 0, 1),
      rotationYRad: this.rotationY,
      tiltXRad: this.tiltX,
      speed: this.params.speed,
      density: this.params.density,
      pulseHz: this.params.pulseHz,
      linkCountTotal: this.links.count,
      linkCountVisible: this.visibleLinkCount(),
      maxLinkLengthPx: linkLens.max,
      medianLinkLengthPx: linkLens.median,
      selectedNodes: [...this.selectedSet].sort((a, b) => a - b),
      litParticles: this.litParticleCount(),
      cursorActive: this.cursor.active,
      repelledParticles: this.repelledCount(),
      activeWaves: this.waves.length,
      audioOn: this.audioOn, // состояние переключает App: звук живёт вне движка
      fps: Math.round(this.fps),
      eqBandCount: this.eqBins.length * (this.eqBins[0]?.length ?? 0),
      eqBarsPerNode: EQ_BINS_PER_NODE,
      eqMeanHeight: this.eqMean(),
      eqNodeHeights: this.eqBins.map((bins) => bins.reduce((a, b) => a + b, 0) / Math.max(1, bins.length)),
      eqSelectedNodes: [...this.selectedSet].sort((a, b) => a - b),
      locusNodeCount: this.locus.nodes,
      locusEnergySum: this.locus.energySum,
      loadGaugePercent: this.loadPercent,
      spectrumMean: this.spectrumMean,
      scopeCh1Peak: this.scopePeaks.ch1,
      scopeCh2Peak: this.scopePeaks.ch2,
      logLines: 0, // заполняет App
    };
  }

  /** Приборы читают живые ряды движка (не каналы осциллографа). */
  getEqBins(): number[][] {
    return this.eqBins;
  }

  /** Пик-холд эквалайзера — максимумы с медленным спадом. */
  getEqPeak(): number[][] {
    return this.eqPeak;
  }

  getLocusData(): Array<{ cx: number; cy: number; sx: number; sy: number; cov: number; energy: number; hue: number; selected: boolean }> {
    return this.locusSamples;
  }

  /** Осциллограф и виджеты берут значения из времени и параметров, не из геометрии. */
  sampleChannels(tSec: number): [number, number] {
    const ch1 = channelSpike(tSec, this.params.pulseHz, 1);
    const ch2 = channelSlowWave(tSec, this.params.pulseHz, this.loadPercent / 100);
    return [ch1, ch2];
  }

  // ---------- внутреннее ----------

  private locusSamples: Array<{ cx: number; cy: number; sx: number; sy: number; cov: number; energy: number; hue: number; selected: boolean }> = [];

  private topologyById(id: string): TopologyDatum {
    return this.topologies.find((t) => t.id === id) ?? this.topologies[0];
  }

  /** Пересборка формы под число частиц; новые частицы влетают, уходящие гаснут. */
  private setParticleCount(target: number): void {
    const topo = this.topologyById(this.params.topologyId);
    const oldN = this.n;

    if (target < oldN) {
      // уходящие — в список дотухания, чтобы форма не «исчезала мгновенно»
      for (let i = target; i < oldN; i += 1) {
        if (this.fade[i] <= 0.02) continue;
        this.retirees.push({
          x: this.lastWorld[i * 3], y: this.lastWorld[i * 3 + 1], z: this.lastWorld[i * 3 + 2],
          alpha: this.fade[i], hue: this.nodes[this.clusterOf[i]]?.hue ?? 200, selected: this.selectedSet.has(this.clusterOf[i]),
        });
      }
      if (this.retirees.length > 400) this.retirees.splice(0, this.retirees.length - 400);
    }

    // текущие мировые координаты — источник морфинга для оставшихся частиц
    const src = new Float32Array(this.capacity * 3);
    src.set(this.lastWorld);

    this.n = target;
    // смена числа частиц — короткий морфинг: форма успевает перестроиться, силуэт не рассыпается
    this.applyShape(topo, target, Math.min(400, this.cfg.particleStyle.fadeMs * 1.5), src);

    // новые частицы стартуют прозрачными и проявляются
    for (let i = oldN; i < target; i += 1) this.fade[i] = 0;
  }

  private applyShape(topo: TopologyDatum, n: number, morphMs: number, source?: Float32Array): void {
    const shape = buildShape(topo, n);
    // источник морфинга: прошлые мировые позиции (или текущие при первом старте)
    if (source) this.prevPos.set(source.subarray(0, this.capacity * 3));
    else this.prevPos.set(this.lastWorld);

    for (let i = 0; i < n * 3; i += 1) {
      this.basePos[i] = shape.positions[i];
      if (morphMs === 0) this.lastWorld[i] = shape.positions[i];
    }

    // кластеры узлов — непрерывные блоки индексов: k = floor(i * nodeCount / n)
    this.clusterOf = new Int32Array(n);
    for (let i = 0; i < n; i += 1) {
      this.clusterOf[i] = Math.min(this.nodes.length - 1, Math.floor((i * this.nodes.length) / n));
    }

    this.links = buildLinks(shape, topo, this.cfg.linkStyle.maxPerNode);
    this.targetTiltX = topo.tiltX;
    this.zoom = topo.zoom;
    if (morphMs > 0) {
      this.morphStart = performance.now();
      this.morphMs = morphMs;
    } else {
      this.morphStart = -1;
      this.prevPos.set(this.basePos);
    }
  }

  private frame(ts: number): void {
    const dt = Math.min(0.05, (ts - this.lastFrameTs) / 1000 || 0.016);
    this.lastFrameTs = ts;
    this.fps = lerp(this.fps, 1 / Math.max(dt, 1e-4), 0.08);

    // вращение и догон камеры к целевому наклону топологии
    this.rotationY += dt * this.cfg.camera.spinBaseRadPerSec * this.params.speed;
    this.tiltX = lerp(this.tiltX, this.targetTiltX, clamp(dt * 2.6, 0, 1));

    const morphT = this.morphStart < 0 ? 1 : easeInOut(clamp((ts - this.morphStart) / this.morphMs, 0, 1));
    if (morphT >= 1 && this.morphStart >= 0) {
      this.morphStart = -1;
      this.prevPos.set(this.basePos);
    }

    const size = this.resizeIfNeeded();
    const cx = size.w / 2;
    const cy = size.h / 2;
    const scale = Math.min(size.w, size.h) * 0.42 * this.zoom;
    const rot = matMul(matRotX(this.tiltX), matRotY(this.rotationY));
    this.cam = { cx, cy, scale };

    // мировые координаты + перспектива
    const proj = this.project(rot, cx, cy, scale, morphT);

    // реакции: курсор и волны работают в экранных пикселях поверх проекции
    this.applyReactions(ts, dt, proj.sx, proj.sy);

    this.render(proj, ts);
    this.measure(proj, ts);
  }

  private project(rot: ReturnType<typeof matMul>, cx: number, cy: number, scale: number, morphT: number): {
    sx: Float32Array; sy: Float32Array; depth: Float32Array; world: Float32Array; size: number;
  } {
    const n = this.n;
    const sx = new Float32Array(n);
    const sy = new Float32Array(n);
    const depth = new Float32Array(n);
    const world = new Float32Array(n * 3);
    const dist = this.cfg.camera.distance;
    const f = this.cfg.camera.fov;

    for (let i = 0; i < n; i += 1) {
      const b = i * 3;
      const x = lerp(this.prevPos[b], this.basePos[b], morphT);
      const y = lerp(this.prevPos[b + 1], this.basePos[b + 1], morphT);
      const z = lerp(this.prevPos[b + 2], this.basePos[b + 2], morphT);
      world[b] = x; world[b + 1] = y; world[b + 2] = z;

      const [vx, vy, vz] = matApply(rot, x, y, z);
      const persp = f / Math.max(0.35, dist - vz); // дальше — мельче и слабее (монотонно по глубине)
      sx[i] = cx + vx * scale * persp;
      sy[i] = cy - vy * scale * persp;
      depth[i] = clamp((vz + 1) / 2, 0, 1);

      this.lastWorld[b] = x; this.lastWorld[b + 1] = y; this.lastWorld[b + 2] = z;
    }
    return { sx, sy, depth, world, size: n };
  }

  private applyReactions(ts: number, dt: number, sx: Float32Array, sy: Float32Array): void {
    const ph = this.cfg.physics;
    // все радиусы и скорости физики заданы в CSS-пикселях — переводим в пиксели canvas
    const dpr = this.dprScale();
    const R = ph.cursorRadiusPx * dpr;

    for (let i = 0; i < this.n; i += 1) {
      let ax = 0;
      let ay = 0;

      if (this.cursor.active) {
        const dx = sx[i] + this.dispX[i] - this.cursor.x;
        const dy = sy[i] + this.dispY[i] - this.cursor.y;
        const dPx = Math.hypot(dx, dy);
        if (dPx < R && dPx > 0.5) {
          // сила растёт к курсору и падает до нуля на границе радиуса: F·(1-d̂)²/d̂
          const dh = dPx / R;
          const a = ph.cursorForce * dpr * Math.pow(1 - dh, 2) / Math.max(dh, 0.08);
          ax += (dx / dPx) * a;
          ay += (dy / dPx) * a;
        }
      }

      // пружина возврата: затухающая, расхождения не даёт
      const omega2 = this.cfg.physics.springK * 30;
      ax -= omega2 * this.dispX[i];
      ay -= omega2 * this.dispY[i];

      this.velX[i] = (this.velX[i] + ax * dt) * Math.pow(ph.damping, dt * 60);
      this.velY[i] = (this.velY[i] + ay * dt) * Math.pow(ph.damping, dt * 60);
      this.dispX[i] += this.velX[i] * dt;
      this.dispY[i] += this.velY[i] * dt;

      if (this.fade[i] < 1) this.fade[i] = clamp(this.fade[i] + dt / ((this.cfg.particleStyle.fadeMs ?? 260) / 1000), 0, 1);
    }

    // ударные волны: кольцо расходится, достигнутые частицы отталкиваются от центра волны
    const now = ts;
    this.waves = this.waves.filter((w) => now - w.t0 < ph.waveLifeMs);
    for (const w of this.waves) {
      const age = (now - w.t0) / ph.waveLifeMs;
      const radius = ph.waveSpeedPxPerSec * dpr * ((now - w.t0) / 1000);
      for (let i = 0; i < this.n; i += 1) {
        const dx = sx[i] + this.dispX[i] - w.x;
        const dy = sy[i] + this.dispY[i] - w.y;
        const dPx = Math.hypot(dx, dy);
        const band = Math.abs(dPx - radius);
        if (band < ph.waveWidthPx * dpr && dPx > 0.5) {
          const k = (1 - band / (ph.waveWidthPx * dpr)) * (1 - age);
          this.velX[i] += (dx / dPx) * ph.waveForcePx * dpr * k;
          this.velY[i] += (dy / dPx) * ph.waveForcePx * dpr * k;
        }
      }
    }

    for (const r of this.retirees) r.alpha *= Math.pow(0.02, dt);
    this.retirees = this.retirees.filter((r) => r.alpha > 0.02);
  }

  private render(proj: { sx: Float32Array; sy: Float32Array; depth: Float32Array }, ts: number): void {
    const ctx = this.ctx;
    const theme = this.cfg.themes[this.params.theme];
    const w = this.canvas.width;
    const h = this.canvas.height;

    ctx.clearRect(0, 0, w, h);
    // фон сцены: глубина через прозрачности, без плотной заливки
    ctx.fillStyle = theme.sceneBg;
    ctx.fillRect(0, 0, w, h);

    const accent = accentRgb(this.params.accentHex, this.params.theme, theme.inkMultiplier);
    const selectionActive = this.selectedSet.size > 0;

    // --- связи: только близкие, градиент по прозрачности, мерцание своей фазой ---
    const links = this.links;
    const ls = this.cfg.linkStyle;
    ctx.lineCap = 'round';
    for (let k = 0; k < links.count; k += 1) {
      if (links.rank[k] > this.params.density + ls.focusFadeBand) continue;
      const a = links.pairs[k * 2];
      const b = links.pairs[k * 2 + 1];
      if (a >= this.n || b >= this.n) continue;

      const ax = proj.sx[a] + this.dispX[a];
      const ay = proj.sy[a] + this.dispY[a];
      const bx = proj.sx[b] + this.dispX[b];
      const by = proj.sy[b] + this.dispY[b];

      const ca = this.clusterOf[a];
      const cb = this.clusterOf[b];
      const focused = selectionActive && (this.selectedSet.has(ca) || this.selectedSet.has(cb));
      const hueNode = this.nodes[focused ? (this.selectedSet.has(ca) ? ca : cb) : ca].hue;
      const rgb = nodeRgb(hueNode, this.params.theme, theme.inkMultiplier);

      const flicker = 0.72 + 0.28 * Math.sin(ts / 1000 * ls.flickerSpeed * 2 * Math.PI + links.phase[k]);
      let alpha = (0.16 + 0.34 * ((proj.depth[a] + proj.depth[b]) / 2)) * flicker;
      alpha *= theme.lineAlphaBoost;

      if (selectionActive && !focused) alpha *= ls.dimOthersAlpha; // остальные приглушены
      if (!focused) {
        ctx.setLineDash([]);
        ctx.shadowBlur = 0;
      } else {
        // связь выделенного узла: мягкая, пульсирующая, со слабым свечением — сцену не закрывает
        const pulse = ls.focusLink.alphaMin + (ls.focusLink.alphaMax - ls.focusLink.alphaMin) * (0.5 + 0.5 * Math.sin(ts / 420));
        alpha = Math.min(alpha, pulse);
        ctx.setLineDash(ls.focusLink.dashFlow);
        ctx.lineDashOffset = -(ts / 60) % 13;
        if (!theme.glowAsShadow) {
          ctx.shadowBlur = ls.focusLink.glowBlur;
          ctx.shadowColor = rgba(rgb, 0.5);
        }
      }

      // градиентная прозрачность: ярче у частиц-концов, почти прозрачна в середине пролёта
      const grad = ctx.createLinearGradient(ax, ay, bx, by);
      grad.addColorStop(0, rgba(rgb, alpha));
      grad.addColorStop(0.5, rgba(rgb, alpha * 0.18));
      grad.addColorStop(1, rgba(rgb, alpha));
      ctx.strokeStyle = grad;
      ctx.lineWidth = focused ? ls.focusLink.lineWidthPx : Math.max(0.35, ls.widthPx);
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx, by);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.shadowBlur = 0;

    // --- дотухающие частицы после уменьшения числа ---
    for (const r of this.retirees) {
      const rgb = nodeRgb(r.hue, this.params.theme, theme.inkMultiplier);
      ctx.fillStyle = rgba(rgb, clamp(r.alpha, 0, 1) * 0.6);
      const [rx, ry] = this.projectRetiree(r);
      ctx.beginPath();
      ctx.arc(rx, ry, this.cfg.particleStyle.baseRadiusPx, 0, Math.PI * 2);
      ctx.fill();
    }

    // --- частицы: дальние первыми; свечение ТОЛЬКО у выбранных узлов; обводок нет ---
    const order = Array.from({ length: this.n }, (_, i) => i).sort((i, j) => proj.depth[i] - proj.depth[j]);
    const ps = this.cfg.particleStyle;

    for (const i of order) {
      const cluster = this.clusterOf[i];
      const node = this.nodes[cluster];
      const selected = this.selectedSet.has(cluster);
      const rgb = nodeRgb(node.hue, this.params.theme, theme.inkMultiplier);
      const nearBoost = lerp(1, ps.depthNearBoost, proj.depth[i]);

      let alpha = (0.35 + 0.65 * proj.depth[i]) * this.fade[i];
      if (this.params.theme === 'light') alpha = clamp(alpha * theme.lineAlphaBoost, 0, 1);
      if (selectionActive && !selected) alpha *= 0.42; // прочие притухают

      const x = proj.sx[i] + this.dispX[i];
      const y = proj.sy[i] + this.dispY[i];
      const radius = (selected ? ps.selectedRadiusPx : ps.baseRadiusPx) * nearBoost;

      if (selected && !theme.glowAsShadow) {
        ctx.shadowBlur = ps.glowBlurSelected;
        ctx.shadowColor = rgba(rgb, 0.85);
      } else if (selected && theme.glowAsShadow) {
        // в светлой теме свечение — тёмная тень: светлое гало на белом не читается
        ctx.shadowBlur = ps.glowBlurSelected * 0.6;
        ctx.shadowColor = rgba([20, 24, 32], 0.5);
      } else {
        ctx.shadowBlur = 0;
      }

      ctx.fillStyle = rgba(selected ? rgb : mixWithAccent(rgb, accent, 0.18), alpha);
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2); // залитая точка: никакого контура-обводки
      ctx.fill();
    }
    ctx.shadowBlur = 0;

    // --- кольцо-подсказка под курсором (мягкое) и ударные волны ---
    if (this.cursor.active) {
      const R = this.cfg.physics.cursorRadiusPx * this.dprScale();
      const g = ctx.createRadialGradient(this.cursor.x, this.cursor.y, R * 0.55, this.cursor.x, this.cursor.y, R);
      g.addColorStop(0, rgba(accent, 0));
      g.addColorStop(1, rgba(accent, this.params.theme === 'light' ? 0.16 : 0.12));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(this.cursor.x, this.cursor.y, R, 0, Math.PI * 2);
      ctx.fill();
    }

    for (const wave of this.waves) {
      const age = (performance.now() - wave.t0) / this.cfg.physics.waveLifeMs;
      const radius = this.cfg.physics.waveSpeedPxPerSec * this.dprScale() * ((performance.now() - wave.t0) / 1000);
      ctx.strokeStyle = rgba(accent, clamp((1 - age) * 0.5, 0, 1));
      ctx.lineWidth = Math.max(0.4, 2.4 * (1 - age));
      ctx.beginPath();
      ctx.arc(wave.x, wave.y, radius, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  /** Дотухающая частица: та же проекция, что и у живых, но без дисплейсмента. */
  private projectRetiree(r: Retiree): [number, number] {
    const rot = matMul(matRotX(this.tiltX), matRotY(this.rotationY));
    const [vx, vy, vz] = matApply(rot, r.x, r.y, r.z);
    const persp = this.cfg.camera.fov / Math.max(0.35, this.cfg.camera.distance - vz);
    return [this.cam.cx + vx * this.cam.scale * persp, this.cam.cy - vy * this.cam.scale * persp];
  }

  // ---------- измерения для приборов и приёмки ----------

  private measure(proj: { sx: Float32Array; sy: Float32Array; depth: Float32Array }, ts: number): void {
    const nodeCount = this.nodes.length;
    const binsPerNode = EQ_BINS_PER_NODE;

    // ЭКВАЛАЙЗЕР-СПЕКТРОГРАФ: распределение частиц узла по глубине (бин 0 — ближние к камере).
    // Прибор живёт геометрией сцены и НЕ зависит от частоты импульсов.
    const counts: number[][] = this.nodes.map(() => new Array<number>(binsPerNode).fill(0));
    for (let i = 0; i < this.n; i += 1) {
      const c = this.clusterOf[i];
      // бин по глубине: ближние к камере — большие depth
      const bin = Math.min(binsPerNode - 1, Math.floor((1 - proj.depth[i]) * binsPerNode));
      counts[c][bin] += 1;
    }
    let globalMax = 1;
    for (const bins of counts) for (const v of bins) if (v > globalMax) globalMax = v;

    // выбранные узлы слегка «дышат» темпом сцены (её вращением), а не частотой импульсов
    const breathe = 1 + 0.08 * Math.sin(ts / 700);
    for (let c = 0; c < nodeCount; c += 1) {
      const sel = this.selectedSet.has(c);
      for (let b = 0; b < binsPerNode; b += 1) {
        const v = clamp((counts[c][b] / globalMax) * (sel ? breathe : 1), 0, 1.2);
        this.eqBins[c][b] = v;
        this.eqPeak[c][b] = Math.max(v, this.eqPeak[c][b] * 0.94); // пик-холд с медленным спадом
      }
    }

    // ЛОКУС: фактические моменты облака частиц последнего кадра — центроид, σ, ковариация → эллипс 1σ
    const samples: typeof this.locusSamples = [];
    let energySum = 0;
    for (let c = 0; c < nodeCount; c += 1) {
      let cnt = 0, mx = 0, my = 0;
      for (let i = 0; i < this.n; i += 1) {
        if (this.clusterOf[i] !== c) continue;
        cnt += 1;
        mx += proj.sx[i];
        my += proj.sy[i];
      }
      if (cnt === 0) continue;
      mx /= cnt; my /= cnt;
      let vxx = 0, vyy = 0, vxy = 0;
      for (let i = 0; i < this.n; i += 1) {
        if (this.clusterOf[i] !== c) continue;
        const dx = proj.sx[i] - mx;
        const dy = proj.sy[i] - my;
        vxx += dx * dx; vyy += dy * dy; vxy += dx * dy;
      }
      vxx /= cnt; vyy /= cnt; vxy /= cnt;

      const node = this.nodes[c];
      const energy = node.load * node.voltage * cnt; // нагрузка × напряжение × частицы кластера
      energySum += energy;
      samples.push({
        cx: mx, cy: my, sx: Math.sqrt(vxx), sy: Math.sqrt(vyy), cov: vxy,
        energy, hue: node.hue, selected: this.selectedSet.has(c),
      });
    }
    this.locusSamples = samples;
    this.locus = { nodes: samples.length, energySum };

    // НАГРУЗКА ЯДРА и СПЕКТР ЧАСТОТ — виджеты от узлов; спектр гоняет частота импульсов
    const speedNorm = clamp((this.params.speed - 0.2) / 2.8, 0, 1);
    const pulseNorm = clamp(this.params.pulseHz / 4.5, 0, 1);
    let loadSum = 0;
    for (const node of this.nodes) {
      loadSum += clamp(node.load * (0.55 + 0.45 * speedNorm) * (1 + 0.25 * pulseNorm), 0, 1.2);
    }
    this.loadPercent = clamp((loadSum / this.nodes.length) * 100, 0, 100);

    let specSum = 0;
    for (let c = 0; c < nodeCount; c += 1) {
      const wobble = 0.5 + 0.5 * Math.sin((ts / 1000) * this.params.pulseHz * 2 * Math.PI + c * 0.7);
      specSum += clamp(this.nodes[c].load * (0.35 + 0.65 * wobble), 0, 1);
    }
    this.spectrumMean = specSum / nodeCount;

    const [ch1, ch2] = this.sampleChannels(ts / 1000);
    this.scopePeaks.ch1 = Math.max(this.scopePeaks.ch1 * 0.985, Math.abs(ch1));
    this.scopePeaks.ch2 = Math.max(this.scopePeaks.ch2 * 0.995, Math.abs(ch2));
  }

  private eqMean(): number {
    let sum = 0;
    let cnt = 0;
    for (const bins of this.eqBins) for (const v of bins) { sum += v; cnt += 1; }
    return cnt ? sum / cnt : 0;
  }

  private visibleLinkCount(): number {
    const band = this.cfg.linkStyle.focusFadeBand;
    let c = 0;
    for (let k = 0; k < this.links.count; k += 1) if (this.links.rank[k] <= this.params.density + band) c += 1;
    return c;
  }

  private visibleLinkLengthsPx(): { max: number; median: number } {
    const lens: number[] = [];
    for (let k = 0; k < this.links.count; k += 1) {
      const a = this.links.pairs[k * 2];
      const b = this.links.pairs[k * 2 + 1];
      if (a >= this.n || b >= this.n) continue;
      const dx = this.lastWorld[a * 3] - this.lastWorld[b * 3];
      const dy = this.lastWorld[a * 3 + 1] - this.lastWorld[b * 3 + 1];
      const dz = this.lastWorld[a * 3 + 2] - this.lastWorld[b * 3 + 2];
      lens.push(Math.sqrt(dx * dx + dy * dy + dz * dz));
    }
    if (lens.length === 0) return { max: 0, median: 0 };
    lens.sort((x, y) => x - y);
    return { max: lens[lens.length - 1], median: lens[Math.floor(lens.length / 2)] };
  }

  private litParticleCount(): number {
    if (this.selectedSet.size === 0) return 0;
    let c = 0;
    for (let i = 0; i < this.n; i += 1) if (this.selectedSet.has(this.clusterOf[i])) c += 1;
    return c;
  }

  private repelledCount(): number {
    // порог — 2 CSS-пикселя в пересчёте на плотность экрана
    const eps = 2 * this.dprScale();
    let c = 0;
    for (let i = 0; i < this.n; i += 1) {
      if (Math.abs(this.dispX[i]) + Math.abs(this.dispY[i]) > eps) c += 1;
    }
    return c;
  }

  private dprScale(): number {
    const cw = this.canvas.clientWidth || 1;
    return this.canvas.width / cw;
  }

  private resizeIfNeeded(): { w: number; h: number } {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const cw = Math.max(1, Math.floor(this.canvas.clientWidth * dpr));
    const chh = Math.max(1, Math.floor(this.canvas.clientHeight * dpr));
    if (this.canvas.width !== cw || this.canvas.height !== chh) {
      this.canvas.width = cw;
      this.canvas.height = chh;
    }
    return { w: cw, h: chh };
  }

}

// ---------- смешение и сигналы каналов ----------

function mixWithAccent(rgb: [number, number, number], accent: [number, number, number], k: number): [number, number, number] {
  return [lerp(rgb[0], accent[0], k), lerp(rgb[1], accent[1], k), lerp(rgb[2], accent[2], k)];
}

/** CH1 — частые пики; темп задаёт частота импульсов. */
function channelSpike(tSec: number, pulseHz: number, seed: number): number {
  const period = 1 / Math.max(0.2, pulseHz);
  const phase = (tSec % period) / period;
  const spike = Math.exp(-Math.pow(phase * 9, 2)) * 0.85;
  const noise = 0.06 * Math.sin(tSec * 37.1 + seed);
  return spike + noise;
}

/** CH2 — медленная волна энергии ядра. */
function channelSlowWave(tSec: number, pulseHz: number, loadNorm: number): number {
  const slow = Math.sin(tSec * (0.6 + pulseHz * 0.18)) * 0.45;
  const drift = Math.sin(tSec * 0.23) * 0.18;
  return (slow + drift) * (0.6 + 0.6 * loadNorm);
}
