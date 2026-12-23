import { useRef, useEffect } from 'react';
import { useScene } from '../state/SceneContext';
import { nodes } from '../data/nodes';

interface Moment {
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  angle: number;
  count: number;
  energy: number;
}

/** Darken a hex colour for the light theme so the plot stays readable on white. */
function ink(hex: string, isLight: boolean, factor = 0.58): string {
  if (!isLight) return hex;
  const h = hex.replace('#', '');
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  const m = (c: number) => Math.max(0, Math.min(255, Math.round(c * factor)));
  return `rgb(${m(r)},${m(g)},${m(b)})`;
}

function rgba(hex: string, alpha: number): string {
  const h = hex.replace('#', '');
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/**
 * Locus of energy distribution. For each node it computes the real moments of
 * its particle cloud from the last frame — centroid, σ and the covariance
 * (→ 1σ ellipse with the principal-axis tilt), plus the node energy
 * (load × voltage × particles). Colour is the current accent; selected nodes
 * are brighter and glow. Energy → core size is monotonic; axes share one scale.
 *
 * Reads only the SceneView abstraction from context — never the engine.
 */
export const LocusWidget = () => {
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
    const centerX = canvas.width / 2;
    const centerY = canvas.height / 2;
    const maxRadius = Math.min(canvas.width, canvas.height) / 2 - 16;
    const isLight = theme === 'light';
    const plot = ink(accentColor, isLight, 0.58);
    const gridColor = isLight ? 'rgba(80,80,110,0.25)' : 'rgba(120,120,140,0.25)';
    const curveColor = isLight ? 'rgba(60,60,90,0.5)' : 'rgba(255,255,255,0.5)';

    const computeMoments = (): Moment[] => {
      const pts = getSnapshot(canvas.width, canvas.height);
      const result: Moment[] = [];
      for (let n = 0; n < nodesCount; n++) {
        const group = pts.filter((p) => p.nodeIndex === n);
        if (!group.length) {
          result.push({ cx: centerX, cy: centerY, rx: 0, ry: 0, angle: 0, count: 0, energy: 0 });
          continue;
        }
        let mx = 0;
        let my = 0;
        for (const p of group) {
          mx += p.x;
          my += p.y;
        }
        mx /= group.length;
        my /= group.length;
        let sxx = 0;
        let syy = 0;
        let sxy = 0;
        for (const p of group) {
          const dx = p.x - mx;
          const dy = p.y - my;
          sxx += dx * dx;
          syy += dy * dy;
          sxy += dx * dy;
        }
        const s = group.length;
        sxx /= s;
        syy /= s;
        sxy /= s;
        const trace = sxx + syy;
        const det = sxx * syy - sxy * sxy;
        const disc = Math.max(0, (trace * trace) / 4 - det);
        const lam1 = trace / 2 + Math.sqrt(disc);
        const lam2 = Math.max(0, trace - lam1);
        const angle = 0.5 * Math.atan2(2 * sxy, sxx - syy);
        const nd = nodes[n];
        const energy = (nd ? nd.load * nd.voltage : 0.5) * group.length;
        result.push({
          cx: mx,
          cy: my,
          rx: Math.sqrt(lam1),
          ry: Math.sqrt(lam2),
          angle,
          count: group.length,
          energy,
        });
      }
      return result;
    };

    const draw = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      // Grid rings (uniform scale on both axes so the shape is undistorted).
      ctx.strokeStyle = gridColor;
      ctx.lineWidth = 0.5;
      for (let r = 20; r < maxRadius; r += 20) {
        ctx.beginPath();
        ctx.arc(centerX, centerY, r, 0, Math.PI * 2);
        ctx.stroke();
      }

      const moments = computeMoments();
      const maxEnergy = Math.max(1, ...moments.map((m) => m.energy));

      // Locus curve through the centroids.
      ctx.strokeStyle = curveColor;
      ctx.lineWidth = 0.6;
      ctx.beginPath();
      moments.forEach((m) => {
        ctx.lineTo(m.cx, m.cy);
      });
      ctx.closePath();
      ctx.stroke();

      // Ellipses + cores in the current accent.
      moments.forEach((m, n) => {
        const selected = nodeSelection.includes(n);
        const scale = 1 + Math.sqrt(m.energy / maxEnergy) * 0.8;
        const rx = Math.max(3, m.rx * scale);
        const ry = Math.max(2, m.ry * scale);

        ctx.save();
        ctx.translate(m.cx, m.cy);
        ctx.rotate(m.angle);
        ctx.beginPath();
        ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
        ctx.strokeStyle = rgba(plot, selected ? 0.85 : 0.4);
        ctx.lineWidth = selected ? 1.6 : 1;
        ctx.stroke();
        ctx.restore();

        const coreSize = selected ? 4 : 2.6;
        ctx.beginPath();
        ctx.arc(m.cx, m.cy, coreSize, 0, Math.PI * 2);
        ctx.fillStyle = rgba(plot, selected ? 1 : 0.62);
        if (selected) {
          ctx.shadowBlur = 6;
          ctx.shadowColor = rgba(plot, 0.8);
        }
        ctx.fill();
        ctx.shadowBlur = 0;
      });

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
      className="locus"
    />
  );
};
