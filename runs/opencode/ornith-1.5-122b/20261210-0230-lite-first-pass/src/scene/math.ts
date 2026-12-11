// Чистая математика сцены: векторы, повороты, проекции распределений.
// Без 3D-движков — собственные X/Y/Z и перспектива (см. PROMPT.md «Сцена»).

import type { V3 } from './types'

export function add(a: V3, b: V3): V3 {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z }
}

export function sub(a: V3, b: V3): V3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z }
}

export function scale(a: V3, k: number): V3 {
  return { x: a.x * k, y: a.y * k, z: a.z * k }
}

export function dot(a: V3, b: V3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z
}

export function len(a: V3): number {
  return Math.sqrt(a.x * a.x + a.y * a.y + a.z * a.z)
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t
}

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v
}

/** Плавный кубический ease-in-out для морфинга и камеры. */
export function easeInOut(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2
}

/** Первый порядок счёта к цели: за шаг проходит долю k. Используется для морфинга. */
export function approach(current: number, target: number, k: number): number {
  return current + (target - current) * k
}

// --- распределения ---

let spare: number | null = null

/** Гауссовский шум N(0,1) через преобразование Бокса-Мюллера (с кэшем пары). */
export function gaussian(): number {
  if (spare !== null) {
    const s = spare
    spare = null
    return s
  }
  let u = 0
  let v = 0
  let s = 0
  do {
    u = Math.random() * 2 - 1
    v = Math.random() * 2 - 1
    s = u * u + v * v
  } while (s === 0 || s >= 1)
  const m = Math.sqrt((-2 * Math.log(s)) / s)
  spare = v * m
  return u * m
}

/**
 * Равномерные точки по сфере золотого сечения (Fibonacci), в порядке обхода —
 * так непрерывные блоки индексов дают связные области поверхности.
 */
export function fibonacciSphere(n: number): V3[] {
  const out: V3[] = new Array(n)
  const ga = Math.PI * (3 - Math.sqrt(5)) // золотой угол
  for (let i = 0; i < n; i++) {
    const t = (i + 0.5) / n // по оси Y от 0 до 1
    const y = 1 - t * 2
    const r = Math.sqrt(1 - y * y)
    const theta = ga * i
    out[i] = { x: Math.cos(theta) * r, y, z: Math.sin(theta) * r }
  }
  return out
}

/** Масштабирование фигуры к единичному кубу: нормируем по максимальному радиусу. */
export function normalizeToUnit(points: V3[]): V3[] {
  let max = 0.0001
  for (const p of points) {
    const d = p.x * p.x + p.y * p.y + p.z * p.z
    if (d > max) max = d
  }
  const s = 1 / Math.sqrt(max)
  return points.map((p) => ({ x: p.x * s, y: p.y * s, z: p.z * s }))
}
