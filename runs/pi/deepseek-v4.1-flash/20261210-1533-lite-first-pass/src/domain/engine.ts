/**
 * Движок сцены: частицы, повороты X/Y/Z, перспектива, связи, реакции и статистика кадра.
 *
 * Почему класс, а не React-компонент: сцена живёт в requestAnimationFrame и обновляется 60 раз
 * в секунду. Держать её в состоянии React — значит перерисовывать разметку на каждый кадр;
 * поэтому движок мутабельный, а React только передаёт ему параметры и забирает статистику.
 *
 * Вся математика поворотов и перспективы — своя (матрицы Y→X, деление на глубину), без 3D-движков.
 */

import type { ClusterStat, NodeDatum, SceneFrame, SceneParams, TopologyDatum } from '../types';
import { buildTopology } from './topologies';
import { buildLinks, isLinkVisible } from './links';
import { hsl, rgba, scaleColor, type RGB } from './color';

/** Ограничения движка: сколько связей хранить и как быстро гаснут волны. */
interface EngineSettings {
  morphMs: number;
  perspective: number;
  sphereRadius: number;
  linkMaxPerNode: number;
}

/** Волна от клика: точка в нормализованных координатах сцены и возраст 0…1. */
interface Wave {
  x: number;
  y: number;
  age: number;
}

/** Размер канвы в CSS-пикселях. */
interface Size {
  width: number;
  height: number;
}

const TAU = Math.PI * 2;

/** Плавная кривая морфинга: разгон и торможение, без рывка в конце. */
function easeInOut(t: number): number {
  const x = Math.max(0, Math.min(1, t));
  return x < 0.5 ? 2 * x * x : 1 - 2 * (1 - x) * (1 - x);
}

/**
 * Движок сцены: держит частицы, связи, камеру и считает статистику последнего кадра.
 */
export class SceneEngine {
  private nodes: NodeDatum[] = [];
  private settings: EngineSettings;
  private topology: TopologyDatum;
  private params: SceneParams;

  private size: Size = { width: 640, height: 480 };

  private count = 0;
  private base!: Float32Array;
  private target!: Float32Array;
  private from!: Float32Array;
  private disp!: Float32Array;
  private vel!: Float32Array;
  private nodeOf!: Int32Array;

  private linkA: Int32Array = new Int32Array(0);
  private linkB: Int32Array = new Int32Array(0);
  private linkPhase: Float32Array = new Float32Array(0);

  private yaw = 0;
  private pitch: number;
  private pitchTarget: number;
  private morph = 1;
  private morphDur: number;
  private time = 0;
  private pulsePhase = 0;

  private waves: Wave[] = [];
  private pointer: { x: number; y: number; active: boolean } = { x: 0, y: 0, active: false };

  private sx!: Float32Array;
  private sy!: Float32Array;
  private depth!: Float32Array;
  private screenScale!: Float32Array;

  private backgroundCache: HTMLCanvasElement | null = null;
  private backgroundKey = '';
  private accent: RGB = { r: 0, g: 240, b: 255 };
  private theme: 'dark' | 'light' = 'dark';
  private selected: boolean[] = [];

  frame: SceneFrame = {
    clusters: [],
    depthHist: [],
    depthMax: 1,
    selected: [],
    yaw: 0,
    pitch: 0,
  };

  /**
   * @param nodes узлы ядра из данных
   * @param topology стартовая топология (база — сфера)
   * @param settings ограничения сцены (морфинг, перспектива, история)
   * @param params стартовые параметры (частицы, скорость, плотность, частота)
   */
  constructor(
    nodes: NodeDatum[],
    topology: TopologyDatum,
    settings: EngineSettings,
    params: SceneParams,
  ) {
    this.nodes = nodes;
    this.topology = topology;
    this.settings = settings;
    this.params = params;
    this.pitch = topology.cameraPitch;
    this.pitchTarget = topology.cameraPitch;
    this.morphDur = settings.morphMs / 1000;
    this.allocate(params.particleCount);
    this.rebuildTargets();
    this.finishMorph();
  }

  /** Подменяет данные узлов (они приходят асинхронно из JSON). */
  setNodes(nodes: NodeDatum[]): void {
    this.nodes = nodes.length ? nodes : this.nodes;
  }

  /** Задаёт размер канвы (CSS-пиксели): пересчёт проекции без пересоздания частиц. */
  resize(width: number, height: number): void {
    this.size = { width: Math.max(1, width), height: Math.max(1, height) };
  }

  /** Акцентный цвет: им красятся связи, волна, кольцо курсора и фоновое свечение. */
  setAccent(color: RGB): void {
    this.accent = color;
  }

  /** Тема: в светлой «чернила» темнее и без неонового гало. */
  setTheme(theme: 'dark' | 'light'): void {
    this.theme = theme;
  }

  /** Курсор над сценой; `null` — курсор ушёл (сила обнуляется, частицы возвращаются пружиной). */
  setPointer(x: number | null, y: number | null): void {
    if (x === null || y === null) {
      this.pointer.active = false;
      return;
    }
    this.pointer = { x, y, active: true };
  }

  /** Ударная волна от клика: кольцо расходится по частицам и затухает. */
  pushWave(x: number, y: number): void {
    this.waves.push({ x, y, age: 0 });
    if (this.waves.length > 6) this.waves.shift();
  }

  /**
   * Обновляет параметры сцены.
   *
   * Смена топологии и числа частиц запускает морфинг (частицы перетекают), а не мгновенную подмену;
   * смена скорости/плотности/частоты применяется без пересоздания канвы.
   * @param next новые параметры целиком
   */
  setParams(next: SceneParams): void {
    const countChanged = next.particleCount !== this.params.particleCount;
    const topologyChanged = next.topologyId !== this.params.topologyId;
    const previousCount = this.params.particleCount;
    this.params = next;
    this.selected = this.nodes.map((_, index) => next.selectedNodes.includes(index));

    if (countChanged) {
      this.resample(previousCount, next.particleCount);
      this.allocate(next.particleCount);
      this.rebuildTargets();
      this.startMorph();
    } else if (topologyChanged) {
      this.rebuildTargets();
      this.startMorph();
    }
  }

  /**
   * Задаёт топологию (параметры камеры и порога связей приходят из данных).
   *
   * Если топология та же — меняется только цель наклона камеры: слайдеры не должны запускать
   * лишний морфинг на каждом движении.
   */
  setTopology(topology: TopologyDatum): void {
    if (topology.id === this.topology.id) {
      this.topology = topology;
      this.pitchTarget = topology.cameraPitch;
      return;
    }
    this.topology = topology;
    this.pitchTarget = topology.cameraPitch;
    this.rebuildTargets();
    this.startMorph();
  }

  /** Сколько связей реально построено — для проверок приёмки и подписи приборов. */
  get linkCount(): number {
    return this.linkA.length;
  }

  /** Текущее число частиц (параметр, а не константа). */
  get particleCount(): number {
    return this.count;
  }

  /** Раскладка частиц по узлам: непрерывные блоки индексов. */
  private clusterOf(index: number): number {
    const clusters = Math.max(1, this.nodes.length);
    return Math.min(clusters - 1, Math.floor((index * clusters) / this.count));
  }

  /** Выделяет массивы под новое число частиц, сохраняя смещения взаимодействия по индексу. */
  private allocate(count: number): void {
    const nextBase = new Float32Array(count * 3);
    const nextDisp = new Float32Array(count * 3);
    const nextVel = new Float32Array(count * 3);
    const carry = Math.min(count, this.count);
    for (let i = 0; i < carry * 3; i++) {
      nextBase[i] = this.base ? this.base[i] : 0;
      nextDisp[i] = this.disp ? this.disp[i] : 0;
      nextVel[i] = this.vel ? this.vel[i] : 0;
    }
    this.base = nextBase;
    this.disp = nextDisp;
    this.vel = nextVel;
    this.target = new Float32Array(count * 3);
    this.from = new Float32Array(count * 3);
    this.sx = new Float32Array(count);
    this.sy = new Float32Array(count);
    this.depth = new Float32Array(count);
    this.screenScale = new Float32Array(count);
    this.nodeOf = new Int32Array(count);
    this.count = count;
    for (let i = 0; i < count; i++) this.nodeOf[i] = this.clusterOf(i);
  }

  /** Пересчитывает раскладку целевой топологии под текущее число частиц. */
  private rebuildTargets(): void {
    const positions = buildTopology(this.topology.id, this.count);
    this.target.set(positions);
    for (let i = 0; i < this.count; i++) this.nodeOf[i] = this.clusterOf(i);
  }

  /** Перекладывает текущие позиции на новое число частиц, чтобы при смене N форма не прыгала. */
  private resample(fromCount: number, toCount: number): void {
    if (!this.base || fromCount === 0) return;
    const next = new Float32Array(toCount * 3);
    for (let i = 0; i < toCount; i++) {
      const src = Math.min(fromCount - 1, Math.floor((i * fromCount) / toCount));
      next[i * 3] = this.base[src * 3];
      next[i * 3 + 1] = this.base[src * 3 + 1];
      next[i * 3 + 2] = this.base[src * 3 + 2];
    }
    this.base = next;
    this.disp = new Float32Array(toCount * 3);
    this.vel = new Float32Array(toCount * 3);
    this.count = toCount;
  }

  /** Запускает морфинг: запоминает стартовую раскладку и обнуляет прогресс. */
  private startMorph(): void {
    this.from.set(this.base);
    this.morph = 0;
    this.rebuildLinks();
  }

  /** Завершает морфинг мгновенно (первый кадр после старта). */
  private finishMorph(): void {
    this.base.set(this.target);
    this.morph = 1;
    this.rebuildLinks();
  }

  /** Пересобирает связи по целевой раскладке: рисунок связей — свойство формы. */
  private rebuildLinks(): void {
    const links = buildLinks(
      this.target,
      this.count,
      this.topology.linkCutoff,
      Math.min(this.topology.maxLinks, this.settings.linkMaxPerNode),
    );
    this.linkA = links.a;
    this.linkB = links.b;
    this.linkPhase = links.phase;
  }

  /**
   * Шаг симуляции.
   * @param dt секунды с прошлого кадра (ограничены снаружи)
   */
  tick(dt: number): void {
    this.time += dt;
    this.pulsePhase += dt * this.params.pulseHz;
    this.yaw += dt * this.params.speed * 0.55;

    // Камера догоняет «свой» наклон топологии плавно, а не прыжком.
    this.pitch += (this.pitchTarget - this.pitch) * Math.min(1, dt * 2.4);

    if (this.morph < 1) {
      this.morph = Math.min(1, this.morph + dt / this.morphDur);
      if (this.morph >= 1) this.rebuildLinks();
    }
    const t = easeInOut(this.morph);
    for (let i = 0; i < this.count * 3; i++) {
      this.base[i] = this.from[i] + (this.target[i] - this.from[i]) * t;
    }

    // Силы считаются по проекции прошлого кадра, затем позиции проецируются заново:
    // так отталкивание и волна попадают в кадр сразу, а не с задержкой на кадр.
    this.applyForces(dt);
    this.project();
    for (const wave of this.waves) wave.age += dt / 1.1;
    this.waves = this.waves.filter((wave) => wave.age < 1);
    this.updateFrame();
  }

  /** Масштаб мира в пиксели: фигура вписана в куб ~1 и занимает заметную часть канвы. */
  private sceneScale(): number {
    return Math.min(this.size.width, this.size.height) * this.settings.sphereRadius * 0.95;
  }

  /** Поворот X/Y + перспектива: ближние частицы крупнее и ярче, дальние тише. */
  private project(): void {
    const w = this.size.width;
    const h = this.size.height;
    const scale = this.sceneScale();
    const persp = this.settings.perspective;
    const cosY = Math.cos(this.yaw);
    const sinY = Math.sin(this.yaw);
    const cosP = Math.cos(this.pitch);
    const sinP = Math.sin(this.pitch);
    for (let i = 0; i < this.count; i++) {
      const bx = this.base[i * 3] + this.disp[i * 3];
      const by = this.base[i * 3 + 1] + this.disp[i * 3 + 1];
      const bz = this.base[i * 3 + 2] + this.disp[i * 3 + 2];
      const x1 = bx * cosY - bz * sinY;
      const z1 = bx * sinY + bz * cosY;
      const y1 = by * cosP - z1 * sinP;
      const z2 = by * sinP + z1 * cosP;
      const k = (scale * persp) / (persp + z2);
      this.sx[i] = w / 2 + x1 * k;
      this.sy[i] = h / 2 + y1 * k;
      this.depth[i] = z2;
      this.screenScale[i] = k;
    }
  }

  /**
   * Отталкивание курсором, пружина возврата и ударные волны.
   *
   * Сила курсора считается в пикселях кадра по канону `(1-d/R)²·F/d` и переводится в мировые
   * единицы. Два ограничителя обязательны: у самого курсора `F/d` уходит в бесконечность
   * (курсор «сдувал» частицы из кадра), а накопленное смещение ограничено, чтобы фигура
   * оставалась читаемой при любом движении мыши.
   */
  private applyForces(dt: number): void {
    const stiffness = 3.4;
    const damping = 2 * Math.sqrt(stiffness) * 0.92;
    const minSide = Math.min(this.size.width, this.size.height);
    const radius = Math.min(160, minSide * 0.34);
    const worldPerPixel = 1 / this.sceneScale();
    const cx = this.size.width / 2;
    const cy = this.size.height / 2;
    // Нижний предел расстояния: у самого курсора сила не растёт безгранично, но остаётся
    // заметной — касание мышью должно ощутимо раздвигать частицы (revision #4).
    const pointerMin = Math.max(26, radius * 0.32);
    const maxDisp = 0.26;

    for (let i = 0; i < this.count; i++) {
      let fx = 0;
      let fy = 0;

      if (this.pointer.active) {
        const dx = this.sx[i] - this.pointer.x;
        const dy = this.sy[i] - this.pointer.y;
        const d = Math.hypot(dx, dy);
        if (d < radius) {
          // Монотонно: сила растёт к курсору и плавно падает до нуля на границе радиуса,
          // но не выше предела у самого курсора.
          const falloff = (1 - d / radius) * (1 - d / radius);
          const f = (falloff * 5200 * 5) / Math.max(d, pointerMin);
          const nx = d > 0.0001 ? dx / d : 0;
          const ny = d > 0.0001 ? dy / d : 0;
          fx += nx * f * worldPerPixel;
          fy += ny * f * worldPerPixel;
        }
      }

      for (const wave of this.waves) {
        const dx = (this.sx[i] - cx) / (minSide / 2) - wave.x;
        const dy = (this.sy[i] - cy) / (minSide / 2) - wave.y;
        const d = Math.hypot(dx, dy);
        const r = wave.age * 0.95;
        if (Math.abs(d - r) < 0.09 && d > 0.001) {
          const f = ((1 - wave.age) * 2.2) / d;
          fx += dx * f;
          fy += dy * f;
        }
      }

      const px = this.disp[i * 3];
      const py = this.disp[i * 3 + 1];
      let vx = this.vel[i * 3];
      let vy = this.vel[i * 3 + 1];
      vx += (-stiffness * px - damping * vx + fx) * dt;
      vy += (-stiffness * py - damping * vy + fy) * dt;
      this.vel[i * 3] = vx;
      this.vel[i * 3 + 1] = vy;
      this.disp[i * 3] = Math.max(-maxDisp, Math.min(maxDisp, px + vx * dt));
      this.disp[i * 3 + 1] = Math.max(-maxDisp, Math.min(maxDisp, py + vy * dt));
    }
  }

  /** Моменты облака по кластерам и гистограмма глубин для эквалайзера. */
  private updateFrame(): void {
    const clusters = Math.max(1, this.nodes.length);
    const hist: number[][] = Array.from({ length: clusters }, () => new Array<number>(6).fill(0));
    const sumX = new Array<number>(clusters).fill(0);
    const sumY = new Array<number>(clusters).fill(0);
    const sumXX = new Array<number>(clusters).fill(0);
    const sumYY = new Array<number>(clusters).fill(0);
    const sumXY = new Array<number>(clusters).fill(0);
    const counts = new Array<number>(clusters).fill(0);
    const inv = 1 / Math.min(this.size.width, this.size.height);
    let depthMax = 1;

    for (let i = 0; i < this.count; i++) {
      const node = this.nodeOf[i];
      const ux = (this.sx[i] - this.size.width / 2) * inv;
      const uy = (this.sy[i] - this.size.height / 2) * inv;
      sumX[node] += ux;
      sumY[node] += uy;
      sumXX[node] += ux * ux;
      sumYY[node] += uy * uy;
      sumXY[node] += ux * uy;
      counts[node] += 1;
      // Бин 0 — ближайшие к камере ноты узла, дальше по возрастанию глубины.
      const depthNorm = Math.max(0, Math.min(0.999, (0.6 - this.depth[i]) / 1.2));
      const bin = Math.min(5, Math.floor(depthNorm * 6));
      hist[node][bin] += 1;
    }

    const result: ClusterStat[] = [];
    for (let node = 0; node < clusters; node++) {
      const n = Math.max(1, counts[node]);
      const mx = sumX[node] / n;
      const my = sumY[node] / n;
      const cxx = sumXX[node] / n - mx * mx;
      const cyy = sumYY[node] / n - my * my;
      const cxy = sumXY[node] / n - mx * my;
      const half = (cxx + cyy) / 2;
      const disc = Math.sqrt(Math.max(0, half * half - (cxx * cyy - cxy * cxy)));
      const l1 = Math.max(0, half + disc);
      const l2 = Math.max(0, half - disc);
      const datum = this.nodes[node];
      const energy = (datum ? datum.load * datum.voltage : 0) * counts[node];
      result.push({
        nodeIndex: node,
        hue: datum ? datum.hue : 200,
        count: counts[node],
        energy,
        centroid: { x: mx, y: my },
        rms: Math.sqrt(Math.max(0, cxx + cyy)),
        major: Math.sqrt(l1),
        minor: Math.sqrt(l2),
        angle: 0.5 * Math.atan2(2 * cxy, cxx - cyy),
      });
      for (let bin = 0; bin < 6; bin++) depthMax = Math.max(depthMax, hist[node][bin]);
    }

    this.frame = {
      clusters: result,
      depthHist: hist,
      depthMax,
      selected: this.selected.slice(),
      yaw: this.yaw,
      pitch: this.pitch,
    };
  }

  /** Цвет узла с поправкой на тему: в светлой — тёмные чернила вместо неона. */
  private nodeColor(hue: number, alpha = 1, light = false): string {
    if (this.theme === 'light') {
      return hsl(hue, light ? 0.72 : 0.58, light ? 0.42 : 0.34, alpha);
    }
    return hsl(hue, light ? 0.9 : 0.6, light ? 0.72 : 0.6, alpha);
  }

  /** Цвет акцента с поправкой на тему. */
  private accentColor(alpha = 1): string {
    const color = this.theme === 'light' ? scaleColor(this.accent, 0.45) : this.accent;
    return rgba(color, alpha);
  }

  /**
   * Рисует кадр: фон, свечение, связи, частицы, кольцо курсора и волны.
   * @param ctx 2D-контекст канвы сцены
   */
  draw(ctx: CanvasRenderingContext2D): void {
    const { width, height } = this.size;
    ctx.save();
    ctx.clearRect(0, 0, width, height);

    ctx.drawImage(this.background(), 0, 0, width, height);

    this.drawLinks(ctx);
    this.drawParticles(ctx);
    this.drawCursor(ctx);
    this.drawWaves(ctx);
    ctx.restore();
  }

  /**
   * Фон и свечение кэшируются в offscreen-канву.
   *
   * Почему: два полноэкранных радиальных градиента на каждый кадр — это миллионы пикселей
   * заливки в секунду при неизменной картинке. Канва пересоздаётся только при смене размера,
   * темы или акцента.
   */
  private background(): HTMLCanvasElement {
    const { width, height } = this.size;
    const key = `${Math.round(width)}x${Math.round(height)}|${this.theme}|${this.accent.r},${this.accent.g},${this.accent.b}`;
    if (this.backgroundCache && this.backgroundKey === key) return this.backgroundCache;

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width));
    canvas.height = Math.max(1, Math.round(height));
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const base = ctx.createRadialGradient(
        width / 2,
        height / 2,
        0,
        width / 2,
        height / 2,
        Math.max(width, height) * 0.62,
      );
      if (this.theme === 'light') {
        base.addColorStop(0, 'rgba(238,243,249,1)');
        base.addColorStop(1, 'rgba(228,235,243,1)');
      } else {
        base.addColorStop(0, 'rgba(10,13,20,1)');
        base.addColorStop(1, 'rgba(5,7,11,1)');
      }
      ctx.fillStyle = base;
      ctx.fillRect(0, 0, width, height);

      const glow = ctx.createRadialGradient(width / 2, height / 2, 0, width / 2, height / 2, Math.max(width, height) * 0.5);
      glow.addColorStop(0, this.accentColor(this.theme === 'light' ? 0.08 : 0.2));
      glow.addColorStop(1, this.accentColor(0));
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, width, height);
    }
    this.backgroundCache = canvas;
    this.backgroundKey = key;
    return canvas;
  }

  /**
   * Связи: только близкие, «ярче у концов, прозрачно в середине», мерцание, мягкий фокус узла.
   *
   * Почему пакетно: `createLinearGradient` на каждую связь — самая дорогая операция кадра
   * (на 400 частицах это сотни градиентов каждый кадр). Вместо этого связи собираются в шесть
   * групп (3 фазы мерцания × 2 диапазона глубины) и рисуются двумя батчами на группу:
   * середина — почти прозрачная, короткие концы у частиц — яркие. Картинка та же, вызовов
   * отрисовки в десятки раз меньше.
   */
  private drawLinks(ctx: CanvasRenderingContext2D): void {
    const anySelected = this.selected.some(Boolean);
    const density = this.params.density;
    const light = this.theme === 'light';
    const themeGain = light ? 3.4 : 1;
    const pulse = 0.5 + 0.5 * Math.sin(this.pulsePhase * TAU * 0.35);
    const dim = anySelected ? 0.45 : 1;
    const groups = 6;
    const middles: Path2D[] = [];
    const ends: Path2D[] = [];
    for (let g = 0; g < groups; g++) {
      middles.push(new Path2D());
      ends.push(new Path2D());
    }
    const focus: { x1: number; y1: number; x2: number; y2: number; alpha: number; hue: number }[] = [];

    for (let k = 0; k < this.linkA.length; k++) {
      if (!isLinkVisible(k, density)) continue;
      const i = this.linkA[k];
      const j = this.linkB[k];
      const x1 = this.sx[i];
      const y1 = this.sy[i];
      const x2 = this.sx[j];
      const y2 = this.sy[j];
      const length = Math.hypot(x2 - x1, y2 - y1);
      if (length < 1.2) continue;

      const nodeI = this.nodeOf[i];
      if (this.selected[nodeI] || this.selected[this.nodeOf[j]]) {
        const alpha = (0.34 + 0.14 * Math.sin(this.time * 1.8 + this.linkPhase[k] * TAU)) * (0.6 + 0.4 * pulse);
        const hue = this.nodes[nodeI] ? this.nodes[nodeI].hue : 200;
        focus.push({ x1, y1, x2, y2, alpha: Math.min(0.5, alpha), hue });
        continue;
      }

      const depthAvg = (this.depth[i] + this.depth[j]) * 0.5;
      const depthBucket = depthAvg < 0 ? 1 : 0;
      const flicker = 0.72 + 0.28 * Math.sin(this.time * 1.3 + this.linkPhase[k] * TAU);
      const phaseBucket = Math.min(2, Math.max(0, Math.floor(((flicker - 0.7) / 0.3) * 3)));
      const group = phaseBucket * 2 + depthBucket;

      middles[group].moveTo(x1, y1);
      middles[group].lineTo(x2, y2);
      const reach = Math.min(9, length * 0.3);
      const dx = (x2 - x1) / length;
      const dy = (y2 - y1) / length;
      ends[group].moveTo(x1, y1);
      ends[group].lineTo(x1 + dx * reach, y1 + dy * reach);
      ends[group].moveTo(x2, y2);
      ends[group].lineTo(x2 - dx * reach, y2 - dy * reach);
    }

    ctx.lineCap = 'round';
    ctx.lineWidth = 0.95;
    for (let g = 0; g < groups; g++) {
      const phase = 0.75 + (g % 3) * 0.11;
      const depthFactor = g % 2 === 0 ? 1 : 0.55;
      const alpha = Math.min(1, 0.55 * phase * depthFactor * themeGain * dim);
      ctx.strokeStyle = this.accentColor(alpha * 0.3);
      ctx.stroke(middles[g]);
      ctx.strokeStyle = this.accentColor(alpha);
      ctx.stroke(ends[g]);
    }

    // Связи выбранных узлов — мягкий пульсирующий пунктир со свечением (их немного).
    for (const link of focus) {
      ctx.save();
      ctx.strokeStyle = this.nodeColor(link.hue, link.alpha, true);
      ctx.lineWidth = 1.4;
      ctx.setLineDash([6, 7]);
      ctx.lineDashOffset = -this.time * 26 % 13;
      ctx.shadowColor = this.nodeColor(link.hue, 0.4);
      ctx.shadowBlur = this.theme === 'light' ? 0 : 7;
      ctx.beginPath();
      ctx.moveTo(link.x1, link.y1);
      ctx.lineTo(link.x2, link.y2);
      ctx.stroke();
      ctx.restore();
    }
    ctx.setLineDash([]);
  }

  /**
   * Частицы: глубина через размер и яркость; свечение — только у выбранных узлов.
   *
   * Почему пакетно: 400 отдельных `beginPath/arc/fill` — это 400 смен состояния контекста
   * на кадр. Частицы собираются в пути по (оттенок, размер, прозрачность); выбранные
   * рисуются поштучно, потому что у них мягкое свечение.
   */
  private drawParticles(ctx: CanvasRenderingContext2D): void {
    const anySelected = this.selected.some(Boolean);
    const pulse = 0.9 + 0.1 * Math.sin(this.pulsePhase * TAU);
    const particleGain = this.theme === 'light' ? 1.8 : 1;
    const groups = new Map<string, { path: Path2D; hue: number; alpha: number }>();
    const selectedParticles: number[] = [];

    for (let i = 0; i < this.count; i++) {
      const node = this.nodeOf[i];
      if (this.selected[node]) {
        selectedParticles.push(i);
        continue;
      }
      const datum = this.nodes[node];
      const hue = datum ? datum.hue : 200;
      const depth = this.depth[i];
      const near = Math.max(0, Math.min(1, 0.5 - depth * 0.9));
      const size = Math.round(((1.3 + near * 1.5) * pulse) * 2) / 2;
      const alpha = Math.round(Math.min(1, (anySelected ? 0.42 : 0.8) * (0.5 + near * 0.5) * particleGain) * 10) / 10;
      const key = `${hue}|${size}|${alpha}`;
      let group = groups.get(key);
      if (!group) {
        group = { path: new Path2D(), hue, alpha };
        groups.set(key, group);
      }
      group.path.moveTo(this.sx[i] + size, this.sy[i]);
      group.path.arc(this.sx[i], this.sy[i], size, 0, TAU);
    }

    for (const group of groups.values()) {
      ctx.fillStyle = this.nodeColor(group.hue, group.alpha, false);
      ctx.fill(group.path);
    }

    for (const i of selectedParticles) {
      const node = this.nodeOf[i];
      const datum = this.nodes[node];
      const hue = datum ? datum.hue : 200;
      const near = Math.max(0, Math.min(1, 0.5 - this.depth[i] * 0.9));
      const size = (1.3 + near * 1.5) * pulse;
      const strength = datum ? 0.55 + datum.load * 0.6 : 0.8;
      // В светлой теме гало заменяется тёмной тенью: светлое свечение на белом не видно.
      ctx.shadowColor = this.theme === 'light' ? 'rgba(12,24,34,0.55)' : this.nodeColor(hue, 0.75);
      ctx.shadowBlur = this.theme === 'light' ? 6 : 12;
      ctx.fillStyle = this.nodeColor(hue, Math.min(1, 0.78 + near * 0.25) * strength, true);
      ctx.beginPath();
      ctx.arc(this.sx[i], this.sy[i], size * 1.75, 0, TAU);
      ctx.fill();
      ctx.shadowBlur = 0;
    }
  }

  /** Мягкое кольцо-подсказка под курсором. */
  private drawCursor(ctx: CanvasRenderingContext2D): void {
    if (!this.pointer.active) return;
    const r = 30 + 4 * Math.sin(this.time * 2.2);
    ctx.strokeStyle = this.accentColor(this.theme === 'light' ? 0.6 : 0.5);
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(this.pointer.x, this.pointer.y, r, 0, TAU);
    ctx.stroke();
    ctx.fillStyle = this.accentColor(0.1);
    ctx.beginPath();
    ctx.arc(this.pointer.x, this.pointer.y, r * 0.42, 0, TAU);
    ctx.fill();
  }

  /** Ударные волны: расходящиеся кольца; за фронтом — мягкий второй контур. */
  private drawWaves(ctx: CanvasRenderingContext2D): void {
    const minSide = Math.min(this.size.width, this.size.height);
    for (const wave of this.waves) {
      const cx = this.size.width / 2 + wave.x * (minSide / 2);
      const cy = this.size.height / 2 + wave.y * (minSide / 2);
      const radius = wave.age * minSide * 0.5;
      const alpha = (1 - wave.age) * 0.85;
      ctx.save();
      if (this.theme === 'dark') {
        ctx.shadowColor = this.accentColor(0.7);
        ctx.shadowBlur = 10;
      }
      ctx.strokeStyle = this.accentColor(alpha);
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, TAU);
      ctx.stroke();
      ctx.restore();

      ctx.strokeStyle = this.accentColor(alpha * 0.35);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(cx, cy, radius * 0.82, 0, TAU);
      ctx.stroke();
    }
  }

  /** Нормализованная точка клика для волны (делим на половину меньшей стороны). */
  normalizePoint(x: number, y: number): { x: number; y: number } {
    const minSide = Math.min(this.size.width, this.size.height);
    return { x: (x - this.size.width / 2) / (minSide / 2), y: (y - this.size.height / 2) / (minSide / 2) };
  }
}
