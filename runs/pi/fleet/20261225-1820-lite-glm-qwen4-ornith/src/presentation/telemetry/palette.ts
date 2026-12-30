/**
 * palette.ts — палитра приборов (осциллограф, эквалайзер, локус). Цвета —
 * только из CSS-переменных темы/акцента и hex узлов из data.json; литералов-
 * цветов нет. Автозатемнение чернил светлой темы — правило UI-CONTRACT §3.2
 * (то же, что в Scene.tsx). Канальные цвета осциллографа — фиксированные
 * цвета телеметрии (§7.2), не оттенки узлов и не акцент сцены.
 */

import type { AppData } from '../../types';

export type Rgb = readonly [number, number, number];

/** Фиксированные цвета каналов осциллографа (UI-CONTRACT §6.4/§7.2). */
export const CH1_RGB: Rgb = [0, 240, 255]; // циан — «импульсы»
export const CH2_RGB: Rgb = [240, 76, 197]; // розовый — «энергия ядра»

function parseHex(hex: string): Rgb {
  const h = hex.replace('#', '');
  return [
    parseInt(h.slice(0, 2), 16),
    parseInt(h.slice(2, 4), 16),
    parseInt(h.slice(4, 6), 16),
  ] as const;
}

function relLuminance([r, g, b]: Rgb): number {
  const ch = (v: number): number => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
}

/** Автозатемнение Чернил светлой темы — правило UI-CONTRACT §3.2. */
export function inkFor(rgb: Rgb): Rgb {
  const L = relLuminance(rgb);
  const k = L > 0.55 ? 0.3 : L > 0.4 ? 0.42 : 0.55;
  const c = (v: number): number => Math.max(0, Math.min(255, Math.round(v * k)));
  return [c(rgb[0]), c(rgb[1]), c(rgb[2])] as const;
}

function rgba([r, g, b]: Rgb, alpha: number): string {
  return `rgba(${r},${g},${b},${alpha})`;
}

/** Палитра кадра приборов — всё из токенов и data.json. */
export interface Palette {
  accentRgb: Rgb;
  canvasBg: string;
  gridLine: string;
  light: boolean;
  nodeColors: Rgb[];
  canvasW: number;
  canvasH: number;
}

export function readPalette(data: AppData, w: number, h: number): Palette {
  const cs = getComputedStyle(document.documentElement);
  const accent = parseTriple(cs.getPropertyValue('--accent-rgb')) ?? [0, 240, 255] as const;
  const light = document.documentElement.getAttribute('data-theme') === 'light';
  return {
    accentRgb: accent,
    canvasBg: cs.getPropertyValue('--canvas-bg').trim() || '#05070c',
    gridLine: cs.getPropertyValue('--grid-line').trim() || 'rgba(151,175,205,0.16)',
    light,
    nodeColors: data.nodes.map((n) => {
      const rgb = parseHex(n.hex);
      return light ? inkFor(rgb) : rgb;
    }),
    canvasW: w,
    canvasH: h,
  };
}

function parseTriple(csv: string): Rgb | null {
  const parts = csv.split(',').map((s) => Number(s.trim()));
  if (parts.length !== 3 || parts.some((v) => !Number.isFinite(v))) return null;
  return [parts[0]!, parts[1]!, parts[2]!] as const;
}

export { rgba };
