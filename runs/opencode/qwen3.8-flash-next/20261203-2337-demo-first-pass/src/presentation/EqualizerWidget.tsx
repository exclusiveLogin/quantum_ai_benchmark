// ЭКВАЛАЙЗЕР-СПЕКТРОГРАФ: полос ровно узлов × 6, группы по узлам в цвете узла.
// Полосы — ноты узла по слоям глубины (бин 0 — ближние к камере): вращение и морфинг
// двигают прибор живьём; частота импульсов его НЕ гоняет. Выбранные узлы подсвечены.

import type { NodeDatum, ThemeName } from '../domain/types';
import { useCanvasLoop } from './canvasUtil';
import { nodeRgb, rgba, hexToRgb } from '../domain/math3d';
import type { SceneEngine } from '../domain/engine';

interface Props {
  engine: SceneEngine;
  nodes: NodeDatum[];
  barsPerNode: number;
  captionTemplate: string;
  axisCaption?: string;
  theme: ThemeName;
  accentHex: string;
}

export function EqualizerWidget(props: Props): JSX.Element {
  const canvasRef = useCanvasLoop((ctx, w, h) => {
    const dark = props.theme === 'dark';
    ctx.fillStyle = dark ? '#07090e' : '#f3f6fa';
    ctx.fillRect(0, 0, w, h);

    const bins = props.engine.getEqBins();
    const nodeCount = props.nodes.length;
    const barsPerNode = props.barsPerNode;
    const total = nodeCount * barsPerNode;
    if (total === 0 || bins.length !== nodeCount) return;

    const padL = 8;
    const padR = 8;
    const captionH = Math.round(h * 0.16);
    const plotH = h - captionH - 6;
    const groupGap = 4;
    const barW = (w - padL - padR - groupGap * (nodeCount - 1)) / total;

    const selected = new Set(props.engine.getStats().selectedNodes);
    const accent = hexToRgb(props.accentHex);

    for (let c = 0; c < nodeCount; c += 1) {
      const rgb = nodeRgb(props.nodes[c].hue, props.theme, dark ? 1 : 0.42);
      const isSel = selected.has(c);
      const groupX = padL + c * (barsPerNode * barW + groupGap);

      for (let b = 0; b < barsPerNode; b += 1) {
        const level = Math.max(0.02, bins[c][b] ?? 0);
        const x = groupX + b * barW;
        const bh = level * plotH;

        // тело полосы — цвет узла; выбранный узел ярче и с акцентной шапкой
        ctx.fillStyle = rgba(rgb, isSel ? (dark ? 0.95 : 0.8) : dark ? 0.62 : 0.5);
        ctx.fillRect(x + 0.5, plotH - bh, Math.max(1, barW - 1), bh);

        if (isSel) {
          ctx.fillStyle = rgba(accent, dark ? 0.9 : 0.8);
          ctx.fillRect(x + 0.5, plotH - bh, Math.max(1, barW - 1), 2);
        } else {
          ctx.fillStyle = rgba(rgb, dark ? 0.3 : 0.24);
          ctx.fillRect(x + 0.5, plotH - bh, Math.max(1, barW - 1), 1.5);
        }

        // пик-холд — тонкая линия на максимуме
        const peak = props.engine.getEqPeak()[c]?.[b] ?? 0;
        if (peak > level + 0.02) {
          ctx.fillStyle = rgba(rgb, dark ? 0.5 : 0.4);
          ctx.fillRect(x + 0.5, plotH - peak * plotH, Math.max(1, barW - 1), 1);
        }
      }

      // тик узла под группой — подпись N1..N8 цветом узла
      ctx.fillStyle = rgba(rgb, dark ? 0.9 : 0.75);
      ctx.font = `${Math.max(8, Math.round(h * 0.1))}px "JetBrains Mono", Consolas, monospace`;
      ctx.textAlign = 'center';
      ctx.fillText(`N${c + 1}`, groupX + (barsPerNode * barW) / 2, h - captionH * 0.35);
    }

    // ось и подпись прибора
    ctx.strokeStyle = dark ? 'rgba(142,163,184,.35)' : 'rgba(40,54,72,.3)';
    ctx.beginPath();
    ctx.moveTo(padL, plotH + 0.5);
    ctx.lineTo(w - padR, plotH + 0.5);
    ctx.stroke();

    const stats = props.engine.getStats();
    const caption = props.captionTemplate
      .replace('{nodes}', String(nodeCount))
      .replace('{bands}', String(total))
      .replace('{sel}', String(stats.selectedNodes.length));
    ctx.fillStyle = dark ? 'rgba(142,163,184,.85)' : 'rgba(40,54,72,.8)';
    ctx.textAlign = 'left';
    ctx.font = `${Math.max(8, Math.round(h * 0.1))}px "JetBrains Mono", Consolas, monospace`;
    ctx.fillText(caption, padL, h - captionH * 0.35);

    if (props.axisCaption) {
      ctx.textAlign = 'right';
      ctx.fillText(props.axisCaption, w - padR, h - captionH * 0.35);
      ctx.textAlign = 'left';
    }
  });

  return (
    <section className="panel widget widget--eq" data-widget="equalizer">
      <h2 className="panel__title">ЭКВАЛАЙЗЕР-СПЕКТРОГРАФ</h2>
      <canvas ref={canvasRef} className="widget__canvas" />
    </section>
  );
}
