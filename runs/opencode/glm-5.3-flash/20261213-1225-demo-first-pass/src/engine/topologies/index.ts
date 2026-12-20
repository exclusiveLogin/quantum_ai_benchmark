/**
 * Вход библиотеки топологий (T7): реестр форм из shapes.ts с откатом к сфере
 * и доворот камеры под форму. Наклоны — хореография по токену camera из
 * data/topologies.json («above-ring», «isometric»…), числа в коде, состав —
 * в данных.
 */

import { shapes, type ShapeDef } from './shapes';

/** Неизвестная топология — сфера: стартовая база обязана рисоваться всегда. */
export function getShape(id: string): ShapeDef {
  return shapes[id] ?? shapes.sphere;
}

/** Доворот камеры (рад) по токену camera из данных; неизвестный токен — нули. */
const CAMERA_TILT: Record<string, { pitch: number; yaw: number }> = {
  'slight-tilt': { pitch: 0.08, yaw: 0 },
  'above-ring': { pitch: 1.25, yaw: 0 }, // почти сверху: бублик плахой
  'near-top': { pitch: 1.05, yaw: 0 },
  'along-axis': { pitch: 1.15, yaw: 0 }, // вдоль вертикальной оси фигуры
  'across-axis': { pitch: -0.05, yaw: 0 },
  'into-root': { pitch: -0.3, yaw: 0 }, // от корневой части дерева
  'slow-orbit': { pitch: 0, yaw: 0 },
  'near-frontal': { pitch: 0.02, yaw: 0 },
  isometric: { pitch: 0.62, yaw: 0.52 }, // классический изометрический ракурс
  'low-orbit': { pitch: -0.28, yaw: 0 },
  'into-throat': { pitch: 1.2, yaw: 0 }, // воронка сверху, в горловину
};

export function cameraTilt(token: string | undefined): { pitch: number; yaw: number } {
  return (token && CAMERA_TILT[token]) || { pitch: 0, yaw: 0 };
}
