import { useRef, useEffect, forwardRef, useImperativeHandle } from 'react';

interface CanvasProps {
  width: number;
  height: number;
  onMount: (canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D) => void;
  onUpdate?: (ctx: CanvasRenderingContext2D, width: number, height: number) => void;
}

export const SimulationCanvas = forwardRef<HTMLCanvasElement, CanvasProps>(
  ({ width, height, onMount, onUpdate }, ref) => {
    const localCanvasRef = useRef<HTMLCanvasElement>(null);

    useImperativeHandle(ref, () => localCanvasRef.current as HTMLCanvasElement, []);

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

    return <canvas ref={localCanvasRef} style={{ width: '100%', height: '100%', display: 'block' }} />;
  }
);

SimulationCanvas.displayName = 'SimulationCanvas';
