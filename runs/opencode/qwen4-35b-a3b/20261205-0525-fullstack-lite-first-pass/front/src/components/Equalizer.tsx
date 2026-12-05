import { useEffect, useRef } from 'react';
import type { SceneData } from '../types';
import type { SceneEngine } from '../scene/engine';

interface Props {
  engineRef: React.MutableRefObject<SceneEngine | null>;
  data: SceneData;
  selection: Set<number>;
  accentHex: string;
}

/**
 * Эквалайзер-спектрограф: полосы = узлы × 6, группы в цвете своих узлов.
 * Высота столбика — сколько частиц узла в слое глубины (бины от движка),
 * поэтому вращение, наклон и морфинг двигают прибор живьём. Пик-холд.
 * Частотой импульсов НЕ управляется (частота сюда не приходит).
 */
export function Equalizer({ engineRef, data, selection, accentHex }: Props): JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const peaksRef = useRef<number[][]>([]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    let raf = 0;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      canvas.width = Math.max(1, Math.round(rect.width * dpr));
      canvas.height = Math.max(1, Math.round(rect.height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);

    const barsPerNode = 6;
    const loop = () => {
      const engine = engineRef.current;
      const rect = canvas.getBoundingClientRect();
      const w = rect.width;
      const h = rect.height;
      ctx.clearRect(0, 0, w, h);
      if (!engine) {
        raf = requestAnimationFrame(loop);
        return;
      }
      const stats = engine.getStats();
      const eq = stats.eq;
      const nodeCount = data.nodes.length;
      const groupW = w / nodeCount;
      const barW = Math.max(1.5, (groupW - 6) / barsPerNode);
      // Шкала 25/50/75 % и подпись направления глубины.
      ctx.strokeStyle = 'rgba(128,160,190,0.18)';
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 4]);
      for (const p of [0.25, 0.5, 0.75]) {
        const y = h - 2 - p * (h - 18);
        ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
      }
      ctx.setLineDash([]);
      // Пик-холд: максимум держится и медленно опадает.
      if (peaksRef.current.length !== nodeCount) {
        peaksRef.current = Array.from({ length: nodeCount }, () => new Array(barsPerNode).fill(0));
      }
      for (let nd = 0; nd < nodeCount; nd++) {
        const nodeSel = selection.has(nd);
        const hue = data.nodeHueBase + data.nodeHueStep * nd;
        const breathe = nodeSel ? 1 + 0.08 * Math.sin(stats.pulsePhase * 0.5) : 1;
        for (let b = 0; b < barsPerNode; b++) {
          const v = Math.min(1, (eq[nd]?.[b] ?? 0) / 12) * breathe;
          const peaks = peaksRef.current[nd];
          peaks[b] = Math.max(v, peaks[b] - 0.008);
          const x = nd * groupW + 3 + b * barW;
          const barH = Math.max(1, peaks[b] * (h - 18));
          ctx.fillStyle = `hsla(${hue}, 85%, ${nodeSel ? 62 : 48}%, ${nodeSel ? 0.95 : 0.6})`;
          ctx.fillRect(x, h - barH - 2, barW - 1, barH);
          // Пик-точка.
          ctx.fillStyle = `hsla(${hue}, 90%, 75%, 0.9)`;
          ctx.fillRect(x, h - Math.max(1, peaks[b] * (h - 18)) - 4, barW - 1, 2);
        }
      }
      // Подпись: EQ · БЛИЖЕ → ДАЛЬШЕ и N NODES · M BANDS · SEL k.
      ctx.font = '9px monospace';
      ctx.fillStyle = 'rgba(160,190,210,0.75)';
      ctx.fillText('EQ · БЛИЖЕ → ДАЛЬШЕ', 6, 11);
      ctx.fillText(
        `${nodeCount} NODES · ${nodeCount * barsPerNode} BANDS · SEL ${selection.size}`,
        w - ctx.measureText(`${nodeCount} NODES · ${nodeCount * barsPerNode} BANDS · SEL ${selection.size}`).width - 6, 11,
      );
      // Метки узлов внизу.
      ctx.font = '8px monospace';
      for (let nd = 0; nd < nodeCount; nd++) {
        const label = data.nodes[nd]?.id ?? '';
        const lx = nd * groupW + 3;
        ctx.fillStyle = `hsla(${data.nodeHueBase + data.nodeHueStep * nd}, 70%, 65%, 0.8)`;
        ctx.fillText(label, lx + Math.max(0, (groupW - 6 - barsPerNode * barW) / 2), h - 4);
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [engineRef, data, selection, accentHex]);

  return (
    <div className="panel panel-eq" style={{ '--accent': accentHex } as React.CSSProperties}>
      <div className="panel-title">ЭКВАЛАЙЗЕР-СПЕКТРОГРАФ</div>
      <canvas ref={canvasRef} data-testid="eq-canvas" />
    </div>
  );
}