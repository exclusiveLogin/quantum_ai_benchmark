import { useEffect, useRef } from 'react';
import { SceneEngine } from '../domain/engine';
import type { SceneBridge } from '../domain/types';

interface Props {
  bridge: { current: SceneBridge };
  caption: string;
  detail: string;
}

/** Канва сцены живёт всё время: движок читает мост, а не перемонтируется. */
export function SceneView({ bridge, caption, detail }: Props) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return undefined;
    const engine = new SceneEngine(canvas, () => bridge.current);
    engine.start();
    return () => engine.stop();
  }, [bridge]);

  return (
    <div className="scene-wrap" data-zone="scene">
      <canvas ref={ref} className="scene-canvas" data-scene="core" />
      <p className="scene-caption">
        <span>{caption}</span>
        <span>{detail}</span>
      </p>
    </div>
  );
}
