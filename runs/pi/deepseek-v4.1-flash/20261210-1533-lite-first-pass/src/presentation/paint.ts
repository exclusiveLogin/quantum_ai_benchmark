/**
 * Палитра для канв: тема, узлы, акцент.
 *
 * Почему отдельно: у сцены и четырёх приборов один и тот же вопрос «как выглядит цвет узла в
 * этой теме». Одна функция — один ответ, и светлая тема не разъезжается между приборами.
 */

import type { Theme } from '../types';
import { hexToRgb, hsl, scaleColor, type RGB } from '../domain/color';

/** Цвет узла: в тёмной теме — неон, в светлой — тёмные чернила той же идентичности. */
export function nodeColor(hue: number, theme: Theme, alpha = 1, strong = false): string {
  if (theme === 'light') {
    return hsl(hue, strong ? 0.72 : 0.5, strong ? 0.4 : 0.32, alpha);
  }
  return hsl(hue, strong ? 0.92 : 0.58, strong ? 0.72 : 0.62, alpha);
}

/** Акцент из данных в цвет темы: в светлой — притемнённый, иначе неон «слепнет» на белом. */
export function accentColor(hex: string, theme: Theme, alpha = 1): RGBColor {
  const base = hexToRgb(hex);
  const color = theme === 'light' ? scaleColor(base, 0.45) : base;
  return { color, css: `rgba(${color.r},${color.g},${color.b},${alpha.toFixed(3)})` };
}

/** Пара «каналы + готовая css-строка» — пригодится и для canvas, и для переменных. */
export interface RGBColor {
  color: RGB;
  css: string;
}

/** Служебные цвета приборов: сетка, подписи, фон — контрастнее в светлой теме. */
export function chrome(theme: Theme): {
  grid: string;
  label: string;
  faint: string;
  panel: string;
  shadowless: boolean;
} {
  if (theme === 'light') {
    return {
      grid: 'rgba(38,63,92,0.34)',
      label: 'rgba(26,44,66,0.78)',
      faint: 'rgba(26,44,66,0.4)',
      panel: 'rgba(255,255,255,0.65)',
      shadowless: true,
    };
  }
  return {
    grid: 'rgba(150,190,235,0.16)',
    label: 'rgba(196,220,246,0.82)',
    faint: 'rgba(150,190,235,0.34)',
    panel: 'rgba(10,14,22,0.7)',
    shadowless: false,
  };
}
