// Собственная математика поворотов X/Y/Z, перспективы и цвета. Никаких 3D-движков.

export type Mat3 = Float64Array; // row-major 3x3

export function matRotX(a: number): Mat3 {
  const c = Math.cos(a), s = Math.sin(a);
  return new Float64Array([1, 0, 0, 0, c, -s, 0, s, c]);
}

export function matRotY(a: number): Mat3 {
  const c = Math.cos(a), s = Math.sin(a);
  return new Float64Array([c, 0, s, 0, 1, 0, -s, 0, c]);
}

export function matRotZ(a: number): Mat3 {
  const c = Math.cos(a), s = Math.sin(a);
  return new Float64Array([c, -s, 0, s, c, 0, 0, 0, 1]);
}

export function matMul(a: Mat3, b: Mat3): Mat3 {
  const out = new Float64Array(9);
  for (let r = 0; r < 3; r += 1) {
    for (let c = 0; c < 3; c += 1) {
      out[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c];
    }
  }
  return out;
}

export function matApply(m: Mat3, x: number, y: number, z: number): [number, number, number] {
  return [
    m[0] * x + m[1] * y + m[2] * z,
    m[3] * x + m[4] * y + m[5] * z,
    m[6] * x + m[7] * y + m[8] * z,
  ];
}

export const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/** ease-in-out для морфинга топологии. */
export function easeInOut(t: number): number {
  const x = clamp(t, 0, 1);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

/** ease-out для твина прокрутки лога. */
export function easeOut(t: number): number {
  const x = clamp(t, 0, 1);
  return 1 - Math.pow(1 - x, 3);
}

/** Детерминированный rank в [0,1) — равномерное прореживание связей по всей структуре. */
export function goldenRank(i: number): number {
  const phi = 0.6180339887498949;
  return (i * phi) % 1;
}

/** Быстрый хэш — для фаз мерцания и hex-кодов лога. */
export function hash32(n: number): number {
  let x = n | 0;
  x ^= x >>> 16;
  x = Math.imul(x, 0x45d9f3b);
  x ^= x >>> 16;
  return x >>> 0;
}

export function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  const n = parseInt(full, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const hh = (((h % 360) + 360) % 360) / 360;
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const conv = (t: number): number => {
    let x = t;
    if (x < 0) x += 1;
    if (x > 1) x -= 1;
    if (x < 1 / 6) return p + (q - p) * 6 * x;
    if (x < 1 / 2) return q;
    if (x < 2 / 3) return p + (q - p) * (2 / 3 - x) * 6;
    return p;
  };
  return [conv(hh + 1 / 3) * 255, conv(hh) * 255, conv(hh - 1 / 3) * 255];
}

export function rgba(rgb: [number, number, number], a: number): string {
  return `rgba(${Math.round(rgb[0])},${Math.round(rgb[1])},${Math.round(rgb[2])},${a.toFixed(3)})`;
}

/** Оттенок узла — его идентичность; в светлой теме уводится в тёмный тон (чернила). */
export function nodeRgb(hue: number, theme: 'dark' | 'light', inkMultiplier: number): [number, number, number] {
  if (theme === 'dark') return hslToRgb(hue, 0.95, 0.62);
  const l = clamp(0.34 * inkMultiplier + 0.08, 0.05, 0.45);
  return hslToRgb(hue, 0.72, l);
}

/** Акцент в светлой теме темнеет, иначе хром и сцена тонут на белом. */
export function accentRgb(hex: string, theme: 'dark' | 'light', inkMultiplier: number): [number, number, number] {
  const base = hexToRgb(hex);
  if (theme === 'dark') return base;
  const k = clamp(inkMultiplier + 0.15, 0.2, 0.7);
  return [base[0] * k, base[1] * k, base[2] * k];
}

/** Относительная яркость Rec.709 — для замера контраста сцены в приёмке. */
export function luminance(r: number, g: number, b: number): number {
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}
