export const GOLDEN = Math.PI * (3 - Math.sqrt(5)); // 2.399963…

export const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

/** '#0af' / '#00aaff' -> 'rgba(0,170,255,a)' — нужен там, где CSS color-mix не поддержан (полосы прокрутки). */
export function hexA(hex: string, alpha: number): string {
  const h = hex.trim().replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  const n = Number.parseInt(full, 16);
  if (!Number.isFinite(n) || full.length !== 6) return `rgba(128, 128, 128, ${alpha})`;
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}
export const easeInOut = (t: number): number => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
export const smoothTo = (cur: number, target: number, k: number, dt: number): number =>
  cur + (target - cur) * (1 - Math.exp(-k * dt));

/** Rotate a point by rx (X axis), ry (Y axis), rz (Z axis) — own matrix math, no 3D engine. */
export function rotate3(x: number, y: number, z: number, rx: number, ry: number, rz: number): [number, number, number] {
  const cy = Math.cos(ry), sy = Math.sin(ry);
  let x1 = x * cy + z * sy;
  let z1 = -x * sy + z * cy;
  const cx = Math.cos(rx), sx = Math.sin(rx);
  const y1 = y * cx - z1 * sx;
  z1 = y * sx + z1 * cx;
  const cz = Math.cos(rz), sz = Math.sin(rz);
  const x2 = x1 * cz - y1 * sz;
  const y2 = x1 * sz + y1 * cz;
  return [x2, y2, z1];
}

/** Perspective projection to canvas space. Returns scale factor + depth for alpha. */
export function project(
  x: number, y: number, z: number, w: number, h: number, spread: number,
): { sx: number; sy: number; depth: number } {
  const fov = 3.2;
  const k = fov / (fov + z);
  return {
    sx: w / 2 + x * k * spread,
    sy: h / 2 - y * k * spread,
    depth: clamp01((z + 1.2) / 2.4),
  };
}

/** Fibonacci sphere direction for index i of n. */
export function fibSphere(i: number, n: number): [number, number, number] {
  const y = 1 - (2 * (i + 0.5)) / n;
  const r = Math.sqrt(Math.max(0, 1 - y * y));
  const th = GOLDEN * i;
  return [r * Math.cos(th), y, r * Math.sin(th)];
}

/** Deterministic pseudo-random in [0,1) from an integer seed — keeps layouts repeatable. */
export function rnd(seed: number): number {
  const s = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return s - Math.floor(s);
}

/** Perceived luminance of #rrggbb — used to darken bright data colours in the light theme. */
export function luminance(hex: string): number {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return 0.5;
  const int = parseInt(m[1], 16);
  const r = (int >> 16) & 255, g = (int >> 8) & 255, b = int & 255;
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

/** Mix a colour toward black so it stays readable on a light background. */
export function readable(hex: string, lightTheme: boolean): string {
  if (!lightTheme) return hex;
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return hex;
  const int = parseInt(m[1], 16);
  const f = 0.30 + 0.30 * (1 - luminance(hex));   // темнее: на белом тонкие линии должны читаться
  const ch = [(int >> 16) & 255, (int >> 8) & 255, int & 255]
    .map((c) => Math.round(c * f).toString(16).padStart(2, '0'));
  return `#${ch.join('')}`;
}

export function hslColor(hue: number, sat: number, light: number): string {
  return `hsl(${hue} ${sat}% ${light}%)`;
}
