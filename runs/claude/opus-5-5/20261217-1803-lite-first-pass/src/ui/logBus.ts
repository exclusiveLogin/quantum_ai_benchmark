/** Шина событий лога: интерфейс (выбор узла, пресет, клик по сцене) кладёт сюда отметки, лог их показывает. */

/** Внешнее событие для строки лога. */
export interface LogEvent {
  source: string;
  level: 'BOOT' | 'INFO' | 'PULSE' | 'WARN' | 'DRIFT';
  text: string;
  value: string;
}

type Listener = (e: LogEvent) => void;
const listeners = new Set<Listener>();

/** Подписка; возвращает функцию отписки. */
export function onLog(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Публикует отметку в лог. */
export function pushLog(e: LogEvent): void {
  listeners.forEach((fn) => fn(e));
}
