/**
 * Построение связей сцены.
 *
 * Законы канона, которые здесь зашиты:
 * - связь ставится только между близкими частицами (порог — свойство топологии), поэтому
 *   длинных прямых «через полсцены» не бывает;
 * - у частицы ограниченное число связей (максимум ~5) — сеть читается, а не превращается в кашу;
 * - прореживание слайдером плотности равномерное: шаг по всему набору, а не обрезка с конца.
 *
 * Поиск соседей идёт через пространственную решётку: наивный перебор O(N²) при 400 частицах
 * на каждой смене топологии уже заметен, а решётка даёт O(N).
 */

/** Набор связей: пары индексов и фаза мерцания каждой связи. */
export interface LinkSet {
  a: Int32Array;
  b: Int32Array;
  phase: Float32Array;
}

/**
 * Строит связи по близости.
 * @param positions плоский массив x,y,z
 * @param count число частиц
 * @param cutoff порог расстояния в мире
 * @param maxLinks максимум связей на частицу
 * @returns пары индексов (a < b), каждая встречается один раз
 */
export function buildLinks(
  positions: Float32Array,
  count: number,
  cutoff: number,
  maxLinks: number,
): LinkSet {
  if (count < 2 || cutoff <= 0) {
    return { a: new Int32Array(0), b: new Int32Array(0), phase: new Float32Array(0) };
  }
  const cell = cutoff;
  const grid = new Map<string, number[]>();
  const key = (cx: number, cy: number, cz: number): string => `${cx},${cy},${cz}`;

  for (let i = 0; i < count; i++) {
    const cx = Math.floor(positions[i * 3] / cell);
    const cy = Math.floor(positions[i * 3 + 1] / cell);
    const cz = Math.floor(positions[i * 3 + 2] / cell);
    const k = key(cx, cy, cz);
    const bucket = grid.get(k);
    if (bucket) bucket.push(i);
    else grid.set(k, [i]);
  }

  const cutoff2 = cutoff * cutoff;
  const pairs: number[] = [];
  const seen = new Set<number>();
  const maxTotal = maxLinks * count;

  for (let i = 0; i < count && pairs.length / 2 < maxTotal; i++) {
    const cx = Math.floor(positions[i * 3] / cell);
    const cy = Math.floor(positions[i * 3 + 1] / cell);
    const cz = Math.floor(positions[i * 3 + 2] / cell);
    const candidates: { j: number; d: number }[] = [];

    for (let ox = -1; ox <= 1; ox++) {
      for (let oy = -1; oy <= 1; oy++) {
        for (let oz = -1; oz <= 1; oz++) {
          const bucket = grid.get(key(cx + ox, cy + oy, cz + oz));
          if (!bucket) continue;
          for (const j of bucket) {
            if (j <= i) continue;
            const dx = positions[j * 3] - positions[i * 3];
            const dy = positions[j * 3 + 1] - positions[i * 3 + 1];
            const dz = positions[j * 3 + 2] - positions[i * 3 + 2];
            const d2 = dx * dx + dy * dy + dz * dz;
            if (d2 > cutoff2) continue;
            const pairKey = i * 4096 + j;
            if (seen.has(pairKey)) continue;
            candidates.push({ j, d: d2 });
          }
        }
      }
    }

    candidates.sort((p, q) => p.d - q.d);
    for (const candidate of candidates.slice(0, maxLinks)) {
      const pairKey = i * 4096 + candidate.j;
      if (seen.has(pairKey)) continue;
      seen.add(pairKey);
      pairs.push(i, candidate.j);
    }
  }

  const total = pairs.length / 2;
  const a = new Int32Array(total);
  const b = new Int32Array(total);
  const phase = new Float32Array(total);
  for (let k = 0; k < total; k++) {
    a[k] = pairs[k * 2];
    b[k] = pairs[k * 2 + 1];
    // Фаза из золотого отношения: связи «дышат» не синхронно, но и не случайно — картинка стабильна.
    phase[k] = (k * 0.61803398875) % 1;
  }
  return { a, b, phase };
}

/**
 * Решает, видна ли связь при текущей плотности.
 *
 * Шаг по золотому отношению даёт равномерную выборку по всему набору: при 20% плотности линии
 * остаются по всей фигуре (теряется детализация, но не половина формы).
 * @param index номер связи в наборе
 * @param density плотность 0…1
 */
export function isLinkVisible(index: number, density: number): boolean {
  if (density >= 0.999) return true;
  return (index * 0.61803398875) % 1 < density;
}
