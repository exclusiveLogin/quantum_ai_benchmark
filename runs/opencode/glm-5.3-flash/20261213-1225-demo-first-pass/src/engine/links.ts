/**
 * Связи между частицами: только близкие, с капом на число связей у точки и
 * стабильным хешем на связь — по нему же идёт равномерное прореживание.
 */

export interface LinkSet {
  /** Индексы концов связи (параллельные массивы). */
  a: Int32Array;
  b: Int32Array;
  /** Стабильный псослучайный хеш [0..1) на связь — ключ прореживания и фазы мерцания. */
  hash: Float32Array;
  count: number;
  /** «Искры» (стыки рваного пучка, T7): видны при любой плотности. */
  spark?: Uint8Array;
}

/** Дробная часть числа — база дешёвого детерминированного хеша. */
function fract(v: number): number {
  return v - Math.floor(v);
}

/**
 * Хеш пары индексов: стабилен между пересчётами связей, распределён равномерно,
 * поэтому порог «hash < density» прореживает связи по ВСЕМУ набору, а не хвостом.
 */
export function pairHash(a: number, b: number): number {
  return fract(Math.sin(a * 127.1 + b * 311.7) * 43758.5453);
}

/**
 * Строит связи по расстоянию в мире: кандидатами становятся пары ближе cutoff,
 * у каждой точки остаётся не более maxPerNode ближайших. Длинных «верёвок» нет
 * по построению; вычислительная сложность O(P²) допустима, потому что связи
 * пересчитываются только при смене топологии или числа частиц.
 *
 * @param pos xyz-тройки фигуры
 * @param cutoff порог расстояния в мировых единицах
 */
export function computeLinks(pos: Float32Array, cutoff: number, maxPerNode: number): LinkSet {
  const count = pos.length / 3;
  const cutoff2 = cutoff * cutoff;
  // Кандидаты по каждой точке: индекс соседа + квадрат расстояния.
  const candI: Array<Array<[number, number]>> = new Array(count);
  for (let i = 0; i < count; i++) candI[i] = [];

  for (let i = 0; i < count; i++) {
    const xi = pos[i * 3];
    const yi = pos[i * 3 + 1];
    const zi = pos[i * 3 + 2];
    for (let j = i + 1; j < count; j++) {
      const dx = xi - pos[j * 3];
      const dy = yi - pos[j * 3 + 1];
      const dz = zi - pos[j * 3 + 2];
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < cutoff2) {
        candI[i].push([j, d2]);
        candI[j].push([i, d2]);
      }
    }
  }

  // Кап на связи у точки: оставляем ближайших — дальние кандидаты отваливаются.
  const kept = new Set<number>();
  for (let i = 0; i < count; i++) {
    const list = candI[i];
    if (list.length > maxPerNode) {
      list.sort((p, q) => p[1] - q[1]);
      list.length = maxPerNode;
    }
    for (const [j] of list) {
      // Ключ пары без коллизий направления: младший индекс старшим разрядом.
      const lo = Math.min(i, j);
      const hi = Math.max(i, j);
      kept.add(lo * count + hi);
    }
  }

  const keys = [...kept];
  const a = new Int32Array(keys.length);
  const b = new Int32Array(keys.length);
  const hash = new Float32Array(keys.length);
  let n = 0;
  for (const key of keys) {
    const lo = Math.floor(key / count);
    const hi = key - lo * count;
    a[n] = lo;
    b[n] = hi;
    hash[n] = pairHash(lo, hi);
    n++;
  }
  return { a, b, hash, count: n };
}

/**
 * Равномерное прореживание: связь живёт при текущей плотности, если её
 * стабильный хеш прошёл порог. Плотность меняется — сеть редеет по всей фигуре.
 */
export function linkVisible(hash: number, density: number): boolean {
  return hash < density;
}

/**
 * Связи из явных пар формы (T7): дедупликация по ключу пары, стабильный хеш
 * каждой связи; «искры» помечаются флагом и не участвуют в прореживании.
 */
export function linksFromPairs(
  count: number,
  pairs: Array<[number, number]>,
  sparks?: Array<[number, number]>,
): LinkSet {
  const index = new Map<number, number>();
  const aList: number[] = [];
  const bList: number[] = [];
  for (const [p, q] of pairs) {
    if (p === q || p < 0 || q < 0 || p >= count || q >= count) continue;
    const key = Math.min(p, q) * count + Math.max(p, q);
    if (index.has(key)) continue;
    index.set(key, aList.length);
    aList.push(p);
    bList.push(q);
  }
  const sparkFlags: number[] = new Array(aList.length).fill(0);
  if (sparks) {
    for (const [p, q] of sparks) {
      if (p === q || p < 0 || q < 0 || p >= count || q >= count) continue;
      const key = Math.min(p, q) * count + Math.max(p, q);
      const at = index.get(key);
      if (at !== undefined) {
        sparkFlags[at] = 1;
      } else {
        // Стык без цепочной связи — отдельная связь-искра.
        index.set(key, aList.length);
        aList.push(p);
        bList.push(q);
        sparkFlags.push(1);
      }
    }
  }
  const n = aList.length;
  const a = new Int32Array(n);
  const b = new Int32Array(n);
  const hash = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    a[i] = aList[i];
    b[i] = bList[i];
    hash[i] = pairHash(a[i], b[i]);
  }
  return { a, b, hash, count: n, spark: Uint8Array.from(sparkFlags) };
}
