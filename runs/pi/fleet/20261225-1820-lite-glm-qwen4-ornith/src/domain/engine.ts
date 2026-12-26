/**
 * engine.ts — SceneEngine: единственный владелец частиц, связей и времени сцены.
 * Законы — spec/MATH.md §2–§3: непрерывное вращение вокруг вертикальной оси,
 * управляемый наклон камеры с плавным доворотом, перспектива (дальше — мельче и
 * слабее, монотонно по глубине), морфинг топологий (длительность из data.json),
 * курсор (монотонное отталкивание, пружина с затухающими колебаниями),
 * ударная волна (~waveMs из data.json). Без React/DOM; все числа — из AppData.
 */

import type {
  AppData, ClusterStat, DepthHistograms, Link, NodeId, TopologyId, TopologyShape,
} from '../types';
import { buildTopology } from './topologies';
import { buildLinks, decimateLinks } from './links';
import { nodeAssignment } from './clusters';
import { clusterDepthHistograms, clusterStats } from './stats';

/** Состояние ударной волны для отрисовки (экранные координаты 0…1). */
export interface WaveView { x: number; y: number; radius: number; alpha: number; }

/** Базовая угловая скорость вращения, рад/с при множителе 1.00x. */
const BASE_SPIN = 0.9;
/** Расстояние камеры и фокус перспективного деления. */
const CAM_Z = 2.4;
const FOCAL = 1.15;
/** Радиус влияния курсора (экранные доли) и сила отталкивания. */
const CURSOR_R = 0.2;
const CURSOR_F = 2.6;
/** Пружина: жёсткость и демпфер — колебания затухают и не расходятся. */
const SPRING_K = 90;
const SPRING_C = 7.5;
/** Волна: максимальный радиус и полуширина кольца (экранные доли). */
const WAVE_R = 0.62;
const WAVE_BAND = 0.09;
const WAVE_F = 3.4;

/** Целевой наклон камеры (pitch, рад) под строку camera из data.json. */
const CAMERA_PITCH: Record<string, number> = {
  'slight-tilt': 0.16,
  'above-ring': 1.02,
  'near-top': 1.28,
  'along-axis': 0.34,
  'across-axis': 0.22,
  'into-root': 0.3,
  'slow-orbit': 0.28,
  'near-frontal': 0.1,
  'isometric': 0.58,
  'low-orbit': -0.28,
  'into-throat': -0.85,
};
const DEFAULT_PITCH = 0.3;

function smoothstep(t: number): number {
  return t * t * (3 - 2 * t);
}

export class SceneEngine {
  private readonly data: AppData;

  // геометрия
  private particleCount: number;
  private topologyId: TopologyId;
  private shapeA: TopologyShape;   // откуда морфируем (текущая база)
  private shapeB: TopologyShape;   // куда морфируем
  private morphMs: number;
  private morphT = 1;              // 1 = морфинг завершён
  private base: Float32Array;      // интерполированная база (xyz×P)
  private rot: Float32Array;       // база после вращения и наклона ( xyz×P)
  private lit: boolean[];

  // динамика
  private disp: Float32Array;      // смещение частиц от якоря (пружина/волна/курсор)
  private vel: Float32Array;

  // состояние сцены
  private angle = 0;
  private time = 0;
  private speed: number;
  private linkDensity: number;
  private pulseHz: number;
  private focus: Set<NodeId>;
  private linkCache: Link[];
  private nodeOf: Int32Array;

  // камера
  private pitch: number;
  private pitchTarget: number;

  // реакции
  private cursorActive = false;
  private cursorX = 0;
  private cursorY = 0;
  private waves: { x: number; y: number; born: number }[] = [];

  // кадр для отрисовки
  private screenX: Float32Array;
  private screenY: Float32Array;
  private scale: Float32Array;     // монотонна по глубине: ближе — больше
  private pulseValue = 0;

  constructor(data: AppData) {
    this.data = data;
    this.particleCount = data.scene.particleCount.default;
    const initial = data.presets[0]!; // стартовое состояние — из данных, не констант
    this.topologyId = initial.topology;
    this.speed = initial.speed;
    this.linkDensity = initial.linkDensity;
    this.pulseHz = initial.pulseHz;
    this.morphMs = data.scene.morphMs;
    this.focus = new Set();

    this.shapeA = this.buildShape(this.topologyId, this.particleCount);
    this.shapeB = this.shapeA;
    this.base = Float32Array.from(this.shapeA.positions);
    this.rot = new Float32Array(this.particleCount * 3);
    this.disp = new Float32Array(this.particleCount * 3);
    this.vel = new Float32Array(this.particleCount * 3);
    this.lit = this.shapeA.lit.slice();
    this.nodeOf = nodeAssignment(this.particleCount, data.nodes.length);
    this.linkCache = buildLinks(this.base, data.scene.cutoff, data.scene.maxPerNode);
    this.pitch = DEFAULT_PITCH;
    this.pitchTarget = this.cameraPitchFor(this.topologyId);

    this.screenX = new Float32Array(this.particleCount);
    this.screenY = new Float32Array(this.particleCount);
    this.scale = new Float32Array(this.particleCount);
    this.applyTransform();
  }

  // ── внутреннее ────────────────────────────────────────────────────────────

  private buildShape(id: TopologyId, count: number): TopologyShape {
    const meta = this.data.topologies.find((t) => t.id === id);
    return buildTopology(id, count, {
      recursionDepth: meta?.recursionDepth,
      jagged: meta?.jagged,
      litNodes: meta?.litNodes,
    });
  }

  private cameraPitchFor(id: TopologyId): number {
    const meta = this.data.topologies.find((t) => t.id === id);
    return meta ? CAMERA_PITCH[meta.camera] ?? DEFAULT_PITCH : DEFAULT_PITCH;
  }

  /** База → вращение вокруг Y → наклон камеры → перспективная проекция. */
  private applyTransform(): void {
    const ca = Math.cos(this.angle), sa = Math.sin(this.angle);
    const cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
    const p = this.particleCount;
    for (let i = 0; i < p; i++) {
      const x = this.base[i * 3] + this.disp[i * 3];
      const y = this.base[i * 3 + 1] + this.disp[i * 3 + 1];
      const z = this.base[i * 3 + 2] + this.disp[i * 3 + 2];
      // вращение вокруг вертикальной (Y) оси
      const rx = x * ca - z * sa;
      const rz = x * sa + z * ca;
      // наклон камеры вокруг X
      const ry = y * cp - rz * sp;
      const rz2 = y * sp + rz * cp;
      this.rot[i * 3] = rx;
      this.rot[i * 3 + 1] = ry;
      this.rot[i * 3 + 2] = rz2;
      // перспектива: больше rz2 — ближе к камере, мельче/ярче монотонно по глубине
      const s = FOCAL / (CAM_Z - rz2);
      this.scale[i] = s;
      this.screenX[i] = 0.5 + rx * s;
      this.screenY[i] = 0.5 - ry * s;
    }
  }

  private rebuildLinks(): void {
    const full = buildLinks(this.base, this.data.scene.cutoff, this.data.scene.maxPerNode);
    this.linkCache = decimateLinks(full, this.linkDensity);
  }

  // ── кадр ──────────────────────────────────────────────────────────────────

  /** Кадр: вращение, морфинг, пульс, курсор, волна, пружина. dt — секунды. */
  tick(dt: number): void {
    const step = Math.min(0.1, Math.max(0, dt));
    this.time += step;

    // вращение вокруг вертикальной оси, темп — ползунок (множитель из data)
    this.angle = (this.angle + this.speed * BASE_SPIN * step) % (Math.PI * 2);

    // плавный доворот камеры к целевому наклону топологии
    this.pitch += (this.pitchTarget - this.pitch) * Math.min(1, step * 3);

    // морфинг топологии: доли секунды, плавная кривая
    if (this.morphT < 1) {
      this.morphT = Math.min(1, this.morphT + (step * 1000) / Math.max(1, this.morphMs));
      const e = smoothstep(this.morphT);
      for (let i = 0; i < this.base.length; i++) {
        this.base[i] = this.shapeA.positions[i] + (this.shapeB.positions[i] - this.shapeA.positions[i]) * e;
      }
      for (let i = 0; i < this.lit.length; i++) {
        this.lit[i] = this.morphT < 0.5 ? this.shapeA.lit[i]! : this.shapeB.lit[i]!;
      }
      if (this.morphT >= 1) this.rebuildLinks();
    }

    // пульс сцены и осциллографа (приборы НЕ читает)
    this.pulseValue = 0.5 + 0.5 * Math.sin(Math.PI * 2 * this.pulseHz * this.time);

    this.applyTransform();

    // курсор: монотонное отталкивание — сила максимум у курсора, ноль на границе R
    if (this.cursorActive) {
      const p = this.particleCount;
      for (let i = 0; i < p; i++) {
        const dx = this.screenX[i] - this.cursorX;
        const dy = this.screenY[i] - this.cursorY;
        const d = Math.hypot(dx, dy);
        if (d < CURSOR_R && d > 1e-6) {
          const f = (CURSOR_F * (1 - d / CURSOR_R)) / d; // /d — нормаль «от курсора»
          this.vel[i * 3] += dx * f * step;
          this.vel[i * 3 + 1] += dy * f * step;
        }
      }
    }

    // ударные волны: кольцо расходится, частицы на кольце отталкиваются от центра
    const waveMs = this.data.scene.waveMs;
    this.waves = this.waves.filter((w) => this.time - w.born <= waveMs / 1000);
    for (const w of this.waves) {
      const age = (this.time - w.born) / (waveMs / 1000); // 0…1
      const radius = WAVE_R * smoothstep(age);
      const decay = (1 - age) * (1 - age);
      const p = this.particleCount;
      for (let i = 0; i < p; i++) {
        const dx = this.screenX[i] - w.x;
        const dy = this.screenY[i] - w.y;
        const d = Math.hypot(dx, dy);
        const off = Math.abs(d - radius);
        if (off < WAVE_BAND && d > 1e-6) {
          const f = (WAVE_F * decay * (1 - off / WAVE_BAND)) / d;
          this.vel[i * 3] += dx * f * step;
          this.vel[i * 3 + 1] += dy * f * step;
        }
      }
    }

    // пружина: мягкое возвращение к якорю, колебания затухают (демпфер > 0)
    const p = this.particleCount;
    for (let i = 0; i < p * 3; i++) {
      this.vel[i] += (-SPRING_K * this.disp[i] - SPRING_C * this.vel[i]) * step;
      this.disp[i] += this.vel[i] * step;
    }

    this.applyTransform();
  }

  // ── конфигурация ──────────────────────────────────────────────────────────

  /** Смена топологии — плавный морфинг, не рывок; камера доворачивается. */
  setTopology(id: TopologyId, morphMs: number): void {
    if (id === this.topologyId && this.morphT >= 1) return;
    this.topologyId = id;
    // из текущего интерполированного состояния — в новую фигуру
    const from: TopologyShape = { positions: Float32Array.from(this.base), lit: this.lit.slice() };
    this.shapeA = from;
    this.shapeB = this.buildShape(id, this.particleCount);
    this.morphMs = morphMs;
    this.morphT = 0;
    this.pitchTarget = this.cameraPitchFor(id);
  }

  /** Число частиц 60…400 из data: форма сохраняется, связи и приборы согласованы. */
  setParticleCount(n: number): void {
    const { min, max } = this.data.scene.particleCount;
    const count = Math.min(max, Math.max(min, Math.round(n)));
    if (count === this.particleCount) return;
    this.particleCount = count;
    const shape = this.buildShape(this.topologyId, count);
    this.shapeA = shape;
    this.shapeB = shape;
    this.morphT = 1;
    this.base = Float32Array.from(shape.positions);
    this.lit = shape.lit.slice();
    this.rot = new Float32Array(count * 3);
    this.disp = new Float32Array(count * 3);
    this.vel = new Float32Array(count * 3);
    this.screenX = new Float32Array(count);
    this.screenY = new Float32Array(count);
    this.scale = new Float32Array(count);
    this.nodeOf = nodeAssignment(count, this.data.nodes.length);
    this.rebuildLinks();
    this.applyTransform();
  }

  setSpeed(mult: number): void { this.speed = mult; }
  setPulseHz(hz: number): void { this.pulseHz = hz; }

  /** Плотность связей: равномерное прореживание, форма не перекашивается. */
  setLinkDensity(d: number): void {
    this.linkDensity = Math.min(1, Math.max(0, d));
    this.rebuildLinks();
  }

  /** Мультивыбор узлов; сцена не пересоздаётся. */
  setFocus(ids: NodeId[]): void {
    this.focus = new Set(ids);
  }

  // ── реакции ───────────────────────────────────────────────────────────────

  /** Экранные координаты курсора 0…1: отталкивание частиц. */
  cursorAt(x: number, y: number): void {
    this.cursorActive = true;
    this.cursorX = x;
    this.cursorY = y;
  }

  /** Курсор ушёл: пружина мягко возвращает частицы, колебания затухают. */
  leaveCursor(): void { this.cursorActive = false; }

  /** Клик по сцене: ударная волна ~waveMs; узлы НЕ выбирает. */
  applyWave(x: number, y: number): void {
    this.waves.push({ x, y, born: this.time });
  }

  // ── чтение для отрисовки и приборов ───────────────────────────────────────

  /** xyz×P текущего кадра (вращение + наклон + смещения). */
  positions(): Float32Array { return this.rot; }

  links(): Link[] { return this.linkCache; }

  isMorphing(): boolean { return this.morphT < 1; }

  /** Метки lit текущей фигуры (искры bundle-broken и др.). */
  litFlags(): boolean[] { return this.lit; }

  /** Значение пульса 0…1 (осциллограф CH1; приборы не читают). */
  pulse(): number { return this.pulseValue; }

  /** Экранные координаты и масштаб частиц для отрисовки (0…1; scale монотонен по глубине). */
  projected(): { x: Float32Array; y: Float32Array; scale: Float32Array } {
    return { x: this.screenX, y: this.screenY, scale: this.scale };
  }

  /** Состояния живых волн для отрисовки: radius — в экранных долях, alpha затухает. */
  wavesView(): WaveView[] {
    const waveS = this.data.scene.waveMs / 1000;
    return this.waves.map((w) => {
      const age = Math.min(1, (this.time - w.born) / waveS);
      const decay = (1 - age) * (1 - age);
      return { x: w.x, y: w.y, radius: WAVE_R * smoothstep(age), alpha: decay };
    });
  }

  /** Кольцо курсора: радиус влияния из той же константы, что и физика. */
  cursorView(): { x: number; y: number; radius: number } | null {
    return this.cursorActive ? { x: this.cursorX, y: this.cursorY, radius: CURSOR_R } : null;
  }

  /** Полосы эквалайзера: узлы × bins по глубине (базовый bin — из data/widgets). */
  clusterDepthHistograms(bins: 6 = 6): DepthHistograms {
    return clusterDepthHistograms(this.rot, this.nodeOf, this.data.nodes.map((n) => n.id), bins);
  }

  /** Точки локуса: моменты облака по узлам + энергия из данных узла. */
  clusterStats(): ClusterStat[] {
    return clusterStats(this.rot, this.nodeOf, this.data.nodes);
  }

  /** Выбранные узлы (для приборов: подсветка и «дыхание»). */
  focused(): NodeId[] { return [...this.focus]; }
}