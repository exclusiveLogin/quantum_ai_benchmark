/**
 * Сцена: канва на весь центр, курсор и клик уходят в движок.
 *
 * Почему кадр рисует сам компонент, а не React: сцена обновляется каждый кадр; React здесь только
 * владеет канвой и пробрасывает события указателя.
 */

import { useEffect, useRef } from 'react';
import type { SceneEngine } from '../domain/engine';

interface SceneCanvasProps {
  engine: SceneEngine;
  particleCount: number;
  onWave: () => void;
}

/**
 * Центральная зона с частицами, связями и волнами.
 */
export function SceneCanvas({ engine, particleCount, onWave }: SceneCanvasProps): JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const waveRef = useRef(onWave);
  waveRef.current = onWave;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let width = 1;
    let height = 1;
    let frame = 0;
    let last = performance.now();

    const resize = (): void => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      width = Math.max(1, rect.width);
      height = Math.max(1, rect.height);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      engine.resize(width, height);
    };

    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    resize();

    const loop = (now: number): void => {
      const dt = Math.min(0.05, Math.max(0.001, (now - last) / 1000));
      last = now;
      engine.tick(dt);
      engine.draw(ctx);
      frame = requestAnimationFrame(loop);
    };
    frame = requestAnimationFrame(loop);

    const onMove = (event: PointerEvent): void => {
      const rect = canvas.getBoundingClientRect();
      engine.setPointer(event.clientX - rect.left, event.clientY - rect.top);
    };
    const onLeave = (): void => engine.setPointer(null, null);
    const onClick = (event: PointerEvent): void => {
      const rect = canvas.getBoundingClientRect();
      const point = engine.normalizePoint(event.clientX - rect.left, event.clientY - rect.top);
      engine.pushWave(point.x, point.y);
      waveRef.current();
    };

    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerleave', onLeave);
    canvas.addEventListener('pointerdown', onClick);

    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerleave', onLeave);
      canvas.removeEventListener('pointerdown', onClick);
    };
  }, [engine]);

  return (
    <section className="zone scene">
      <div className="zone__title">
        <span>СЦЕНА</span>
        <span className="zone__divider">•</span>
        <span className="zone__term">NEURAL CORE</span>
        <span className="zone__counter" data-testid="scene-links">
          {particleCount} частиц
        </span>
      </div>
      <div className="scene__viewport">
        <canvas ref={canvasRef} className="scene__canvas" data-testid="scene" />
        <div className="scene__hint">
          <span>курсор — расступание</span>
          <span>клик — ударная волна</span>
        </div>
      </div>
    </section>
  );
}
