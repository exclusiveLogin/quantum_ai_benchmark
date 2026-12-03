// Граф связей: только между близкими частицами, максимум maxPerNode на частицу,
// прореживание равномерное по всей структуре (rank), а не обрезка с конца массива.

import type { TopologyDatum } from './types';
import { goldenRank, hash32 } from './math3d';
import type { ShapeResult } from './topology';

export interface LinkGraph {
  pairs: Int32Array; // 2*m: индексы частиц
  rank: Float32Array; // m — порог равномерного прореживания в [0,1)
  phase: Float32Array; // m — своя медленная фаза мерцания
  focus: Uint8Array; // m — 1 если связь структурная (ветвь/ребро/ось)
  count: number;
}

const EMPTY: LinkGraph = { pairs: new Int32Array(0), rank: new Float32Array(0), phase: new Float32Array(0), focus: new Uint8Array(0), count: 0 };

/** Собирает граф связей для текущей формы. Вызывается при смене топологии или числа частиц. */
export function buildLinks(shape: ShapeResult, topology: TopologyDatum, maxPerNode: number): LinkGraph {
  const n = shape.positions.length / 3;
  if (n < 2) return EMPTY;

  const cutoff = topology.cutoff;
  const bridgeCutoff = topology.bridgeCutoff ?? 0;
  const structuralOnly = topology.links === 'axis-aligned' || topology.links === 'branches' || topology.links === 'along-strands';

  // кандидаты по близости: для каждой частицы держим до maxPerNode ближайших соседей
  const nearest: Array<Array<[number, number]>> = [];
  for (let i = 0; i < n; i += 1) nearest.push([]);

  if (!structuralOnly || shape.edges.length === 0) {
    for (let i = 0; i < n; i += 1) {
      const ix = shape.positions[i * 3], iy = shape.positions[i * 3 + 1], iz = shape.positions[i * 3 + 2];
      for (let j = i + 1; j < n; j += 1) {
        const dx = ix - shape.positions[j * 3];
        const dy = iy - shape.positions[j * 3 + 1];
        const dz = iz - shape.positions[j * 3 + 2];
        const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
        if (d > cutoff) continue;
        pushNearest(nearest[i], j, d, maxPerNode);
        pushNearest(nearest[j], i, d, maxPerNode);
      }
    }
  }

  const seen = new Set<number>();
  const pairs: number[] = [];
  const focusFlags: number[] = [];

  // структурные связи (ветви дерева, рёбра решётки, нити спирали) — всегда
  for (const [a, b] of shape.edges) {
    if (a >= n || b >= n) continue;
    const key = a < b ? a * n + b : b * n + a;
    if (seen.has(key)) continue;
    seen.add(key);
    pairs.push(a, b);
    focusFlags.push(1);
  }

  // близостные связи
  for (let i = 0; i < n; i += 1) {
    for (const [j] of nearest[i]) {
      const key = i < j ? i * n + j : j * n + i;
      if (seen.has(key)) continue;
      seen.add(key);
      pairs.push(i, j);
      focusFlags.push(0);
    }
  }

  // редкие длинные мосты — только там, где это задано топологией (поле осколков)
  if (bridgeCutoff > cutoff) {
    const bridges = Math.max(4, Math.round(n / 25));
    let added = 0;
    for (let i = 0; i < n && added < bridges; i += 1) {
      const ix = shape.positions[i * 3], iy = shape.positions[i * 3 + 1], iz = shape.positions[i * 3 + 2];
      let bestJ = -1;
      let bestD = Infinity;
      for (let j = i + 1; j < n; j += 1) {
        const dx = ix - shape.positions[j * 3];
        const dy = iy - shape.positions[j * 3 + 1];
        const dz = iz - shape.positions[j * 3 + 2];
        const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
        if (d > cutoff && d < bridgeCutoff && d < bestD) {
          bestD = d;
          bestJ = j;
        }
      }
      if (bestJ >= 0) {
        const key = i * n + bestJ;
        if (!seen.has(key)) {
          seen.add(key);
          pairs.push(i, bestJ);
          focusFlags.push(0);
          added += 1;
        }
      }
    }
  }

  const m = pairs.length / 2;
  const outPairs = new Int32Array(pairs);
  const rank = new Float32Array(m);
  const phase = new Float32Array(m);
  const focus = new Uint8Array(focusFlags);
  for (let k = 0; k < m; k += 1) {
    rank[k] = goldenRank(k + 1); // равномерный шаг по всему набору связей
    phase[k] = ((hash32(k * 7919 + 13) % 6283) / 10000) * Math.PI; // 0..π
  }

  return { pairs: outPairs, rank, phase, focus, count: m };
}

function pushNearest(list: Array<[number, number]>, other: number, dist: number, cap: number): void {
  if (list.length < cap) {
    list.push([other, dist]);
    return;
  }
  // вытесняем самого дальнего, если этот ближе
  let worst = 0;
  for (let k = 1; k < list.length; k += 1) if (list[k][1] > list[worst][1]) worst = k;
  if (dist < list[worst][1]) list[worst] = [other, dist];
}
