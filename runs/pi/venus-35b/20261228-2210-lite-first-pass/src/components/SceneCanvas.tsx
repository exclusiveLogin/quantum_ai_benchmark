/**
 * Сцена: фоновый канвас, движение рождают сами canvas-хендлеры.
 * Движок обновляется в начале кадрового колбэка, приборы рисуются позже.
 */
import { useCallback } from 'react';
import { useCanvasFrame } from './useCanvasFrame';
import { makePalette } from '../engine/palette';
import { store } from '../state/store';
import type { SceneEngine } from '../engine/scene';

export const SceneCanvas = ({ engine }: { engine: SceneEngine }) => {
  const draw = useCallback((ctx: CanvasRenderingContext2D, w: number, h: number, dt: number) => {
    const d = store.data;
    if (!d) return;
    engine.update(dt, w, h);
    const pal = makePalette(store.theme, store.accentHex(), d.accents);
    engine.draw(ctx, w, h, pal);
  }, [engine]);

  const ref = useCanvasFrame(draw);

  const local = (e: React.PointerEvent<HTMLCanvasElement> | React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };

  return (
    <section
      className="panel scene-panel"
      aria-label="СЦЕНА"
      data-particle-count={store.particleCount}
      data-topology={engine.topology}
    >
      <canvas
        ref={ref}
        onPointerMove={(e) => {
          const p = local(e);
          engine.setCursor(p.x, p.y, true);
        }}
        onPointerLeave={() => engine.setCursor(0, 0, false)}
        onClick={(e) => {
          const p = local(e);
          engine.pick(p.x, p.y);
        }}
      />
      <div className="scene-caption">НЕЙРОННОЕ ПОЛЕ • {store.particleCount} ЧАСТИЦ • {engine.topology}</div>
    </section>
  );
};
