import { useRef, useEffect } from 'react';
import type { Simulation } from '../domain/simulation';
import { useSimulation } from '../hooks/useSimulation';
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

/**
 * Locus of energy distribution. For each node it computes the real moments of
 * its particle cloud from the last frame — centroid, σ and the covariance
 * (→ 1σ ellipse with the principal-axis tilt), plus the node energy
 * (load × voltage × particles). Colour is the node colour, selected nodes
 * glow. The locus curve runs through the centroids in node order.
 */
export const LocusWidget = ({ simRef }: { simRef: React.RefObject<Simulation | null> }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const { nodeSelection } = useSimulation();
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
    // Larger radius so the clusters fill the plot and the ellipses read clearly.
    const R = Math.min(canvas.width, canvas.height) * 0.42;

    const computeMoments = (): Moment[] => {
      const pts = simRef.current?.projectedPoints(canvas.width, canvas.height) ?? [];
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
      ctx.strokeStyle = 'rgba(120,120,140,0.25)';
      ctx.lineWidth = 0.5;
      for (let r = 20; r < maxRadius; r += 20) {
        ctx.beginPath();
        ctx.arc(centerX, centerY, r, 0, Math.PI * 2);
        ctx.stroke();
      }

      const moments = computeMoments();
      const maxEnergy = Math.max(1, ...moments.map((m) => m.energy));

      // Locus curve through the centroids.
      ctx.strokeStyle = 'rgba(255,255,255,0.5)';
      ctx.lineWidth = 0.6;
      ctx.beginPath();
      moments.forEach((m, i) => {
        if (i === 0) ctx.moveTo(m.cx, m.cy);
        else ctx.lineTo(m.cx, m.cy);
      });
      ctx.closePath();
      ctx.stroke();

      // Ellipses + cores.
      moments.forEach((m, n) => {
        const hue = 175 + n * 24;
        const selected = nodeSelection.includes(n);
        const scale = 1 + Math.sqrt(m.energy / maxEnergy) * 0.8;
        const rx = Math.max(3, m.rx * scale);
        const ry = Math.max(2, m.ry * scale);

        ctx.save();
        ctx.translate(m.cx, m.cy);
        ctx.rotate(m.angle);
        ctx.beginPath();
        ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
        ctx.strokeStyle = `hsla(${hue}, 100%, 62%, ${selected ? 0.75 : 0.4})`;
        ctx.lineWidth = selected ? 1.6 : 1;
        ctx.stroke();
        ctx.restore();

        const coreSize = selected ? 4 : 2.6;
        ctx.beginPath();
        ctx.arc(m.cx, m.cy, coreSize, 0, Math.PI * 2);
        ctx.fillStyle = `hsla(${hue}, 100%, ${selected ? 72 : 58}%, ${selected ? 1 : 0.7})`;
        if (selected) {
          ctx.shadowBlur = 6;
          ctx.shadowColor = `hsla(${hue}, 100%, 65%, 0.8)`;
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
  }, [nodeSelection, simRef]);

  return (
    <canvas
      ref={canvasRef}
      width={188}
      height={110}
      className="locus"
    />
  );
};
