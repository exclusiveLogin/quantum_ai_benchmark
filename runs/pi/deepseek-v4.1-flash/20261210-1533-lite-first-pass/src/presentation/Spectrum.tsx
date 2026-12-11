/**
 * Виджет СПЕКТР ЧАСТОТ.
 *
 * Групп столбиков — по числу узлов, цвет группы — оттенок узла, макушка — цвет канала
 * осциллографа. Высота и темп зависят от нагрузки узла и частоты импульсов: на слайдере частоты
 * столбики ходят быстрее и выше.
 */

import type { ChannelDatum, NodeDatum, Theme } from '../types';
import { chrome, nodeColor } from './paint';
import { useCanvas } from './useCanvas';

interface SpectrumProps {
  nodes: NodeDatum[];
  channels: ChannelDatum[];
  pulseHz: number;
  theme: Theme;
}

/**
 * Виджет спектра частот.
 */
export function Spectrum({ nodes, channels, pulseHz, theme }: SpectrumProps): JSX.Element {
  const canvasRef = useCanvas((ctx, width, height) => {
    const paint = chrome(theme);
    const time = performance.now() / 1000;
    ctx.clearRect(0, 0, width, height);

    const groupWidth = width / Math.max(1, nodes.length);
    const barWidth = Math.max(2, (groupWidth - 6) / Math.max(1, channels.length));

    nodes.forEach((node, nodeIndex) => {
      channels.forEach((channel, channelIndex) => {
        const phase = time * pulseHz * (0.7 + channelIndex * 0.45) + nodeIndex * 0.7;
        const swing = 0.5 + 0.5 * Math.sin(phase * Math.PI);
        const value = Math.min(1, 0.18 + node.load * (0.55 + 0.45 * swing));
        const barHeight = Math.max(2, value * (height - 4));
        const x = nodeIndex * groupWidth + 3 + channelIndex * barWidth;
        const y = height - barHeight;

        ctx.fillStyle = nodeColor(node.hue, theme, 0.75, false);
        ctx.fillRect(x, y, barWidth - 1.5, barHeight);
        ctx.fillStyle = channel.color;
        ctx.fillRect(x, y - 2, barWidth - 1.5, 2);
      });
    });

    ctx.strokeStyle = paint.grid;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, height - 0.5);
    ctx.lineTo(width, height - 0.5);
    ctx.stroke();
  });

  return (
    <div className="widget widget--mini">
      <div className="zone__title zone__title--sub">
        <span>СПЕКТР ЧАСТОТ</span>
        <span className="zone__counter">
          {nodes.length} NODES · {channels.length} CH
        </span>
      </div>
      <canvas ref={canvasRef} className="widget__canvas widget__canvas--mini" data-testid="spectrum" />
    </div>
  );
}
