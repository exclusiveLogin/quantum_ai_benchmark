/**
 * ЭКВАЛАЙЗЕР-СПЕКТРОГРАФ: ноты узлов по слоям глубины.
 *
 * Почему так, а не «полоски от нагрузки»: канон запрещает абстрактные значения. Полос ровно
 * `узлов × 6`, столбик — сколько частиц этого узла попало в слой глубины. Значит прибор живёт от
 * вращения, наклона и морфинга сцены, но не от частоты импульсов и не от каналов осциллографа.
 */

import type { NodeDatum, Theme } from '../types';
import type { SceneEngine } from '../domain/engine';
import { useCanvas } from './useCanvas';
import { chrome, nodeColor } from './paint';
import { useRef } from 'react';

interface EqualizerProps {
  engine: SceneEngine;
  nodes: NodeDatum[];
  theme: Theme;
  selectedCount: number;
}

const BARS_PER_NODE = 6;

/**
 * Прибор глубины (эквалайзер).
 */
export function Equalizer({ engine, nodes, theme, selectedCount }: EqualizerProps): JSX.Element {
  const peaks = useRef<number[]>([]);
  const canvasRef = useCanvas((ctx, width, height) => {
    const paint = chrome(theme);
    const frame = engine.frame;
    const bars = nodes.length * BARS_PER_NODE;
    const label = 14;
    const gap = 2;
    const barWidth = Math.max(2, width / bars - gap);
    const maxHeight = Math.max(10, height - label - 4);

    ctx.clearRect(0, 0, width, height);
    ctx.strokeStyle = paint.grid;
    ctx.lineWidth = 1;
    for (const level of [0.25, 0.5, 0.75]) {
      const y = 4 + maxHeight * (1 - level);
      ctx.beginPath();
      ctx.moveTo(0, y + 0.5);
      ctx.lineTo(width, y + 0.5);
      ctx.stroke();
    }

    if (peaks.current.length !== bars) peaks.current = new Array<number>(bars).fill(0);

    for (let node = 0; node < nodes.length; node++) {
      const datum = nodes[node];
      const selected = frame.selected[node] === true;
      const breath = selected ? 1 + 0.14 * Math.sin(frame.yaw * 2.2 + node) : 1;
      for (let bin = 0; bin < BARS_PER_NODE; bin++) {
        const index = node * BARS_PER_NODE + bin;
        const hist = frame.depthHist[node];
        const value = hist && hist.length ? hist[bin] / frame.depthMax : 0;
        const peak = Math.max(value, peaks.current[index] * 0.995);
        peaks.current[index] = peak;
        const barHeight = Math.max(1.5, value * maxHeight * breath);
        const x = index * (barWidth + gap);

        ctx.fillStyle = nodeColor(datum.hue, theme, selected ? 0.95 : 0.5, selected);
        ctx.fillRect(x, 4 + maxHeight - barHeight, barWidth, barHeight);

        ctx.fillStyle = nodeColor(datum.hue, theme, selected ? 0.85 : 0.28, true);
        const peakY = 4 + maxHeight - Math.max(2, peak * maxHeight);
        ctx.fillRect(x, peakY - 2, barWidth, 2);
      }
    }

    ctx.font = '9px ui-monospace, monospace';
    ctx.fillStyle = paint.faint;
    nodes.forEach((datum, node) => {
      const x = (node * BARS_PER_NODE + BARS_PER_NODE / 2) * (barWidth + gap);
      ctx.fillText(datum.id.replace('NX-0', 'N').replace('NX-', 'N'), x - 6, height - 4);
    });
  });

  return (
    <div className="widget widget--sensor" data-testid="equalizer">
      <div className="zone__title zone__title--sub">
        <span>ЭКВАЛАЙЗЕР-СПЕКТРОГРАФ</span>
        <span className="zone__divider">•</span>
        <span className="zone__term">EQ · БЛИЖЕ → ДАЛЬШЕ</span>
        <span className="zone__counter" data-testid="eq-bands">
          {nodes.length * BARS_PER_NODE}
        </span>
      </div>
      <canvas ref={canvasRef} className="widget__canvas" />
      <div className="widget__caption">
        {nodes.length} NODES · {nodes.length * BARS_PER_NODE} BANDS · SEL {selectedCount}
      </div>
    </div>
  );
}
