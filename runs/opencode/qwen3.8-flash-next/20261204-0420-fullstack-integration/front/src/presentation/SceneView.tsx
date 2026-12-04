// Сцена: canvas движка + проброс указателя (движение, уход, клик-волна).

import { useCallback, type RefObject } from 'react';
import type { SceneEngine } from '../domain/engine';

interface Props {
  engineRef: RefObject<SceneEngine | null>;
  canvasRef: RefObject<HTMLCanvasElement>;
  onSceneClick?: () => void;
}

export function SceneView(props: Props): JSX.Element {
  const onMove = useCallback((e: React.PointerEvent<HTMLCanvasElement>) => {
    const eng = props.engineRef.current;
    if (!eng) return;
    const [x, y] = eng.toLocal(e.clientX, e.clientY);
    eng.pointerMove(x, y);
  }, [props.engineRef]);

  const onLeave = useCallback(() => {
    props.engineRef.current?.pointerLeave();
  }, [props.engineRef]);

  const onDown = useCallback((e: React.PointerEvent<HTMLCanvasElement>) => {
    const eng = props.engineRef.current;
    if (!eng) return;
    const [x, y] = eng.toLocal(e.clientX, e.clientY);
    eng.pointerDown(x, y);
    props.onSceneClick?.();
  }, [props.engineRef, props.onSceneClick]);

  return (
    <main className="scene" data-zone="scene">
      <canvas
        ref={props.canvasRef}
        className="scene__canvas"
        data-scene-canvas="true"
        onPointerMove={onMove}
        onPointerLeave={onLeave}
        onPointerDown={onDown}
      />
    </main>
  );
}
