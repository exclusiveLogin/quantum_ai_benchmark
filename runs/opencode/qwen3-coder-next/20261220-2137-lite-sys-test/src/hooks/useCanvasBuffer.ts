import { useEffect, type RefObject } from 'react';

/**
 * Держит drawing buffer канваса равным его rendered CSS-боксу (1:1 с координатами
 * рисунка), как это делает SimulationCanvas для сцены. Приборы заливают ширину
 * панели, поэтому буфер подгоняется ResizeObserver'ом на каждом изменении layout.
 */
export function useCanvasBuffer(ref: RefObject<HTMLCanvasElement | null>): void {
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const fit = () => {
      const w = Math.max(64, Math.round(canvas.clientWidth));
      const h = Math.max(48, Math.round(canvas.clientHeight));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(canvas);
    return () => ro.disconnect();
  }, [ref]);
}
