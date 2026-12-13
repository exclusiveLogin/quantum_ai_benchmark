/**
 * Цветовые утилиты.
 *
 * Почему отдельным модулем: один и тот же акцент нужно уметь превращать и в CSS-переменную,
 * и в rgba() для canvas, а в светлой теме — притемнять «чернила» по яркости, чтобы линии не
 * тонули в белом. Всё это одна математика, и жить она должна в одном месте.
 */

/** Цвет в виде трёх каналов 0…255. */
export interface RGB {
  r: number;
  g: number;
  b: number;
}

/**
 * Разбирает `#rrggbb` (или `#rgb`) в каналы.
 * @param hex строка цвета
 * @returns каналы; на некорректной строке — чёрный, а не исключение (цвет приходит из данных)
 */
export function hexToRgb(hex: string): RGB {
  const value = hex.trim().replace('#', '');
  const full = value.length === 3 ? value.split('').map((c) => c + c).join('') : value;
  if (!/^[0-9a-f]{6}$/i.test(full)) return { r: 0, g: 0, b: 0 };
  const n = parseInt(full, 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

/**
 * Собирает `rgba()` для canvas.
 * @param color каналы
 * @param alpha непрозрачность 0…1
 */
export function rgba(color: RGB, alpha: number): string {
  const a = Math.max(0, Math.min(1, alpha));
  return `rgba(${color.r},${color.g},${color.b},${a.toFixed(3)})`;
}

/**
 * Притемняет/осветляет цвет: множитель применяется к каналам.
 *
 * В светлой теме яркий неон на белом не читается, поэтому цвета данных уводятся в тёмный тон
 * (множитель ≈0.35–0.55), а свечение заменяется тенью — это требование канона, а не вкус.
 * @param color исходный цвет
 * @param factor множитель (1 — без изменений, 0.4 — «чернила» для светлой темы)
 */
export function scaleColor(color: RGB, factor: number): RGB {
  return {
    r: Math.round(Math.min(255, color.r * factor)),
    g: Math.round(Math.min(255, color.g * factor)),
    b: Math.round(Math.min(255, color.b * factor)),
  };
}

/**
 * Линейно смешивает два цвета.
 * @param a первый цвет
 * @param b второй цвет
 * @param t доля второго цвета 0…1
 */
export function mixColor(a: RGB, b: RGB, t: number): RGB {
  const k = Math.max(0, Math.min(1, t));
  return {
    r: Math.round(a.r + (b.r - a.r) * k),
    g: Math.round(a.g + (b.g - a.g) * k),
    b: Math.round(a.b + (b.b - a.b) * k),
  };
}

/**
 * Цвет узла из его оттенка (hue — идентичность узла, акцент её не меняет).
 * @param hue оттенок 0…360
 * @param lightness светлота 0…1
 * @param saturation насыщенность 0…1
 * @param alpha непрозрачность 0…1
 */
export function hsl(hue: number, saturation: number, lightness: number, alpha = 1): string {
  const a = Math.max(0, Math.min(1, alpha));
  return `hsla(${hue.toFixed(1)},${(saturation * 100).toFixed(1)}%,${(lightness * 100).toFixed(1)}%,${a.toFixed(3)})`;
}

/** Относительная яркость цвета 0…1 — для контраста и проверок светлой темы. */
export function luminance(color: RGB): number {
  return (0.2126 * color.r + 0.7152 * color.g + 0.0722 * color.b) / 255;
}
