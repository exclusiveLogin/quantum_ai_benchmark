/**
 * Вспомогательная математика сцены: векторы, повороты, perspectiva.
 * Вынесено из topologies.ts, чтобы и топологии, и движок использовали одни и те же типы.
 */
import { TAU } from './color';

export type Vec3 = [number, number, number];

export const v3 = (x = 0, y = 0, z = 0): Vec3 => [x, y, z];

export function norm(a: Vec3): Vec3 {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
}

/**
 * Поворот точки вокруг Y (вертикальной оси) на angle.
 * Непрерывное вращение сцены — только по этой оси.
 */
export function rotY(p: Vec3, angle: number, out: Vec3): Vec3 {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  out[0] = p[0] * c + p[2] * s;
  out[1] = p[1];
  out[2] = -p[0] * s + p[2] * c;
  return out;
}

/**
 * Наклон камеры вокруг X: плавный уход к «своему» наклону каждой топологии.
 */
export function rotX(p: Vec3, angle: number, out: Vec3): Vec3 {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  out[0] = p[0];
  out[1] = p[1] * c - p[2] * s;
  out[2] = p[1] * s + p[2] * c;
  return out;
}

/** Небольшой крен вокруг Z — «живая» камера, не статичная картинка. */
export function rotZ(p: Vec3, angle: number, out: Vec3): Vec3 {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  out[0] = p[0] * c - p[1] * s;
  out[1] = p[0] * s + p[1] * c;
  out[2] = p[2];
  return out;
}

/**
 * Perspective-проекция: камера наdistance по Z смотрит в начало координат.
 * f — фокус (пикселей), cx/cy — центр сцены.
 */
export function project(p: Vec3, distance: number, f: number, cx: number, cy: number, out: [number, number]): void {
  const z = p[2] + distance;
  const k = f / Math.max(0.35, z);
  out[0] = cx + p[0] * k;
  out[1] = cy + p[1] * k;
}

/** Гладкая безынерционная волна:脉冲 по pulseHz. */
export function pulseWave(t: number, hz: number): number {
  const s = Math.sin(TAU * hz * t);
  const spike = Math.pow(Math.max(0, s), 10);
  return spike * 1.6 + s * 0.12;
}

/** Медленная энергетическая волна CH2: плавный синус с дрифтом фазы. */
export function energyWave(t: number, energy: number): number {
  return Math.sin(TAU * 0.38 * t + Math.sin(t * 0.9) * 0.7) * (0.45 + energy * 0.55);
}
