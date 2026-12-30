/**
 * Приборы: статистические модели облака частиц текущего кадра.
 *
 * - clusterDepthHistograms(6): по узлу — распределение ЕГО частиц по глубине
 *   (бин 0 — ближние к камере, дальше по возрастанию глубины). Каждый узел
 *   получает свою гистограмму; число полос всегда узлов × bins.
 * - clusterStats: центроид, rms, ковариация → 1-сигма эллипс (полуоси sqrt
 *   собственных значений ковариации, ориентация — собственный вектор).
 *   Энергия = load × voltage × число частиц кластера; размер ядра = sqrt(энергия).
 *
 * Приборы не управляются частотой импульсов и не берут каналы осциллографа.
 * Все функции чистые: без DOM, React и побочных эффектов.
 */
import type { LocusPoint } from './types';

export interface ClusterDepthHistogram {
  nodeId: string;
  /** bins[i] — число частиц кластера в бине i (бин 0 — ближние к камере). */
  bins: number[];
  /** Максимум бина (для нормализации; 0 — если кластер пуст). */
  max: number;
  /** Число частиц кластера. */
  count: number;
}

/**
 * Распределение частиц каждого кластера по глубине (0 = ближе к камере,
 * 1 = дальше). Бин 0 — ближние к камере ноты, дальше по возрастанию глубины.
 *
 * @param bins — число бинов (6 из settings.json)
 * @param depths — depth01 по одной позиции на частицу
 * @param nodeIndices — индекс кластера по одной позиции на частицу
 * @param nodeIds — id узлов по индексу кластера
 */
export function clusterDepthHistograms(
  bins: number,
  depths: number[],
  nodeIndices: number[],
  nodeIds: string[],
): ClusterDepthHistogram[] {
  const out: ClusterDepthHistogram[] = nodeIds.map((id) => ({
    nodeId: id,
    bins: new Array<number>(bins).fill(0),
    max: 0,
    count: 0,
  }));
  for (let i = 0; i < depths.length; i++) {
    const k = nodeIndices[i];
    if (k === undefined || k < 0 || k >= out.length) continue;
    const d = Math.max(0, Math.min(0.999999, depths[i]));
    const bin = Math.floor(d * bins);
    out[k].bins[bin]++;
    out[k].count++;
  }
  for (const h of out) {
    h.max = Math.max(0, ...h.bins);
  }
  return out;
}

/** Нормализованные уровни полос (0..1), бин 0 — ближние. */
export function eqLevels(hist: ClusterDepthHistogram): number[] {
  if (hist.max <= 0) return hist.bins.map(() => 0);
  return hist.bins.map((b) => b / hist.max);
}

export interface ClusterStats {
  nodeId: string;
  /** Центроид кластера в экранном пространстве (единичное поле). */
  centroid: { x: number; y: number };
  /** rms — корень из средней квадратичной расстояния от центроида (единичное поле). */
  rms: number;
  /** Ковариационная матрица (2x2) кластера. */
  covariance: { xx: number; yy: number; xy: number };
  /** Полуоси 1σ эллипса (вдоль оси главной оси и поперёк). */
  sigmaX: number;
  sigmaY: number;
  /** Ориентация эллипса (радианы, по главной оси). */
  angle: number;
  /** Энергия узла из данных: load × voltage × число частиц кластера. */
  energy: number;
  /** Размер ядра: sqrt(energy) — монотонно от энергии. */
  coreSize: number;
  /** Число частиц кластера. */
  count: number;
  /** Узел выбран (мультивыбор). */
  selected: boolean;
}

/**
 * Статистическая модель облака частиц кластера: центроид, rms, ковариация
 * и 1-сигма эллипс (полуоси — квадратный корень собственных значений
 * ковариации, ориентация — собственный вектор максимального собственного числа).
 *
 * Энергия = load × voltage × число частиц кластера (settings.json).
 *
 * @param positions — экранные координаты частиц (единичное поле), по одной на частицу
 * @param nodeIndices — индекс кластера по одной позиции на частицу
 * @param nodeIds — id узлов по индексу кластера
 * @param nodeData — { voltage, load } по индексу кластера
 * @param selectedNodeIds — id выбранных узлов (мультивыбор)
 */
export function clusterStats(
  positions: { x: number; y: number }[],
  nodeIndices: number[],
  nodeIds: string[],
  nodeData: { voltage: number; load: number }[],
  selectedNodeIds: string[],
): ClusterStats[] {
  const selected = new Set(selectedNodeIds);
  const out: ClusterStats[] = nodeIds.map((id) => ({
    nodeId: id,
    centroid: { x: 0, y: 0 },
    rms: 0,
    covariance: { xx: 0, yy: 0, xy: 0 },
    sigmaX: 0,
    sigmaY: 0,
    angle: 0,
    energy: 0,
    coreSize: 0,
    count: 0,
    selected: selected.has(id),
  }));

  const sums = nodeIds.map(() => ({ sx: 0, sy: 0, count: 0 }));
  for (let i = 0; i < positions.length; i++) {
    const k = nodeIndices[i];
    if (k === undefined || k < 0 || k >= out.length) continue;
    sums[k].sx += positions[i].x;
    sums[k].sy += positions[i].y;
    sums[k].count++;
  }

  for (let k = 0; k < out.length; k++) {
    const s = sums[k];
    const h = out[k];
    h.count = s.count;
    if (s.count === 0) {
      h.energy = 0;
      h.coreSize = 0;
      continue;
    }
    const cx = s.sx / s.count;
    const cy = s.sy / s.count;
    h.centroid = { x: cx, y: cy };

    // Ковариация (2x2).
    let xx = 0;
    let yy = 0;
    let xy = 0;
    for (let i = 0; i < positions.length; i++) {
      if (nodeIndices[i] !== k) continue;
      const dx = positions[i].x - cx;
      const dy = positions[i].y - cy;
      xx += dx * dx;
      yy += dy * dy;
      xy += dx * dy;
    }
    xx /= s.count;
    yy /= s.count;
    xy /= s.count;
    h.covariance = { xx, yy, xy };

    // Собственные значения ковариации → полуоси 1σ эллипса.
    const mean = (xx + yy) / 2;
    const diff = (xx - yy) / 2;
    const disc = Math.sqrt(diff * diff + xy * xy);
    const lambda1 = mean + disc;
    const lambda2 = mean - disc;
    h.sigmaX = Math.sqrt(Math.max(0, lambda1));
    h.sigmaY = Math.sqrt(Math.max(0, lambda2));
    h.angle = Math.atan2(2 * xy, xx - yy) / 2;

    // rms — корень средней квадратичной расстояния от центроида.
    h.rms = Math.sqrt(Math.max(0, xx + yy));

    // Энергия из данных узла: load × voltage × число частиц кластера.
    const data = nodeData[k];
    if (data) {
      h.energy = data.load * data.voltage * s.count;
      h.coreSize = Math.sqrt(Math.max(0, h.energy));
    }
  }

  return out;
}

/** Суммарная энергия всех кластеров. */
export function totalEnergy(stats: ClusterStats[]): number {
  return stats.reduce((sum, s) => sum + s.energy, 0);
}

/**
 * Кадр локуса: эллипс 1σ + энергия из данных узла (контракт types.ts).
 * rx/ry в одном масштабе (единичное поле), coreSize = sqrt(energy).
 */
export function locusPoint(stats: ClusterStats): LocusPoint {
  return {
    nodeId: stats.nodeId,
    cx: stats.centroid.x,
    cy: stats.centroid.y,
    rx: stats.sigmaX,
    ry: stats.sigmaY,
    angle: stats.angle,
    energy: stats.energy,
    selected: stats.selected,
  };
}
