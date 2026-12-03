// Общий хук для canvas-приборов: dpr-масштаб, слежение за размером, rAF-цикл рисования.

import { useEffect, useRef, type RefObject } from 'react';

export type DrawFn = (ctx: CanvasRenderingContext2D, w: number, h: number, ts: number) => void;

/**
 * Рисует в canvas на каждом кадре. `draw` читается из ref — свежие замыкания без пересоздания цикла.
 */
export function useCanvasLoop(draw: DrawFn): RefObject<HTMLCanvasElement> {
  const ref = useRef<HTMLCanvasElement>(null);
  const drawRef = useRef<DrawFn>(draw);
  drawRef.current = draw;

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    let raf = 0;
    let stopped = false;

    const fit = (): void => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = Math.max(1, Math.floor(canvas.clientWidth * dpr));
      const h = Math.max(1, Math.floor(canvas.clientHeight * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
    };

    const loop = (ts: number): void => {
      if (stopped) return;
      fit();
      const ctx = canvas.getContext('2d');
      if (ctx) drawRef.current(ctx, canvas.width, canvas.height, ts);
      raf = requestAnimationFrame(loop);
    };

    const observer = new ResizeObserver(fit);
    observer.observe(canvas);
    raf = requestAnimationFrame(loop);
    return () => {
      stopped = true;
      cancelAnimationFrame(raf);
      observer.disconnect();
    };
  }, []);

  return ref;
}
