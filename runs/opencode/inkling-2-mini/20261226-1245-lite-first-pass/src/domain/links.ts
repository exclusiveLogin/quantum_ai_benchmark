/**
 * Связи только между близкими частицами (закон из MATH.md):
 * - длина связи ограничена cutoff (0.42) — длинные прямые не читаются;
 * - у частицы ограничено число связей (5 — «maxPerNode» из settings.json;
 *   по MATH.md это ограничение на частицу, не на кластер);
 * - прореживание РАВНОМЕРНОЕ (uniform-stride): снижение плотности уменьшает
 *   число линий, но не перекашивает форму — нельзя отрезать часть массива;
 * - прозрачность градиентная: ярче у частиц, тише в середине;
 * - лёгкое мерцание — сеть «дышит», а не висит статикой;
 * - связь выделенного узла — мягкая, пульсирующая (0.15–0.42), пунктир 6/7,
 *   ширина 1.25, не сплошная и не закрывает сцену.
 *
 * Все функции чистые: без DOM, React и побочных эффектов.
 */
import type { Vec3 } from './types';

export interface Link {
  /** Индекс первой частицы (a < b). */
  a: number;
  /** Индекс второй частицы. */
  b: number;
  /** Базовая альфа (0..1) — до градиента и мерцания. */
  alpha: number;
  /** Ширина в условных единицах сцены. */
  width: number;
  /** Пунктир [длина, пробел] или null для сплошной линии. */
  dash: [number, number] | null;
  /** Связь выбранного узла (обе частицы в его кластере). */
  focused: boolean;
  /** Фаза мерцания (0..2π) — детерминирована по индексам a,b. */
  phase: number;
  /** Евклидова длина отрезка. */
  length: number;
}

export interface LinkOptions {
  /** Максимальная длина связи (единичный куб). По умолчанию 0.42. */
  cutoff?: number;
  /** Максимальное число связей на частицу. По умолчанию 5. */
  maxPerParticle?: number;
  /** Плотность связей 0..1 (прореживание равномерное). По умолчанию 1. */
  density?: number;
  /** Индексы кластеров выбранных узлов (обе частицы в таком кластере). */
  focusedNodes?: number[];
  /** Ширина сплошной линии (0.8 — из settings.json). */
  width?: number;
  /** Базовая альфа связей покоя (0.55). */
  baseAlpha?: number;
}

/** Детерминированная фаза мерцания связи. */
function linkPhase(a: number, b: number): number {
  const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  const frac = s - Math.floor(s);
  return frac * Math.PI * 2;
}

/** Пространственный ключ середины отрезка (для равномерной сортировки). */
function midpointKey(pa: Vec3, pb: Vec3): number {
  const mx = (pa.x + pb.x) / 2;
  const my = (pa.y + pb.y) / 2;
  const mz = (pa.z + pb.z) / 2;
  return Math.sin(mx * 12.9898 + my * 78.233 + mz * 37.719) * 43758.5453;
}

/**
 * Строит связи между близкими частицами.
 *
 * Жадная выборка по возрастанию расстояния с ограничением степени на частицу
 * (maxPerParticle), затем прореживание uniform-stride по плотности: связи
 * сортируются по пространственному ключу (середина отрезка) и отбираются так,
 * чтобы их число было ~density от полного и размазано по всей структуре.
 */
export function buildLinks(
  positions: Vec3[],
  nodeIndices: number[],
  options: LinkOptions = {},
): Link[] {
  const cutoff = options.cutoff ?? 0.42;
  const maxPerParticle = options.maxPerParticle ?? 5;
  const density = options.density ?? 1;
  const focusedNodes = new Set(options.focusedNodes ?? []);
  const width = options.width ?? 0.8;
  const baseAlpha = options.baseAlpha ?? 0.55;
  const n = positions.length;
  if (n < 2) return [];

  // Candidates[i] — ближайшие соседи i (по возрастанию расстояния), в пределах cutoff.
  const candidates: { j: number; d: number }[][] = new Array(n);
  for (let i = 0; i < n; i++) {
    const cand: { j: number; d: number }[] = [];
    const pi = positions[i];
    for (let j = 0; j < n; j++) {
      if (i === j) continue;
      const pj = positions[j];
      const d = Math.hypot(pj.x - pi.x, pj.y - pi.y, pj.z - pi.z);
      if (d <= cutoff) cand.push({ j, d });
    }
    cand.sort((a, b) => a.d - b.d);
    candidates[i] = cand;
  }

  // Жадная выборка с ограничением степени на частицу.
  const degrees = new Array<number>(n).fill(0);
  const edges = new Map<string, { a: number; b: number; d: number }>();
  for (let i = 0; i < n; i++) {
    for (const { j, d } of candidates[i]) {
      if (degrees[i] >= maxPerParticle) break;
      if (degrees[j] >= maxPerParticle) continue;
      const a = Math.min(i, j);
      const b = Math.max(i, j);
      const key = `${a}_${b}`;
      if (edges.has(key)) continue;
      edges.set(key, { a, b, d });
      degrees[i]++;
      degrees[j]++;
    }
  }

  // Сортировка по пространственному ключу — чтобы прореживание размазывалось
  // по всей структуре, а не резало хвост одного кластера.
  const sorted = [...edges.values()].sort((e1, e2) => {
    const m1 = midpointKey(positions[e1.a], positions[e1.b]);
    const m2 = midpointKey(positions[e2.a], positions[e2.b]);
    return m1 - m2;
  });

  // Uniform-stride: связь на позиции p сохраняется, если floor((p+1)*d) > floor(p*d).
  // Число сохранённых ≈ density от полного и равномерно размазано по структуре.
  const kept = sorted.filter((_, p) => Math.floor((p + 1) * density) > Math.floor(p * density));

  return kept.map(({ a, b, d }) => {
    const focused = focusedNodes.has(nodeIndices[a]) && focusedNodes.has(nodeIndices[b]);
    return {
      a,
      b,
      alpha: baseAlpha,
      width: focused ? 1.25 : width,
      dash: focused ? [6, 7] : null,
      focused,
      phase: linkPhase(a, b),
      length: d,
    };
  });
}

/**
 * Градиент прозрачности вдоль связи: ярче у частиц (t=0 и t=1), тише в середине.
 * alpha(t) = base * (1 - 0.6 * sin²(πt)) — от 1.0 у концов до 0.4 в середине.
 */
export function linkAlphaAt(link: Link, t: number): number {
  if (link.alpha <= 0) return 0;
  const s = Math.sin(Math.PI * t);
  const base = link.alpha * (1 - 0.6 * s * s);
  return Math.max(0, Math.min(1, base));
}

/**
 * Мерцание: базовая альфа умножается на 0.78..1.0 с периодом ~2.6 с — сеть
 * «дышит», а не висит статикой.
 */
export function flickerAlpha(baseAlpha: number, timeMs: number, phase: number): number {
  if (baseAlpha <= 0) return 0;
  const w = Math.sin((2 * Math.PI * timeMs) / 2600 + phase);
  return Math.max(0, Math.min(1, baseAlpha * (0.78 + 0.22 * w)));
}

/**
 * Альфа связи выделенного узла: пульс в диапазоне 0.15–0.42 (settings.json),
 * период ~800 мс — мягкая «дыхательная» волна, не сплошная.
 */
export function focusedLinkAlpha(timeMs: number, phase: number): number {
  const w = Math.sin((2 * Math.PI * timeMs) / 800 + phase);
  return 0.15 + 0.27 * (0.5 + 0.5 * w);
}

/**
 * Итоговая альфа связи в момент времени.
 * gradient — градиент концов; flicker — мерцание сети (false отключает).
 */
export function linkAlpha(
  link: Link,
  t: number,
  timeMs: number,
  options: { gradient?: boolean; flicker?: boolean } = {},
): number {
  const gradient = options.gradient ?? true;
  const flicker = options.flicker ?? true;
  const base = gradient ? linkAlphaAt(link, t) : link.alpha;
  if (link.focused) return focusedLinkAlpha(timeMs, link.phase);
  return flicker ? flickerAlpha(base, timeMs, link.phase) : base;
}
