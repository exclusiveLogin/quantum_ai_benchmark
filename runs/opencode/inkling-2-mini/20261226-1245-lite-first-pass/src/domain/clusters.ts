/**
 * Закон кластеров узлов: сплошные блоки индексов.
 *
 * Частицы лежат в единичном кубе, упорядоченные по ключу Мортона (см.
 * topologies.ts), поэтому непрерывный блок индексов `k = floor(i * nodeCount /
 * particleCount)` соответствует связной области фигуры — кластеру узла.
 * Формула `i % nodeCount` запрещена: она перемешивает кластеры, центроиды
 * совпадают и приборы (эквалайзер, локус) показывают чушь.
 */

/** Индекс кластера (0..nodeCount-1) для частицы i. */
export function nodeIndexFor(i: number, particleCount: number, nodeCount: number): number {
  if (particleCount <= 0 || nodeCount <= 0) return 0;
  const k = Math.floor((i * nodeCount) / particleCount);
  return Math.max(0, Math.min(nodeCount - 1, k));
}

/** Список индексов кластеров — по одной позиции на частицу. */
export function nodeIndices(particleCount: number, nodeCount: number): number[] {
  const out = new Array<number>(particleCount);
  for (let i = 0; i < particleCount; i++) out[i] = nodeIndexFor(i, particleCount, nodeCount);
  return out;
}

/**
 * Интервалы сплошных блоков [start, end) для каждого кластера.
 * Каждый интервал непустой при particleCount >= nodeCount (при меньших
 * значениях некоторые кластеры пусты — тогда конец равен началу).
 */
export function clusterRanges(
  particleCount: number,
  nodeCount: number,
): { start: number; end: number }[] {
  const ranges: { start: number; end: number }[] = [];
  for (let k = 0; k < nodeCount; k++) {
    const start = Math.floor((k * particleCount) / nodeCount);
    const end = Math.floor(((k + 1) * particleCount) / nodeCount);
    ranges.push({ start, end: Math.max(end, start) });
  }
  return ranges;
}

/** Число частиц в каждом кластере (длина nodeCount). */
export function clusterCounts(particleCount: number, nodeCount: number): number[] {
  const ranges = clusterRanges(particleCount, nodeCount);
  return ranges.map((r) => r.end - r.start);
}

/** Сумма частиц всех кластеров — всегда равна particleCount (инвариант). */
export function totalParticles(particleCount: number, nodeCount: number): number {
  return clusterCounts(particleCount, nodeCount).reduce((sum, c) => sum + c, 0);
}
