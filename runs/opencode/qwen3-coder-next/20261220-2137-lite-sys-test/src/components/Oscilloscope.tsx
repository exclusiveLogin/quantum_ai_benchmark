import { useRef, useEffect, useCallback, useState } from 'react';
import { useSimulation } from '../hooks/useSimulation';

export const Oscilloscope = () => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const animationRef = useRef<number>();
  const { pulseHz, uptime } = useSimulation();
  const [isPlaying, setIsPlaying] = useState(true);

  useEffect(() => {
    if (!canvasRef.current) return;
    
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let lastTime = performance.now();

    const draw = (time: number) => {
      if (!isPlaying) {
        animationRef.current = requestAnimationFrame(draw);
        return;
      }

      const dt = (time - lastTime) / 1000;
      lastTime = time;

      // Clear with trail effect
      ctx.fillStyle = 'rgba(10, 10, 15, 0.2)';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      // Draw grid
      ctx.strokeStyle = '#2a2a35';
      ctx.lineWidth = 0.5;
      ctx.beginPath();
      for (let x = 0; x < canvas.width; x += 40) {
        ctx.moveTo(x, 0);
        ctx.lineTo(x, canvas.height);
      }
      for (let y = 0; y < canvas.height; y += 40) {
        ctx.moveTo(0, y);
        ctx.lineTo(canvas.width, y);
      }
      ctx.stroke();

      // Time window - scrolling effect
      const timeWindow = 180;
      const offset = (uptime * 50) % 40;

      // Draw CH1 (impulses) - cyan
      ctx.strokeStyle = '#00f0ff';
      ctx.lineWidth = 1.5;
      ctx.shadowBlur = 4;
      ctx.shadowColor = '#00f0ff';
      ctx.beginPath();
      for (let x = 0; x < canvas.width; x++) {
        // Fast pulses based on pulseHz
        const frequency = 0.05 + pulseHz * 0.02;
        const baseY = canvas.height / 2;
        const noise = Math.random() * 10 - 5;
        const wave = Math.sin((x + offset) * frequency + uptime * 2) * 40;
        const y = baseY + wave + noise * (0.5 + pulseHz * 0.1);
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();

      // Draw CH2 (core energy) - magenta
      ctx.strokeStyle = '#ff0055';
      ctx.lineWidth = 1.5;
      ctx.shadowBlur = 4;
      ctx.shadowColor = '#ff0055';
      ctx.beginPath();
      for (let x = 0; x < canvas.width; x++) {
        // Slower wave for core energy
        const baseY = canvas.height / 2;
        const slowWave = Math.cos((x + offset) * 0.03 + uptime * 0.5) * 25;
        const detail = Math.sin((x + offset) * 0.08) * 10;
        const y = baseY + slowWave + detail;
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();

      ctx.shadowBlur = 0;

      // Labels
      ctx.fillStyle = '#00f0ff';
      ctx.font = '10px monospace';
      ctx.fillText('CH1 IMP', 10, 14);
      ctx.fillStyle = '#ff0055';
      ctx.fillText('CH2 CORE', 10, 28);
      ctx.fillStyle = '#666';
      ctx.fillText(`Pulse: ${pulseHz.toFixed(1)} Hz`, 10, canvas.height - 8);

      animationRef.current = requestAnimationFrame(draw);
    };

    draw();

    return () => {
      if (animationRef.current) {
        cancelAnimationFrame(animationRef.current);
      }
    };
  }, [pulseHz, uptime, isPlaying]);

  return (
    <canvas
      ref={canvasRef}
      width={200}
      height={88}
      className="scope"
    />
  );
};
