/**
 * Движок сцены (spec/MATH.md §2–3): частицы на фигурах 14 топологий,
 * плавный морфинг, непрерывное вращение вокруг Y + наклон камеры с перспективой,
 * связи только между близкими (равномерное прореживание), отталкивание
 * курсором с пружиной, ударная волна по клику, мультивыбор узлов.
 *
 * Кадр: 1) морфинг и повороты 2) проекция 3) физика смещений (курсор/волны)
 * 4)统计 кластеров для приборов 5) отрисовка.
 */
import { TAU, clamp, lerp, easeInOut, hash3, rgba, darken } from './color';
import { nodeInk } from './palette';
import { shapePosition, sparkPositions } from './topologies';
import { rotY, rotX, rotZ, pulseWave, energyWave, type Vec3 } from './scene-math';
import { store } from '../state/store';
import type { Palette } from './palette';
import type { LogConfig, NodeData, SceneConfig, SceneData } from './types';

const MAX_PARTICLES = 400;
const SCOPE_LEN = 240;
const NODE_COUNT = 8;

interface Wave { x: number; y: number; t: number }
interface LocusStat { x: number; y: number; ax: number; ay: number; angle: number; energy: number; node: number }

export class SceneEngine {
  // конфигурация из data.json
  private nodes: NodeData[] = [];
  private cfg: SceneConfig | null = null;
  private logsCfg: LogConfig | null = null;

  // частицы
  private count = 150;
  private baseA = new Float32Array(MAX_PARTICLES * 3);
  private baseB = new Float32Array(MAX_PARTICLES * 3);
  private cur = new Float32Array(MAX_PARTICLES * 3);
  private offX = new Float32Array(MAX_PARTICLES);
  private offY = new Float32Array(MAX_PARTICLES);
  private velX = new Float32Array(MAX_PARTICLES);
  private velY = new Float32Array(MAX_PARTICLES);
  private sizeJitter = new Float32Array(MAX_PARTICLES);
  private sx = new Float32Array(MAX_PARTICLES);
  private sy = new Float32Array(MAX_PARTICLES);
  private sz = new Float32Array(MAX_PARTICLES);
  private order: number[] = [];

  // связи
  private linkA: Int32Array = new Int32Array(0);
  private linkB: Int32Array = new Int32Array(0);
  private linkU: Float32Array = new Float32Array(0);
  private linkPhase: Float32Array = new Float32Array(0);
  /** Порядок связей по хешу: по нему идёт равномерный stride-шаг. */
  private linkOrder: Int32Array = new Int32Array(0);
  private linkCount = 0;
  /** Сколько связей нарисовано в текущем кадре (после uniform-stride). */
  drawnLinks = 0;

  /** Метрики выбора текущего кадра: чем подтверждается притухание и крупность. */
  selectionStats = {
    count: 0,
    dimAlpha: 1,
    radiusScale: 1,
    baseRadius: 0,
    selectedRadius: 0,
    selectedColors: [] as string[],
  };
  /** Включается приёмкой на один кадр: engine.debugPick = true. */
  debugPick = false;
  debugParticles: Array<{ x: number; y: number; r: number; a: number; col: string; sel: boolean; node: number }> = [];

  // морфинг и камера
  private fromTopo = 'sphere';
  private toTopo = 'sphere';
  private morphT = 1;
  private tiltX = 0.34;
  private tiltZ = 0;
  private wobble = 0;
  private spin = 0;
  private time = 0;

  // реакции
  private waves: Wave[] = [];
  private cursor = { x: 0, y: 0, inside: false };
  private pulse = 0;
  private energy = 0.5;
  private logTimer = 1.2;
  private scopeAcc = 0;
  private ch1 = new Float32Array(SCOPE_LEN);
  private ch2 = new Float32Array(SCOPE_LEN);
  private chHead = 0;
  private sparks: Array<{ x: number; y: number; a: number }> = [];

  // приборы
  eqBars = new Float32Array(NODE_COUNT * 6);
  eqPeaks = new Float32Array(NODE_COUNT * 6);
  locus: LocusStat[] = [];

  attach(d: SceneData): void {
    this.nodes = d.nodes;
    this.cfg = d.scene;
    this.logsCfg = d.logs;
    this.count = clamp(store.particleCount || d.scene.particleCount.default, d.scene.particleCount.min, d.scene.particleCount.max);
    this.fromTopo = d.scene.topologyDefault;
    this.toTopo = this.fromTopo;
    this.morphT = 1;
    const info = this.topoInfo(this.fromTopo);
    this.tiltX = info.tiltX;
    this.tiltZ = info.tiltZ;
    this.rebuild();
  }

  private topoInfo(id: string): SceneConfig['topologyLibrary'][number] {
    const cfg = this.cfg!;
    return cfg.topologyLibrary.find((t) => t.id === id) ?? cfg.topologyLibrary[0];
  }

  private clusterSize(nodeIndex: number): number {
    const n = this.count;
    const a = Math.floor((nodeIndex * n) / NODE_COUNT);
    const b = Math.floor(((nodeIndex + 1) * n) / NODE_COUNT);
    return Math.max(1, b - a);
  }

  /** Пересчитать раскладки A/B и связи; вызывать при смене топологии/числа частиц. */
  rebuild(): void {
    const cfg = this.cfg;
    if (!cfg) return;
    const n = this.count;
    const a: Vec3 = [0, 0, 0];
    const b: Vec3 = [0, 0, 0];
    const fs2 = cfg.figureSize;
    for (let i = 0; i < n; i++) {
      shapePosition(this.fromTopo, i, n, a);
      shapePosition(this.toTopo, i, n, b);
      this.baseA[i * 3] = a[0] * fs2; this.baseA[i * 3 + 1] = a[1] * fs2; this.baseA[i * 3 + 2] = a[2] * fs2;
      this.baseB[i * 3] = b[0] * fs2; this.baseB[i * 3 + 1] = b[1] * fs2; this.baseB[i * 3 + 2] = b[2] * fs2;
      this.sizeJitter[i] = hash3(i, 101, 3);
    }
    this.buildLinks();
  }

  /** Связи: k-ближайшие по Z-глубине, maxPerNode на узел, без перемешивания. */
  private buildLinks(): void {
    const cfg = this.cfg;
    if (!cfg) return;
    const n = this.count;
    const cut = cfg.linkStyle.cutoffDefault * this.topoInfo(this.toTopo).size;
    const cand: Array<{ i: number; j: number; d: number }> = [];
    for (let i = 0; i < n; i++) {
      const ax = this.baseB[i * 3], ay = this.baseB[i * 3 + 1], az = this.baseB[i * 3 + 2];
      for (let j = i + 1; j < n; j++) {
        const dx = this.baseB[j * 3] - ax;
        const dy = this.baseB[j * 3 + 1] - ay;
        const dz = this.baseB[j * 3 + 2] - az;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 < cut * cut) cand.push({ i, j, d: Math.sqrt(d2) });
      }
    }
    cand.sort((p, q) => p.d - q.d);
    const deg = new Int32Array(n);
    const max = cfg.linkStyle.maxPerNode;
    const picked: Array<{ i: number; j: number }> = [];
    for (const c of cand) {
      if (deg[c.i] >= max || deg[c.j] >= max) continue;
      deg[c.i]++; deg[c.j]++;
      picked.push({ i: c.i, j: c.j });
    }
    this.linkCount = picked.length;
    this.linkA = new Int32Array(picked.length);
    this.linkB = new Int32Array(picked.length);
    this.linkU = new Float32Array(picked.length);
    this.linkPhase = new Float32Array(picked.length);
    this.linkOrder = Int32Array.from({ length: picked.length }, (_, k) => k)
      .sort((a, b) => hash3(picked[a].i, picked[a].j, 5) - hash3(picked[b].i, picked[b].j, 5));
    for (let k = 0; k < picked.length; k++) {
      const p = picked[k];
      this.linkA[k] = p.i;
      this.linkB[k] = p.j;
      // детерминированный хеш пары — равномерное прореживание по всей структуре
      this.linkU[k] = hash3(p.i, p.j, 5);
      this.linkPhase[k] = hash3(p.i, p.j, 9) * TAU;
    }
  }

  get topology(): string {
    return this.toTopo;
  }

  setParticleCount(n: number): void {
    const cfg = this.cfg;
    if (!cfg) return;
    this.count = clamp(Math.round(n), cfg.particleCount.min, cfg.particleCount.max);
    this.offX.fill(0, 0, MAX_PARTICLES);
    this.offY.fill(0, 0, MAX_PARTICLES);
    this.velX.fill(0, 0, MAX_PARTICLES);
    this.velY.fill(0, 0, MAX_PARTICLES);
    this.rebuild();
  }

  setTopology(id: string): void {
    const cfg = this.cfg;
    if (!cfg || id === this.toTopo) return;
    // заморозить текущую форму как начало интерполяции, включая середину морфинга
    const n = this.count;
    const m = easeInOut(this.morphT);
    for (let i = 0; i < n * 3; i++) this.baseA[i] = lerp(this.baseA[i], this.baseB[i], m);
    this.fromTopo = this.toTopo;
    this.toTopo = id;
    this.morphT = 0;
    this.rebuild();
    store.pushMark(this.logsCfg?.topologyMark, undefined, id);
  }

  setCursor(x: number, y: number, inside: boolean): void {
    this.cursor.x = x;
    this.cursor.y = y;
    this.cursor.inside = inside;
  }

  /** Клик по сцене — ударная волна (выбор узлов не происходит). */
  pick(x: number, y: number): void {
    this.waves.push({ x, y, t: 0 });
    if (this.waves.length > 6) this.waves.shift();
    store.audio?.blip(170, 0.2, 0.22, 'sawtooth');
  }

  private pushScope(): void {
    this.chHead = (this.chHead + 1) % SCOPE_LEN;
    this.ch1[this.chHead] = this.pulse;
    this.ch2[this.chHead] = energyWave(this.time, this.energy);
  }

  getScope(channel: 0 | 1): { buf: Float32Array; head: number; len: number } {
    return {
      buf: channel === 0 ? this.ch1 : this.ch2,
      head: this.chHead,
      len: SCOPE_LEN,
    };
  }

  // ---------- главный кадр ----------

  update(dt: number, w: number, h: number): void {
    const cfg = this.cfg;
    if (!cfg) return;
    const st = store;
    const n = this.count;
    this.time += dt;
    this.spin += dt * st.speed * 1.25;

    // морфинг и наклон камеры
    if (this.morphT < 1) this.morphT = Math.min(1, this.morphT + (dt * 1000) / cfg.morphMs);
    const mt = easeInOut(this.morphT);
    const info = this.topoInfo(this.toTopo);
    const k = Math.min(1, dt * 3.1);
    this.tiltX += (info.tiltX - this.tiltX) * k;
    this.tiltZ += (info.tiltZ - this.tiltZ) * k;
    this.wobble = Math.sin(this.time * 0.47) * 0.028;

    // суммарная энергия ядра — для CH2 и локуса
    let total = 0;
    for (let g = 0; g < NODE_COUNT; g++) total += this.nodes[g].load * this.nodes[g].voltage * this.clusterSize(g);
    this.energy = clamp(total / (NODE_COUNT * 1.15), 0.15, 1);
    this.pulse = pulseWave(this.time, st.pulseHz);

    // буфер осциллографа с фиксированным шагом
    this.scopeAcc += dt;
    const step = 1 / 60;
    let guard = 0;
    while (this.scopeAcc >= step && guard++ < 8) {
      this.scopeAcc -= step;
      this.pushScope();
    }

    // базовые позиции с учётом морфинга
    for (let i = 0; i < n * 3; i++) this.cur[i] = lerp(this.baseA[i], this.baseB[i], mt);

    // Rotation + projection
    const dist = cfg.cameraDistance;
    // масштаб от меньшей стороны: фигура целиком влезает в сцену
    const f = Math.min(w, h) * 1.16;
    const cx = w / 2;
    const cy = h / 2;
    const p: Vec3 = [0, 0, 0];
    const q: Vec3 = [0, 0, 0];
    const r: Vec3 = [0, 0, 0];
    for (let i = 0; i < n; i++) {
      p[0] = this.cur[i * 3];
      p[1] = this.cur[i * 3 + 1];
      p[2] = this.cur[i * 3 + 2];
      rotY(p, this.spin, q);
      rotX(q, this.tiltX + this.wobble, r);
      rotZ(r, this.tiltZ, p);
      const z = dist - p[2];
      const kk = f / Math.max(0.35, z);
      this.sx[i] = cx + p[0] * kk;
      this.sy[i] = cy + p[1] * kk;
      this.sz[i] = p[2];
    }

    // физика смещений от курсора и волн (экранные координаты)
    const cur = cfg.cursor;
    const R = cur.radiusPx;
    for (const wave of this.waves) wave.t += dt / cfg.wave.lifeSec;
    this.waves = this.waves.filter((wv) => wv.t < 1);
    for (let i = 0; i < n; i++) {
      const px = this.sx[i] + this.offX[i];
      const py = this.sy[i] + this.offY[i];
      let ax = 0;
      let ay = 0;
      if (this.cursor.inside) {
        const dx = px - this.cursor.x;
        const dy = py - this.cursor.y;
        const d = Math.hypot(dx, dy);
        if (d < R && d > 0.001) {
          const fall = 1 - d / R; // монотонно: 1 в центре, 0 на границе
          const force = cur.repelForce * fall;
          ax += (dx / d) * force;
          ay += (dy / d) * force;
        }
      }
      for (const wave of this.waves) {
        const ringR = wave.t * cfg.wave.speedPx;
        const band = cfg.wave.bandPx * (0.6 + wave.t * 0.8);
        const dx = px - wave.x;
        const dy = py - wave.y;
        const d = Math.hypot(dx, dy);
        if (d > 0.001 && Math.abs(d - ringR) < band) {
          const imp = cfg.wave.impulse * (1 - wave.t);
          ax += (dx / d) * imp;
          ay += (dy / d) * imp;
        }
      }
      ax += -cur.springK * this.offX[i] - cur.damping * this.velX[i];
      ay += -cur.springK * this.offY[i] - cur.damping * this.velY[i];
      this.velX[i] += ax * dt;
      this.velY[i] += ay * dt;
      this.offX[i] += this.velX[i] * dt;
      this.offY[i] += this.velY[i] * dt;
    }

    // приборы:histograms глубины + моменты облаков
    this.updateInstruments();

    // живой лог
    this.logTimer -= dt;
    if (this.logTimer <= 0) {
      this.logTimer = (0.55 + hash3(this.time * 60 | 0, 3, 3) * 0.9) / Math.max(0.4, st.pulseHz);
      store.pushLine(store.randomLogLine());
    }

    // искры «ломаного пучка»
    this.sparks = [];
    if (this.toTopo === 'bundle-broken' && this.morphT > 0.55) {
      const sp: Vec3 = [0, 0, 0];
      for (let s = 0; s < 6; s++) {
        sparkPositions(s, 6, sp);
        rotY(sp, this.spin, q);
        rotX(q, this.tiltX, r);
        rotZ(r, this.tiltZ, p);
        const kk = f / Math.max(0.35, dist - p[2]);
        this.sparks.push({ x: cx + p[0] * kk, y: cy + p[1] * kk, a: 0.4 + 0.6 * hash3(s, 5, 5) });
      }
    }

    st.tick(dt);
  }

  private updateInstruments(): void {
    const n = this.count;
    const bins = new Int32Array(6);
    for (let g = 0; g < NODE_COUNT; g++) {
      const start = Math.floor((g * n) / NODE_COUNT);
      const end = Math.floor(((g + 1) * n) / NODE_COUNT);
      bins.fill(0);
      for (let i = start; i < end; i++) {
        // бин 0 — ближние к камере, дальше по глубине
        const b = clamp(5 - Math.floor(((this.sz[i] + 1) / 2) * 6), 0, 5);
        bins[b]++;
      }
      const size = Math.max(1, end - start);
      // локус — в собственном координатном пространстве топологии (до поворота
      // камеры): так облако узла видно как эллипс, а не как столбик под перспективой.
      let wx = 0; let wy = 0; let wz = 0;
      for (let i = start; i < end; i++) {
        wx += this.cur[i * 3]; wy += this.cur[i * 3 + 1]; wz += this.cur[i * 3 + 2];
      }
      wx /= size; wy /= size; wz /= size;
      // ту же поворотную модель, что и у частиц (Y → X → Z), только для
      // центрированных точек: так эллипс описывает облако с учётом глубины.
      const cs = Math.cos(this.spin); const ss = Math.sin(this.spin);
      const tilt = this.tiltX + this.wobble;
      const ct = Math.cos(tilt); const st = Math.sin(tilt);
      const cz = Math.cos(this.tiltZ); const sz = Math.sin(this.tiltZ);
      let vx = 0; let vy = 0; let cov = 0;
      for (let i = start; i < end; i++) {
        const dx = this.cur[i * 3] - wx;
        const dy = this.cur[i * 3 + 1] - wy;
        const dz = this.cur[i * 3 + 2] - wz;
        const x1 = dx * cs + dz * ss;
        const z1 = -dx * ss + dz * cs;
        const y2 = dy * ct - z1 * st;
        const x3 = x1 * cz - y2 * sz;
        const y3 = x1 * sz + y2 * cz;
        vx += x3 * x3;
        vy += y3 * y3;
        cov += x3 * y3;
      }
      vx /= size; vy /= size; cov /= size;
      const ax = Math.sqrt(Math.max(0.0025, vx)) * 0.62;
      const ay = Math.sqrt(Math.max(0.0025, vy)) * 0.62;
      const angle = 0.5 * Math.atan2(2 * cov, Math.max(0.0001, vx - vy));
      const node = this.nodes[g];
      const energy = node.load * node.voltage * size;
      this.locus[g] = { x: wx, y: wy, ax, ay, angle, energy, node: g };

      // плотность глубины относительно равномерного распределения по 6 бинам;
      // нормируем на 2.4, чтобы типичные значения не saturировались в 1.0
      for (let b = 0; b < 6; b++) {
        const v = clamp((bins[b] / size) * 2.4, 0, 1);
        const idx = g * 6 + b;
        this.eqBars[idx] = v;
        this.eqPeaks[idx] = Math.max(this.eqPeaks[idx] * 0.985, v);
      }
    }
  }

  // ---------- отрисовка ----------

  draw(ctx: CanvasRenderingContext2D, w: number, h: number, pal: Palette): void {
    const cfg = this.cfg;
    if (!cfg) return;
    const st = store;
    const n = this.count;
    const nodes = st.data?.nodes ?? this.nodes;

    // фон и фоновое свечение (акцент)
    ctx.fillStyle = pal.bg;
    ctx.fillRect(0, 0, w, h);
    const glow = ctx.createRadialGradient(w / 2, h / 2, 10, w / 2, h / 2, Math.max(w, h) * 0.62);
    glow.addColorStop(0, pal.bgGlow);
    glow.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, h);

    // связи
    const density = st.linkDensity;
    const focus = st.selected;
    const time = this.time;
    ctx.lineCap = 'round';
    // uniform-stride: step по псевдослучайному порядку связей = ровно density
    const stride = density <= 0.001 ? this.linkCount + 1 : Math.max(1, Math.round(1 / density));
    this.drawnLinks = 0;
    for (let k = 0; k < this.linkCount; k += stride) {
      const l = this.linkOrder[k];
      this.drawnLinks++;
      const i = this.linkA[l];
      const j = this.linkB[l];
      const x1 = this.sx[i] + this.offX[i];
      const y1 = this.sy[i] + this.offY[i];
      const x2 = this.sx[j] + this.offX[j];
      const y2 = this.sy[j] + this.offY[j];
      const nodeI = Math.floor((i * NODE_COUNT) / n);
      const nodeJ = Math.floor((j * NODE_COUNT) / n);
      const selI = focus.has(nodeI);
      const selJ = focus.has(nodeJ);
      const flick = cfg.linkStyle.flicker ? 0.72 + 0.28 * Math.sin(time * 2.1 + this.linkPhase[l]) : 1;
      if (selI || selJ) {
        const node = nodes[selI ? nodeI : nodeJ];
        const fl = cfg.linkStyle.focusLink;
        const a = lerp(fl.alpha[0], fl.alpha[1], 0.5 + 0.5 * Math.sin(time * 3 + this.linkPhase[l]));
        ctx.strokeStyle = rgba(node.hex, a);
        ctx.lineWidth = fl.lineWidth;
        ctx.setLineDash(fl.dashFlow);
        ctx.lineDashOffset = -time * 26;
        ctx.shadowBlur = pal.selectedGlow ? 8 : 5;
        ctx.shadowColor = pal.selectedGlow ? rgba(node.hex, 0.6) : rgba(darken(node.hex, 0.55), 0.5);
      } else {
        const focusAny = focus.size > 0;
        const endA = pal.linkEndAlpha * flick * (focusAny ? pal.dimAlpha : 1);
        const midA = Math.max(pal.linkMidAlpha, endA * 0.24);
        const grad = ctx.createLinearGradient(x1, y1, x2, y2);
        grad.addColorStop(0, rgba(pal.restParticle, endA));
        grad.addColorStop(0.5, rgba(pal.restParticle, midA));
        grad.addColorStop(1, rgba(pal.restParticle, endA));
        ctx.strokeStyle = grad;
        ctx.lineWidth = pal.linkWidth;
        ctx.setLineDash([]);
        ctx.shadowBlur = 0;
      }
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
      ctx.shadowBlur = 0;
      ctx.setLineDash([]);
    }

    // частицы: сортировка по глубине (дальние — первыми)
    this.order.length = n;
    for (let i = 0; i < n; i++) this.order[i] = i;
    this.order.sort((a, b) => this.sz[a] - this.sz[b]);
    const depthCfg = cfg.depth;
    const baseSize = Math.max(1, h / 640);
    const focusAny = focus.size > 0;
    // выбор: невыбранные гаснут до dimAlpha, выбранные — оттенок узла,
    // крупнее (×1.7) и ярче со свечением; без выбора — прежний покой.
    this.selectionStats.count = focus.size;
    this.selectionStats.dimAlpha = focusAny ? pal.dimAlpha : 1;
    this.selectionStats.radiusScale = focusAny ? pal.selectedRadiusScale : 1;
    this.selectionStats.baseRadius = baseSize;
    this.selectionStats.selectedRadius = baseSize * pal.selectedRadiusScale;
    this.selectionStats.selectedColors = [];
    if (this.debugPick) this.debugParticles.length = 0;
    for (const i of this.order) {
      const depthN = clamp((this.sz[i] + 1) / 2, 0, 1);
      const scale = lerp(depthCfg.farScale, depthCfg.nearScale, depthN);
      const nodeIdx = Math.floor((i * NODE_COUNT) / n);
      const selected = focus.has(nodeIdx);
      const alpha = lerp(depthCfg.farAlpha, depthCfg.nearAlpha, depthN) * pal.restAlpha
        * (focusAny && !selected ? pal.dimAlpha : 1);
      const r = (0.85 + this.sizeJitter[i] * 0.75) * scale * baseSize
        * (selected ? pal.selectedRadiusScale : 1);
      const col = selected ? nodeInk(pal, nodes[nodeIdx].hex, true) : pal.restParticle;
      if (selected && !this.selectionStats.selectedColors.includes(nodes[nodeIdx].hex)) {
        this.selectionStats.selectedColors.push(nodes[nodeIdx].hex);
      }
      if (this.debugPick) {
        this.debugParticles.push({
          x: this.sx[i] + this.offX[i], y: this.sy[i] + this.offY[i],
          r, a: alpha, col, sel: selected, node: nodeIdx,
        });
      }
      ctx.globalAlpha = alpha;
      ctx.fillStyle = col;
      if (selected) {
        ctx.shadowBlur = pal.selectedGlow ? 13 : 9;
        ctx.shadowColor = pal.selectedGlow
          ? rgba(nodes[nodeIdx].hex, 0.85)
          : rgba(darken(nodes[nodeIdx].hex, 0.55), 0.55);
      }
      ctx.beginPath();
      ctx.arc(this.sx[i] + this.offX[i], this.sy[i] + this.offY[i], r, 0, TAU);
      ctx.fill();
      ctx.shadowBlur = 0;
    }
    ctx.globalAlpha = 1;

    // искры стыков «ломаного пучка»
    if (this.sparks.length) {
      ctx.strokeStyle = pal.wave;
      ctx.lineWidth = 1;
      for (const s of this.sparks) {
        const tw = 0.5 + 0.5 * Math.sin(time * 9 + s.x * 0.13);
        ctx.globalAlpha = 0.35 + 0.55 * tw * s.a;
        const r = 3.2 + tw * 2.4;
        ctx.beginPath();
        ctx.moveTo(s.x - r, s.y); ctx.lineTo(s.x + r, s.y);
        ctx.moveTo(s.x, s.y - r); ctx.lineTo(s.x, s.y + r);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }

    // ударные волны
    for (const wave of this.waves) {
      const rr = wave.t * cfg.wave.speedPx;
      ctx.strokeStyle = rgba(pal.wave, (1 - wave.t) * 0.85);
      ctx.lineWidth = 2.6 * (1 - wave.t) + 0.6;
      ctx.beginPath();
      ctx.arc(wave.x, wave.y, rr, 0, TAU);
      ctx.stroke();
      ctx.strokeStyle = rgba(pal.wave, (1 - wave.t) * 0.3);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(wave.x, wave.y, rr * 0.82, 0, TAU);
      ctx.stroke();
    }

    // кольцо-подсказка курсора
    if (this.cursor.inside) {
      ctx.strokeStyle = rgba(pal.cursorRing, 0.55);
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(this.cursor.x, this.cursor.y, cfg.cursor.radiusPx * 0.55, 0, TAU);
      ctx.stroke();
      ctx.fillStyle = rgba(pal.cursorRing, 0.7);
      ctx.beginPath();
      ctx.arc(this.cursor.x, this.cursor.y, 1.6, 0, TAU);
      ctx.fill();
    }
  }
}
