/** Контекст движка сцены: даёт доступ к единому объекту Scene другим компонентам (приборы читают
 *  eqHistogram()/locus() каждый кадр). Движок создаётся в SceneCanvas и передаётся сюда. */

import { createContext, useContext } from 'react';
import type { MutableRefObject } from 'react';
import type { Scene } from '../engine/scene';

/** Реф на движок: Mutable (SceneCanvas его заполняет), читаем приборами. Дефолт — пустой реф. */
const SceneContext = createContext<MutableRefObject<Scene | null>>({ current: null });

export function SceneProvider({ value, children }: { value: MutableRefObject<Scene | null>; children: React.ReactNode }) {
  return <SceneContext.Provider value={value}>{children}</SceneContext.Provider>;
}

/** Текущий экземпляр Scene (null до инициализации). */
export function useScene(): Scene | null {
  return useContext(SceneContext).current;
}

/** Объект-реф на Scene (стабильный, от провайдера). Нужен компоненту, который сам создаёт/заполняет
 *  движок (SceneCanvas), чтобы писать в тот же реф, что читают приборы. */
export function useSceneRef(): MutableRefObject<Scene | null> {
  return useContext(SceneContext);
}
