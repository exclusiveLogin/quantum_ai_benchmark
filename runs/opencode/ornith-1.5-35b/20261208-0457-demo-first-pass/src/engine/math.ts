/** Математика сцены: собственные повороты X/Y/Z, перспектива, Fibonacci-сфера, кластеры.
 *  Движков нет — всё выводится из координат. */

export const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5)); // ~2.399 rad, золотое сечение

/** Поворот вокруг оси X. */
export function rotateX(p: { x: number; y: number; z: number }, a: number): { x: number; y: number; z: number } {
  const c = Math.cos(a), s = Math.sin(a);
  return { x: p.x, y: p.y * c - p.z * s, z: p.y * s + p.z * c };
}

/** Поворот вокруг оси Y. */
export function rotateY(p: { x: number; y: number; z: number }, a: number): { x: number; y: number; z: number } {
  const c = Math.cos(a), s = Math.sin(a);
  return { x: p.x * c + p.z * s, y: p.y, z: -p.x * s + p.z * c };
}

/** Поворот вокруг оси Z. */
export function rotateZ(p: { x: number; y: number; z: number }, a: number): { x: number; y: number; z: number } {
  const c = Math.cos(a), s = Math.sin(a);
  return { x: p.x * c - p.y * s, y: p.x * s + p.y * c, z: p.z };
}

/** Перспектива: ближе к камере (меньше depth) → крупнее. Измерено вдоль оси взгляда.
 *  Масштаб зажат в [0.8, 1.3], чтобы частицы не «упирались» в камеру (взрыв размера/уход за экран) —
 *  глубина передаётся сжатой перспективой + прозрачностью/размером в рендере, а не бесконечным масштабом. */
export function projectScale(depth: number, fov: number): number {
  const s = fov / (fov + depth);
  return Math.min(1.3, Math.max(0.8, s));
}

/** Fibonacci-сфера: частицы по поверхности по золотому сечению.
 *  Соседние индексы близки в пространстве — непрерывные блоки = кластеры узлов. */
export function fibonacciSphere(i: number, n: number, radius: number): { x: number; y: number; z: number } {
  const t = n <= 1 ? 0 : i / (n - 1);
  const y = 1 - t * 2;                 // от +1 (верх) до -1 (низ)
  const r = Math.sqrt(Math.max(0, 1 - y * y));
  const theta = GOLDEN_ANGLE * i;
  return { x: Math.cos(theta) * r * radius, y, z: Math.sin(theta) * r * radius };
}

/** Кластер узла для частицы i по непрерывному блоку (MATH §1): k = floor(i * nodeCount / particleCount).
 *  i % nodeCount перемешивает кластеры — здесь не используется. */
export function clusterNode(i: number, particleCount: number, nodeCount: number): number {
  return Math.floor((i * nodeCount) / particleCount);
}

/** Нормированное расстояние в пределах [0,1] для прореживания связей (stride, а не обрезка с конца). */
export function decimateStride(i: number, total: number, density: number): boolean {
  // плотность 1 → все связи; 0 → ни одной; равномерный шаг по всему набору.
  return (i % Math.max(1, Math.round((1 - density) * total + 1))) < 1 || density >= 1;
}

/** Углы наклона камеры по мета топологии («свой» наклон, чтобы форма читалась). */
export function cameraTiltFor(_family: string | undefined, id: string): number {
  switch (id) {
    case 'torus':
    case 'disc':      // плоскости XZ → смотрим сверху
      return -1.25;
    case 'helix':
    case 'bundle':
    case 'bundle-broken': // вдоль оси
      return 0.15;
    case 'lattice-cube':
    case 'fractal-tetra':
      return 0.95;   // изометрия
    case 'fractal-snowflake':
      return -1.1;   // почти фронтально
    case 'vortex':
      return -1.35;  // взгляд в воронку
    case 'fractal-tree':
      return -0.5;   // от корня вглубь
    default:          // сфера / облако — лёгкий наклон
      return 0.45;
  }
}
