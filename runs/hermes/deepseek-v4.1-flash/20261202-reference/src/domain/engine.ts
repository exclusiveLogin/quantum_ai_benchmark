import { clamp01, easeInOut, hslColor, project, readable, rotate3, smoothTo } from './math';
import { buildTopology } from './topologies';
import type { CoreCfg, NodeRec, Topology, TopologyId } from './types';

interface Wave { sx: number; sy: number; t: number }

/**
 * Кластер узла для приборов — считается по факту, из математической модели текущего кадра:
 * центроид, σ (среднеквадратичный разброс), ковариация (→ эллипс 1σ), число частиц, суммарная
 * энергия узла (нагрузка × напряжение из данных) и признак «узел выбран пресетом/фокусом».
 */
export interface ClusterStat {
  count: number;
  cx: number; cy: number;
  rms: number;
  cov: { xx: number; xy: number; yy: number };
  energy: number;
  active: boolean;
}

interface EngineOpts { cfg: CoreCfg; nodes: NodeRec[]; accent: string }

export class SceneEngine {
  readonly cfg: CoreCfg;
  private nodes: NodeRec[];
  private count: number;
  private accent: string;
  private lightTheme = false;

  positions: Float32Array;
  private from: Float32Array;
  private target: Float32Array;
  private links: Array<[number, number]> = [];
  private lit: Uint8Array;
  private broken = false;

  private morph = 1;
  private morphMs: number;
  private rxSw = 0; private rySw = 0;
  private rxTilt = 0; private ryTilt = 0;
  private spin = 0;

  private speed = 1;
  private linkDensity = 0.55;
  private pulseHz = 1.2;
  private pulsePhase = 0;

  private pointer = { x: -9999, y: -9999, active: false };
  private offX: Float32Array; private offY: Float32Array; private offZ: Float32Array;
  private waves: Wave[] = [];
  private selCount = 0;
  private topology: TopologyId = 'sphere';
  private time = 0;

  // последний кадр: экранные координаты и глубина частиц (нужны приборам для геометрии)
  private active: Uint8Array;
  private sxArr: Float32Array;
  private syArr: Float32Array;
  private depthArr: Float32Array;
  private viewW = 1;
  private viewH = 1;

  constructor(opts: EngineOpts) {
    this.cfg = opts.cfg;
    this.nodes = opts.nodes;
    this.accent = opts.accent;
    this.count = opts.cfg.particleCount.default;
    this.morphMs = opts.cfg.morphMs;
    const t = buildTopology('sphere', this.count);
    this.positions = t.positions.slice();
    this.from = t.positions.slice();
    this.target = t.positions.slice();
    this.lit = t.lit;
    this.links = t.links;
    this.offX = new Float32Array(this.count);
    this.offY = new Float32Array(this.count);
    this.offZ = new Float32Array(this.count);
    this.active = new Uint8Array(Math.max(1, this.nodes.length));

    this.sxArr = new Float32Array(this.count);
    this.syArr = new Float32Array(this.count);
    this.depthArr = new Float32Array(this.count);
    this.rxTilt = t.tiltX; this.ryTilt = t.tiltY;
    this.rxSw = t.tiltX; this.rySw = t.tiltY;
  }

  get particleCount(): number { return this.count }
  get currentTopology(): TopologyId { return this.topology }
  get isBroken(): boolean { return this.broken }

  /**
   * Какая частица какому узлу принадлежит. Берём НЕПРЕРЫВНЫЕ блоки индексов, а не `i % N`:
   * при модуле кластеры перемешаны по всей фигуре, центроиды совпадают, и приборы теряют смысл.
   * Непрерывные блоки дают пространственно связные кластеры — их центроиды повторяют форму пресета.
   */
  private nodeOf(i: number): number {
    const n = this.nodes.length || 1;
    const k = Math.floor((i * n) / this.count);
    return k >= n ? n - 1 : k;
  }

  /**
   * Геометрия для приборов: центроиды кластеров узлов в нормализованных координатах сцены
   * (-1..1 по обеим осям), число частиц и средняя глубина кластера. Приборы берут отсюда
   * форму происходящего, а не абстрактные числа: меняется топология/пресет — меняется локус.
   */
  clusterStats(): ClusterStat[] {
    const n = Math.max(1, this.nodes.length);
    const cnt = new Uint32Array(n);
    const sumX = new Float64Array(n), sumY = new Float64Array(n);
    for (let i = 0; i < this.count; i++) {
      const k = this.nodeOf(i);
      cnt[k]++;
      sumX[k] += (this.sxArr[i] / this.viewW) * 2 - 1;
      sumY[k] += (this.syArr[i] / this.viewH) * 2 - 1;
    }
    const out: ClusterStat[] = [];
    for (let k = 0; k < n; k++) {
      const c = cnt[k] || 1;
      const node = this.nodes[k];
      out.push({
        count: cnt[k],
        cx: sumX[k] / c,
        cy: sumY[k] / c,
        rms: 0,
        cov: { xx: 0, xy: 0, yy: 0 },
        // суммарная энергия узла: его нагрузка × напряжение из данных × число частиц кластера
        energy: node.load * node.voltage * c,
        active: this.active[k] === 1,
      });
    }
    // вторые моменты (σ и ковариация) — математическая модель облака: из них строится эллипс 1σ
    const sxx = new Float64Array(n), sxy = new Float64Array(n), syy = new Float64Array(n);
    for (let i = 0; i < this.count; i++) {
      const k = this.nodeOf(i);
      const nx = (this.sxArr[i] / this.viewW) * 2 - 1;
      const ny = (this.syArr[i] / this.viewH) * 2 - 1;
      const dx = nx - out[k].cx, dy = ny - out[k].cy;
      sxx[k] += dx * dx; sxy[k] += dx * dy; syy[k] += dy * dy;
    }
    for (let k = 0; k < n; k++) {
      const c = Math.max(1, cnt[k]);
      const xx = sxx[k] / c, xy = sxy[k] / c, yy = syy[k] / c;
      out[k].cov = { xx, xy, yy };
      out[k].rms = Math.sqrt(Math.max(0, xx + yy));
    }
    return out;
  }

  setTheme(light: boolean): void { this.lightTheme = light }

  /**
   * Светлая тема тонет на белом: тонкие линии и мелкие ядра надо делать темнее и плотнее.
   * Отсюда — «чернила» темы: в светлой теме непрозрачность усиливается, а свечение становится
   * тёмным (мягкая тень вместо светлого гало).
   */
  private ink(alpha: number): number {
    return this.lightTheme ? Math.min(1, alpha * 2.1) : alpha;
  }
  setAccent(hex: string): void { this.accent = hex }
  setSpeed(v: number): void { this.speed = v }
  setLinkDensity(v: number): void { this.linkDensity = v }
  setPulseHz(v: number): void { this.pulsePhase = 0; this.pulseHz = v }

  /**
   * Выбор узлов — пользовательский мультивыбор в инспекторе (клик добавляет/снимает узел).
   * При старте не выбрано ничего; пресет узлы не выбирает. Выбранные узлы светятся своим цветом,
   * и ровно они отмечены в инспекторе.
   */
  setActiveNodes(list: number[]): void {
    this.active.fill(0);
    this.selCount = 0;
    for (const k of list) if (k >= 0 && k < this.active.length && this.active[k] === 0) {
      this.active[k] = 1;
      this.selCount += 1;
    }
  }

  /** Сколько узлов выбрано сейчас (0 — не выбрано ничего). */
  get selectedCount(): number { return this.selCount }

  /** Фаза вращения сцены: приборы пульсируют темпом СЦЕНЫ, а не осциллографа. */
  get spinPhase(): number { return this.spin }

  isActiveNode(k: number): boolean { return this.active[k] === 1 }

  activeClusters(): boolean[] {
    return Array.from({ length: this.nodes.length }, (_, k) => this.active[k] === 1);
  }

  /**
   * Смена числа частиц в рантайме. Canvas НЕ пересоздаётся: пересобираем топологию и массивы на месте.
   * Кластеры остаются непрерывными, потому что nodeOf считает блоки от нового count:
   * `k = floor(i · узлов / count)` — при любом числе частиц узел получает свой непрерывный отрезок.
   * Выбор узлов (active) и текущая топология сохраняются; волны сбрасываются.
   */
  setParticleCount(n: number): void {
    const { min, max } = this.cfg.particleCount;
    const next = Math.max(min, Math.min(max, Math.round(n)));
    if (next === this.count) return;
    this.count = next;
    const t: Topology = buildTopology(this.topology, this.count);
    this.positions = t.positions.slice();
    this.from = t.positions.slice();
    this.target = t.positions.slice();
    this.lit = t.lit;
    this.links = t.links;
    this.broken = t.broken;
    this.offX = new Float32Array(this.count);
    this.offY = new Float32Array(this.count);
    this.offZ = new Float32Array(this.count);
    this.sxArr = new Float32Array(this.count);
    this.syArr = new Float32Array(this.count);
    this.depthArr = new Float32Array(this.count);
    this.waves = [];
    this.morph = 1;                      // новое состояние показываем сразу, без морфинга
    this.rxTilt = t.tiltX; this.ryTilt = t.tiltY;
    this.rxSw = t.tiltX; this.rySw = t.tiltY;
  }

  setTopology(id: TopologyId): void {
    if (id === this.topology && this.morph >= 1) return;
    const t: Topology = buildTopology(id, this.count);
    this.from.set(this.positions);
    this.target.set(t.positions);
    this.links = t.links;
    this.lit = t.lit;
    this.broken = t.broken;
    this.rxTilt = t.tiltX; this.ryTilt = t.tiltY;
    this.topology = id;
    this.morph = 0;
  }

  /** Обводок-колец вокруг частиц нет. Выбор узла виден цветом узла, яркостью и свечением. */
  get ringMode(): string { return 'none' }

  /** Светятся только выбранные узлы — метки топологии (lit) в отрисовке не участвуют. */
  get glowMode(): string { return 'selected-only' }

  /** Сколько узлов выделено сейчас (пресет + фокус, без дублей) — выделение без обводок. */
  get ringNodeCount(): number {
    let n = 0;
    for (let k = 0; k < this.nodes.length; k++) if (this.active[k] === 1) n++;
    return n;
  }

  /**
   * «Спектр приближения»: для каждого узла — гистограмма глубины ЕГО частиц. Бин 0 — ближние к
   * камере ноты, дальше — дальние. Вращение, морфинг и наклон сцены двигают полосы живьём.
   * Возвращает counts[узел][бин] и общий максимум (для нормировки высоты столбиков).
   */
  clusterDepthHistograms(bins: number): { counts: number[][]; max: number } {
    const n = Math.max(1, this.nodes.length);
    const counts: number[][] = Array.from({ length: n }, () => new Array(bins).fill(0));
    for (let i = 0; i < this.count; i++) {
      const k = this.nodeOf(i);
      const d = clamp01(this.depthArr[i]);                 // 1 = ближе к камере
      const j = Math.min(bins - 1, Math.max(0, bins - 1 - Math.floor(d * bins)));
      counts[k][j] += 1;
    }
    let max = 1;
    for (const row of counts) for (const v of row) if (v > max) max = v;
    return { counts, max };
  }

  setPointer(x: number, y: number, active: boolean): void {
    this.pointer.x = x; this.pointer.y = y; this.pointer.active = active;
  }

  click(sx: number, sy: number): void { this.waves.push({ sx, sy, t: 0 }); }

  private colorOf(i: number): string {
    const node = this.nodes[this.nodeOf(i)];
    // есть выбор: выбранные узлы горят своим цветом, остальные заметно тише
    if (this.selCount > 0) {
      return this.active[this.nodeOf(i)]
        ? hslColor(node.hue, 90, this.lightTheme ? 42 : 64)
        : hslColor(node.hue, 34, this.lightTheme ? 58 : 38);
    }
    return hslColor(196 + (i % 24), 60, this.lightTheme ? 40 : 62);
  }

  private dimmed(i: number): number {
    if (this.selCount === 0) return 1;
    return this.active[this.nodeOf(i)] ? 1 : 0.45;
  }

  update(dtMs: number): void {
    const dt = Math.min(0.05, dtMs / 1000);
    this.time += dt;
    this.pulsePhase += dt;
    this.spin += dt * this.speed * 0.55;

    if (this.morph < 1) {
      this.morph = clamp01(this.morph + dtMs / this.morphMs);
      const e = easeInOut(this.morph);
      for (let i = 0; i < this.positions.length; i++) {
        this.positions[i] = this.from[i] + (this.target[i] - this.from[i]) * e;
      }
    }

    this.rxSw = smoothTo(this.rxSw, this.rxTilt + Math.sin(this.time * 0.3) * 0.12, 1.4, dt);
    this.rySw = smoothTo(this.rySw, this.ryTilt, 1.4, dt);

    for (const w of this.waves) w.t += dt;
    this.waves = this.waves.filter((w) => w.t < 1.1);
  }

  render(ctx: CanvasRenderingContext2D, w: number, h: number): void {
    const spread = Math.min(w, h) * 0.36;
    const rx = this.rxSw, ry = this.rySw + this.spin;
    const pulse = 0.72 + 0.28 * Math.sin(this.pulsePhase * Math.PI * 2 * this.pulseHz);
    const light = this.lightTheme;
    const base = light ? 'rgba(20,30,44,' : 'rgba(0,0,0,';

    ctx.clearRect(0, 0, w, h);
    if (!light) {
      const glow = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, spread * 1.5);
      glow.addColorStop(0, this.hexA(readable(this.accent, false), 0.14));
      glow.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, w, h);
    }

    const sx = this.sxArr, sy = this.syArr, depth = this.depthArr;
    this.viewW = w;
    this.viewH = h;

    for (let i = 0; i < this.count; i++) {
      const p = i * 3;
      const x = this.positions[p] + this.offX[i];
      const y = this.positions[p + 1] + this.offY[i];
      const z = this.positions[p + 2] + this.offZ[i];
      const [rxp, ryp, rzp] = rotate3(x, y, z, rx, ry, 0);
      const pr = project(rxp, ryp, rzp, w, h, spread);
      sx[i] = pr.sx; sy[i] = pr.sy; depth[i] = pr.depth;
      // cursor repulsion with quadratic falloff + soft spring back
      if (this.pointer.active) {
        const ddx = sx[i] - this.pointer.x, ddy = sy[i] - this.pointer.y;
        const d = Math.hypot(ddx, ddy);
        const R = this.cfg.cursorRadius;
        if (d > 0.001 && d < R) {
          const f = Math.pow(1 - d / R, 2) * (this.cfg.cursorForce / d);
          this.offX[i] += (ddx / d) * f * 0.00045;
          this.offY[i] -= (ddy / d) * f * 0.00045;
        }
      }
      for (const wv of this.waves) {
        const d = Math.hypot(sx[i] - wv.sx, sy[i] - wv.sy);
        const ring = wv.t * Math.min(w, h) * 0.9;
        if (Math.abs(d - ring) < 42) {
          const f = (1 - wv.t) * 0.06;
          this.offX[i] += ((sx[i] - wv.sx) / (d || 1)) * f;
          this.offY[i] -= ((sy[i] - wv.sy) / (d || 1)) * f;
        }
      }
      const k = this.cfg.springStrength * 0.02;
      this.offX[i] -= this.offX[i] * k;
      this.offY[i] -= this.offY[i] * k;
      this.offZ[i] -= this.offZ[i] * k;
    }

    // Прореживание РАВНОМЕРНОЕ по всему массиву связей (шаг с накопителем), а не «взять первые N»:
    // иначе при плотности 55% остаётся только часть структуры и форма перекашивается.
    const density = clamp01(this.linkDensity);
    const step = density <= 0.001 ? Infinity : 1 / density;
    let acc = step;
    for (let l = 0; l < this.links.length; l++) {
      acc += 1;
      if (acc < step) continue;
      acc -= step;
      const [a, b] = this.links[l];
      const d = (depth[a] + depth[b]) / 2;
      const dim = Math.min(this.dimmed(a), this.dimmed(b));
      const focused = this.active[this.nodeOf(a)] === 1 || this.active[this.nodeOf(b)] === 1;
      // slow per-link flicker — the net breathes instead of hanging still
      const flick = 0.62 + 0.38 * Math.sin(this.time * 1.7 + (a * 7 + b) * 0.37);
      const color = focused
        ? hslColor(this.nodes[this.nodeOf(a)].hue, 90, light ? 42 : 58)
        : readable(this.accent, light);

      if (focused) {
        // Связь выделенного узла — мягкий полупрозрачный пульс, а не сплошная линия:
        // задача показать принадлежность, а не закрыть собой сцену.
        const breath = 0.55 + 0.45 * Math.sin(this.time * 2.1 + (a + b) * 0.19);
        const a1 = this.ink(0.16 + 0.2 * d);
        const grad = ctx.createLinearGradient(sx[a], sy[a], sx[b], sy[b]);
        grad.addColorStop(0, this.hexA(color, Math.min(0.42, a1 * 1.5 * breath)));
        grad.addColorStop(0.5, this.hexA(color, Math.min(0.28, a1 * 0.8 * breath)));
        grad.addColorStop(1, this.hexA(color, Math.min(0.42, a1 * 1.5 * breath)));
        ctx.strokeStyle = grad;
        ctx.lineWidth = 1.25;
        ctx.setLineDash([6, 7]);
        ctx.lineDashOffset = -this.time * 16;          // пунктир «течёт» — виден как связь
        ctx.shadowBlur = 5;
        ctx.shadowColor = this.hexA(color, 0.16);
        ctx.beginPath();
        ctx.moveTo(sx[a], sy[a]);
        ctx.lineTo(sx[b], sy[b]);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.shadowBlur = 0;
        continue;
      }

      const alpha = this.ink((0.26 + 0.6 * d) * pulse * dim * flick);
      // gradient transparency: bright where the link meets a particle, softer mid-span
      const grad = ctx.createLinearGradient(sx[a], sy[a], sx[b], sy[b]);
      grad.addColorStop(0, this.hexA(color, Math.min(1, alpha * 1.25)));
      grad.addColorStop(0.5, this.hexA(color, Math.min(1, alpha * 0.6)));
      grad.addColorStop(1, this.hexA(color, Math.min(1, alpha * 1.25)));
      ctx.strokeStyle = grad;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(sx[a], sy[a]);
      ctx.lineTo(sx[b], sy[b]);
      ctx.stroke();
    }

    for (let i = 0; i < this.count; i++) {
      const d = depth[i];
      const dim = this.dimmed(i);
      const k = this.nodeOf(i);
      const hue = this.nodes[k].hue;
      const selected = this.active[k] === 1;

      // Светится ТОЛЬКО выбранный узел (выбор пресета + клик в инспекторе) — и ровно он отмечен
      // в инспекторе. Метки самой топологии (this.lit) на отрисовку не влияют: частица светится
      // лишь тогда, когда её узел выбран, иначе — обычное ядро своей яркости.
      const r = (1.15 + 1.5 * d) * (selected ? 1.4 : 1) * (0.85 + 0.3 * pulse);
      const alpha = selected ? 1 : this.ink((0.35 + 0.6 * d) * dim);
      if (selected) {
        ctx.shadowBlur = 12;
        // в светлой теме гало — тёмная тень, а не светлое пятно: иначе на белом не читается
        ctx.shadowColor = this.lightTheme
          ? this.hexA(hslColor(hue, 70, 26), 0.6)
          : this.hexA(hslColor(hue, 95, 62), 0.85);
      }
      ctx.fillStyle = this.hexA(this.colorOf(i), alpha);
      ctx.beginPath();
      ctx.arc(sx[i], sy[i], Math.max(0.7, r * (selected ? 1.6 : 1)), 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowBlur = 0;
    }

    if (this.pointer.active) {
      ctx.strokeStyle = this.lightTheme ? 'rgba(28,48,72,0.45)' : base + '0.22)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(this.pointer.x, this.pointer.y, 34, 0, Math.PI * 2);
      ctx.stroke();
    }
    for (const wv of this.waves) {
      ctx.strokeStyle = this.hexA(readable(this.accent, light), this.ink((1 - wv.t) * 0.5));
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(wv.sx, wv.sy, wv.t * Math.min(w, h) * 0.9, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  private hexA(hex: string, a: number): string {
    const m = /^#?([0-9a-f]{6})$/i.exec(hex);
    if (!m) return hex;
    const int = parseInt(m[1], 16);
    return `rgba(${(int >> 16) & 255},${(int >> 8) & 255},${int & 255},${a.toFixed(3)})`;
  }
}
