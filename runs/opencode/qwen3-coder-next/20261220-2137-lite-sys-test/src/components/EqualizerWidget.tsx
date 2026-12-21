import { useRef, useEffect } from 'react';
import type { Simulation } from '../domain/simulation';
import { useSimulation } from '../hooks/useSimulation';

/**
 * Equalizer-spectrograph. Bars = nodes × 6. For each node the bars are its
 * particles distributed over depth layers (closer to the camera → taller), so
 * rotation, tilt and morphing move the bars live. Selected nodes breathe in
 * their own colour. Colour and count come from the scene, not from time.
 */
export const EqualizerWidget = ({ simRef }: { simRef: React.RefObject<Simulation | null> }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const { nodeSelection } = useSimulation();
  const animationRef = useRef<number>();

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const nodesCount = 8;
    const barsPerNode = 6;
    const totalBars = nodesCount * barsPerNode;
    const barWidth = canvas.width / totalBars;
    const barGap = 0.4;

    const draw = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      const pts = simRef.current?.projectedPoints(canvas.width, canvas.height) ?? [];

      // Depth histogram per node: bin z ∈ [-1.5, 1.5] into barsPerNode layers.
      const bins: number[][] = [];
      for (let n = 0; n < nodesCount; n++) bins.push(new Array(barsPerNode).fill(0));
      for (const p of pts) {
        const t = (p.z + 1.5) / 3.0;
        const bi = Math.max(0, Math.min(barsPerNode - 1, Math.floor(t * barsPerNode)));
        bins[p.nodeIndex][bi]++;
      }

      for (let n = 0; n < nodesCount; n++) {
        const hue = 175 + n * 24;
        const selected = nodeSelection.includes(n);
        const breathe = selected ? 0.85 + 0.15 * Math.sin(performance.now() / 200 + n) : 1;
        // Normalise each node by its own deepest layer so every node reads as a
        // live column group, and closer layers stand taller ("closer → further").
        let nodeMax = 1;
        for (let b = 0; b < barsPerNode; b++) {
          if (bins[n][b] > nodeMax) nodeMax = bins[n][b];
        }
        for (let b = 0; b < barsPerNode; b++) {
          const value = (bins[n][b] / nodeMax) * breathe;
          const barH = canvas.height * value;
          const alpha = selected ? 1 : 0.42;
          ctx.fillStyle = `hsla(${hue}, 100%, 60%, ${alpha})`;
          ctx.fillRect(
            (n * barsPerNode + b) * barWidth + barGap,
            canvas.height - barH,
            barWidth - barGap * 2,
            barH
          );
        }
      }
      animationRef.current = requestAnimationFrame(draw);
    };

    draw();
    return () => {
      if (animationRef.current) cancelAnimationFrame(animationRef.current);
    };
  }, [nodeSelection, simRef]);

  return (
    <canvas
      ref={canvasRef}
      width={188}
      height={110}
      className="equalizer"
    />
  );
};
