/**
 * clusters.ts — соответствие «частица ↔ узел» (spec/MATH.md §2).
 * Кластеры обязаны быть пространственно связными: частицы упорядочены по фигуре,
 * поэтому узлу назначается НЕПРЕРЫВНЫЙ БЛОК индексов k = floor(i * N / P),
 * а не i % N (перемешивание даёт совпадающие центроиды и чушь в приборах).
 * Чистые функции, без побочных эффектов.
 */

/** Узел частицы i: непрерывный блок индексов. */
export function nodeIndexOf(particle: number, particleCount: number, nodeCount: number): number {
  return Math.min(nodeCount - 1, Math.floor((particle * nodeCount) / particleCount));
}

/** Массив соответствий для всех частиц (детерминированный, длины P). */
export function nodeAssignment(particleCount: number, nodeCount: number): Int32Array {
  const out = new Int32Array(particleCount);
  for (let i = 0; i < particleCount; i++) out[i] = nodeIndexOf(i, particleCount, nodeCount);
  return out;
}

/** Границы кластеров: [start, end) индексов частиц каждого узла — блоки без пропусков. */
export function clusterBounds(particleCount: number, nodeCount: number): { start: number; end: number }[] {
  const bounds: { start: number; end: number }[] = [];
  for (let k = 0; k < nodeCount; k++) {
    // первый индекс частицы узла k: минимальное i с floor(i*N/P) >= k  =>  i >= ceil(k*P/N)
    const start = Math.min(particleCount, Math.ceil((k * particleCount) / nodeCount));
    const end = k === nodeCount - 1 ? particleCount
      : Math.min(particleCount, Math.ceil(((k + 1) * particleCount) / nodeCount));
    bounds.push({ start, end: Math.max(end, start) });
  }
  return bounds;
}