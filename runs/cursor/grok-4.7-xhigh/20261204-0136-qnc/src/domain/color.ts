/**
 * Hex акцента из данных в каналы 0…255. Короткий `#rgb` разворачивается.
 * @param hex цвет из `accents.json`
 * @returns красный, зелёный, синий
 */
export function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '').trim();
  const n = h.length === 3
    ? h.split('').map((c) => c + c).join('')
    : h.padEnd(6, '0').slice(0, 6);
  const v = Number.parseInt(n, 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

/**
 * Каналы в `rgba(...)` для канвы. CSS-переменные акцента сюда не подходят: канва их не читает.
 * @param rgb каналы 0…255
 * @param a непрозрачность
 */
export function rgbCss(rgb: [number, number, number], a = 1): string {
  return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${a})`;
}

/** HSL → RGB. Светлая тема уводит чернила в тёмный тон. */
export function hueRgb(hue: number, theme: 'dark' | 'light'): [number, number, number] {
  const s = 0.8;
  const l = theme === 'dark' ? 0.62 : 0.26;
  return hslRgb(hue, s, l);
}

/**
 * HSL в RGB без библиотеки. Оттенок узла так и хранится в снимке — числом градусов.
 * @param h градусы
 * @param s насыщенность 0…1
 * @param l светлота 0…1
 */
export function hslRgb(h: number, s: number, l: number): [number, number, number] {
  const hh = ((h % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((hh / 60) % 2) - 1));
  const m = l - c / 2;
  let r = 0;
  let g = 0;
  let b = 0;
  if (hh < 60) [r, g, b] = [c, x, 0];
  else if (hh < 120) [r, g, b] = [x, c, 0];
  else if (hh < 180) [r, g, b] = [0, c, x];
  else if (hh < 240) [r, g, b] = [0, x, c];
  else if (hh < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  return [
    Math.round((r + m) * 255),
    Math.round((g + m) * 255),
    Math.round((b + m) * 255),
  ];
}

/** Акцент интерфейса темнеет на белом, чтобы линии не тонули. */
export function themeInk(rgb: [number, number, number], theme: 'dark' | 'light'): [number, number, number] {
  if (theme === 'dark') return rgb;
  const k = 0.28;
  return [
    Math.round(rgb[0] * k),
    Math.round(rgb[1] * k),
    Math.round(rgb[2] * k),
  ];
}
