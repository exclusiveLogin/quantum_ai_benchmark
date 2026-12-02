// Scene geometry for Quantum Neural Core.
// Pure math: a Fibonacci sphere of exactly PARTICLE_COUNT points, custom
// X/Y/Z rotation matrices and a perspective projection. No Three.js here.

/** The sphere always holds exactly this many particles (domain truth). */
export const PARTICLE_COUNT = 150;

/** Field of view used by the perspective projection. */
export const FOV = 3.2;

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface ProjectedPoint {
  x: number;
  y: number;
  /** Depth in [-1, 1]; used to fade bonds and scale nodes. */
  z: number;
  /** Perspective scale (>1 is closer). */
  scale: number;
}

/**
 * Distribute `count` points evenly on a unit sphere using the Fibonacci /
 * golden-ratio spiral. Deterministic, so the shape is stable across frames.
 */
export function fibonacciSphere(count: number): Vec3[] {
  const points: Vec3[] = [];
  const goldenRatio = (1 + Math.sqrt(5)) / 2;
  for (let i = 0; i < count; i++) {
    const y = 1 - (i / Math.max(1, count - 1)) * 2; // spans [-1, 1]
    const radiusAtY = Math.sqrt(Math.max(0, 1 - y * y));
    const theta = i * 2 * Math.PI / goldenRatio;
    points.push({
      x: Math.cos(theta) * radiusAtY,
      y,
      z: Math.sin(theta) * radiusAtY,
    });
  }
  return points;
}

/** Rotate a vector around the X axis by `angle` radians. */
export function rotateX(v: Vec3, angle: number): Vec3 {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return { x: v.x, y: v.y * cos - v.z * sin, z: v.y * sin + v.z * cos };
}

/** Rotate a vector around the Y axis by `angle` radians. */
export function rotateY(v: Vec3, angle: number): Vec3 {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return { x: v.x * cos + v.z * sin, y: v.y, z: -v.x * sin + v.z * cos };
}

/** Rotate a vector around the Z axis by `angle` radians. */
export function rotateZ(v: Vec3, angle: number): Vec3 {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return { x: v.x * cos - v.y * sin, y: v.x * sin + v.y * cos, z: v.z };
}

/** Apply a full X/Y/Z rotation (a small rotation matrix chain). */
export function rotate(v: Vec3, ax: number, ay: number, az: number): Vec3 {
  return rotateZ(rotateY(rotateX(v, ax), ay), az);
}

/** Perspective-project a unit-sphere point onto a canvas of `width` x `height`. */
export function project(p: Vec3, width: number, height: number): ProjectedPoint {
  const distance = FOV + p.z;
  const scale = FOV / Math.max(0.5, distance);
  return {
    x: width / 2 + p.x * scale * (width * 0.5),
    y: height / 2 + p.y * scale * (height * 0.5),
    z: p.z,
    scale,
  };
}
