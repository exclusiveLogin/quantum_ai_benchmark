import { useSyncExternalStore } from 'react';
import type { Store } from './store';

/**
 * Хук подписки компонента на внешний стор: перерисовка только при реальной
 * смене снимка (объект состояния заменяется целиком в store.set).
 */
export function useStore<T extends object>(store: Store<T>): T {
  return useSyncExternalStore(store.subscribe, store.get);
}
