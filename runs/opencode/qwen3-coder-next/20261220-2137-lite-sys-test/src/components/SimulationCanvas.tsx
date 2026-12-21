import { useRef, useEffect, forwardRef } from 'react';

interface CanvasProps {
  width: number;
  height: number;
  onClick?: (x: number, y: number) => void;
}

/**
 * The scene canvas. Owns only the drawing buffer (width/height) and click
 * → world-coord normalisation. The animation loop lives in the engine hook,
 * which draws into this same canvas via the forwarded ref — so there is a
 * single rAF loop, not two.
 */
export const SimulationCanvas = forwardRef<HTMLCanvasElement, CanvasProps>(
  ({ width, height, onClick }, ref) => {
    const localCanvasRef = useRef<HTMLCanvasElement>(null);

    useEffect(() => {
      const canvas = localCanvasRef.current;
      if (canvas) {
        canvas.width = width;
        canvas.height = height;
      }
    }, [width, height]);

    return (
      <canvas
        ref={ref ?? localCanvasRef}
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
      />
    );
  }
);

SimulationCanvas.displayName = 'SimulationCanvas';
