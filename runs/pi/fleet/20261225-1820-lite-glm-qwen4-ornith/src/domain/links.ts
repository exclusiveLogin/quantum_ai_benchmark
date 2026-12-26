/**
 * links.ts — связи «только между близкими» частицами (spec/MATH.md §2).
 * Длинных прямых через сцену нет: порог близости — cutoff из data.json.
 * Число связей частицы ограничено (maxPerNode). Прореживание по плотности —
 * РАЗНОМЕРНОЕ по структуре (детерминированный хеш связи), а не отрезок массива:
 * форма сети не перекашивается. Чистые функции.
 */

import type { Link } from '../types';

/** Детерминированный хеш пары (xorshift-смесь) — стабильный порядок прореживания. */
function linkHash(a: number, b: number): number {
  let h = (Math.imul(a, 2654435761) ^ Math.imul(b, 40503) ^ 0x9e3779b9) >>> 0;
  h ^= h >>> 16; h = Math.imul(h, 2246822507);
  h ^= h >>> 13; h = Math.imul(h, 3266489909);
  h ^= h >>> 16;
  return h >>> 0;
}

/**
 * Строит связи: все пары ближе cutoff, сортировка по расстоянию,
 * жадный отбор — у частицы не больше maxPerNode связей.
 * Плотность связей задаёт cutoff (приходит из data.json), не код.
 */
export function buildLinks(positions: Float32Array, cutoff: number, maxPerNode: number): Link[] {
  const p = Math.floor(positions.length / 3);
  const candidates: { a: number; b: number; d: number }[] = [];
  const cutoff2 = cutoff * cutoff;
  for (let i = 0; i < p; i++) {
    const ix = positions[i * 3], iy = positions[i * 3 + 1], iz = positions[i * 3 + 2];
    for (let j = i + 1; j < p; j++) {
      const dx = positions[j * 3] - ix;
      const dy = positions[j * 3 + 1] - iy;
      const dz = positions[j * 3 + 2] - iz;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 <= cutoff2) candidates.push({ a: i, b: j, d: d2 });
    }
  }
  candidates.sort((u, v) => u.d - v.d);
  const degree = new Int32Array(p);
  const links: Link[] = [];
  for (const c of candidates) {
    if (degree[c.a] >= maxPerNode || degree[c.b] >= maxPerNode) continue;
    degree[c.a]++;
    degree[c.b]++;
    links.push({ a: c.a, b: c.b });
  }
  return links;
}

/**
 * Равномерное прореживание: связь остаётся, если её хеш < density.
 * Хеш не зависит от индексов-соседей и порядка обхода, поэтому убранные связи
 * распределены по всей структуре равномерно — форма не перекашивается.
 */
export function decimateLinks(links: Link[], density: number): Link[] {
  const d = Math.min(1, Math.max(0, density));
  if (d >= 1) return links.slice();
  const threshold = d * 4294967296;
  const out: Link[] = [];
  for (const l of links) {
    if (linkHash(l.a, l.b) < threshold) out.push(l);
  }
  return out;
}