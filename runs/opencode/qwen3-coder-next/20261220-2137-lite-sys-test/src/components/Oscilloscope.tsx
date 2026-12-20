import { useRef, useEffect } from 'react';
import { useSimulation } from '../hooks/useSimulation';

export const Oscilloscope = () => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const { currentTime } = useSimulation();
  const animationRef = useRef<number>();

  useEffect(() => {
    if (!canvasRef.current) return;
    
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const width = canvas.width;
    const height = canvas.height;

    const draw = () => {
      // Clear with trail
      ctx.fillStyle = 'rgba(10, 10, 15, 0.1)';
      ctx.fillRect(0, 0, width, height);

      // Draw grid
      ctx.strokeStyle = '#333';
      ctx.lineWidth = 0.5;
      ctx.beginPath();
      for (let x = 0; x < width; x += 40) {
        ctx.moveTo(x, 0);
        ctx.lineTo(x, height);
      }
      for (let y = 0; y < height; y += 40) {
        ctx.moveTo(0, y);
        ctx.lineTo(width, y);
      }
      ctx.stroke();

      // Draw CH1 (impulses) - cyan
      ctx.strokeStyle = '#00f0ff';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      for (let x = 0; x < width; x++) {
        const y = height / 2 + Math.sin(x * 0.05 + currentTime.getTime() * 0.01) * 40;
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();

      // Draw CH2 (core energy) - magenta
      ctx.strokeStyle = '#ff0055';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      for (let x = 0; x < width; x++) {
        const y = height / 2 + Math.cos(x * 0.03 + currentTime.getTime() * 0.008) * 30;
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();

      // Labels
      ctx.fillStyle = '#00f0ff';
      ctx.font = '10px monospace';
      ctx.fillText('CH1 IMP', 10, 15);
      ctx.fillStyle = '#ff0055';
      ctx.fillText('CH2 CORE', 10, 30);
    };

    draw();
    const id = requestAnimationFrame(function anim() {
      draw();
      animationRef.current = requestAnimationFrame(anim);
    });

    return () => {
      if (animationRef.current) {
        cancelAnimationFrame(animationRef.current);
      }
    };
  }, [currentTime]);

  return (
    <canvas
      ref={canvasRef}
      width={200}
      height={88}
      className="scope"
    />
  );
};
