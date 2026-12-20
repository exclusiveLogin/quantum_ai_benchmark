import { dist } from './math3d';
import type { Shape } from './topologies';

/** Набор связей сцены: пары индексов, вид, своя фаза мерцания и допустимая длина. */
export interface LinkSet {
  a: Int32Array;
  b: Int32Array;
  /** 0 — обычная, 1 — искра на стыке ломанного пучка, 2 — редкая длинная связь осколков. */
  kind: Uint8Array;
  /** Фаза мерцания: у каждой связи своя, поэтому сеть «дышит», а не мигает синхронно. */
  phase: Float32Array;
  /** Скорость мерцания (рад/с), тоже своя у каждой связи. */
  rate: Float32Array;
  /** Порог «близости», по которому строились связи; в кадре связь длиннее ×1.25 не рисуется. */
  cutoff: number;
  count: number;
}

/**
 * Строит связи формы: сначала явные (по структуре), затем добор ближайших соседей.
 * Правила: только между близкими (расстояние в мире меньше порога), не больше `maxPerNode` на частицу.
 * Итоговый список упорядочен по младшему индексу: частицы разложены пространственно,
 * поэтому равномерный шаг прореживания по этому списку снимает связи по всему объёму, а не с одного края.
 *
 * Порог = max(порог топологии × масштаб от числа частиц, 1.3 × медианный шаг до ближайшего соседа):
 * при 60 частицах шаг больше, и фиксированный порог оставил бы форму без связей.
 * @param shape форма из генератора топологии
 * @param topoCutoff порог близости из данных топологии
 * @param maxPerNode предел связей на частицу (данные: links.maxPerNode)
 */
export function buildLinks(shape: Shape, topoCutoff: number, maxPerNode: number): LinkSet {
  const n = shape.pos.length;
  const pos = shape.pos;
  const nn = new Float32Array(n).fill(Infinity);
  for (let i = 0; i < n; i++)
    for (let j = i + 1; j < n; j++) {
      const d = dist(pos[i], pos[j]);
      if (d < nn[i]) nn[i] = d;
      if (d < nn[j]) nn[j] = d;
    }
  const sorted = Array.from(nn).filter(Number.isFinite).sort((x, y) => x - y);
  const median = sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0.1;
  const scale = Math.min(1.6, Math.max(0.8, Math.sqrt(150 / Math.max(n, 1))));
  const cutoff = Math.min(0.75, Math.max(topoCutoff * scale, median * 1.3));
  const knnCutoff =
    shape.knnCutoff === undefined ? cutoff : shape.knnStrict ? shape.knnCutoff : Math.min(cutoff, Math.max(shape.knnCutoff * scale, median * 1.3));

  const deg = new Uint8Array(n);
  const cap = (i: number) => (shape.maxDeg ? Math.min(shape.maxDeg[i], maxPerNode) : maxPerNode);
  const seen = new Set<number>();
  const out: Array<[number, number, number]> = [];
  const add = (i: number, j: number, kind: number, limit: number): boolean => {
    if (i === j) return false;
    const lo = Math.min(i, j), hi = Math.max(i, j);
    const key = lo * 4096 + hi;
    if (seen.has(key)) return false;
    if (deg[lo] >= cap(lo) || deg[hi] >= cap(hi)) return false;
    if (dist(pos[lo], pos[hi]) > limit) return false;
    seen.add(key);
    deg[lo]++;
    deg[hi]++;
    out.push([lo, hi, kind]);
    return true;
  };
  for (const [i, j, kind] of shape.explicit) add(i, j, kind, cutoff);
  if (shape.knn) {
    const cand: Array<[number, number, number]> = [];
    for (let i = 0; i < n; i++)
      for (let j = i + 1; j < n; j++) {
        if (shape.knnSameGroup && shape.group[i] !== shape.group[j]) continue;
        const d = dist(pos[i], pos[j]);
        if (d < knnCutoff) cand.push([i, j, d]);
      }
    cand.sort((x, y) => x[2] - y[2]);
    for (const [i, j] of cand) add(i, j, 0, knnCutoff);
  }
  out.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  const m = out.length;
  const set: LinkSet = {
    a: new Int32Array(m),
    b: new Int32Array(m),
    kind: new Uint8Array(m),
    phase: new Float32Array(m),
    rate: new Float32Array(m),
    cutoff,
    count: m,
  };
  out.forEach(([i, j, k], idx) => {
    set.a[idx] = i;
    set.b[idx] = j;
    set.kind[idx] = k;
    // Псевдослучайная, но детерминированная фаза от индексов: без Math.random — кадры воспроизводимы.
    const h = Math.sin(i * 12.9898 + j * 78.233) * 43758.5453;
    set.phase[idx] = (h - Math.floor(h)) * Math.PI * 2;
    set.rate[idx] = 0.6 + ((h * 7.13) % 1 + 1) % 1 * 1.1;
  });
  return set;
}

/**
 * Равномерное прореживание: оставляет долю `density` связей шагом по всему списку
 * (связь j остаётся, если floor((j+1)·d) > floor(j·d)) — форма читается при любой плотности.
 * @param j индекс связи в списке
 * @param density доля 0..1
 */
export function keepByStride(j: number, density: number): boolean {
  if (density >= 0.999) return true;
  return Math.floor((j + 1) * density) > Math.floor(j * density);
}
