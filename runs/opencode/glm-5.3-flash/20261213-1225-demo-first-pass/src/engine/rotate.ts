/**
 * Собственная 3D-математика: повороты X/Y/Z и перспектива. Никаких движков —
 * только синусы, косинусы и одно деление на глубину.
 */

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/**
 * Последовательный поворот точки: сначала Y (вращение сцены вокруг вертикали),
 * затем X и Z (наклоны камеры). Порядок даёт стабильный «горизонт» при любом
 * спине: наклон живёт в системе камеры, а не в системе фигуры.
 */
export function rotateXYZ(
  x: number,
  y: number,
  z: number,
  sinY: number,
  cosY: number,
  sinX: number,
  cosX: number,
  sinZ: number,
  cosZ: number,
): Vec3 {
  // Y: спин вокруг вертикальной оси
  const x1 = x * cosY + z * sinY;
  const z1 = -x * sinY + z * cosY;
  // X: наклон камеры к зрителю
  const y2 = y * cosX - z1 * sinX;
  const z2 = y * sinX + z1 * cosX;
  // Z: лёгкий крен для живости кадра
  const x3 = x1 * cosZ - y2 * sinZ;
  const y3 = x1 * sinZ + y2 * cosZ;
  return { x: x3, y: y3, z: z2 };
}

/**
 * Перспективная проекция в пиксели холста. Камера на оси Z позади фигуры:
 * масштаб монотонно растёт при приближении частицы (z → камере), что и даёт
 * «дальше слабее и мельче» без ветвлений.
 *
 * @param z координата после поворотов, в диапазоне примерно [-1..1]
 * @returns экранная шкала > 0; больше — ближе к камере
 */
export function perspectiveScale(z: number, distance: number, focal: number): number {
  return focal / (distance - z);
}
