/**
 * Цветовые утилиты: hex -> rgba, затемнение, смешивание.
 * Используются палитрой канвасов, чтобы светлая тема затемняла чернила
 * данных (множитель из settings), а не бледнела в пастель.
 */

export interface Rgb { r: number; g: number; b: number }

export function hexToRgb(hex: string): Rgb {
  const h = hex.replace('#', '');
  const s = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  const n = parseInt(s.slice(0, 6), 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

export function rgba(hex: string, a: number): string {
  const { r, g, b } = hexToRgb(hex);
  return `rgba(${r},${g},${b},${Math.max(0, Math.min(1, a)).toFixed(3)})`;
}

/** Множитель яркости: 0.42 — затемнение к «сочным тёмным чернилам». */
export function darken(hex: string, f: number): string {
  const { r, g, b } = hexToRgb(hex);
  const c = (v: number) => Math.round(Math.max(0, Math.min(255, v * f)));
  return `rgb(${c(r)},${c(g)},${c(b)})`;
}

export function mixHex(a: string, b: string, t: number): string {
  const A = hexToRgb(a);
  const B = hexToRgb(b);
  const c = (x: number, y: number) => Math.round(x + (y - x) * t);
  return `rgb(${c(A.r, B.r)},${c(A.g, B.g)},${c(A.b, B.b)})`;
}

/** Перевод hex в hsl-красный канал-независимый оттенок (для свечения). */
export function glowOf(hex: string, a: number): string {
  return rgba(hex, a);
}

export const TAU = Math.PI * 2;
export const GOLDEN_ANGLE = 2.399963229728653;

/** Детерминированный псевдошум по целочисленным аргументам (стабильный между кадрами). */
export function hash3(a: number, b: number, c: number): number {
  const x = Math.sin(a * 12.9898 + b * 78.233 + c * 37.719) * 43758.5453;
  return x - Math.floor(x);
}

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** ease-in-out для морфинга и камеры. */
export function easeInOut(t: number): number {
  return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
}
