/**
 * Оркестратор сцены: канвас, цикл кадров, морфинг топологий и связь с данными.
 * Все значения состава (число частиц, кап связей, длительность морфинга, узлы)
 * читаются из data/*.json — в коде только хореография (скорости камеры,
 * калибровка перспективы), без вшитых значений сцены.
 */

import { getSceneData } from '../data/sceneData';
import { rotateXYZ, perspectiveScale } from './rotate';
import { getShape, cameraTilt } from './topologies';
import { computeLinks, linksFromPairs, linkVisible, type LinkSet } from './links';
import {
  attachPointer,
  stepScreenOffsets,
  ageWaves,
  WAVE,
  type PointerState,
  type Wave,
} from './cursor';
import { cssVar, inkDarkenFor, mixTriplet, srgbLumaTriplet, srgbLuminance } from '../lib/ink';

const TWO_PI = Math.PI * 2;

/** Калибровка камеры: дистанция и фокус дают монотонную перспективу. */
const CAMERA = { distance: 2.6, focal: 2.6 } as const;
/** Хореография вращения при speed=1 (рад/с) и амплитуды наклонов. */
const ORBIT = { yawRate: 0.35, pitchBase: -0.42, pitchSwing: 0.18, rollSwing: 0.09 } as const;
/** Радиус фигуры в доле минимальной стороны холста. */
const FIT = 0.36;
/** Глубокие чернила светлой темы (#0d1520): к ним темнеют оттенки сцены. */
const INK_DEEP_TRIPLET = '13,21,32';

interface EngineParams {
  topologyId: string;
  particleCount: number;
  linkDensity: number;
  speed: number;
  pulseHz: number;
}

/** Телеметрия кадра для приборов (T6): счёт в движке, рисуют виджеты. */
export interface FrameStats {
  /** Ноты по кластерам × слоям глубины; бин 0 — ближние к камере. */
  depthBins: Float32Array;
  /** Общий максимум ячейки гистограммы — нормировка эквалайзера. */
  binMax: number;
  /** Центроиды кластеров в экранной системе камеры (px). */
  centroids: Float32Array;
  /** Моменты кластера: varX, varY, covXY (px²) — эллипс 1σ рисует виджет. */
  covs: Float32Array;
  /** Энергия кластера load·voltage·ноты и её максимум. */
  energies: Float32Array;
  energyMax: number;
  /** Максимальное курсорное смещение частицы кадра (px) — мера отклика. */
  offsetMax: number;
  /** Текущий угол орбитального спина (рад) — приёмка меряет им вращение. */
  yaw: number;
  /** Прогресс морфинга фигуры 0..1; 1 — форма установилась. */
  morphT: number;
  /** Сегментов связей ушло в кадр после прореживания плотностью. */
  links: number;
  /** Из них подсвечено выбором (бегущий пунктир со свечением). */
  focusLinks: number;
}

/** Проба приёмки светлой темы (T9): числа одним снимком. */
export interface SceneProbe {
  theme: 'dark' | 'light';
  /** Яркость фона — из CSS-переменной --bg активной темы. */
  bgLuma: number;
  /** Степень автозатемнения чернил 0..1 (окно luminance 0.3–0.6). */
  inkDarken: number;
  /** Яркость чернил частиц: оттенок первого узла после затемнения. */
  inkLuma: number;
  /** Глоу ядра: акцентный в тёмной теме, тёмная тень в светлой. */
  glowMode: 'accent-glow' | 'dark-shadow';
  /** Непрозрачность линий и ядер: ~x2 в светлой теме. */
  linkAlphaBoost: number;
}

export interface SceneEngineHandle {
  setTopology(id: string): void;
  setParticleCount(n: number): void;
  setLinkDensity(density: number): void;
  setSpeed(speed: number): void;
  setPulseHz(hz: number): void;
  setActiveNodes(ids: string[]): void;
  /** Резолв-акцент (авто уже развёрнут в конкретный hex вызывающей стороной). */
  setAccent(hex: string): void;
  /** Тема оформления сцены (T9): чернила, глоу и прозрачность подгоняются. */
  setTheme(theme: 'dark' | 'light'): void;
  /** Проба приёмки светлой темы — числа одним снимком. */
  probe(): SceneProbe;
  /** Пульс ядра: целая часть фазы сменилась — телеметрия может отреагировать. */
  onPulse: ((pulseIndex: number) => void) | null;
  /** Стабильный снимок телеметрии кадра; массивы мутируют на месте. */
  getFrameStats(): FrameStats;
  dispose(): void;
}

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

/** hex → «r,g,b» для склейки rgba() без парсинга в кадре. */
function rgbTriplet(hex: string): string {
  const v = hex.replace('#', '');
  const r = parseInt(v.slice(0, 2), 16);
  const g = parseInt(v.slice(2, 4), 16);
  const b = parseInt(v.slice(4, 6), 16);
  return `${r},${g},${b}`;
}

export function createSceneEngine(holder: HTMLElement): SceneEngineHandle {
  const data = getSceneData();
  if (!data) throw new Error('scene engine: данные сцены ещё не загружены');

  const canvas = document.createElement('canvas');
  canvas.className = 'scene-canvas';
  holder.appendChild(canvas);
  const ctx = canvas.getContext('2d')!;

  // Параметры по умолчанию — из данных: базовая топология, дефолт частиц,
  // скорость/плотность/пульс первого пресета (Neuronal Calm).
  const coreCfg = data.core;
  const firstPreset = data.presets.items[0];
  const params: EngineParams = {
    topologyId: data.topologies.default,
    particleCount: coreCfg.particleCount.default,
    linkDensity: firstPreset.linkDensity,
    speed: firstPreset.speed,
    pulseHz: firstPreset.pulseHz,
  };

  // Узлы: оттенки — идентичность кластера; акцент их не перекрашивает.
  const nodeRgb = data.nodes.items.map((n) => rgbTriplet(n.hue));
  const clusterCount = data.nodes.count;
  let activeClusters = new Set<number>();

  // Кластеры узлов непрерывными блоками: узел k владеет частицами
  // [floor(k*N/P), floor((k+1)*N/P)) — формула карточки T3.
  let clusterOf = new Int32Array(0);
  function rebuildClusters(count: number): void {
    clusterOf = new Int32Array(count);
    for (let k = 0; k < clusterCount; k++) {
      const start = Math.floor((k * count) / clusterCount);
      const end = Math.floor(((k + 1) * count) / clusterCount);
      for (let i = start; i < end; i++) clusterOf[i] = k;
    }
  }

  // Фигура и морфинг: positions — цель, world — текущие координаты кадра.
  const topologyItems = data.topologies.items;
  let positions = getShape(params.topologyId).positions(params.particleCount);
  let morphFrom: Float32Array | null = null;
  let morphT = 1;
  const morphDurMs = data.topologies.morphMs;

  // Связи формы: у топологий со своим рисунком — явные пары (с искрами),
  // у остальных — радиусный отбор по cutoff из данных.
  function recomputeLinks(): void {
    const shape = getShape(params.topologyId);
    if (shape.linkPairs) {
      const pairs = shape.linkPairs(params.particleCount);
      const sparks = shape.sparkPairs ? shape.sparkPairs(params.particleCount) : undefined;
      links = linksFromPairs(params.particleCount, pairs, sparks);
    } else {
      links = computeLinks(
        positions,
        coreCfg.linkStyle.cutoffDefault,
        coreCfg.linkStyle.maxPerNode,
      );
    }
  }
  let links: LinkSet = { a: new Int32Array(0), b: new Int32Array(0), hash: new Float32Array(0), count: 0 };
  recomputeLinks();

  // Экранные буферы на максимум диапазона частиц — не пересоздаются.
  const maxCount = coreCfg.particleCount.max;
  const world = new Float32Array(maxCount * 3);
  const sxBase = new Float32Array(maxCount);
  const syBase = new Float32Array(maxCount);
  const depthScale = new Float32Array(maxCount);
  const offX = new Float32Array(maxCount);
  const offY = new Float32Array(maxCount);
  const velX = new Float32Array(maxCount);
  const velY = new Float32Array(maxCount);
  let drawOrder: number[] = [];

  function resetScreenBuffers(): void {
    offX.fill(0);
    offY.fill(0);
    velX.fill(0);
    velY.fill(0);
  }

  // Телеметрия кадра (T6): гистограммы глубины по кластерам, моменты облака
  // в экранной системе камеры и энергия кластеров. Счёт — каждый кадр здесь,
  // виджеты эквалайзера и локуса только рисуют.
  const DEPTH_BINS = 6; // слоёв глубины: бин 0 — ближние к камере
  const depthBins = new Float32Array(clusterCount * DEPTH_BINS);
  const centroids = new Float32Array(clusterCount * 2);
  const covs = new Float32Array(clusterCount * 3); // varX, varY, covXY
  const energies = new Float32Array(clusterCount);
  const accX = new Float32Array(clusterCount);
  const accY = new Float32Array(clusterCount);
  const accXX = new Float32Array(clusterCount);
  const accYY = new Float32Array(clusterCount);
  const accXY = new Float32Array(clusterCount);
  const accN = new Float32Array(clusterCount);
  const frameStats: FrameStats = {
    depthBins,
    binMax: 1,
    centroids,
    covs,
    energies,
    energyMax: 1,
    offsetMax: 0,
    yaw: 0,
    morphT: 1,
    links: 0,
    focusLinks: 0,
  };

  // Курсор и ударные волны.
  const waves: Wave[] = [];
  const pointer = attachPointer(canvas, (x, y) => {
    waves.push({ x, y, age: 0 });
  });

  let accentRgb = rgbTriplet(firstPreset.accent);

  // Светлая тема (T9): чернила автозатемняются по luminance фона (окно
  // 0.3–0.6), непрозрачность линий и ядер ~x2, глоу ядра — тёмная тень.
  let theme: 'dark' | 'light' = 'dark';
  let bgLuma = 0;
  let inkDarken = 0;
  let nodeInkRgb = nodeRgb;
  let refInkLuma = 0;
  let accentStrokeRgb = accentRgb;

  function applyTheme(next: 'dark' | 'light'): void {
    theme = next;
    // Фон — единственный источник правды о теме: читаем CSS-переменную.
    const bgHex = cssVar('--bg') || '#07090e';
    bgLuma = srgbLuminance(bgHex);
    inkDarken = inkDarkenFor(bgLuma);
    // Оттенки узлов темнеют к глубоким чернилам; штрихи акцента — наполовину.
    nodeInkRgb = nodeRgb.map((t) => mixTriplet(t, INK_DEEP_TRIPLET, inkDarken * 0.72));
    refInkLuma = srgbLumaTriplet(nodeInkRgb[0] ?? '0,240,255');
    accentStrokeRgb = mixTriplet(accentRgb, INK_DEEP_TRIPLET, inkDarken * 0.45);
  }
  applyTheme(theme);

  // Размер холста под держатель с учётом DPR.
  let cssW = 1;
  let cssH = 1;
  const resize = () => {
    const rect = holder.getBoundingClientRect();
    cssW = Math.max(1, rect.width);
    cssH = Math.max(1, rect.height);
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };
  const ro = new ResizeObserver(resize);
  ro.observe(holder);
  resize();

  // --- публичные ручки -------------------------------------------------------
  let pulseListener: ((pulseIndex: number) => void) | null = null;

  const handle: SceneEngineHandle = {
    onPulse: null,
    setTopology(id) {
      if (id === params.topologyId) return;
      // Точка старта морфинга — текущий кадр, чтобы переход шёл из живой фигуры.
      morphFrom = world.slice(0, positions.length);
      params.topologyId = id;
      // Доворот камеры под новую форму: цель берётся из токена camera данных.
      const item = topologyItems.find((i) => i.id === id);
      tiltTarget = cameraTilt(item?.camera);
      positions = getShape(id).positions(params.particleCount);
      recomputeLinks();
      morphT = 0;
    },
    setParticleCount(n) {
      const clamped = Math.max(
        coreCfg.particleCount.min,
        Math.min(coreCfg.particleCount.max, n),
      );
      if (clamped === params.particleCount) return;
      params.particleCount = clamped;
      positions = getShape(params.topologyId).positions(clamped);
      // Смена числа частиц посреди морфинга: массивы разной длины — снимаем
      // переход мгновенно, иначе интерполяция уйдёт за пределы старого массива.
      morphFrom = null;
      rebuildClusters(clamped);
      recomputeLinks();
      resetScreenBuffers();
      drawOrder = Array.from({ length: clamped }, (_, i) => i);
    },
    setLinkDensity(density) {
      params.linkDensity = Math.max(0, Math.min(1, density));
    },
    setSpeed(speed) {
      params.speed = Math.max(0.2, speed);
    },
    setPulseHz(hz) {
      params.pulseHz = Math.max(0.2, hz);
    },
    setActiveNodes(ids) {
      activeClusters = new Set(
        ids.map((id) => data.nodes.items.findIndex((n) => n.id === id)).filter((i) => i >= 0),
      );
    },
    setAccent(hex) {
      accentRgb = rgbTriplet(hex);
      accentStrokeRgb = mixTriplet(accentRgb, INK_DEEP_TRIPLET, inkDarken * 0.45);
    },
    setTheme(next) {
      if (next === theme) return;
      applyTheme(next);
    },
    probe() {
      return {
        theme,
        bgLuma,
        inkDarken,
        inkLuma: refInkLuma,
        glowMode: theme === 'light' ? ('dark-shadow' as const) : ('accent-glow' as const),
        linkAlphaBoost: theme === 'light' ? 2 : 1,
      };
    },
    getFrameStats() {
      return frameStats;
    },
    dispose() {
      rafCancel();
      ro.disconnect();
      pointer.dispose();
      canvas.remove();
    },
  };
  Object.defineProperty(handle, 'onPulse', {
    get: () => pulseListener,
    set: (v) => {
      pulseListener = v;
    },
  });

  // --- кадр ------------------------------------------------------------------
  let rafId = 0;
  let last = performance.now();
  let tSec = 0;
  let yaw = 0;
  let pulsePhase = 0;
  let lastPulseInt = 0;

  function rafCancel() {
    if (rafId) cancelAnimationFrame(rafId);
    rafId = 0;
  }

  rebuildClusters(params.particleCount);
  drawOrder = Array.from({ length: params.particleCount }, (_, i) => i);

  // Доворот камеры под активную топологию (T7): цель — из токена camera данных,
  // текущий наклон подходит к ней плавно в кадре.
  const defaultItem = topologyItems.find((i) => i.id === params.topologyId);
  let tiltTarget = cameraTilt(defaultItem?.camera);
  let tiltPitch = 0;
  let tiltYaw = 0;

  const frame = (now: number) => {
    rafId = requestAnimationFrame(frame);
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    tSec += dt;

    // Морфинг фигуры: прогресс по данным, сглаживание кубом.
    if (morphFrom && morphT < 1) {
      morphT = Math.min(1, morphT + (dt * 1000) / morphDurMs);
    }
    const ease = easeInOutCubic(morphT);
    const count = params.particleCount;
    const n3 = count * 3;
    if (morphFrom && ease < 1) {
      for (let i = 0; i < n3; i++) world[i] = morphFrom[i] + (positions[i] - morphFrom[i]) * ease;
    } else {
      morphFrom = null;
      // Завершение обязано быть наблюдаемым в телеметрии: накопление по кадрам
      // может остановиться на ulp до единицы — фиксируем ровно 1.
      morphT = 1;
      world.set(positions.subarray(0, n3));
    }

    // Плавный доворот камеры под активную топологию: наклон подходит к цели
    // экспоненциально — заметный, но мягкий поворот за ~1с после смены формы.
    const tiltK = 1 - Math.exp(-dt * 2.8);
    tiltPitch += (tiltTarget.pitch - tiltPitch) * tiltK;
    tiltYaw += (tiltTarget.yaw - tiltYaw) * tiltK;

    // Вращение: спин от speed, наклоны камеры дышат медленными синусами.
    yaw += dt * params.speed * ORBIT.yawRate;
    const pitch = ORBIT.pitchBase + tiltPitch + Math.sin(tSec * 0.11) * ORBIT.pitchSwing;
    const roll = Math.sin(tSec * 0.073) * ORBIT.rollSwing;
    const sinY = Math.sin(yaw + tiltYaw);
    const cosY = Math.cos(yaw);
    const sinX = Math.sin(pitch);
    const cosX = Math.cos(pitch);
    const sinZ = Math.sin(roll);
    const cosZ = Math.cos(roll);

    // Проекция: повороты + перспектива, монотонно «дальше мельче».
    const cx = cssW / 2;
    const cy = cssH / 2;
    const baseR = Math.min(cssW, cssH) * FIT;
    for (let i = 0; i < count; i++) {
      const p = rotateXYZ(
        world[i * 3],
        world[i * 3 + 1],
        world[i * 3 + 2],
        sinY,
        cosY,
        sinX,
        cosX,
        sinZ,
        cosZ,
      );
      const scale = perspectiveScale(p.z, CAMERA.distance, CAMERA.focal);
      depthScale[i] = scale;
      sxBase[i] = cx + p.x * baseR * scale;
      syBase[i] = cy + p.y * baseR * scale;
    }

    // Курсор и волны поверх базовых проекций.
    stepScreenOffsets(
      offX,
      offY,
      velX,
      velY,
      sxBase,
      syBase,
      pointer.state as PointerState,
      waves,
      dt,
    );
    ageWaves(waves, dt);

    // --- телеметрия кадра: гистограммы глубины и моменты кластеров ------------
    depthBins.fill(0);
    let offMax2 = 0;
    accX.fill(0);
    accY.fill(0);
    accXX.fill(0);
    accYY.fill(0);
    accXY.fill(0);
    accN.fill(0);
    // Теоретические границы шкалы перспективы для |z| ≤ 1 — из констант камеры.
    const sMin = CAMERA.focal / (CAMERA.distance + 1);
    const sMax = CAMERA.focal / (CAMERA.distance - 1);
    for (let i = 0; i < count; i++) {
      const k = clusterOf[i];
      // Бин 0 — ближние к камере: обращаю близость в индекс слоя.
      const nearness = (depthScale[i] - sMin) / (sMax - sMin);
      const b = Math.min(
        DEPTH_BINS - 1,
        Math.max(0, Math.floor((1 - nearness) * DEPTH_BINS)),
      );
      depthBins[k * DEPTH_BINS + b]++;
      // Моменты — по финальным позициям кадра (с курсорными смещениями);
      // заодно мера отклика на курсор — максимум смещения частицы.
      const ox2 = offX[i] * offX[i] + offY[i] * offY[i];
      if (ox2 > offMax2) offMax2 = ox2;
      const x = sxBase[i] + offX[i];
      const y = syBase[i] + offY[i];
      accN[k]++;
      accX[k] += x;
      accY[k] += y;
      accXX[k] += x * x;
      accYY[k] += y * y;
      accXY[k] += x * y;
    }
    frameStats.offsetMax = Math.sqrt(offMax2);
    frameStats.yaw = yaw;
    frameStats.morphT = morphT;
    let binMax = 0;
    let energyMax = 0;
    for (let k = 0; k < clusterCount; k++) {
      const n = accN[k];
      const muX = n ? accX[k] / n : 0;
      const muY = n ? accY[k] / n : 0;
      centroids[k * 2] = muX;
      centroids[k * 2 + 1] = muY;
      // Дисперсии без смещения не нужны — оценка по выборке кадра достаточно.
      covs[k * 3] = n ? Math.max(0, (accXX[k] / n - muX * muX)) : 0;
      covs[k * 3 + 1] = n ? Math.max(0, (accYY[k] / n - muY * muY)) : 0;
      covs[k * 3 + 2] = n ? accXY[k] / n - muX * muY : 0;
      for (let b = 0; b < DEPTH_BINS; b++) {
        binMax = Math.max(binMax, depthBins[k * DEPTH_BINS + b]);
      }
      // Энергия кластера: нагрузка × напряжение × ноты узла.
      const node = data.nodes.items[k];
      const e = node.load * node.voltage * n;
      energies[k] = e;
      energyMax = Math.max(energyMax, e);
    }
    frameStats.binMax = binMax || 1;
    frameStats.energyMax = energyMax || 1;

    // Пульс ядра: фаза от pulseHz; смена целой части — событие телеметрии.
    pulsePhase += dt * params.pulseHz;
    const pulseInt = Math.floor(pulsePhase);
    if (pulseInt !== lastPulseInt) {
      lastPulseInt = pulseInt;
      pulseListener?.(pulseInt);
    }

    // --- отрисовка -----------------------------------------------------------
    ctx.clearRect(0, 0, cssW, cssH);

    // Светлая тема (T9): непрозрачность линий и ядер ~x2.
    const aBoost = theme === 'light' ? 2 : 1;

    // Связи: только близкие, прорежены по стабильному хешу равномерно,
    // прозрачность градиентом по глубине концов и мерцание фазой.
    const ls = links;
    const lw = coreCfg.linkStyle.width;
    // Мультивыбор (T8): связи выбранных кластеров — пульс в полосе 0.15–0.4
    // с бегущим пунктиром и слабым свечением, остальные гаснут до ~38%.
    const anyActive = activeClusters.size > 0;
    const selPulse = 0.5 + 0.5 * Math.sin(tSec * params.pulseHz * TWO_PI);
    // Телеметрия приёмки: счётчики сегментов кадра (П.3 «плотнее», П.16
    // «связи фокуса толще») — структурная мера, свечению не поддаётся.
    let linksDrawn = 0;
    let focusDrawn = 0;
    for (let l = 0; l < ls.count; l++) {
      const isSpark = ls.spark ? ls.spark[l] === 1 : false;
      // Искры (стыки рваного пучка) живут при любой плотности.
      if (!isSpark && !linkVisible(ls.hash[l], params.linkDensity)) continue;
      linksDrawn++;
      const a = ls.a[l];
      const b = ls.b[l];
      const ax = sxBase[a] + offX[a];
      const ay = syBase[a] + offY[a];
      const bx = sxBase[b] + offX[b];
      const by = syBase[b] + offY[b];
      // Связь принадлежит выбору, если касается его кластера одним из концов.
      const incident =
        anyActive &&
        (activeClusters.has(clusterOf[a]) || activeClusters.has(clusterOf[b]));
      // Мерцание: у каждой связи своя фаза и скорость от хеша; искры не гаснут.
      let flicker =
        0.55 + 0.45 * Math.sin(tSec * (1.5 + ls.hash[l] * 3) + ls.hash[l] * TWO_PI);
      if (isSpark) flicker = Math.max(flicker, 0.9);
      let aA: number;
      let bA: number;
      if (incident) {
        // Пульс принадлежности узлу вместо мерцания; глубина мягко правит
        // внутри полосы — дальний конец чуть тусклее ближнего.
        focusDrawn++;
        const band = 0.15 + 0.25 * selPulse;
        aA = band * (0.72 + 0.28 * depthAlpha(depthScale[a]));
        bA = band * (0.72 + 0.28 * depthAlpha(depthScale[b]));
      } else {
        aA = depthAlpha(depthScale[a]) * flicker;
        bA = depthAlpha(depthScale[b]) * flicker;
        if (anyActive) {
          aA *= 0.38;
          bA *= 0.38;
        }
      }
      // Светлая тема: линии читаются вдвое плотнее (T9).
      aA = Math.min(1, aA * aBoost);
      bA = Math.min(1, bA * aBoost);
      if (incident) {
        // Бегущий пунктир + слабое свечение: широкий полупрозрачный под-ход.
        ctx.setLineDash([7, 5]);
        ctx.lineDashOffset = -((tSec * 30) % 12);
        ctx.lineWidth = lw * 2.8;
        ctx.strokeStyle = `rgba(${nodeInkRgb[clusterOf[a]]},${(aA * 0.24).toFixed(3)})`;
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(bx, by);
        ctx.stroke();
      }
      ctx.lineWidth = isSpark ? lw * 2.2 : lw;
      if (Math.abs(aA - bA) > 0.08) {
        const grad = ctx.createLinearGradient(ax, ay, bx, by);
        grad.addColorStop(0, `rgba(${nodeInkRgb[clusterOf[a]]},${aA.toFixed(3)})`);
        grad.addColorStop(1, `rgba(${nodeInkRgb[clusterOf[b]]},${bA.toFixed(3)})`);
        ctx.strokeStyle = grad;
      } else {
        ctx.strokeStyle = `rgba(${nodeInkRgb[clusterOf[a]]},${((aA + bA) / 2).toFixed(3)})`;
      }
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx, by);
      ctx.stroke();
      if (incident) ctx.setLineDash([]);
    }
    frameStats.links = linksDrawn;
    frameStats.focusLinks = focusDrawn;

    // Ядро: мягкое свечение в центре, дышит пульсом.
    const coreR = baseR * (0.42 + 0.1 * Math.sin(pulsePhase * TWO_PI));
    const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, coreR);
    if (theme === 'light') {
      // Светлая тема: глоу ядра становится тёмной тенью (T9).
      glow.addColorStop(0, `rgba(${INK_DEEP_TRIPLET},0.16)`);
      glow.addColorStop(0.55, `rgba(${INK_DEEP_TRIPLET},0.05)`);
      glow.addColorStop(1, `rgba(${INK_DEEP_TRIPLET},0)`);
    } else {
      glow.addColorStop(0, `rgba(${accentRgb},0.22)`);
      glow.addColorStop(0.55, `rgba(${accentRgb},0.07)`);
      glow.addColorStop(1, `rgba(${accentRgb},0)`);
    }
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(cx, cy, coreR, 0, TWO_PI);
    ctx.fill();

    // Частицы: дальние сначала, активные узлы крупнее и ярче с ореолом;
    // при непустом выборе остальные гаснут сильнее — выбор читается сразу.
    drawOrder.sort((p, q) => depthScale[q] - depthScale[p]);
    for (const i of drawOrder) {
      const x = sxBase[i] + offX[i];
      const y = syBase[i] + offY[i];
      const scale = depthScale[i];
      const active = activeClusters.has(clusterOf[i]);
      const r = 2.1 * scale * (active ? 1.7 : 1);
      const alpha = Math.min(
        1,
        depthAlpha(scale) * (active ? 1.15 : anyActive ? 0.55 : 0.82) * aBoost,
      );
      if (active) {
        // Светлая тема: глоу активных — тёмная тень вместо цветного ореола.
        ctx.fillStyle =
          theme === 'light'
            ? `rgba(${INK_DEEP_TRIPLET},${(alpha * 0.28).toFixed(3)})`
            : `rgba(${nodeInkRgb[clusterOf[i]]},${(alpha * 0.28).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(x, y, r * 2.6, 0, TWO_PI);
        ctx.fill();
      }
      ctx.fillStyle = `rgba(${nodeInkRgb[clusterOf[i]]},${alpha.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, TWO_PI);
      ctx.fill();
    }

    // Кольцо-подсказка под курсором: тонкое, в акценте.
    if (pointer.state.inside) {
      ctx.strokeStyle = `rgba(${accentStrokeRgb},0.3)`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(pointer.state.x, pointer.state.y, 26, 0, TWO_PI);
      ctx.stroke();
    }

    // Ударные волны: расходящееся кольцо с затуханием за ~1с жизни.
    for (const w of waves) {
      const front = w.age * WAVE.speedPxPerSec;
      const fade = 1 - w.age / WAVE.lifeSec;
      ctx.strokeStyle = `rgba(${accentStrokeRgb},${(0.4 * fade * fade).toFixed(3)})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(w.x, w.y, front, 0, TWO_PI);
      ctx.stroke();
    }
  };

  /** Прозрачность по глубине: монотонно от тусклой дали к плотной близи. */
  function depthAlpha(scale: number): number {
    const norm = Math.max(0, Math.min(1, (scale - 0.7) / 0.95));
    return 0.18 + norm * 0.72;
  }

  rafId = requestAnimationFrame(frame);

  return handle;
}
