import { useEffect, useRef } from 'react';

/**
 * Общий цикл кадров для canvas-приборов: rAF + авто-размер под контейнер + DPR.
 * Каждый прибор рисует свой кадр из снапшота сцены — приборы живут от геометрии сцены,
 * а не от React-рендеров.
 */
export function useCanvasLoop(
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number, t: number, dt: number) => void,
): [React.RefObject<HTMLCanvasElement>, boolean] {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawRef = useRef(draw);
  drawRef.current = draw;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    let raf = 0;
    let last = -1;
    const t0 = performance.now();
    const loop = (now: number): void => {
      const dt = last < 0 ? 0.016 : Math.min(0.05, (now - last) / 1000);
      last = now;
      const r = canvas.getBoundingClientRect();
      const w = Math.max(10, Math.round(r.width));
      const h = Math.max(10, Math.round(r.height));
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const pw = Math.round(w * dpr);
      const ph = Math.round(h * dpr);
      if (canvas.width !== pw || canvas.height !== ph) {
        canvas.width = pw;
        canvas.height = ph;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawRef.current(ctx, w, h, (now - t0) / 1000, dt);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);

  return [canvasRef, true];
}
