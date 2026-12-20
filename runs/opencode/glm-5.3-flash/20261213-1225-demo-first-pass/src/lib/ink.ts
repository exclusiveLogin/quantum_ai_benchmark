/**
 * Чернила и контраст (T9): общая математика для UI и сцены.
 * Светлая тема не меняет геометрию и данные — только автозатемнение чернил
 * по luminance фона (окно 0.3–0.6), глоу → тёмная тень, сетки контрастнее.
 */

/** Яркость одного sRGB-канала: линейзация по WCAG 2.x. */
function channelLuma(v: string, offset: number): number {
  const raw = parseInt(v.slice(offset, offset + 2), 16) / 255;
  return raw <= 0.03928 ? raw / 12.92 : Math.pow((raw + 0.055) / 1.055, 2.4);
}

/** Относительная яркость '#rrggbb' (Y 0..1). */
export function srgbLuminance(hex: string): number {
  const v = hex.replace('#', '').padEnd(6, '0');
  return 0.2126 * channelLuma(v, 0) + 0.7152 * channelLuma(v, 2) + 0.0722 * channelLuma(v, 4);
}

/** Яркость триплета «r,g,b» (для чернил сцены, собранных без hex). */
export function srgbLumaTriplet(triplet: string): number {
  const parts = triplet.split(',');
  const ch = (i: number): number => {
    const raw = parseFloat((parts[i] ?? '0').trim()) / 255;
    return raw <= 0.03928 ? raw / 12.92 : Math.pow((raw + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * ch(0) + 0.7152 * ch(1) + 0.0722 * ch(2);
}

/** Смешение двух hex-цветов: t=0 → a, t=1 → b. */
export function mixHex(a: string, b: string, t: number): string {
  const av = a.replace('#', '').padEnd(6, '0');
  const bv = b.replace('#', '').padEnd(6, '0');
  const hex = (n: number): string => n.toString(16).padStart(2, '0');
  const mix = (i: number): number =>
    Math.round(parseInt(av.slice(i, i + 2), 16) * (1 - t) + parseInt(bv.slice(i, i + 2), 16) * t);
  return `#${hex(mix(0))}${hex(mix(2))}${hex(mix(4))}`;
}

/** Смешение триплетов «r,g,b»: t=0 → a, t=1 → b. */
export function mixTriplet(a: string, b: string, t: number): string {
  const pa = a.split(',');
  const pb = b.split(',');
  const ch = (p: string[], i: number): number => parseFloat((p[i] ?? '0').trim());
  return [0, 1, 2]
    .map((i) => Math.round(ch(pa, i) * (1 - t) + ch(pb, i) * t))
    .join(',');
}

/**
 * Степень автозатемнения чернил по luminance фона: окно 0.3–0.6, гладкий
 * smoothstep — тёмный фон не трогает (0), светлый уводит в глубокие чернила (1).
 */
export function inkDarkenFor(bgLuma: number): number {
  const x = Math.max(0, Math.min(1, (bgLuma - 0.3) / (0.6 - 0.3)));
  return x * x * (3 - 2 * x);
}

/**
 * Значение CSS-переменной с кешем на 500 мс: приборы читают её каждый кадр,
 * а перерасчёт стиля на каждый кадр не нужен.
 */
const cssVarCache = new Map<string, string>();
let cssVarReadAt = 0;
export function cssVar(name: string): string {
  const now = performance.now();
  if (now - cssVarReadAt > 500) {
    cssVarCache.clear();
    cssVarReadAt = now;
  }
  let value = cssVarCache.get(name);
  if (value === undefined) {
    value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    cssVarCache.set(name, value);
  }
  return value;
}
