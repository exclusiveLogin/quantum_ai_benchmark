/** Подписи дока: форматы из ТЗ. */

export function fmtSpeed(v: number): string {
  return `${v.toFixed(2)}x`;
}

export function fmtDensity(v: number): string {
  return `${Math.round(v * 100)}%`;
}

export function fmtHz(v: number): string {
  return `${(Math.round(v * 10) / 10).toFixed(1)} Hz`;
}

export function fmtUptime(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const mm = String(Math.floor(s / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

export function fmtLogClock(ms: number): string {
  const safe = Math.max(0, Math.floor(ms));
  const h = Math.floor(safe / 3_600_000);
  const m = Math.floor(safe / 60_000) % 60;
  const s = Math.floor(safe / 1000) % 60;
  const milli = safe % 1000;
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${p(h)}:${p(m)}:${p(s)}.${p(milli, 3)}`;
}

export function fmtVolt(v: number): string {
  return `${v.toFixed(3)} V`;
}
