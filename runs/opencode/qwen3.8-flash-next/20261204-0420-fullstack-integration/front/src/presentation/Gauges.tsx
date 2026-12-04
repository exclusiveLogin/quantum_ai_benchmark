// Два виджета правой колонки: НАГРУЗКА ЯДРА (дуговой индикатор, сегменты от числа узлов)
// и СПЕКТР ЧАСТОТ (столбики по узлам, гоняет их частота импульсов; цвета частично — каналы).

import type { ChannelDatum, NodeDatum, ThemeName } from '../domain/types';
import { useCanvasLoop } from './canvasUtil';
import { nodeRgb, rgba, hexToRgb, clamp } from '../domain/math3d';
import type { SceneEngine } from '../domain/engine';

interface GaugeProps {
  engine: SceneEngine;
  nodes: NodeDatum[];
  captionTemplate: string;
  theme: ThemeName;
}

export function LoadGauge(props: GaugeProps): JSX.Element {
  const canvasRef = useCanvasLoop((ctx, w, h) => {
    const dark = props.theme === 'dark';
    ctx.fillStyle = dark ? '#07090e' : '#f3f6fa';
    ctx.fillRect(0, 0, w, h);

    const stats = props.engine.getStats();
    const pct = stats.loadGaugePercent / 100;

    const cx = w * 0.5;
    const cy = h * 0.62;
    const r = Math.min(w * 0.34, h * 0.5);
    const a0 = Math.PI * 0.75; // дуга от -135° до +45°
    const a1 = Math.PI * 2.25;

    ctx.lineCap = 'round';
    // дорожка
    ctx.strokeStyle = dark ? 'rgba(142,163,184,.2)' : 'rgba(40,54,72,.16)';
    ctx.lineWidth = Math.max(4, r * 0.16);
    ctx.beginPath();
    ctx.arc(cx, cy, r, a0, a1);
    ctx.stroke();

    // заполнение — акцентом, цвет меняется от зелёного к тревожному на перегрузе
    const accent = hexToRgb(getComputedStyle(document.documentElement).getPropertyValue('--accent') || '#00f0ff');
    const hot: [number, number, number] = pct > 0.8 ? [255, 45, 122] : accent;
    ctx.strokeStyle = rgba(hot, dark ? 0.95 : 0.85);
    if (!dark) {
      ctx.shadowBlur = 6;
      ctx.shadowColor = rgba(hot, 0.35);
    } else {
      ctx.shadowBlur = 10;
      ctx.shadowColor = rgba(hot, 0.5);
    }
    ctx.beginPath();
    ctx.arc(cx, cy, r, a0, a0 + (a1 - a0) * clamp(pct, 0.001, 1));
    ctx.stroke();
    ctx.shadowBlur = 0;

    // сегментные риски — по числу узлов
    const segments = props.nodes.length;
    ctx.strokeStyle = dark ? 'rgba(7,9,14,.9)' : 'rgba(243,246,250,.9)';
    ctx.lineWidth = 2;
    for (let i = 1; i < segments; i += 1) {
      const a = a0 + ((a1 - a0) * i) / segments;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * (r - r * 0.1), cy + Math.sin(a) * (r - r * 0.1));
      ctx.lineTo(cx + Math.cos(a) * (r + r * 0.1), cy + Math.sin(a) * (r + r * 0.1));
      ctx.stroke();
    }

    // процент по-крупному
    ctx.fillStyle = dark ? '#dfe7f2' : '#1c2430';
    ctx.font = `600 ${Math.round(h * 0.3)}px "JetBrains Mono", Consolas, monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${Math.round(pct * 100)}%`, cx, cy - r * 0.05);

    const caption = props.captionTemplate.replace('{nodes}', String(props.nodes.length));
    ctx.fillStyle = dark ? 'rgba(142,163,184,.8)' : 'rgba(40,54,72,.7)';
    ctx.font = `${Math.max(8, Math.round(h * 0.1))}px "JetBrains Mono", Consolas, monospace`;
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(caption, cx, h - 6);
    ctx.textAlign = 'left';
  });

  return (
    <section className="panel widget widget--load" data-widget="load">
      <h2 className="panel__title">НАГРУЗКА ЯДРА</h2>
      <canvas ref={canvasRef} className="widget__canvas" />
    </section>
  );
}

interface SpectrumProps {
  engine: SceneEngine;
  nodes: NodeDatum[];
  channels: ChannelDatum[];
  barsPerNode: number;
  captionTemplate: string;
  theme: ThemeName;
}

export function SpectrumWidget(props: SpectrumProps): JSX.Element {
  const canvasRef = useCanvasLoop((ctx, w, h) => {
    const dark = props.theme === 'dark';
    ctx.fillStyle = dark ? '#07090e' : '#f3f6fa';
    ctx.fillRect(0, 0, w, h);

    const stats = props.engine.getStats();
    const ts = performance.now() / 1000;
    const nodeCount = props.nodes.length;
    const barsPerNode = props.barsPerNode;
    const total = nodeCount * barsPerNode;
    const padL = 6;
    const captionH = Math.round(h * 0.2);
    const plotH = h - captionH - 4;
    const barW = (w - padL * 2) / total;

    for (let c = 0; c < nodeCount; c += 1) {
      // высота гонится частотой импульсов: чем выше pulseHz, тем быстрее и выше ход
      const base = props.nodes[c].load;
      for (let b = 0; b < barsPerNode; b += 1) {
        const phase = ts * stats.pulseHz * Math.PI * 2 + c * 0.9 + b * 1.7;
        const level = clamp(base * (0.35 + 0.65 * (0.5 + 0.5 * Math.sin(phase))), 0.04, 1);

        // цвет: узел, но часть столбиков частично в тон каналам осциллографа
        const useChannel = b === 0 ? true : b === barsPerNode - 1 && c % 2 === 0;
        const rgb = useChannel
          ? hexToRgb(props.channels[b % props.channels.length].color)
          : nodeRgb(props.nodes[c].hue, props.theme, dark ? 1 : 0.42);

        const bh = level * plotH;
        ctx.fillStyle = rgba(rgb, dark ? 0.8 : 0.65);
        ctx.fillRect(padL + (c * barsPerNode + b) * barW + 0.5, plotH - bh, Math.max(1, barW - 1.5), bh);
      }
    }

    ctx.strokeStyle = dark ? 'rgba(142,163,184,.3)' : 'rgba(40,54,72,.25)';
    ctx.beginPath();
    ctx.moveTo(padL, plotH + 0.5);
    ctx.lineTo(w - padL, plotH + 0.5);
    ctx.stroke();

    const caption = props.captionTemplate.replace('{nodes}', String(nodeCount));
    ctx.fillStyle = dark ? 'rgba(142,163,184,.8)' : 'rgba(40,54,72,.7)';
    ctx.font = `${Math.max(8, Math.round(h * 0.12))}px "JetBrains Mono", Consolas, monospace`;
    ctx.fillText(caption, padL, h - 6);
  });

  return (
    <section className="panel widget widget--spectrum" data-widget="spectrum">
      <h2 className="panel__title">СПЕКТР ЧАСТОТ</h2>
      <canvas ref={canvasRef} className="widget__canvas" />
    </section>
  );
}
