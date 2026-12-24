import { useRef, useEffect } from 'react';
import { useScene } from '../state/SceneContext';

/** Darken a hex colour for the light theme so bars stay readable on white. */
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
 * Equalizer-spectrograph. Bars = nodes × 6. For each node the bars are its
 * particles distributed over depth layers (closer to the camera → taller), so
 * rotation, tilt and morphing move the bars live. Bars are painted in the
 * current accent; selected node groups are brighter and breathe.
 */
export const EqualizerWidget = () => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const { getSnapshot, nodeSelection } = useScene().view;
  const { theme, accentColor } = useScene();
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
    const isLight = theme === 'light';
    const barColor = ink(accentColor, isLight, 0.58);

    const draw = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      const pts = getSnapshot(canvas.width, canvas.height);

      // Depth histogram per node: bin z ∈ [-1.5, 1.5] into barsPerNode layers.
      const bins: number[][] = [];
      for (let n = 0; n < nodesCount; n++) bins.push(new Array(barsPerNode).fill(0));
      for (const p of pts) {
        const t = (p.z + 1.5) / 3.0;
        const bi = Math.max(0, Math.min(barsPerNode - 1, Math.floor(t * barsPerNode)));
        bins[p.nodeIndex][bi]++;
      }

      for (let n = 0; n < nodesCount; n++) {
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
          ctx.globalAlpha = selected ? 1 : 0.45;
          ctx.fillStyle = barColor;
          ctx.fillRect(
            (n * barsPerNode + b) * barWidth + barGap,
            canvas.height - barH,
            barWidth - barGap * 2,
            barH
          );
        }
      }
      ctx.globalAlpha = 1;
      animationRef.current = requestAnimationFrame(draw);
    };

    draw();
    return () => {
      if (animationRef.current) cancelAnimationFrame(animationRef.current);
    };
  }, [getSnapshot, nodeSelection, theme, accentColor]);

  return (
    <canvas
      ref={canvasRef}
      width={188}
      height={110}
      className="equalizer"
    />
  );
};
