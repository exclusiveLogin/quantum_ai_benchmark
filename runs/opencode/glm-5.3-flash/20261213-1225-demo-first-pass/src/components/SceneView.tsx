import { useEffect, useRef } from 'react';
import { useStore } from '../state/useStore';
import { appState } from '../state/appState';
import { sceneBridge } from '../state/sceneBridge';
import { createSceneEngine, type SceneEngineHandle } from '../engine/sceneEngine';

/**
 * Центральная зона: канвас-сцена ядра. Движок монтируется, как только данные
 * сцены готовы (ленивая загрузка), и живёт в держателе без правки сетки.
 * Пока данные грузятся — явное состояние загрузки.
 */
export function SceneView() {
  const status = useStore(appState).dataStatus;
  const holderRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (status !== 'ready' || !holderRef.current) return;
    let engine: SceneEngineHandle | null = null;
    try {
      engine = createSceneEngine(holderRef.current);
    } catch {
      return; // данные ещё не в кеше — индикатор уже убран, сцена придёт позже
    }
    sceneBridge.mount(engine);
    return () => {
      sceneBridge.unmount();
      engine?.dispose();
    };
  }, [status]);

  return (
    <section className="panel zone-scene" aria-label="Сцена ядра">
      <div className="scene-holder" ref={holderRef}>
        {status !== 'ready' && (
          <div className="scene-boot">
            {status === 'error' ? 'ДАННЫЕ НЕДОСТУПНЫ' : 'ЗАГРУЗКА ДАННЫХ…'}
          </div>
        )}
      </div>
    </section>
  );
}
