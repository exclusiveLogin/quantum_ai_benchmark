import { useRef, useEffect } from 'react';
import { useScene } from '../state/SceneContext';

/**
 * Oscilloscope. CH1 = fast impulses paced by pulseHz, CH2 = slower core-energy
 * wave. Grid scrolls with uptime. Reads pulseHz/uptime from the scene context.
 */
export const Oscilloscope = () => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const animationRef = useRef<number>();
  const { pulseHz, uptime } = useScene();

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let lastTime = performance.now();

    const draw = (time: number) => {
      const dt = Math.min(0.05, (time - lastTime) / 1000);
      lastTime = time;

      // Full clear each frame (no trail smear) so the waves stay crisp.
      ctx.fillStyle = '#0a0a0f';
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

      // Scrolling offset.
      const offset = (uptime * 50) % 40;

      // Draw CH1 (impulses paced by pulseHz) - cyan. Smooth sine, bounded amplitude
      // that scales gently with the pulse rate. No per-pixel jitter.
      const amp1 = canvas.height * 0.35;
      ctx.strokeStyle = '#00f0ff';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      const frequency = 0.05 + pulseHz * 0.02;
      for (let x = 0; x < canvas.width; x++) {
        const y = canvas.height / 2 + Math.sin((x + offset) * frequency + uptime * 2) * amp1;
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();

      // Draw CH2 (core energy) - magenta. Slower wave, small fine detail.
      const amp2 = canvas.height * 0.22;
      ctx.strokeStyle = '#ff0055';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      for (let x = 0; x < canvas.width; x++) {
        const y = canvas.height / 2 +
          Math.cos((x + offset) * 0.03 + uptime * 0.5) * amp2 +
          Math.sin((x + offset) * 0.08) * amp2 * 0.2;
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();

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

    draw(performance.now());

    return () => {
      if (animationRef.current) {
        cancelAnimationFrame(animationRef.current);
      }
    };
  }, [pulseHz, uptime]);

  return (
    <canvas
      ref={canvasRef}
      width={200}
      height={88}
      className="scope"
    />
  );
};
