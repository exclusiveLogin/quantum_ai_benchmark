import { useRef, useEffect } from 'react';
import { useScene } from '../state/SceneContext';

/** Darken a hex colour for the light theme so the trace stays readable. */
function ink(hex: string, isLight: boolean, factor = 0.55): string {
  if (!isLight) return hex;
  const h = hex.replace('#', '');
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  const m = (c: number) => Math.max(0, Math.min(255, Math.round(c * factor)));
  return `rgb(${m(r)},${m(g)},${m(b)})`;
}

/**
 * Oscilloscope. CH1 = fast impulses paced by pulseHz, CH2 = slower core-energy
 * wave. Grid scrolls with uptime. Theme-aware: light theme gets a light field
 * with dark saturated traces, dark theme keeps the neon look.
 */
export const Oscilloscope = () => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const animationRef = useRef<number>();
  const { pulseHz, uptime, theme, accentColor } = useScene();

  // Read changing telemetry from refs so the rAF loop is not torn down every frame.
  const pulseRef = useRef(pulseHz);
  pulseRef.current = pulseHz;
  const uptimeRef = useRef(uptime);
  uptimeRef.current = uptime;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const isLight = theme === 'light';
    const bg = isLight ? '#f5f5fa' : '#0a0a0f';
    const grid = isLight ? '#d6d6e2' : '#2a2a35';
    const ch1 = ink(accentColor, isLight);
    const ch2 = ink('#ff0055', isLight);
    const muted = isLight ? '#55556a' : '#777777';

    const draw = () => {
      const pulse = pulseRef.current;
      const up = uptimeRef.current;

      // Full clear each frame (no trail smear) so the waves stay crisp.
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      // Draw grid
      ctx.strokeStyle = grid;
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
      const offset = (up * 50) % 40;

      // Draw CH1 (impulses paced by pulseHz) - accent. Smooth sine, bounded amplitude
      // that scales gently with the pulse rate. No per-pixel jitter.
      const amp1 = canvas.height * 0.35;
      ctx.strokeStyle = ch1;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      const frequency = 0.05 + pulse * 0.02;
      for (let x = 0; x < canvas.width; x++) {
        const y = canvas.height / 2 + Math.sin((x + offset) * frequency + up * 2) * amp1;
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();

      // Draw CH2 (core energy) - magenta. Slower wave, small fine detail.
      const amp2 = canvas.height * 0.22;
      ctx.strokeStyle = ch2;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      for (let x = 0; x < canvas.width; x++) {
        const y = canvas.height / 2 +
          Math.cos((x + offset) * 0.03 + up * 0.5) * amp2 +
          Math.sin((x + offset) * 0.08) * amp2 * 0.2;
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();

      // Labels
      ctx.fillStyle = ch1;
      ctx.font = '10px monospace';
      ctx.fillText('CH1 IMP', 10, 14);
      ctx.fillStyle = ch2;
      ctx.fillText('CH2 CORE', 10, 28);
      ctx.fillStyle = muted;
      ctx.fillText(`Pulse: ${pulse.toFixed(1)} Hz`, 10, canvas.height - 8);

      animationRef.current = requestAnimationFrame(draw);
    };

    draw();

    return () => {
      if (animationRef.current) {
        cancelAnimationFrame(animationRef.current);
      }
    };
  }, [theme, accentColor]);

  return (
    <canvas
      ref={canvasRef}
      width={200}
      height={88}
      className="scope"
    />
  );
};
