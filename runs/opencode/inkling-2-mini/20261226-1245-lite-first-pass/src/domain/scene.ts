/**
 * Движок сцены (чистый TS, без React/DOM): вращение X/Y/Z, перспектива,
 * проекция, курсор-отталкивание, клик-волна (~0.7 с), морфинг 850 мс,
 * состояние частиц.
 *
 * Геометрия: частицы лежат в единичном кубе [-0.5, 0.5]³ (фигура вписана
 * по самому длинному измерению). Камера на z = -D (D ≈ 1.35) смотрит на
 * начало координат вдоль +z. Вращение — крен вокруг X (наклон камеры,
 * управляется топологией), авто-вращение вокруг Y (темп задаёт ползунок
 * скорости) и крен вокруг Z (управляется топологией).
 *
 * Глубина монотонна: ближе к камере — крупнее и ярче (scale и alpha
 * возрастают по closeness = 1 - depth01).
 *
 * Курсор отталкивает частицы в экранном пространстве (единичное поле,
 * центр в (0, 0)): сила максимальна у курсора и монотонно падает до нуля
 * на границе радиуса влияния (закон монотонности, не «скачком»). После
 * ухода курсора сдвинутые частицы мягко возвращаются на место — пружинная
 * динамика с затуханием, колебания не расходятся.
 *
 * Клик по сцене — ударная волна: кольцо расходится от точки клика, частицы
 * в кольце отталкиваются от центра волны; амплитуда затухает и исчезает
 * (~0.7 с).
 *
 * Смена топологии — плавный морфинг (~850 мс, ease-in-out) всех частиц к
 * новой раскладке + плавный доворот камеры к «своему» наклону топологии.
 */
import type { Vec3 } from './types';

export interface SceneParticle {
  /** Позиция покоя (целевая точка морфинга). */
  base: Vec3;
  /** Текущая позиция (интерполируется при морфинге). */
  pos: Vec3;
  /** Смещение в экранном пространстве (единичное поле). */
  offset: { x: number; y: number };
  /** Скорость пружины возврата. */
  vel: { x: number; y: number };
  /** Фаза мерцания (0..2π). */
  phase: number;
  /** Индекс кластера (0..nodeCount-1). */
  node: number;
}

export interface ProjectedParticle {
  /** Экранные координаты (единичное поле, центр (0,0), y вниз). */
  x: number;
  y: number;
  /** Вращённая z (для глубины; ближе = меньше). */
  z: number;
  /** 0 = ближе к камере, 1 = дальше (монотонно по z). */
  depth01: number;
  /** Перспективный масштаб (больше = ближе). */
  scale: number;
  /** Яркость 0.35..1 (больше = ближе). */
  alpha: number;
  /** Индекс кластера. */
  node: number;
}

export interface Wave {
  /** Центр волны в экранном пространстве (единичное поле). */
  x: number;
  y: number;
  /** Начало волны (мс от старта сессии). */
  t0: number;
  /** Длительность волны (мс). */
  duration: number;
}

export interface SceneOptions {
  /** Число частиц (параметр данных, не константа). */
  particleCount: number;
  /** Число узлов (8). */
  nodeCount: number;
  /** Длительность морфинга (мс). По умолчанию 850. */
  morphMs?: number;
  /** Длительность клик-волны (мс). По умолчанию 700. */
  waveDurationMs?: number;
  /** Радиус влияния курсора (единичное поле). По умолчанию 0.28. */
  cursorRadius?: number;
  /** Максимальное смещение частицы курсором (единичное поле). По умолчанию 0.09. */
  cursorForce?: number;
  /** Максимальное смещение частицы волной. По умолчанию 0.07. */
  waveForce?: number;
  /** Ширина кольца волны. По умолчанию 0.06. */
  waveBand?: number;
  /** Максимальный радиус волны (единичное поле). По умолчанию 1.35. */
  waveMaxRadius?: number;
  /** Расстояние камеры до сцены (D). По умолчанию 1.35. */
  cameraDistance?: number;
  /** Фокусное расстояние. По умолчанию 1.0. */
  focalLength?: number;
  /** Скорость вращения Y при speed=1 (радиан/с). По умолчанию 0.45. */
  rotationRate?: number;
  /** Жёсткость пружины возврата. По умолчанию 120. */
  springStiffness?: number;
  /** Затухание пружины. По умолчанию 6. */
  springDamping?: number;
}

/** ease-in-out кубический — морфинг и плавный доворот камеры. */
export function easeInOutCubic(t: number): number {
  if (t < 0.5) return 4 * t * t * t;
  return 1 - Math.pow(-2 * t + 2, 3) / 2;
}

/** ease-out кубический — кольцо волны. */
export function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - t, 3);
}

/** Детерминированная фаза мерцания частицы. */
function particlePhase(i: number): number {
  const s = Math.sin(i * 127.1) * 43758.5453;
  return (s - Math.floor(s)) * Math.PI * 2;
}

export class SceneEngine {
  particles: SceneParticle[] = [];
  nodeCount: number;

  /** Позиции в начале морфинга (null — морфинга нет). */
  private morphFrom: Vec3[] | null = null;
  /** Целевая раскладка (покоя). */
  private morphTo: Vec3[] = [];
  private morphStart = 0;
  morphDuration: number;

  /** Авто-вращение вокруг Y (радианы). */
  rotationY = 0;
  /** Управляемый наклон вокруг X (радианы) и его цель. */
  tiltX = 0;
  targetTiltX = 0;
  /** Крен вокруг Z (радианы) и его цель. */
  rollZ = 0;
  targetRollZ = 0;

  readonly waveDurationMs: number;
  readonly cursorRadius: number;
  readonly cursorForce: number;
  readonly waveForce: number;
  readonly waveBand: number;
  readonly waveMaxRadius: number;
  readonly cameraDistance: number;
  readonly focalLength: number;
  readonly rotationRate: number;
  readonly springStiffness: number;
  readonly springDamping: number;

  cursor = { x: 0, y: 0, active: false };
  wave: Wave | null = null;

  constructor(options: SceneOptions) {
    this.nodeCount = options.nodeCount;
    this.morphDuration = options.morphMs ?? 850;
    this.waveDurationMs = options.waveDurationMs ?? 700;
    this.cursorRadius = options.cursorRadius ?? 0.28;
    this.cursorForce = options.cursorForce ?? 0.09;
    this.waveForce = options.waveForce ?? 0.07;
    this.waveBand = options.waveBand ?? 0.06;
    this.waveMaxRadius = options.waveMaxRadius ?? 1.35;
    this.cameraDistance = options.cameraDistance ?? 1.35;
    this.focalLength = options.focalLength ?? 1.0;
    this.rotationRate = options.rotationRate ?? 0.45;
    this.springStiffness = options.springStiffness ?? 120;
    this.springDamping = options.springDamping ?? 6;
    this.reset([], [], 0);
  }

  /** Полная инициализация: пересоздаёт частицы и сбрасывает все динамики. */
  reset(points: Vec3[], nodeIndices: number[], nowMs: number): void {
    this.particles = points.map((p, i) => ({
      base: { x: p.x, y: p.y, z: p.z },
      pos: { x: p.x, y: p.y, z: p.z },
      offset: { x: 0, y: 0 },
      vel: { x: 0, y: 0 },
      phase: particlePhase(i),
      node: nodeIndices[i] ?? 0,
    }));
    this.morphFrom = null;
    this.morphTo = points.map((p) => ({ x: p.x, y: p.y, z: p.z }));
    this.morphStart = nowMs;
    this.wave = null;
    this.cursor = { x: 0, y: 0, active: false };
  }

  /**
   * Начинает плавный морфинг к новой раскладке.
   * Если число частиц изменилось — полная пересоздача (морфинг между
   * разными количествами не определён).
   */
  setTopology(points: Vec3[], nodeIndices: number[], nowMs: number): void {
    if (points.length !== this.particles.length) {
      this.reset(points, nodeIndices, nowMs);
      return;
    }
    this.morphFrom = this.particles.map((p) => ({ x: p.pos.x, y: p.pos.y, z: p.pos.z }));
    this.morphTo = points.map((p) => ({ x: p.x, y: p.y, z: p.z }));
    this.morphStart = nowMs;
    // Целевая позиция покоя = новая раскладка (base обновляется по мере морфинга).
    for (let i = 0; i < this.particles.length; i++) {
      this.particles[i].base = { x: this.morphTo[i].x, y: this.morphTo[i].y, z: this.morphTo[i].z };
    }
  }

  /** Целевой наклон камеры (крен X) и крен Z — управляются топологией. */
  setCameraTarget(tiltX: number, rollZ = 0): void {
    this.targetTiltX = tiltX;
    this.targetRollZ = rollZ;
  }

  /** Устанавливает курсор в экранном пространстве (единичное поле). */
  setCursor(x: number, y: number, active: boolean): void {
    this.cursor = { x, y, active };
  }

  /** Запускает ударную волну от точки (единичное поле). */
  triggerWave(x: number, y: number, nowMs: number): void {
    this.wave = { x, y, t0: nowMs, duration: this.waveDurationMs };
  }

  /**
   * Продвигает движок на dtMs при заданной скорости.
   * Возвращает текущее время (мс от старта сессии).
   */
  update(dtMs: number, speed: number, nowMs: number): void {
    const dt = Math.max(0, dtMs) / 1000;

    // Авто-вращение вокруг Y.
    this.rotationY += this.rotationRate * speed * dt;

    // Плавный доворот камеры к целевому наклону (экспоненциальное приближение).
    const camTau = 1 - Math.exp(-dtMs / 180);
    this.tiltX += (this.targetTiltX - this.tiltX) * camTau;
    this.rollZ += (this.targetRollZ - this.rollZ) * camTau;

    // Морфинг раскладок (ease-in-out, доли секунды).
    if (this.morphFrom && this.morphTo.length === this.particles.length) {
      const progress = (nowMs - this.morphStart) / this.morphDuration;
      if (progress >= 1) {
        for (let i = 0; i < this.particles.length; i++) {
          this.particles[i].pos = { x: this.morphTo[i].x, y: this.morphTo[i].y, z: this.morphTo[i].z };
        }
        this.morphFrom = null;
      } else {
        const e = easeInOutCubic(Math.max(0, progress));
        for (let i = 0; i < this.particles.length; i++) {
          const f = this.morphFrom[i];
          const t = this.morphTo[i];
          this.particles[i].pos = {
            x: f.x + (t.x - f.x) * e,
            y: f.y + (t.y - f.y) * e,
            z: f.z + (t.z - f.z) * e,
          };
        }
      }
    }

    // Волна: радиус растёт, амплитуда затухает.
    let waveRadius = -1;
    let waveAmplitude = 0;
    if (this.wave) {
      const progress = (nowMs - this.wave.t0) / this.wave.duration;
      if (progress >= 1) {
        this.wave = null;
      } else {
        waveRadius = easeOutCubic(Math.max(0, progress)) * this.waveMaxRadius;
        waveAmplitude = 1 - Math.max(0, progress);
      }
    }

    // Проекция — нужна для курсора/волны в экранном пространстве.
    const projected = this.project();

    // Суммарное целевое смещение (курсор + волна).
    const targets = new Array<{ x: number; y: number }>(this.particles.length);
    for (let i = 0; i < this.particles.length; i++) {
      targets[i] = { x: 0, y: 0 };
    }

    // Курсор-отталкивание (монотонно падает к границе радиуса).
    if (this.cursor.active) {
      for (let i = 0; i < projected.length; i++) {
        const p = projected[i];
        const dx = p.x - this.cursor.x;
        const dy = p.y - this.cursor.y;
        const d = Math.hypot(dx, dy);
        if (d >= this.cursorRadius) continue;
        const f = Math.pow(1 - d / this.cursorRadius, 2);
        const inv = 1 / Math.max(d, 1e-3);
        const nx = dx * inv;
        const ny = dy * inv;
        const len = Math.hypot(nx, ny);
        const ux = nx / (len || 1);
        const uy = ny / (len || 1);
        targets[i].x += ux * f * this.cursorForce;
        targets[i].y += uy * f * this.cursorForce;
      }
    }

    // Клик-волна: частицы в кольце отталкиваются от центра волны.
    if (this.wave && waveRadius >= 0) {
      const w = this.wave;
      for (let i = 0; i < projected.length; i++) {
        const p = projected[i];
        const dx = p.x - w.x;
        const dy = p.y - w.y;
        const d = Math.hypot(dx, dy);
        const ringDist = d - waveRadius;
        if (Math.abs(ringDist) >= this.waveBand) continue;
        const f = waveAmplitude * Math.exp(-((ringDist / this.waveBand) * (ringDist / this.waveBand)));
        const inv = 1 / Math.max(d, 1e-3);
        const nx = dx * inv;
        const ny = dy * inv;
        const len = Math.hypot(nx, ny);
        const ux = nx / (len || 1);
        const uy = ny / (len || 1);
        targets[i].x += ux * f * this.waveForce;
        targets[i].y += uy * f * this.waveForce;
      }
    }

    // Пружинный возврат: колебания затухают, не расходятся.
    const k = this.springStiffness;
    const damp = Math.exp(-this.springDamping * dt);
    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      const t = targets[i];
      p.vel.x += (t.x - p.offset.x) * k * dt;
      p.vel.y += (t.y - p.offset.y) * k * dt;
      p.vel.x *= damp;
      p.vel.y *= damp;
      p.offset.x += p.vel.x * dt;
      p.offset.y += p.vel.y * dt;
      // Потолок смещения — частицы не убегают за пределы поля.
      const mag = Math.hypot(p.offset.x, p.offset.y);
      if (mag > 0.3) {
        p.offset.x *= 0.3 / mag;
        p.offset.y *= 0.3 / mag;
        p.vel.x *= 0.5;
        p.vel.y *= 0.5;
      }
    }
  }

  /**
   * Проекция текущих позиций: вращение X (наклон) → Y (спин) → Z (крен),
   * перспектива (камера на z = -D), глубина → масштаб/яркость.
   * Возвращает экранные координаты (с учётом смещения курсора/волны).
   */
  project(): ProjectedParticle[] {
    const cosY = Math.cos(this.rotationY);
    const sinY = Math.sin(this.rotationY);
    const cosX = Math.cos(this.tiltX);
    const sinX = Math.sin(this.tiltX);
    const cosZ = Math.cos(this.rollZ);
    const sinZ = Math.sin(this.rollZ);
    const out: ProjectedParticle[] = new Array(this.particles.length);

    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      const x = p.pos.x;
      const y = p.pos.y;
      const z = p.pos.z;

      // Вращение вокруг X (наклон камеры).
      const y1 = y * cosX - z * sinX;
      const z1 = y * sinX + z * cosX;
      // Вращение вокруг Y (авто-спин).
      const x2 = x * cosY + z1 * sinY;
      const z2 = -x * sinY + z1 * cosY;
      // Вращение вокруг Z (крен).
      const x3 = x2 * cosZ - y1 * sinZ;
      const y3 = x2 * sinZ + y1 * cosZ;

      // Перспектива: камера на z = -D смотрит вдоль +z.
      const distance = this.cameraDistance + z2;
      const scale = this.focalLength / distance;
      const depth01 = Math.max(0, Math.min(1, (z2 + 0.5) / 1.0));
      const alpha = 0.35 + 0.65 * (1 - depth01);

      out[i] = {
        x: x3 * scale + p.offset.x,
        y: y3 * scale + p.offset.y,
        z: z2,
        depth01,
        scale,
        alpha,
        node: p.node,
      };
    }
    return out;
  }

  /** Состояние волны (null — волны нет). */
  waveState(nowMs: number): { radius: number; amplitude: number; x: number; y: number } | null {
    if (!this.wave) return null;
    const progress = (nowMs - this.wave.t0) / this.wave.duration;
    if (progress >= 1) return null;
    return {
      radius: easeOutCubic(Math.max(0, progress)) * this.waveMaxRadius,
      amplitude: 1 - Math.max(0, progress),
      x: this.wave.x,
      y: this.wave.y,
    };
  }

  /** Промежуточные позиции покоя (для приборов/связей до проекции). */
  restPositions(): Vec3[] {
    return this.particles.map((p) => ({ x: p.base.x, y: p.base.y, z: p.base.z }));
  }
}
