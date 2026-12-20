import type { SceneData, ThemeName } from '../types';
import { topologyPoint, topologyMarks, type Vec3 } from './topologies';

/** Цветовые утилиты: хром сцены живёт в данных (акцент, оттенки узлов), а не в разметке. */
export function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  const v = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

export function rgba(hex: string, a: number): string {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r},${g},${b},${Math.max(0, Math.min(1, a)).toFixed(3)})`;
}

/** Смешивание цвета к тёмным чернилам: светлая тема требует «тёмных чернил», а не светлого гало. */
export function ink(hex: string, darken: number): string {
  if (darken <= 0) return hex;
  const [r, g, b] = hexToRgb(hex);
  const mix = (c: number) => Math.round(c + (26 - c) * darken);
  return `rgb(${mix(r)},${mix(g)},${mix(b)})`;
}

export interface EngineParams {
  topologyId: string;
  speed: number;
  linkDensity: number;
  particleCount: number;
  selected: number[];
  accent: string;
  theme: ThemeName;
}

interface Particle {
  // текущее базовое положение (анимируется морфингом)
  bx: number;
  by: number;
  bz: number;
  // «откуда» — положение на старте морфинга
  fx: number;
  fy: number;
  fz: number;
  // цель морфинга
  tx: number;
  ty: number;
  tz: number;
  // смещение в экранных пикселях (отталкивание курсором / волна) и скорость
  ox: number;
  oy: number;
  vx: number;
  vy: number;
  node: number;
  // результат проекции кадра
  sx: number;
  sy: number;
  s: number;
  vz: number;
  // координаты вида (после поворотов, без перспективы) — для приборов
  vX: number;
  vY: number;
}

interface Link {
  a: number;
  b: number;
  seed: number; // 0..1: равномерное прореживание + фаза мерцания
  long?: boolean;
}

/** Параметры темы для сцены: в светлой — тёмные чернила, контрастнее сетки, без светлого гало.
 * alphaFloor/alphaSpan — прозрачность частиц по глубине: в светлой теме пол не ниже 0.55,
 * иначе дальние частицы «тонут в белом» (DESIGN.md: геометрия обязана читаться на контрасте). */
const THEME: Record<ThemeName, {
  bg: string; gridAlpha: number; linkAlpha: number; inkDarken: number;
  alphaFloor: number; alphaSpan: number; sizeScale: number;
}> = {
  dark: { bg: '#05070c', gridAlpha: 0.16, linkAlpha: 0.5, inkDarken: 0, alphaFloor: 0.35, alphaSpan: 0.65, sizeScale: 1 },
  light: { bg: '#f1f5fa', gridAlpha: 0.34, linkAlpha: 0.8, inkDarken: 0.6, alphaFloor: 0.66, alphaSpan: 0.34, sizeScale: 1 },
};

/** Порог «близости» для связей у каждой топологии: только близкие, никаких «верёвок». */
const CUTOFF: Record<string, number> = {
  sphere: 0.3,
  torus: 0.3,
  disc: 0.34,
  helix: 0.34,
  bundle: 0.3,
  'bundle-broken': 0.3,
  'fractal-tree': 0.16,
  'fractal-shell': 0.26,
  'fractal-snowflake': 0.18,
  'fractal-tetra': 0.24,
  'shard-field': 0.2,
  vortex: 0.3,
  'lattice-cube': -1, // вычисляется из размера ячейки
  nebula: 0.3,
};

const easeInOutCubic = (t: number): number =>
  t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

/** Стабильный псевдослучайный 0..1 от пары индексов: прореживание и мерцание не «прыгают». */
function pairSeed(a: number, b: number): number {
  let h = 2166136261;
  h ^= a * 374761393;
  h = Math.imul(h, 16777619);
  h ^= b * 374761393;
  h = Math.imul(h, 16777619);
  return ((h >>> 0) % 100000) / 100000;
}

/**
 * Движок сцены: собственные повороты X/Y/Z + перспектива (без 3D-движков),
 * морфинг топологий, реакции на курсор и клик, связи и снапшот для приборов.
 * Живёт вне React: React подписывается только на снапшот через общий цикл кадров.
 */
export class SceneEngine {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private data: SceneData;
  private params: EngineParams;

  private particles: Particle[] = [];
  private links: Link[] = [];
  /** сколько связей нарисовано в последнем кадре (прореживание живое, счёт статический) */
  private rendered = { near: 0, long: 0 };
  private sparks: Vec3[] = [];
  private anchors: Vec3[] = [];

  private rotY = 0;
  private tiltX = 0;
  private tiltZ = 0;
  private targetTiltX = 0;
  private targetTiltZ = 0;

  private morphT = 1;
  private readonly morphMs: number;

  private cursor = { x: -9999, y: -9999, active: false };
  private waves: { x: number; y: number; t0: number }[] = [];

  private t = 0;
  private last = -1;
  private raf = 0;

  /** Снапшот для приборов: пересчитывается каждый кадр (геометрия сцены, не осциллограф). */
  readonly snapshot: {
    hist: number[][];
    histMax: number;
    centroids: { x: number; y: number }[];
    ellipses: { rx: number; ry: number; angle: number }[];
    energies: number[];
    totalEnergy: number;
  };

  constructor(canvas: HTMLCanvasElement, data: SceneData, initial: EngineParams) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('canvas 2d недоступен');
    this.ctx = ctx;
    this.data = data;
    this.morphMs = data.core.scene.morphMs;
    const top = data.topologies.find((x) => x.id === initial.topologyId);
    this.targetTiltX = top?.tilt[0] ?? 0;
    this.targetTiltZ = top?.tilt[1] ?? 0;
    this.tiltX = this.targetTiltX;
    this.tiltZ = this.targetTiltZ;
    const nodeCount = data.nodes.length;
    const n0 = data.nodes.length;
    const hist: number[][] = [];
    for (let k = 0; k < n0; k++) hist.push(new Array(6).fill(0) as number[]);
    this.snapshot = {
      hist,
      histMax: 1,
      centroids: [],
      ellipses: [],
      energies: new Array(nodeCount).fill(0),
      totalEnergy: 0,
    };
    this.params = { ...initial };
    this.rebuild(initial.particleCount, initial.topologyId, false);
  }

  /** Обновление параметров: смена топологии/числа частиц — перестройка с морфингом, остальное — на лету. */
  setParams(patch: Partial<EngineParams>): void {
    const prev = this.params;
    this.params = { ...prev, ...patch };
    if (patch.topologyId && patch.topologyId !== prev.topologyId) {
      const top = this.data.topologies.find((x) => x.id === patch.topologyId);
      if (top) {
        this.targetTiltX = top.tilt[0];
        this.targetTiltZ = top.tilt[1];
      }
      this.rebuild(this.params.particleCount, patch.topologyId, true);
    } else if (patch.particleCount && patch.particleCount !== prev.particleCount) {
      this.rebuild(patch.particleCount, this.params.topologyId, true);
    }
  }

  setCursor(x: number, y: number, active: boolean): void {
    this.cursor.x = x;
    this.cursor.y = y;
    this.cursor.active = active;
  }

  /** Клик по сцене: ударная волна (живёт ~1 с, см. frame). */
  click(x: number, y: number): void {
    this.waves.push({ x, y, t0: this.t });
    if (this.waves.length > 4) this.waves.shift();
  }

  /**
   * Счётчики для приёмки (числа, не впечатления): частицы, связи в мировых единицах.
   * «Длинные» связи (осколки) — намеренные редкие мосты, в лимит близости не входят.
   */
  getStats(): {
    particles: number; links: number; longLinks: number; selLinks: number;
    avgLen: number; maxLen: number; renderedNear: number; renderedLong: number;
  } {
    let maxLen = 0;
    let sumLen = 0;
    let near = 0;
    let longLinks = 0;
    let selLinks = 0;
    const sel = this.params.selected;
    const hasSel = sel.length > 0;
    const selSet = new Set(sel);
    for (const l of this.links) {
      const pa = this.particles[l.a];
      const pb = this.particles[l.b];
      const len = Math.hypot(pa.bx - pb.bx, pa.by - pb.by, pa.bz - pb.bz);
      if (hasSel && (selSet.has(pa.node) || selSet.has(pb.node))) selLinks++;
      if (l.long) {
        longLinks++;
        continue;
      }
      near++;
      sumLen += len;
      if (len > maxLen) maxLen = len;
    }
    return {
      particles: this.particles.length,
      links: this.links.length,
      longLinks,
      selLinks,
      avgLen: near ? sumLen / near : 0,
      maxLen,
      renderedNear: this.rendered.near,
      renderedLong: this.rendered.long,
    };
  }

  /**
   * Перестройка частиц и связей. При морфинге старые позиции сохраняются как «откуда»,
   * новые — «куда»; при смене числа частиц новые «вырастают» из центра.
   */
  private rebuild(count: number, topologyId: string, morph: boolean): void {
    const data = this.data;
    const nodeCount = data.nodes.length;
    const depth = Math.max(
      2,
      data.topologies.find((t) => t.id === topologyId)?.recursionDepth ?? 4,
    );
    const old = this.particles;
    const next: Particle[] = [];
    for (let i = 0; i < count; i++) {
      const p = topologyPoint(topologyId, i, count, depth);
      const node = Math.min(nodeCount - 1, Math.floor((i * nodeCount) / count));
      const fromOld = morph && i < old.length ? old[i] : null;
      const fx = fromOld ? fromOld.bx : p.x * 0.7;
      const fy = fromOld ? fromOld.by : p.y * 0.7;
      const fz = fromOld ? fromOld.bz : p.z * 0.7;
      next.push({
        bx: morph ? fx : p.x,
        by: morph ? fy : p.y,
        bz: morph ? fz : p.z,
        fx,
        fy,
        fz,
        tx: p.x,
        ty: p.y,
        tz: p.z,
        ox: 0,
        oy: 0,
        vx: 0,
        vy: 0,
        node,
        sx: 0,
        sy: 0,
        s: 1,
        vz: 0,
        vX: 0,
        vY: 0,
      });
    }
    this.particles = next;
    this.morphT = morph ? 0 : 1;
    this.links = this.buildLinks(topologyId, count);
    const marks = topologyMarks(topologyId);
    this.sparks = marks.sparks;
    this.anchors = marks.anchors;
  }

  /**
   * Связи: только близкие пары (порог топологии), максимум 5 на частицу.
   * Прореживание плотности — равномерное: отбор по стабильному seed каждой связи,
   * а не обрезка с конца (при 20% форма читается по всему объёму).
   */
  private buildLinks(topologyId: string, n: number): Link[] {
    const pts = this.particles;
    const out: Link[] = [];
    const deg = new Array<number>(n).fill(0);
    let cut = CUTOFF[topologyId] ?? 0.3;
    if (cut < 0) {
      const g = Math.max(2, Math.round(Math.cbrt(n)));
      cut = (1.7 / (g - 1)) * 1.08;
    }
    const cut2 = cut * cut;
    const segOf = (y: number): number =>
      Math.min(3, Math.floor(((y + 0.85) / 1.7) * 4));
    for (let i = 0; i < n; i++) {
      if (deg[i] >= 5) continue;
      const pi = pts[i];
      for (let j = i + 1; j < n; j++) {
        if (deg[i] >= 5) break;
        if (deg[j] >= 5) continue;
        const pj = pts[j];
        const dx = pi.tx - pj.tx;
        const dy = pi.ty - pj.ty;
        const dz = pi.tz - pj.tz;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 > cut2) continue;
        if (topologyId === 'bundle-broken' && segOf(pi.ty) !== segOf(pj.ty)) continue;
        out.push({ a: i, b: j, seed: pairSeed(i, j) });
        deg[i]++;
        deg[j]++;
      }
    }
    // редкие длинные связи между осколками — единственный допущенный «длинный» рисунок
    if (topologyId === 'shard-field' && this.anchors.length >= 2) {
      for (let k = 0; k < this.anchors.length; k++) {
        const a = this.anchors[k];
        const b = this.anchors[(k + 1) % this.anchors.length];
        // ищем ближайшую частицу к каждому центру
        const nearest = (c: Vec3): number => {
          let best = -1;
          let bd = Infinity;
          for (let i = 0; i < n; i += 3) {
            const dx = pts[i].tx - c.x;
            const dy = pts[i].ty - c.y;
            const dz = pts[i].tz - c.z;
            const d2 = dx * dx + dy * dy + dz * dz;
            if (d2 < bd) {
              bd = d2;
              best = i;
            }
          }
          return best;
        };
        const ai = nearest(a);
        const bi = nearest(b);
        if (ai >= 0 && bi >= 0 && ai !== bi) out.push({ a: ai, b: bi, seed: pairSeed(ai, bi), long: true });
      }
    }
    return out;
  }

  /** Кадр: физика (вращение, морфинг, курсор, волны) и отрисовка. */
  frame(nowMs: number): void {
    if (this.last < 0) this.last = nowMs;
    const dt = Math.min(0.05, (nowMs - this.last) / 1000);
    this.last = nowMs;
    this.t += dt;
    const { w, h } = this.size();
    if (w === 0 || h === 0) return;
    const ctx = this.ctx;
    const th = THEME[this.params.theme];
    const P = this.params;

    // --- вращение и наклон камеры ---
    this.rotY += P.speed * dt * 0.55;
    const k = Math.min(1, dt * 2.4);
    this.tiltX += (this.targetTiltX + Math.sin(this.t * 0.13) * 0.035 - this.tiltX) * k;
    this.tiltZ += (this.targetTiltZ - this.tiltZ) * k;

    // --- морфинг ---
    let morphing = false;
    if (this.morphT < 1) {
      this.morphT = Math.min(1, this.morphT + (dt * 1000) / this.morphMs);
      morphing = true;
    }
    const me = easeInOutCubic(this.morphT);

    const cosY = Math.cos(this.rotY);
    const sinY = Math.sin(this.rotY);
    const cosX = Math.cos(this.tiltX);
    const sinX = Math.sin(this.tiltX);
    const cosZ = Math.cos(this.tiltZ);
    const sinZ = Math.sin(this.tiltZ);
    const F = 2.7;
    const scaleBase = Math.min(w, h) * 0.4;

    const sel = new Set(P.selected);
    const hasSel = sel.size > 0;

    // --- частицы: базовая позиция + поворот + перспектива ---
    for (const p of this.particles) {
      // морфинг: прямое линейное смешение «откуда → куда» с ease-in-out по времени
      if (morphing) {
        p.bx = p.fx + (p.tx - p.fx) * me;
        p.by = p.fy + (p.ty - p.fy) * me;
        p.bz = p.fz + (p.tz - p.fz) * me;
      } else {
        p.bx = p.tx;
        p.by = p.ty;
        p.bz = p.tz;
      }

      const x1 = p.bx * cosY + p.bz * sinY;
      const z1 = -p.bx * sinY + p.bz * cosY;
      const y1 = p.by;
      const y2 = y1 * cosX - z1 * sinX;
      const z2 = y1 * sinX + z1 * cosX;
      const x3 = x1 * cosZ - y2 * sinZ;
      const y3 = x1 * sinZ + y2 * cosZ;
      const z3 = z2;
      p.vX = x3;
      p.vY = y3;
      p.vz = z3;
      const s = F / (F - z3 * 0.92);
      p.s = s;
      p.sx = w / 2 + x3 * scaleBase * s + p.ox;
      p.sy = h / 2 - y3 * scaleBase * s + p.oy;

      // курсор: отталкивание с квадратичным затуханием, монотонно к нулю на границе
      // (сила ~5200 по CLICK-MAP: в радиусе ~160 px частицы заметно расступаются)
      if (this.cursor.active) {
        const dx = p.sx - p.ox - this.cursor.x;
        const dy = p.sy - p.oy - this.cursor.y;
        const d = Math.hypot(dx, dy);
        if (d < 160 && d > 0.5) {
          const fall = (1 - d / 160) ** 2;
          const a = 5200 * fall;
          p.vx += (dx / d) * a * dt;
          p.vy += (dy / d) * a * dt;
        }
      }
      // волны: кольцо от точки клика отталкивает достигнутые частицы
      for (const wv of this.waves) {
        const age = this.t - wv.t0;
        if (age > 1) continue;
        const radius = 24 + age * 620;
        const dx = p.sx - p.ox - wv.x;
        const dy = p.sy - p.oy - wv.y;
        const d = Math.hypot(dx, dy) || 1;
        const band = 1 - Math.min(1, Math.abs(d - radius) / 70);
        if (band > 0) {
          const push = band * (1 - age) * 7000;
          p.vx += (dx / d) * push * dt;
          p.vy += (dy / d) * push * dt;
        }
      }
      // пружина возврата: затухающие колебания, не расходятся
      const w0 = 11;
      const zeta = 0.72;
      p.vx += (-p.ox * w0 * w0 - 2 * zeta * w0 * p.vx) * dt;
      p.vy += (-p.oy * w0 * w0 - 2 * zeta * w0 * p.vy) * dt;
      p.ox = Math.max(-240, Math.min(240, p.ox + p.vx * dt));
      p.oy = Math.max(-240, Math.min(240, p.oy + p.vy * dt));
    }
    this.waves = this.waves.filter((wv) => this.t - wv.t0 <= 1);

    // --- фон и виньетка ---
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    const dpr = this.canvas.width / Math.max(1, w);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = th.bg;
    ctx.fillRect(0, 0, w, h);
    const vg = ctx.createRadialGradient(w / 2, h / 2, 10, w / 2, h / 2, Math.max(w, h) * 0.62);
    vg.addColorStop(0, rgba(ink(P.accent, th.inkDarken), 0.07));
    vg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, w, h);

    // --- связи ---
    const accentInk = ink(P.accent, th.inkDarken);
    this.rendered = { near: 0, long: 0 };
    for (const L of this.links) {
      if (L.seed >= P.linkDensity) continue;
      const pa = this.particles[L.a];
      const pb = this.particles[L.b];
      const focusNode = hasSel ? (sel.has(pa.node) ? pa.node : sel.has(pb.node) ? pb.node : -1) : -1;
      const focused = focusNode >= 0;
      if (L.long) {
        this.rendered.long++;
        // редкая длинная связь осколков: почти прозрачная, тонкая
        ctx.strokeStyle = rgba(accentInk, 0.05 + 0.05 * Math.sin(this.t * 0.7 + L.seed * 30));
        ctx.lineWidth = 0.6;
        ctx.beginPath();
        ctx.moveTo(pa.sx, pa.sy);
        ctx.lineTo(pb.sx, pb.sy);
        ctx.stroke();
        continue;
      }
      this.rendered.near++;
      const flicker = 0.72 + 0.28 * Math.sin(this.t * (0.5 + L.seed * 1.3) + L.seed * 40);
      let alpha: number;
      let color: string;
      let width = 0.8;
      let glow = false;
      let dash: number[] = [];
      if (focused) {
        // связь выделенного узла: мягкая, пульсирующая, «текущий» пунктир, слабое свечение
        const pulse = 0.15 + 0.27 * (0.5 + 0.5 * Math.sin(this.t * 2.1 + L.seed * 9));
        alpha = pulse * flicker;
        color = ink(this.data.nodes[focusNode].hue, th.inkDarken);
        width = 1.25;
        glow = th.inkDarken === 0;
        dash = [6, 7];
      } else {
        alpha = th.linkAlpha * flicker * (hasSel ? 0.38 : 1);
        color = accentInk;
      }
      // градиентная прозрачность: ярче у концов, прозрачнее в середине пролёта
      // (в светлой теме середина читаемее — тонкие линии не должны тонуть в белом)
      const midFactor = th.inkDarken > 0 ? 0.5 : 0.12;
      const g = ctx.createLinearGradient(pa.sx, pa.sy, pb.sx, pb.sy);
      g.addColorStop(0, rgba(color, alpha));
      g.addColorStop(0.5, rgba(color, alpha * midFactor));
      g.addColorStop(1, rgba(color, alpha));
      ctx.strokeStyle = g;
      ctx.lineWidth = width;
      ctx.setLineDash(dash);
      if (dash.length) ctx.lineDashOffset = -this.t * 26;
      if (glow) {
        ctx.shadowColor = rgba(color, 0.5);
        ctx.shadowBlur = 5;
      }
      ctx.beginPath();
      ctx.moveTo(pa.sx, pa.sy);
      ctx.lineTo(pb.sx, pb.sy);
      ctx.stroke();
      ctx.shadowBlur = 0;
    }
    ctx.setLineDash([]);

    // --- искры на стыках ломаного пучка ---
    for (const sp of this.sparks) {
      const s = F / (F - 0);
      const sx = w / 2 + sp.x * scaleBase * s;
      const sy = h / 2 - sp.y * scaleBase * s;
      const a = 0.55 + 0.4 * Math.sin(this.t * 3.1);
      ctx.fillStyle = rgba(accentInk, a);
      ctx.beginPath();
      ctx.arc(sx, sy, 1.7, 0, Math.PI * 2);
      ctx.fill();
    }

    // --- частицы (далёкие первыми) ---
    const order = this.particles.map((_, i) => i).sort(
      (a, b) => this.particles[a].vz - this.particles[b].vz,
    );
    for (const i of order) {
      const p = this.particles[i];
      const depthN = (p.vz + 1) / 2;
      const isSel = hasSel && sel.has(p.node);
      const hue = ink(this.data.nodes[p.node].hue, th.inkDarken);
      let alpha = th.alphaFloor + th.alphaSpan * depthN;
      if (hasSel && !isSel) alpha *= 0.42;
      let size = (1.5 + 1.5 * depthN) * p.s * th.sizeScale;
      if (isSel) size *= 1.45;
      if (isSel && th.inkDarken === 0) {
        // мягкое свечение ТОЛЬКО у выбранных узлов: радиальный градиент без контура
        const gr = ctx.createRadialGradient(p.sx, p.sy, 0, p.sx, p.sy, size * 3.4);
        gr.addColorStop(0, rgba(hue, 0.3 * alpha + 0.12));
        gr.addColorStop(1, rgba(hue, 0));
        ctx.fillStyle = gr;
        ctx.beginPath();
        ctx.arc(p.sx, p.sy, size * 3.4, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = rgba(hue, alpha);
      ctx.beginPath();
      ctx.arc(p.sx, p.sy, Math.max(0.6, size), 0, Math.PI * 2);
      ctx.fill();
    }

    // --- ударные волны ---
    for (const wv of this.waves) {
      const age = this.t - wv.t0;
      const radius = 24 + age * 620;
      ctx.strokeStyle = rgba(accentInk, 0.45 * (1 - age));
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(wv.x, wv.y, radius, 0, Math.PI * 2);
      ctx.stroke();
    }

    // --- кольцо-подсказка под курсором ---
    if (this.cursor.active) {
      ctx.strokeStyle = rgba(accentInk, 0.28);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(this.cursor.x, this.cursor.y, 26, 0, Math.PI * 2);
      ctx.stroke();
    }

    this.updateSnapshot();
  }

  /**
   * Снапшот для приборов от УЗЛОВ и МАТЕМАТИКИ сцены (не от осциллографа):
   * гистограммы глубины по узлам и моменты облака частиц последнего кадра
   * (центроид, ковариация → эллипс 1σ, энергия = нагрузка × напряжение × частицы).
   */
  private updateSnapshot(): void {
    const nodeCount = this.data.nodes.length;
    const snap = this.snapshot;
    for (const row of snap.hist) row.fill(0);
    const cnt = new Array<number>(nodeCount).fill(0);
    const sumX = new Array<number>(nodeCount).fill(0);
    const sumY = new Array<number>(nodeCount).fill(0);
    for (const p of this.particles) {
      const bin = Math.min(5, Math.floor((1 - (p.vz + 1) / 2) * 6));
      snap.hist[p.node][bin]++;
      cnt[p.node]++;
      sumX[p.node] += p.vX;
      sumY[p.node] += p.vY;
    }
    let histMax = 1;
    for (const row of snap.hist) for (const v of row) histMax = Math.max(histMax, v);
    snap.histMax = histMax;

    snap.centroids.length = 0;
    snap.ellipses.length = 0;
    snap.totalEnergy = 0;
    for (let k = 0; k < nodeCount; k++) {
      const m = Math.max(1, cnt[k]);
      const cx = sumX[k] / m;
      const cy = sumY[k] / m;
      let cxx = 0;
      let cyy = 0;
      let cxy = 0;
      for (const p of this.particles) {
        if (p.node !== k) continue;
        const dx = p.vX - cx;
        const dy = p.vY - cy;
        cxx += dx * dx;
        cyy += dy * dy;
        cxy += dx * dy;
      }
      cxx /= m;
      cyy /= m;
      cxy /= m;
      const tr = cxx + cyy;
      const det = Math.sqrt(Math.max(0, (cxx - cyy) * (cxx - cyy) / 4 + cxy * cxy));
      const l1 = Math.max(0.0004, tr / 2 + det);
      const l2 = Math.max(0.0004, tr / 2 - det);
      const angle = 0.5 * Math.atan2(2 * cxy, cxx - cyy);
      snap.centroids.push({ x: cx, y: cy });
      snap.ellipses.push({ rx: Math.sqrt(l1), ry: Math.sqrt(l2), angle });
      const nd = this.data.nodes[k];
      const e = nd.load * nd.voltage * cnt[k];
      snap.energies[k] = e;
      snap.totalEnergy += e;
    }
  }

  private size(): { w: number; h: number } {
    const r = this.canvas.getBoundingClientRect();
    const w = Math.round(r.width);
    const h = Math.round(r.height);
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const pw = Math.round(w * dpr);
    const ph = Math.round(h * dpr);
    if (this.canvas.width !== pw || this.canvas.height !== ph) {
      this.canvas.width = pw;
      this.canvas.height = ph;
    }
    return { w, h };
  }

  start(): void {
    const loop = (now: number): void => {
      this.frame(now);
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  destroy(): void {
    cancelAnimationFrame(this.raf);
  }
}
