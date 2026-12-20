import { useRef } from 'react';
import { useSyncExternalStore } from 'react';
import type { SceneData } from '../types';
import { ink, rgba, type SceneEngine } from '../scene/engine';
import type { UiStore } from '../state';
import { useCanvasLoop } from './useCanvasLoop';

/**
 * ЭКВАЛАЙЗЕР-СПЕКТРОГРАФ: полос = узлов × 6, группы по узлам, цвет — оттенок узла.
 * Столбики — сами ноты: распределение частиц узла по глубине (бин 0 — ближе к камере),
 * поэтому вращение/наклон/морфинг сцены двигают прибор живьём. Пик-холд, выбранные
 * узлы подсвечены и дышат темпом сцены. НЕ привязан к осциллографу.
 */
export function Equalizer({
  data,
  store,
  engine,
}: {
  data: SceneData;
  store: UiStore;
  engine: SceneEngine | null;
}): React.JSX.Element {
  const nodeCount = data.nodes.length;
  const barsPerNode = data.widgets.eq.barsPerNode;
  const total = nodeCount * barsPerNode;
  const smoothRef = useRef<Float32Array | null>(null);
  const peakRef = useRef<Float32Array | null>(null);
  if (!smoothRef.current || smoothRef.current.length !== total) {
    smoothRef.current = new Float32Array(total);
    peakRef.current = new Float32Array(total);
  }

  const [canvasRef] = useCanvasLoop((ctx, w, h, t, dt) => {
    const st = store.get();
    const light = st.theme === 'light';
    ctx.fillStyle = light ? '#f1f5fa' : '#05070c';
    ctx.fillRect(0, 0, w, h);

    const padL = 22;
    const padR = 6;
    const padB = 14;
    const topH = 6;
    const plotW = w - padL - padR;
    const plotH = h - padB - topH;

    // шкала 25/50/75 %
    ctx.font = '8px monospace';
    for (const f of [0.25, 0.5, 0.75]) {
      const y = Math.round(topH + plotH * (1 - f)) + 0.5;
      ctx.strokeStyle = light ? 'rgba(28,38,52,0.3)' : 'rgba(125,145,175,0.16)';
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(w - padR, y);
      ctx.stroke();
      ctx.fillStyle = light ? 'rgba(28,38,52,0.55)' : 'rgba(125,145,175,0.55)';
      ctx.fillText(`${Math.round(f * 100)}%`, 2, y + 3);
    }

    const snap = engine?.snapshot;
    const sel = new Set(st.selected);
    const groupGap = 2;
    const barW = (plotW - groupGap * (nodeCount - 1)) / total;
    const tempo = 0.6 + st.speed * 0.5;

    if (snap) {
      const smooth = smoothRef.current as Float32Array;
      const peaks = peakRef.current as Float32Array;
      for (let k = 0; k < nodeCount; k++) {
        const hue = light ? ink(data.nodes[k].hue, 0.5) : data.nodes[k].hue;
        const isSel = sel.has(k);
        for (let b = 0; b < barsPerNode; b++) {
          const idx = k * barsPerNode + b;
          const target = snap.hist[k][b] / snap.histMax;
          smooth[idx] += (target - smooth[idx]) * Math.min(1, dt * 9);
          peaks[idx] = Math.max(smooth[idx], peaks[idx] - dt * 0.22);
          let v = smooth[idx];
          if (isSel) v *= 1 + 0.16 * Math.sin(t * 2.3 * tempo + k * 0.9 + b * 0.25);
          const bh = Math.max(1, Math.min(1, v) * plotH);
          const x = padL + k * (barsPerNode * barW + groupGap) + b * barW;
          ctx.fillStyle = rgba(hue, isSel ? 0.95 : 0.72);
          ctx.fillRect(x + 0.5, topH + plotH - bh, Math.max(1, barW - 1.2), bh);
          // пик-холд
          const py = topH + plotH - Math.min(1, peaks[idx]) * plotH - 2;
          ctx.fillStyle = rgba(hue, 0.9);
          ctx.fillRect(x + 0.5, py, Math.max(1, barW - 1.2), 1.4);
        }
        // метка узла под группой
        const gx = padL + k * (barsPerNode * barW + groupGap);
        ctx.fillStyle = rgba(hue, isSel ? 0.95 : 0.5);
        ctx.fillText(data.nodes[k].id.slice(3), gx + 1, h - 3);
      }
    }
  });

  const st = useSyncExternalStore(store.subscribe, store.get);

  return (
    <div className="panel widget-panel">
      <div className="zone-title">ЭКВАЛАЙЗЕР-СПЕКТРОГРАФ</div>
      <canvas ref={canvasRef} className="widget-canvas" />
      <div className="widget-caption">
        EQ · БЛИЖЕ → ДАЛЬШЕ — {nodeCount} NODES · {total} BANDS · SEL {st.selected.length}
      </div>
    </div>
  );
}
