import { useRef } from 'react';
import type { SceneData } from '../types';
import { ink, rgba, type SceneEngine } from '../scene/engine';
import type { UiStore } from '../state';
import { useCanvasLoop } from './useCanvasLoop';

/**
 * ЛОКУС РАСПРЕДЕЛЕНИЯ ЭНЕРГИИ: математическая модель окна. По каждому кластеру узла —
 * центроид, σ и ковариация облака частиц последнего кадра (эллипс 1σ с наклоном),
 * энергия = нагрузка × напряжение × частицы, ядро — по √энергии. Масштаб единый
 * по обеим осям: форма не искажается. Фигура следует топологии и морфингу.
 */
export function Locus({
  data,
  store,
  engine,
}: {
  data: SceneData;
  store: UiStore;
  engine: SceneEngine | null;
}): React.JSX.Element {
  const nodeCount = data.nodes.length;
  const captionRef = useRef<HTMLDivElement>(null);

  const [canvasRef] = useCanvasLoop((ctx, w, h, t) => {
    const st = store.get();
    const light = st.theme === 'light';
    ctx.fillStyle = light ? '#f1f5fa' : '#05070c';
    ctx.fillRect(0, 0, w, h);

    const cx = w / 2;
    const cy = h / 2;
    // единый масштаб по обеим осям: шар остаётся шаром
    const S = Math.min(w, h) * 0.31;

    // сетка: круг и крест
    ctx.strokeStyle = light ? 'rgba(28,38,52,0.22)' : 'rgba(125,145,175,0.14)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(cx, cy, S * 1.02, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx - S * 1.02, cy + 0.5);
    ctx.lineTo(cx + S * 1.02, cy + 0.5);
    ctx.moveTo(cx + 0.5, cy - S * 1.02);
    ctx.lineTo(cx + 0.5, cy + S * 1.02);
    ctx.stroke();

    const snap = engine?.snapshot;
    if (!snap) return;
    const maxE = Math.max(1e-6, ...snap.energies);
    const sel = new Set(st.selected);
    const accent = st.theme === 'light' ? ink(store.accentColor(data), 0.5) : store.accentColor(data);

    // локус-кривая по центроидам в порядке узлов
    ctx.strokeStyle = rgba(accent, 0.32);
    ctx.lineWidth = 1;
    ctx.beginPath();
    snap.centroids.forEach((c, i) => {
      const x = cx + c.x * S;
      const y = cy - c.y * S;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.closePath();
    ctx.stroke();

    snap.centroids.forEach((c, k) => {
      const el = snap.ellipses[k];
      const isSel = sel.has(k);
      const hue = light ? ink(data.nodes[k].hue, 0.5) : data.nodes[k].hue;
      const x = cx + c.x * S;
      const y = cy - c.y * S;
      ctx.save();
      ctx.translate(x, y);
      // canvas: ось Y вниз — угол зеркалим
      ctx.rotate(-el.angle);
      ctx.beginPath();
      ctx.ellipse(0, 0, Math.max(1.6, el.rx * S), Math.max(1.6, el.ry * S), 0, 0, Math.PI * 2);
      ctx.strokeStyle = rgba(hue, isSel ? 0.95 : 0.5);
      ctx.lineWidth = isSel ? 1.4 : 1;
      if (isSel && !light) {
        ctx.shadowColor = rgba(hue, 0.55);
        ctx.shadowBlur = 6;
      }
      ctx.stroke();
      ctx.shadowBlur = 0;
      // ядро: радиус монотонно от √энергии
      const r = 2.4 + 7.5 * Math.sqrt(snap.energies[k] / maxE);
      ctx.fillStyle = rgba(hue, isSel ? 0.95 : 0.78);
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    });

    if (captionRef.current) {
      captionRef.current.textContent = `${nodeCount} NODES · LOCUS · ΣE ${snap.totalEnergy.toFixed(1)}`;
    }
    void t;
  });

  return (
    <div className="panel widget-panel">
      <div className="zone-title">ЛОКУС РАСПРЕДЕЛЕНИЯ ЭНЕРГИИ</div>
      <canvas ref={canvasRef} className="widget-canvas" />
      <div className="widget-caption" ref={captionRef}>
        {nodeCount} NODES · LOCUS · ΣE 0.0
      </div>
    </div>
  );
}
