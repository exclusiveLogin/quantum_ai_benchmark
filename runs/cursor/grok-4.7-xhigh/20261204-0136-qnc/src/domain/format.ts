/**
 * Скорость вращения в подписи дока: два знака и суффикс `x`, как в эталонах пресетов.
 * @param v множитель скорости
 */
export function fmtSpeed(v: number): string {
  return `${v.toFixed(2)}x`;
}

/**
 * Плотность связей как проценты: в доке читается «55%», не доля.
 * @param v доля 0…1
 */
export function fmtDensity(v: number): string {
  return `${Math.round(v * 100)}%`;
}

/**
 * Частота импульсов с одним знаком: шаг слайдера 0.1 Гц.
 * @param v герцы
 */
export function fmtHz(v: number): string {
  return `${(Math.round(v * 10) / 10).toFixed(1)} Hz`;
}

/**
 * Аптайм `MM:SS` от старта страницы. Часы не показываем: приёмка смотрит, что счётчик идёт.
 * @param ms миллисекунды с момента монтирования
 */
export function fmtUptime(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const mm = String(Math.floor(s / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

/**
 * Метка строки лога `[hh:mm:ss.mmm]`. Считаем от старта сессии, не от часов стены:
 * так кадры приёмки сравнимы.
 * @param ms миллисекунды с момента монтирования
 */
export function fmtLogClock(ms: number): string {
  const safe = Math.max(0, Math.floor(ms));
  const h = Math.floor(safe / 3_600_000);
  const m = Math.floor(safe / 60_000) % 60;
  const s = Math.floor(safe / 1000) % 60;
  const milli = safe % 1000;
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${p(h)}:${p(m)}:${p(s)}.${p(milli, 3)}`;
}

/**
 * Напряжение узла в логе: три знака и `V`, чтобы строка совпадала с форматом ТЗ.
 * @param v вольты
 */
export function fmtVolt(v: number): string {
  return `${v.toFixed(3)} V`;
}
