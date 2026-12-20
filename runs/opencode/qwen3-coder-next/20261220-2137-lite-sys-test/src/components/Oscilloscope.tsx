import { useRef, useEffect } from 'react';

interface ScopeProps {
  width: number;
  height: number;
  onUpdate: (ctx: CanvasRenderingContext2D, width: number, height: number) => void;
}

export const Oscilloscope = ({ width, height, onUpdate }: ScopeProps) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (canvasRef.current) {
      const canvas = canvasRef.current;
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        const animate = () => {
          onUpdate(ctx, width, height);
          requestAnimationFrame(animate);
        };
        requestAnimationFrame(animate);
      }
    }
  }, [width, height, onUpdate]);

  return <canvas ref={canvasRef} style={{ width, height }} />;
};
