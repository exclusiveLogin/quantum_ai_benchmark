/**
 * Хук canvas-компонента: единый rAF, DPR-масштаб, отписка на unmount.
 * Callback должен быть стабильным (useCallback), иначе подписка
 * пересоздаётся на каждом рендере.
 */
import { useCallback, useEffect, useRef } from 'react';
import { onFrame } from '../engine/frameBus';

export type CanvasDraw = (ctx: CanvasRenderingContext2D, w: number, h: number, dt: number) => void;

export function useCanvasFrame(draw: CanvasDraw): React.RefObject<HTMLCanvasElement> {
  const ref = useRef<HTMLCanvasElement>(null);
  const drawRef = useRef(draw);
  drawRef.current = draw;

  const stable = useCallback((dt: number) => {
    const canvas = ref.current;
    if (!canvas) return;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (w < 8 || h < 8) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const pw = Math.round(w * dpr);
    const ph = Math.round(h * dpr);
    if (canvas.width !== pw || canvas.height !== ph) {
      canvas.width = pw;
      canvas.height = ph;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawRef.current(ctx, w, h, dt);
  }, []);

  useEffect(() => onFrame(stable), [stable]);
  return ref;
}
