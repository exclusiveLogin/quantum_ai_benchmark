import { useRef, useEffect, useCallback, forwardRef } from 'react';

interface CanvasProps {
  /** Kept for API compatibility with the scene readout; the buffer is sized
   *  from the rendered (CSS) box, not these values. */
  width?: number;
  height?: number;
  onClick?: (x: number, y: number) => void;
  /** Pointer move → world coords [-1, 1]; feeds the cursor repulsion/ring. */
  onPointerMove?: (x: number, y: number) => void;
}

/**
 * The scene canvas. Owns only the drawing buffer (sized to its rendered box)
 * and click → world-coord normalisation. The animation loop lives in the engine
 * hook, which draws into this same canvas via the forwarded ref — so there is a
 * single rAF loop, not two.
 *
 * The buffer MUST match the CSS layout size, otherwise the loop draws particles
 * at coords up to clientWidth/2 into a tiny default (300×150) buffer and the
 * whole cloud clips out to blank. A ResizeObserver keeps them in step.
 */
export const SimulationCanvas = forwardRef<HTMLCanvasElement, CanvasProps>(
  ({ onClick, onPointerMove }, ref) => {
    const localRef = useRef<HTMLCanvasElement>(null);

    // Mirror the element into the caller's ref (object or callback) AND keep a
    // local handle, so the sizing effect works whether or not an outer ref was
    // passed. Without this the outer ref wins and the local ref stays null.
    const setRefs = useCallback(
      (el: HTMLCanvasElement | null) => {
        localRef.current = el;
        if (typeof ref === 'function') ref(el);
        else if (ref) (ref as React.MutableRefObject<HTMLCanvasElement | null>).current = el;
      },
      [ref]
    );

    // Size the drawing buffer to the rendered box (CSS px, 1:1 with the loop's
    // coordinate space) and re-fit on layout change.
    useEffect(() => {
      const canvas = localRef.current;
      if (!canvas) return;
      const fit = () => {
        canvas.width = Math.max(1, Math.round(canvas.clientWidth));
        canvas.height = Math.max(1, Math.round(canvas.clientHeight));
      };
      fit();
      const ro = new ResizeObserver(fit);
      ro.observe(canvas);
      return () => ro.disconnect();
    }, []);

    return (
      <canvas
        ref={setRefs}
        style={{ width: '100%', height: '100%', display: 'block', cursor: onClick ? 'crosshair' : 'default' }}
        onClick={(e) => {
          if (!onClick) return;
          const rect = e.currentTarget.getBoundingClientRect();
          // Normalise DOM click to world coords [-1, 1] (matches the cursor model).
          onClick(
            ((e.clientX - rect.left) / rect.width) * 2 - 1,
            ((e.clientY - rect.top) / rect.height) * 2 - 1
          );
        }}
        onPointerMove={(e) => {
          if (!onPointerMove) return;
          const rect = e.currentTarget.getBoundingClientRect();
          onPointerMove(
            ((e.clientX - rect.left) / rect.width) * 2 - 1,
            ((e.clientY - rect.top) / rect.height) * 2 - 1
          );
        }}
      />
    );
  }
);

SimulationCanvas.displayName = 'SimulationCanvas';
