import { useRef, useEffect } from 'react';

interface CanvasProps {
  width: number;
  height: number;
  onMount: (canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D) => void;
  onUpdate?: (ctx: CanvasRenderingContext2D, width: number, height: number) => void;
}

export const SimulationCanvas = ({ width, height, onMount, onUpdate }: CanvasProps) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (canvasRef.current) {
      const canvas = canvasRef.current;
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

  return <canvas ref={canvasRef} style={{ width, height }} />;
};
