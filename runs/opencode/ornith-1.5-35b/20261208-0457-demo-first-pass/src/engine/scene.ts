/** Движок сцены: частицы, морфинг топологий, повороты+перспектива, связи, реакция на курсор/клик,
 *  отдача данных для приборов (эквалайзер по глубине, локус по моментам облака).
 *  Объект движка живёт постоянно — смена выбора/пресета не пересоздаёт его (ТЗ: «не пересоздавая»). */

import type { NodeData } from './types';
import { generateTopology, tiltFor } from './topology';
import type { Vec3 } from './topology';
import { rotateX, rotateY, projectScale } from './math';

export interface Particle {
  index: number;
  nodeIndex: number;
  /** базовая позиция (форма топологии); меняется при морфинге */
  bx: number; by: number; bz: number;
  /** текущее смещение от базы (курсор/волна/пружина), в мировых единицах */
  dx: number; dy: number; dz: number;
  vx: number; vy: number; vz: number;
}

/** Параметры кадра — приходят из состояния UI, не хранятся в движке. */
export interface SceneParams {
  speed: number;          // множитель темпа вращения
  linkDensity: number;    // 0..1, прореживание связей
  pulseHz: number;        // пульс яркости/лога (приборы НЕ гоняет)
  accent: string;         // #rrggbb — цвет сцены (связи, волна, кольцо, фоновое свечение)
  selectedNodes: Set<number>;  // узлы, выбранные кликом (фокус связей + метка inspector)
  /** узлы, подсвеченные активным пресетом в сцене (settings.json preset.activeNodes); не фокус связей. */
  litNodes: Set<number>;
  cursor?: { x: number; y: number; inside: boolean } | null;
}

/** Данные для эквалайзера: по узлу — 6 бинов глубины (0 = ближние к камере). */
export type EqHistogram = number[][]; // [node][bin]
/** Данные для локуса: по узлу — моменты облака + энергия. */
export interface LocusPoint {
  cx: number; cy: number;      // centroid (экранные единицы)
  rx: number; ry: number;      // полуоси 1σ
  tilt: number;               // наклон главной оси
  energy: number;             // load * voltage * clusterCount
  hue: number;
  selected: boolean;
}

const FOV = 3.0; // крупнее камеру (мягче перспектива): ближние не взрываются размером
/** Максimum связей на частицу. */
const MAX_LINKS = 5;
/** Радиus влияния курсора (пиксель). */
const CURSOR_RADIUS = 160;
/** Сила отталкивания курсора. CLICK-MAP: «сила ~5200» при их интеграции; здесь смещение нормируется на span и
 *  гасится пружиной (SPRING_K), поэтому эффективная константа ниже — подбирается по видимому «расступанию»
 *  (~40–80 px, не выкачивая весь радиус 160 px). */
const CURSOR_FORCE = 4200; // отталкивание курсора - мягкое «расступание» (~50px), не выкачивая радиус 160 px
/** Жесткость пружина возврата. Поле восстанавливается за ~1 с после ухода курсора. */
const SPRING_K = 16;
const DAMPING = 0.9; // гашение - стабильно, без перешёста
/** Порог связи в спроецированных мировых единицах (1 мировая единица ≈ span пикселей). */
const LINK_CUTOFF = 0.42;
/** Конечное число или 0 — цвета canvas не терпят NaN (addColorStop падает с pageerror). */
function fin(n: number): number { return Number.isFinite(n) ? n : 0; }
/** Каналь цвета 0..255 или 0, если parseInt дал битое значение. */
function clampHex(v: number): number { return Number.isFinite(v) && v >= 0 && v <= 255 ? Math.round(v) : 0; }

export class Scene {
  private particles: Particle[] = [];
  private rotationY = 0;
  private tilt = 0.45;
  private targetTilt = 0.45;
  private morphFrom: Vec3[] = [];
  private morphTo: Vec3[] = [];
  private morphT = 1;
  private morphMs = 850;
  private morphStart = 0;
  private linkPhase: number[] = [];
  private topologyId = 'sphere';

  constructor(private particleCount: number, private nodes: NodeData[]) {}

  /** Инициализация частиц на стартовой топологии (сфера). */
  init(topologyId: string): void {
    const base = generateTopology(topologyId, this.particleCount);
    this.particles = base.map((p, i) => ({
      index: i, nodeIndex: Math.floor((i * this.nodes.length) / this.particleCount),
      bx: p.x, by: p.y, bz: p.z, dx: 0, dy: 0, dz: 0, vx: 0, vy: 0, vz: 0,
    }));
    this.linkPhase = base.map((_, i) => (i / this.particles.length) * Math.PI * 2);
    this.morphFrom = base; this.morphTo = base; this.morphT = 1;
    this.targetTilt = tiltFor(topologyId, undefined); this.tilt = this.targetTilt;
    this.topologyId = topologyId;
  }

  /** Смена топологии: морфинг текущих позиций к новым (~0.85 с). */
  setTopology(id: string, morphMs: number, now: number): void {
    const next = generateTopology(id, this.particleCount);
    this.morphFrom = this.particles.map((p) => ({ x: p.bx, y: p.by, z: p.bz }));
    this.morphTo = next; this.morphT = 0; this.morphStart = now; this.morphMs = morphMs;
    this.targetTilt = tiltFor(id, undefined);
    this.topologyId = id;
  }

  /** Смена числа частиц: пересгенерация формы текущей топологии с морфингом от нынешних позиций.
 *  Кластеры переназначаются по той же формуне непрерывного блока (приборы остаются согласованы). */
  setParticleCount(count: number): void {
    const prev = this.particles.map((p) => ({ x: p.bx, y: p.by, z: p.bz }));
    const next = generateTopology(this.topologyId, count);
    // morphFrom выравниваем под новое число (старые позиции где есть, иначе — цель): морфинг не выходит за длину.
    this.morphFrom = next.map((p, i) => prev[i] ?? p);
    this.morphTo = next; this.morphT = 0; this.morphStart = performance.now();
    this.particles = next.map((p, i) => ({
      index: i, nodeIndex: Math.floor((i * this.nodes.length) / count),
      bx: p.x, by: p.y, bz: p.z, dx: 0, dy: 0, dz: 0, vx: 0, vy: 0, vz: 0,
    }));
    this.linkPhase = next.map((_, i) => (i / next.length) * Math.PI * 2);
    this.particleCount = count;
  }

  /** Поворот точки в мировые координаты кадра (без перспективы) — инвариантен относительно связи. */
  private rotateWorld(p: Particle): Vec3 {
    const r = rotateY({ x: p.bx + p.dx, y: p.by + p.dy, z: p.bz + p.dz }, this.rotationY);
    return rotateX(r, this.tilt);
  }

  /** Спроецировать частицу: мировые спроецированные координаты (1 единица ≈ span пикселей) + глубина. */
  private world(p: Particle): { wx: number; wy: number; scale: number; depth: number } {
    const rt = this.rotateWorld(p);
    const scale = projectScale(rt.z, FOV);
    return { wx: rt.x * scale, wy: rt.y * scale, scale, depth: rt.z };
  }

  /** Адаптивный порог связи в мировых единицах. Плотность растёт с числом частиц → порог сужается
   *  (~n^(-1/3), как падает расстояние до ближайшего соседа в объёмной форме). Гарантирует, что при
   *  любом n (мин. 60) у каждой частицы есть ближайшие соседи и связи не исчезают; кап MAX_LINKS
   *  держит каждую связь локальной — «верёвок» нет. Канон: cutoffDefault=0.42 при n=150. */
  private cutoffFor(n: number): number {
    const c = LINK_CUTOFF * Math.pow(150 / Math.max(60, n), 1 / 3);
    return Math.min(0.6, Math.max(0.3, c));
  }

  /** В экран (пиксели). */
  private screen(p: Particle, w: number, h: number, span: number): { sx: number; sy: number; depth: number } {
    const wl = this.world(p);
    return { sx: w / 2 + wl.wx * span, sy: h / 2 + wl.wy * span, depth: wl.depth };
  }

  /** Интеграция кадра. */
  update(dt: number, params: SceneParams, now: number, w: number, h: number): void {
    if (this.morphT < 1) {
      this.morphT = Math.min(1, (now - this.morphStart) / this.morphMs);
      const e = this.morphT * this.morphT * (3 - 2 * this.morphT);
      for (let i = 0; i < this.particles.length; i++) {
        const p = this.particles[i];
        p.bx = this.morphFrom[i].x + (this.morphTo[i].x - this.morphFrom[i].x) * e;
        p.by = this.morphFrom[i].y + (this.morphTo[i].y - this.morphFrom[i].y) * e;
        p.bz = this.morphFrom[i].z + (this.morphTo[i].z - this.morphFrom[i].z) * e;
      }
    }
    this.rotationY += params.speed * dt * 0.6;
    this.tilt += (this.targetTilt - this.tilt) * Math.min(1, dt * 4);

    const span = Math.min(w, h) * 0.42;
    const cx = params.cursor?.x, cy = params.cursor?.y, inside = params.cursor?.inside ?? false;
    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      // пружина к базе
      p.vx = (p.vx - SPRING_K * p.dx * dt) * DAMPING;
      p.vy = (p.vy - SPRING_K * p.dy * dt) * DAMPING;
      p.vz = (p.vz - SPRING_K * p.dz * dt) * DAMPING;
      p.dx += p.vx * dt; p.dy += p.vy * dt; p.dz += p.vz * dt;

      // отталкивание курсором: сила в пикселях → переводим в мировые (/span)
      if (inside && cx != null && cy != null) {
        const s = this.screen(p, w, h, span);
        const ddx = s.sx - cx, ddy = s.sy - cy;
        const d = Math.sqrt(ddx * ddx + ddy * ddy);
        if (d < CURSOR_RADIUS && d > 0.001) {
          const falloff = Math.pow(1 - d / CURSOR_RADIUS, 2);
          const f = CURSOR_FORCE * falloff / d;
          p.vx += (ddx / span) * f * dt; p.vy += (ddy / span) * f * dt;
        }
      }

      // ударные волны от кликов (в пикселях → мировые)
      for (const wave of this.waves) {
        const s = this.screen(p, w, h, span);
        const ddx = s.sx - wave.x, ddy = s.sy - wave.y;
        const d = Math.sqrt(ddx * ddx + ddy * ddy);
        if (Math.abs(d - wave.radius) < 26 && d > 0.001) {
          const falloff = 1 - Math.abs(d - wave.radius) / 26;
          const f = 6 * falloff / d;
          p.vx += (ddx / span) * f * dt; p.vy += (ddy / span) * f * dt;
        }
      }
    }

    this.waves = this.waves.filter((w) => { w.radius += dt * 520; w.t += dt; return w.t < 1.0; });
  }
  private waves: Array<{ x: number; y: number; t: number; radius: number }> = [];

  /** Ударная волна по клику в экранных координатах. */
  click(x: number, y: number): void {
    this.waves.push({ x, y, t: 0, radius: 0 });
  }

  /** Рендер в canvas 2D. */
  render(ctx: CanvasRenderingContext2D, params: SceneParams, w: number, h: number): void {
    ctx.clearRect(0, 0, w, h);
    const span = Math.min(w, h) * 0.42;
    const cx = w / 2, cy = h / 2;

    // фоновое свечение акцентом
    const bg = ctx.createRadialGradient(cx, cy, 0, cx, cy, Math.max(w, h) * 0.6);
    bg.addColorStop(0, this.hexA(params.accent, 0.16));
    bg.addColorStop(1, this.hexA(params.accent, 0));
    ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h);

    this.renderLinks(ctx, params, w, h, span);

    const selected = params.selectedNodes;
    const lit = params.litNodes;
    for (const p of this.particles) {
      const s = this.screen(p, w, h, span);
      const near = 1 - (s.depth + 1) / 2;
      const hue = this.nodes[p.nodeIndex].hue;
      // свечение — у выбранных кликом и у подсвеченных пресетом узлов (preset.activeNodes + focus);
      // без выбора светиться не должна ни одна частица (топология-маркеры инертны).
      const glow = selected.has(p.nodeIndex) || lit.has(p.nodeIndex);
      let size = (glow ? 2.6 : 1.5) + near * 1.4;
      if (!Number.isFinite(size) || size <= 0) size = 0.5;
      const bright = (0.45 + near * 0.55) * (0.82 + 0.18 * Math.sin(performance.now() / 1000 * params.pulseHz * Math.PI * 2));
      ctx.shadowColor = glow ? this.hslA(hue, 0.5) : 'transparent';
      ctx.shadowBlur = glow ? 8 : 0;
      ctx.fillStyle = this.hslA(hue, bright);
      ctx.beginPath();
      ctx.arc(s.sx, s.sy, size, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.shadowBlur = 0;

    if (params.cursor?.inside && params.cursor.x != null) {
      ctx.strokeStyle = this.hexA(params.accent, 0.5); ctx.lineWidth = 1;
      ctx.beginPath(); ctx.arc(params.cursor.x, params.cursor.y, 18, 0, Math.PI * 2); ctx.stroke();
    }
    for (const wave of this.waves) {
      ctx.strokeStyle = this.hexA(params.accent, 0.5 * (1 - wave.t)); ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(wave.x, wave.y, wave.radius, 0, Math.PI * 2); ctx.stroke();
    }
  }

  private renderLinks(ctx: CanvasRenderingContext2D, params: SceneParams, w: number, h: number, span: number): void {
    const ps = this.particles;
    const selected = params.selectedNodes;
    const usedCount = new Array(ps.length).fill(0);
    // связи мерим в 3D-мире (rotateWorld инвариантен к повороту) — не в 2D-проекции: при перспективе частицы
    // разной глубины совпадают по проекции и соединяются длинными «верёвками», а при вращении сеть флukтуирует.
    const wp = ps.map((p) => this.rotateWorld(p));
    // proj строим из уже вычисленного поворота — world() пересчитывал бы rotateWorld дважды.
    const proj = ps.map((p, i) => { const s = projectScale(wp[i].z, FOV); return { wx: wp[i].x * s * span, wy: wp[i].y * s * span, node: p.nodeIndex }; });
    // поиск близких пар через 3D-сетку (ячейка = cutoff): O(n) вместо O(n^2). При 400 частицах ~80k дистанций/
    // кадр заменяются на размещение в ячейки + осмотр 27 соседних — главный idle-затрат сцены. Порог и cap
    // MAX_LINKS те же, что у последовательного скана, поэтому «верёвок» нет и связь остаётся локальной.
    const cutoff = this.cutoffFor(ps.length);
    const grid = new Map<string, number[]>();
    for (let i = 0; i < ps.length; i++) {
      const k = Math.floor(wp[i].x / cutoff) + ',' + Math.floor(wp[i].y / cutoff) + ',' + Math.floor(wp[i].z / cutoff);
      let b = grid.get(k); if (!b) { b = []; grid.set(k, b); } b.push(i);
    }
    const pairs: Array<{ i: number; j: number }> = [];
    const seen = new Set<string>();
    for (let i = 0; i < ps.length; i++) {
      if (usedCount[i] >= MAX_LINKS) continue;
      const bx = Math.floor(wp[i].x / cutoff), by = Math.floor(wp[i].y / cutoff), bz = Math.floor(wp[i].z / cutoff);
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
        const b = grid.get((bx + dx) + ',' + (by + dy) + ',' + (bz + dz)); if (!b) continue;
        for (const j of b) {
          if (j <= i || usedCount[j] >= MAX_LINKS) continue;
          const dxv = wp[i].x - wp[j].x, dyv = wp[i].y - wp[j].y, dzv = wp[i].z - wp[j].z;
          if (Math.sqrt(dxv * dxv + dyv * dyv + dzv * dzv) < cutoff) {
            const key = i + '|' + j; if (seen.has(key)) continue; seen.add(key);
            pairs.push({ i, j }); usedCount[i]++; usedCount[j]++; if (usedCount[i] >= MAX_LINKS) break;
          }
        }
        if (usedCount[i] >= MAX_LINKS) break;
      }
    }

    const t = performance.now() / 1000;
    ctx.lineCap = 'round';
    // плотность линейна: сохраняем ~linkDensity% связей, равномерно распределённых по всей пачке
    // (Bresenham-подобный отбор) — движение слайдера меняет густоту на глазах в любом диапазоне.
    // Старый stride=(1-density)*len давал при 55% шаг ~168 на 370 пар -> почти пустая сцена.
    const keep = params.linkDensity;
    for (let k = 0; k < pairs.length; k++) {
      if (keep < 1 && Math.floor(k * keep) === Math.floor((k - 1) * keep)) continue; // индекс не сдвинулся -> прореживаем
      const { i, j } = pairs[k];
      const nodeI = ps[i].nodeIndex, nodeJ = ps[j].nodeIndex;
      const focused = selected.size > 0 && (selected.has(nodeI) || selected.has(nodeJ));
      let flicker = 0.7 + 0.3 * Math.sin(t * params.pulseHz * Math.PI * 2 + (this.linkPhase[k] ?? 0));
      let baseAlpha: number;
      // цвет связи — один раз в нужном формате (hexA/hslA), без повторного обёртания → без NaN.
      let colorOf: (a: number) => string;
      if (focused) {
        const hue = this.nodes[nodeI].hue % 360;
        baseAlpha = 0.15 + 0.27 * flicker;
        colorOf = (a) => `hsla(${hue}, 90%, 60%, ${a})`;
        ctx.setLineDash([6, 7]); ctx.shadowColor = `hsla(${hue}, 90%, 60%, 0.4)`; ctx.shadowBlur = 4;
      } else {
        baseAlpha = 0.3 * flicker;
        colorOf = (a) => this.hexA(params.accent || '#00f0ff', a);
        ctx.setLineDash([]); ctx.shadowBlur = 0;
      }
      const gx0 = proj[i].wx, gy0 = proj[i].wy, gx1 = proj[j].wx, gy1 = proj[j].wy;
      const g = ctx.createLinearGradient(gx0, gy0, gx1, gy1);
      g.addColorStop(0, colorOf(baseAlpha));
      g.addColorStop(0.5, colorOf(baseAlpha * 0.12));
      g.addColorStop(1, colorOf(baseAlpha));
      ctx.strokeStyle = g; ctx.lineWidth = focused ? 1.25 : 0.8;
      ctx.beginPath(); ctx.moveTo(gx0 + w / 2, gy0 + h / 2); ctx.lineTo(gx1 + w / 2, gy1 + h / 2); ctx.stroke();
    }
    ctx.setLineDash([]); ctx.shadowBlur = 0;
  }

  /** Эквалайзер: по узлу — распределение частиц по 6 бинам глубины (0 = ближние). */
  eqHistogram(): EqHistogram {
    const bins: number[][] = [];
    for (let n = 0; n < this.nodes.length; n++) bins.push(new Array(6).fill(0));
    let max = 1;
    for (const p of this.particles) {
      const s = this.screen(p, 1000, 700, 400); // глубина не зависит от span
      const near = 1 - (s.depth + 1) / 2;
      const bin = Math.min(5, Math.floor(near * 6));
      bins[p.nodeIndex][bin]++;
      if (bins[p.nodeIndex][bin] > max) max = bins[p.nodeIndex][bin];
    }
    return bins.map((row) => row.map((v) => v / max));
  }

  /** Локус: по узлу — centroid, σ, ковариация (эллипс 1σ), энергия. Масштаб единый по осям. */
  locus(): { points: LocusPoint[]; totalEnergy: number } {
    const pts: LocusPoint[] = []; let total = 0;
    for (let n = 0; n < this.nodes.length; n++) {
      const members = this.particles.filter((p) => p.nodeIndex === n);
      if (!members.length) continue;
      const W = 1000, H = 700, span = Math.min(W, H) * 0.72;
      let sx = 0, sy = 0;
      for (const p of members) { const s = this.screen(p, W, H, span); sx += s.sx; sy += s.sy; }
      const cnt = members.length, cxm = sx / cnt, cym = sy / cnt;
      let vx2 = 0, vy2 = 0, vxy = 0;
      for (const p of members) { const s = this.screen(p, W, H, span); const u = s.sx - cxm, v = s.sy - cym; vx2 += u * u; vy2 += v * v; vxy += u * v; }
      vx2 /= cnt; vy2 /= cnt; vxy /= cnt;
      const mean = (vx2 + vy2) / 2, diff = Math.sqrt(Math.max(0, mean * mean + vxy * vxy));
      const lam1 = mean + diff, lam0 = Math.max(0, mean - diff);
      const tilt = 0.5 * Math.atan2(2 * vxy, lam1 - lam0);
      const energy = this.nodes[n].load * this.nodes[n].voltage * cnt; total += energy;
      pts.push({ cx: cxm, cy: cym, rx: Math.sqrt(lam1), ry: Math.sqrt(lam0), tilt, energy, hue: this.nodes[n].hue, selected: false });
    }
    return { points: pts, totalEnergy: total };
  }

  private hslA(hue: number, a: number): string { return `hsla(${hue % 360}, 90%, 60%, ${fin(a)})`; }
  private hexA(hex: string, a: number): string {
    if (!hex || hex === '') hex = '#00f0ff';
    const m = hex.replace('#', '');
    const r = clampHex(parseInt(m.substring(0, 2), 16));
    const g = clampHex(parseInt(m.substring(2, 4), 16));
    const b = clampHex(parseInt(m.substring(4, 6), 16));
    return `rgba(${r},${g},${b},${fin(a)})`;
  }
}