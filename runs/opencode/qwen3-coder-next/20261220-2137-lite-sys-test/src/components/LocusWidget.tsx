import { useRef, useEffect } from 'react';
import { useScene } from '../state/SceneContext';
import { useCanvasBuffer } from '../hooks/useCanvasBuffer';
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

const NODE_COUNT = 8;

/**
 * ЛОКУС РАСПРЕДЕЛЕНИЯ ЭНЕРГИИ (MATH §5). На каждый узел — его центр, разброс и
 * ориентация: эллипс 2σ ковариации ПРОЕКЦИИ облака частиц узла (пиксельное
 * пространство, единый масштаб по обеим осям — форма не искажается), плюс ядро,
 * размер которого монотонно растёт от энергии узла (нагрузка × напряжение ×
 * число частиц кластера). Фигура меняется вместе с топологией и морфингом.
 * Никаких колец/спирали — 8 эллипсов + ядра + подпись `8 NODES · LOCUS · ΣE …`.
 *
 * Цвет эллипса/ядра — оттенок СВОЕГО узла (отклонение от DESIGN §Роли цвета
 * п.2, канон — акцент), выбранная ярче и крупнее, невыбранные притухают.
 */
export const LocusWidget = () => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const { getSnapshot, nodeSelection } = useScene().view;
  const { theme } = useScene();
  const animationRef = useRef<number>();
  useCanvasBuffer(canvasRef);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const isLight = theme === 'light';
    const lightness = isLight ? 32 : 62;
    const bg = isLight ? '#f7f9fc' : '#0a0e15';
    const labelInk = isLight ? 'rgba(23, 32, 44, 0.72)' : 'rgba(190, 202, 220, 0.7)';
    const hasSel = nodeSelection.length > 0; // без выбора все эллипсы полной силы

    /** Моменты облака узла в пиксельном пространстве данного канваса. */
    const computeMoments = (): Moment[] => {
      const pts = getSnapshot(canvas.width, canvas.height);
      const result: Moment[] = [];
      for (let n = 0; n < NODE_COUNT; n++) {
        const group = pts.filter((p) => p.nodeIndex === n);
        if (!group.length) {
          result.push({ cx: 0, cy: 0, rx: 0, ry: 0, angle: 0, count: 0, energy: 0 });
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
        const lam2 = Math.max(0, trace / 2 - Math.sqrt(disc));
        const angle = 0.5 * Math.atan2(2 * sxy, sxx - syy);
        const nd = nodes[n];
        // Энергия узла: нагрузка × напряжение × число частиц кластера (MATH §5).
        const energy = (nd ? nd.load * nd.voltage : 0.5) * s;
        result.push({
          cx: mx,
          cy: my,
          rx: Math.sqrt(Math.max(0, lam1)),
          ry: Math.sqrt(Math.max(0, lam2)),
          angle,
          count: s,
          energy,
        });
      }
      return result;
    };

    const draw = () => {
      const w = canvas.width;
      const h = canvas.height;
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, w, h);

      const moments = computeMoments();
      const maxEnergy = Math.max(1e-6, ...moments.map((m) => m.energy));
      let sumEnergy = 0;
      for (const m of moments) sumEnergy += m.energy;

      const maxR = Math.min(w, h) / 2 - 10;

      moments.forEach((m, n) => {
        if (m.count === 0) return;
        const selected = nodeSelection.includes(n);
        const hue = nodes[n] ? nodes[n].hue : 196;

        // Эллипс 2σ: центр, разброс, ориентация облака. Единый масштаб по обеим
        // осям (px по x и px по y) — шар остаётся шаром.
        let rx = 2 * m.rx;
        let ry = 2 * m.ry;
        if (selected) {
          rx *= 1.25;
          ry *= 1.25;
        }
        rx = Math.max(3, Math.min(rx, maxR));
        ry = Math.max(2, Math.min(ry, maxR));
        const cx = Math.max(rx + 4, Math.min(w - rx - 4, m.cx));
        const cy = Math.max(ry + 14, Math.min(h - ry - 4, m.cy));

        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(m.angle);
        ctx.beginPath();
        ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
        ctx.strokeStyle = `hsla(${hue}, 80%, ${lightness}%, ${selected ? 0.95 : hasSel ? 0.32 : 0.85})`;
        ctx.lineWidth = selected ? 1.8 : hasSel ? 1 : 1.3;
        if (selected) {
          ctx.shadowBlur = 7;
          ctx.shadowColor = `hsla(${hue}, 80%, ${lightness}%, 0.8)`;
        }
        ctx.stroke();
        ctx.restore();
        ctx.shadowBlur = 0;

        // Ядро: размер монотонно растёт от энергии узла.
        const coreR = 1.6 + 4.6 * Math.sqrt(m.energy / maxEnergy) * (selected ? 1.3 : 1);
        ctx.beginPath();
        ctx.arc(cx, cy, Math.max(1.4, coreR), 0, Math.PI * 2);
        ctx.fillStyle = `hsla(${hue}, 85%, ${isLight ? 28 : 70}%, ${selected ? 1 : hasSel ? 0.5 : 0.95})`;
        if (selected) {
          ctx.shadowBlur = 8;
          ctx.shadowColor = `hsla(${hue}, 85%, ${lightness}%, 0.85)`;
        }
        ctx.fill();
        ctx.shadowBlur = 0;
      });

      // Подпись: сколько узлов учтено и суммарная энергия.
      ctx.fillStyle = labelInk;
      ctx.font = '700 8px Consolas, "Courier New", monospace';
      ctx.textBaseline = 'top';
      ctx.fillText(
        `${NODE_COUNT} NODES · LOCUS · ΣE ${sumEnergy.toFixed(1)}`,
        4,
        2
      );

      animationRef.current = requestAnimationFrame(draw);
    };

    animationRef.current = requestAnimationFrame(draw);
    return () => {
      if (animationRef.current) cancelAnimationFrame(animationRef.current);
    };
  }, [getSnapshot, nodeSelection, theme]);

  return (
    <canvas
      ref={canvasRef}
      className="widget-canvas"
      aria-label="Locus of energy distribution"
    />
  );
};
