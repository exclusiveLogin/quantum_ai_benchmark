/**
 * Виджет НАГРУЗКА ЯДРА.
 *
 * Сегментов ровно столько, сколько узлов (число берётся из данных), цвет сегмента — оттенок узла,
 * длина — живая нагрузка, стрелка показывает общую нагрузку. Пульс частоты дыхания берётся из
 * `pulseHz`: на слайдере частоты индикатор начинает дышать чаще.
 */

import type { NodeDatum, Theme } from '../types';
import { chrome, nodeColor } from './paint';
import { useCanvas } from './useCanvas';

interface KernelLoadProps {
  nodes: NodeDatum[];
  pulseHz: number;
  theme: Theme;
}

/**
 * Виджет нагрузки ядра.
 */
export function KernelLoad({ nodes, pulseHz, theme }: KernelLoadProps): JSX.Element {
  const canvasRef = useCanvas((ctx, width, height) => {
    const paint = chrome(theme);
    const time = performance.now() / 1000;
    ctx.clearRect(0, 0, width, height);

    const rowHeight = Math.max(3, (height - 6) / nodes.length);
    const barSpace = width - 8;

    nodes.forEach((node, index) => {
      const breath = 0.86 + 0.14 * Math.sin(time * pulseHz * Math.PI + index * 0.6);
      const length = Math.max(2, node.load * breath * barSpace);
      const y = 2 + index * rowHeight;
      ctx.fillStyle = paint.grid;
      ctx.fillRect(2, y, barSpace, Math.max(1.5, rowHeight - 2));
      ctx.fillStyle = nodeColor(node.hue, theme, 0.85, true);
      ctx.fillRect(2, y, length, Math.max(1.5, rowHeight - 2));
    });

    const mean = nodes.reduce((sum, node) => sum + node.load, 0) / Math.max(1, nodes.length);
    const x = 2 + mean * barSpace;
    ctx.strokeStyle = paint.label;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
    ctx.stroke();
    ctx.fillStyle = paint.label;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x - 3, 5);
    ctx.lineTo(x + 3, 5);
    ctx.closePath();
    ctx.fill();
  });

  return (
    <div className="widget widget--mini">
      <div className="zone__title zone__title--sub">
        <span>НАГРУЗКА ЯДРА</span>
        <span className="zone__counter">
          {nodes.length} NODES · 2 CH
        </span>
      </div>
      <canvas ref={canvasRef} className="widget__canvas widget__canvas--mini" data-testid="kernel-load" />
    </div>
  );
}
