import { useEffect, useState } from 'react'
import type { Engine } from '../scene/engine'

/**
 * Перерисовка компонента-прибора синхронно шагу движка. Движок вызывает store.emit() каждый кадр;
 * здесь мы только форсим React-рендер, читая свежие значения (гистограмму/моменты) при каждом рендере.
 */
export function useEngineFrame(engine: Engine): number {
  const [tick, setTick] = useState(0)
  useEffect(() => {
    let id = 0
    const off = engine.store.subscribe(() => setTick(++id))
    return off
  }, [engine])
  return tick
}
