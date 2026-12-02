import { useEffect, useRef } from 'react';
import type { SceneEngine } from '../domain/engine';

export function Scene({ engine }: { engine: SceneEngine }): JSX.Element {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    let raf = 0;
    let last = performance.now();

    const resize = (): void => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const rect = canvas.getBoundingClientRect();
      const w = Math.max(120, Math.round(rect.width));
      const h = Math.max(120, Math.round(rect.height));
      if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
        canvas.width = w * dpr;
        canvas.height = h * dpr;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      }
    };

    const loop = (now: number): void => {
      const dt = now - last;
      last = now;
      resize();
      engine.update(dt);
      const rect = canvas.getBoundingClientRect();
      engine.render(ctx, rect.width, rect.height);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);

    const toLocal = (e: PointerEvent): { x: number; y: number } => {
      const r = canvas.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    const move = (e: PointerEvent): void => { const p = toLocal(e); engine.setPointer(p.x, p.y, true) };
    const leave = (): void => engine.setPointer(-9999, -9999, false);
    const down = (e: PointerEvent): void => { const p = toLocal(e); engine.click(p.x, p.y) };

    canvas.addEventListener('pointermove', move);
    canvas.addEventListener('pointerleave', leave);
    canvas.addEventListener('pointerdown', down);
    return () => {
      cancelAnimationFrame(raf);
      canvas.removeEventListener('pointermove', move);
      canvas.removeEventListener('pointerleave', leave);
      canvas.removeEventListener('pointerdown', down);
    };
  }, [engine]);

  return <canvas id="qnc-scene" className="scene-canvas" ref={ref} aria-label="Квантовая сцена" data-ring-mode={engine.ringMode} data-glow-mode={engine.glowMode} data-selected-nodes={engine.ringNodeCount} />;
}
