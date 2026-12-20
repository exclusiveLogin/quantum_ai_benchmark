/**
 * Минимальный внешний стор (без зависимостей): канвас-движок и виджеты читают
 * состояние императивно, React подписывается через useSyncExternalStore.
 * Стор один на приложение — выбор узлов и параметры сцены живут на верхнем
 * уровне, движок не пересоздаётся (требование ТЗ).
 */
export interface Store<T extends object> {
  /** Текущий снимок состояния; объект заменяется только при set(). */
  get(): T;
  /** Поверхностное слияние патча в состояние и оповещение подписчиков. */
  set(patch: Partial<T>): void;
  /** Подписка на изменения; возвращает функцию отписки. */
  subscribe(listener: () => void): () => void;
}

export function createStore<T extends object>(initial: T): Store<T> {
  let state = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => state,
    set: (patch) => {
      // Новый объект-снимок: подписчики React сравнивают по ссылке.
      state = { ...state, ...patch };
      for (const listener of listeners) listener();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
