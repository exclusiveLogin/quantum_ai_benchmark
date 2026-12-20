import { useRef, useEffect, forwardRef } from 'react';

interface CanvasProps {
  width: number;
  height: number;
  onMount: (canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D) => void;
  onUpdate?: (ctx: CanvasRenderingContext2D, width: number, height: number) => void;
}

export const SimulationCanvas = forwardRef<HTMLCanvasElement, CanvasProps>(
  ({ width, height, onMount, onUpdate }, ref) => {
    const localCanvasRef = useRef<HTMLCanvasElement>(null);

    useEffect(() => {
      const canvas = localCanvasRef.current;
      if (canvas) {
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          onMount(canvas, ctx);
          if (onUpdate) {
            const animate = () => {
              onUpdate(ctx, width, height);
              requestAnimationFrame(animate);
            };
            requestAnimationFrame(animate);
          }
        }
      }
    }, [width, height, onMount, onUpdate]);

    useEffect(() => {
      if (ref && localCanvasRef.current) {
        (ref as React.Ref<HTMLCanvasElement>).current = localCanvasRef.current;
      }
    }, [ref]);

    return <canvas ref={localCanvasRef} style={{ width, height }} />;
  }
);

SimulationCanvas.displayName = 'SimulationCanvas';
