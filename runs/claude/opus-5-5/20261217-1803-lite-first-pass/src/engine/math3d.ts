/** Собственная 3D-математика сцены: повороты X/Y/Z и перспектива без движков. */

/** Точка/вектор в мире сцены (фигура вписана в куб ~[-1, 1]). */
export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/** Матрица 3×3 построчно: m[0..2] — первая строка. */
export type Mat3 = [number, number, number, number, number, number, number, number, number];

/** Поворот вокруг X (наклон камеры). */
export function rotX(a: number): Mat3 {
  const c = Math.cos(a), s = Math.sin(a);
  return [1, 0, 0, 0, c, -s, 0, s, c];
}

/** Поворот вокруг Y (собственное вращение сцены). */
export function rotY(a: number): Mat3 {
  const c = Math.cos(a), s = Math.sin(a);
  return [c, 0, s, 0, 1, 0, -s, 0, c];
}

/** Поворот вокруг Z (крен камеры). */
export function rotZ(a: number): Mat3 {
  const c = Math.cos(a), s = Math.sin(a);
  return [c, -s, 0, s, c, 0, 0, 0, 1];
}

/** Произведение матриц a·b: сначала применяется b, затем a. */
export function mul(a: Mat3, b: Mat3): Mat3 {
  const r = new Array(9).fill(0) as Mat3;
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 3; j++) r[i * 3 + j] = a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j];
  return r;
}

/** Применяет матрицу к точке, результат пишет в `out` (без аллокаций в кадре). */
export function apply(m: Mat3, x: number, y: number, z: number, out: Vec3): Vec3 {
  out.x = m[0] * x + m[1] * y + m[2] * z;
  out.y = m[3] * x + m[4] * y + m[5] * z;
  out.z = m[6] * x + m[7] * y + m[8] * z;
  return out;
}

/** Плавная кривая морфинга ease-in-out (кубическая). */
export function easeInOut(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

/** Детерминированный ГПСЧ (mulberry32): одинаковые формы между перезапусками и в приёмке. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Евклидово расстояние между точками. */
export function dist(a: Vec3, b: Vec3): number {
  const dx = a.x - b.x, dy = a.y - b.y, dz = a.z - b.z;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}
