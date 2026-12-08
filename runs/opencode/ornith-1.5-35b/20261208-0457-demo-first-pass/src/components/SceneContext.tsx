/** Контекст движка сцены: даёт доступ к единому объекту Scene другим компонентам (приборы читают
 *  eqHistogram()/locus() каждый кадр). Движок создаётся в SceneCanvas и передаётся сюда. */

import { createContext, useContext } from 'react';
import type { RefObject } from 'react';
import type { Scene } from '../engine/scene';

const SceneContext = createContext<RefObject<Scene | null>>({ current: null });

export function SceneProvider({ value, children }: { value: RefObject<Scene | null>; children: React.ReactNode }) {
  return <SceneContext.Provider value={value}>{children}</SceneContext.Provider>;
}

/** Текущий экземпляр Scene (null до инициализации). */
export function useScene(): Scene | null {
  return useContext(SceneContext).current;
}
