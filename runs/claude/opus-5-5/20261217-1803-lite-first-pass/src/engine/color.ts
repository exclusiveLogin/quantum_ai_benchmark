/** Цветовые утилиты: всё, что движок и приборы рисуют, проходит через них, чтобы тема и акцент действовали одинаково. */

/** Цвет в линейных компонентах 0..255. */
export interface RGB {
  r: number;
  g: number;
  b: number;
}

/**
 * Разбирает `#rgb` / `#rrggbb`. Невалидная строка даёт нейтральный серый, а не исключение:
 * акцент «Авто» имеет пустой hex, и до резолва пресета рисовать всё равно чем-то нужно.
 * @param hex цвет в hex-записи
 */
export function hexToRgb(hex: string | undefined): RGB {
  const h = String(hex ?? '').replace('#', '').trim();
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  const n = Number.parseInt(full, 16);
  if (full.length !== 6 || Number.isNaN(n)) return { r: 160, g: 170, b: 185 };
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

/** Линейная смесь двух цветов: t=0 — a, t=1 — b. */
export function mix(a: RGB, b: RGB, t: number): RGB {
  return { r: a.r + (b.r - a.r) * t, g: a.g + (b.g - a.g) * t, b: a.b + (b.b - a.b) * t };
}

/** Строка `rgba()` для canvas и CSS; компоненты округляются, альфа зажимается в 0..1. */
export function rgba(c: RGB, a: number): string {
  const al = a < 0 ? 0 : a > 1 ? 1 : a;
  return `rgba(${Math.round(c.r)},${Math.round(c.g)},${Math.round(c.b)},${al.toFixed(3)})`;
}

/** Относительная яркость (sRGB → linear, Rec.709), 0..1 — для замера контраста и автозатемнения. */
export function luminance(c: RGB): number {
  const f = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
}

/**
 * Уводит цвет данных в «тёмные чернила» для светлой темы: множитель 0.30–0.60 тем сильнее,
 * чем ярче исходный цвет, — так циан и янтарь на белом не тонут, а тёмно-синий не чернеет в ноль.
 * @param c исходный цвет
 */
export function inkForLight(c: RGB): RGB {
  const k = 0.6 - 0.3 * Math.min(1, luminance(c) / 0.75);
  return { r: c.r * k, g: c.g * k, b: c.b * k };
}

/** `r,g,b` для CSS-переменных вида `rgba(var(--accent-rgb), .3)`. */
export function rgbTriplet(c: RGB): string {
  return `${Math.round(c.r)},${Math.round(c.g)},${Math.round(c.b)}`;
}
