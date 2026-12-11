/** Чтение CSS-переменной темы в JS (для canvas-приборов). */
export function getVar(name: string, dark: boolean): string {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).toString().trim()
  return v || (dark ? 'rgba(168,186,206,0.16)' : 'rgba(40,60,90,0.2)')
}

/** hsl -> hex для цвета узла по оттенку. */
export function hueToHex(hue: number, light = 0.6): string {
  const h = (((hue % 360) + 360) % 360) / 360
  const s = 0.9
  const l = light
  const a = s * Math.min(l, 1 - l)
  const f = (n: number): number => {
    const k = (n + h * 12) % 12
    const c = l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))
    return Math.round(Math.max(0, Math.min(1, c)) * 255)
  }
  const hx = (v: number) => v.toString(16).padStart(2, '0')
  return `#${hx(f(0))}${hx(f(8))}${hx(f(4))}`
}
