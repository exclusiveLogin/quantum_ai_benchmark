/**
 * Единая точка отсчёта аптайма: шапка (UPTIME) и терминальный лог ([00:00:07.882])
 * показывают одно и то же время от старта приложения.
 */
const startedAt = performance.now();

/** Миллисекунды с момента загрузки модуля (≈ старта приложения). */
export function uptimeMs(): number {
  return performance.now() - startedAt;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/**
 * UPTIME для шапки: «MM:SS», при работе больше часа — «H:MM:SS».
 */
export function formatUptime(ms: number): string {
  const totalSec = Math.floor(ms / 1000);
  const hours = Math.floor(totalSec / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;
  if (hours > 0) return `${hours}:${pad2(minutes)}:${pad2(seconds)}`;
  return `${pad2(minutes)}:${pad2(seconds)}`;
}

/**
 * Штамп терминала «[00:00:07.882]»: часы:минуты:секунды.миллисекунды аптайма.
 */
export function formatLogStamp(ms: number): string {
  const total = Math.floor(ms);
  const hours = Math.floor(total / 3_600_000);
  const minutes = Math.floor((total % 3_600_000) / 60_000);
  const seconds = Math.floor((total % 60_000) / 1000);
  const millis = total % 1000;
  return `${pad2(hours)}:${pad2(minutes)}:${pad2(seconds)}.${String(millis).padStart(3, '0')}`;
}
