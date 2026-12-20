import { useEffect, useRef } from 'react';
import { hexToRgb, inkForLight, rgba, type RGB } from '../engine/color';

/**
 * Хук для канваса прибора: подгоняет размер буфера под CSS-размер и DPR и крутит отрисовку
 * в requestAnimationFrame. Канвас не пересоздаётся — меняется только то, что в нём нарисовано.
 * @param draw функция кадра (контекст, ширина и высота в CSS-пикселях, время в секундах)
 */
export function useCanvasLoop(draw: (ctx: CanvasRenderingContext2D, w: number, h: number, t: number) => void) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  const drawRef = useRef(draw);
  drawRef.current = draw;
  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const ctx = cv.getContext('2d');
    if (!ctx) return;
    let raf = 0;
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = cv.clientWidth, h = cv.clientHeight;
      if (w === 0 || h === 0) return;
      const W = Math.round(w * dpr), H = Math.round(h * dpr);
      if (cv.width !== W || cv.height !== H) {
        cv.width = W;
        cv.height = H;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      drawRef.current(ctx, w, h, now / 1000);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);
  return ref;
}

/** Цвет данных с учётом темы: в светлой — тёмные чернила, в тёмной — как есть. */
export function themed(hex: string, theme: 'dark' | 'light'): RGB {
  const c = hexToRgb(hex);
  return theme === 'light' ? inkForLight(c) : c;
}

/** Сетка прибора: непрозрачность ≈0.16 в тёмной теме и ≈0.34 в светлой (контраст на белом). */
export function gridColor(theme: 'dark' | 'light'): string {
  return theme === 'light' ? rgba({ r: 60, g: 80, b: 105 }, 0.34) : rgba({ r: 150, g: 180, b: 210 }, 0.16);
}
