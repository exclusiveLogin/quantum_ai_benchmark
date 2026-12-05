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
 * Локус распределения энергии: на каждый узел — центроид, эллипс 1σ из
 * ковариации облака его частиц и энергия (нагрузка × напряжение × частицы).
 * Размер ядра — от корня энергии, масштаб единый по обеим осям (форма не
 * искажается), локус-кривая идёт по центроидам в порядке узлов.
 */
export function Locus({ engineRef, data, selection, accentHex }: Props): JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement>(null);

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
      const locus = stats.locus;
      if (locus.length === 0) {
        raf = requestAnimationFrame(loop);
        return;
      }
      // Единый масштаб по обеим осям: форма облака не искажается.
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (const s of locus) {
        minX = Math.min(minX, s.cx - s.ax * 2);
        maxX = Math.max(maxX, s.cx + s.ax * 2);
        minY = Math.min(minY, s.cy - s.ay * 2);
        maxY = Math.max(maxY, s.cy + s.ay * 2);
      }
      const spanX = Math.max(1e-3, maxX - minX);
      const spanY = Math.max(1e-3, maxY - minY);
      const scale = Math.min((w - 24) / spanX, (h - 26) / spanY);
      const offX = (w - spanX * scale) / 2 - minX * scale;
      const offY = (h - spanY * scale) / 2 - minY * scale;
      const maxEnergy = Math.max(...locus.map((s) => s.energy), 1e-6);
      let sumE = 0;

      // Локус-кривая по центроидам в порядке узлов.
      ctx.strokeStyle = 'rgba(150,180,205,0.35)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      locus.forEach((s, i) => {
        const x = s.cx * scale + offX;
        const y = s.cy * scale + offY;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();

      for (const s of locus) {
        sumE += s.energy;
        const nodeSel = selection.has(s.node);
        const hue = data.nodeHueBase + data.nodeHueStep * s.node;
        const x = s.cx * scale + offX;
        const y = s.cy * scale + offY;
        // Эллипс 1σ с наклоном главной оси.
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(-s.angle);
        ctx.strokeStyle = `hsla(${hue}, 85%, 60%, ${nodeSel ? 0.9 : 0.45})`;
        ctx.lineWidth = nodeSel ? 1.6 : 1;
        ctx.beginPath();
        ctx.ellipse(0, 0, Math.max(1, s.ax * scale), Math.max(1, s.ay * scale), 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
        // Ядро: размер от корня энергии, цвет — оттенок узла.
        const coreR = 2 + Math.sqrt(s.energy / maxEnergy) * 7;
        ctx.fillStyle = `hsla(${hue}, 90%, ${nodeSel ? 68 : 55}%, ${nodeSel ? 1 : 0.8})`;
        if (nodeSel) {
          ctx.shadowBlur = 10;
          ctx.shadowColor = `hsl(${hue}, 90%, 60%)`;
        }
        ctx.beginPath();
        ctx.arc(x, y, coreR, 0, Math.PI * 2);
        ctx.fill();
        ctx.shadowBlur = 0;
      }

      // Подпись: N NODES · LOCUS · ΣE.
      ctx.font = '9px monospace';
      ctx.fillStyle = 'rgba(160,190,210,0.75)';
      ctx.fillText(`${locus.length} NODES · LOCUS · ΣE ${sumE.toFixed(2)}`, 6, 11);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [engineRef, data, selection, accentHex]);

  return (
    <div className="panel panel-locus" style={{ '--accent': accentHex } as React.CSSProperties}>
      <div className="panel-title">ЛОКУС РАСПРЕДЕЛЕНИЯ ЭНЕРГИИ</div>
      <canvas ref={canvasRef} data-testid="locus-canvas" />
    </div>
  );
}