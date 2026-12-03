import { useEffect, useRef } from 'react';
import { hueRgb, rgbCss } from '../domain/color';
import { live } from '../domain/live';
import type { NodeRec } from '../domain/types';

interface Props {
  nodes: NodeRec[];
  theme: 'dark' | 'light';
}

/**
 * Эквалайзер: полосы = узлы × 6, высота — доля частиц узла в слое глубины.
 * Частота импульсов сюда не приходит. Выбранные дышат темпом вращения.
 */
export function Equalizer({ nodes, theme }: Props) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return undefined;
    let raf = 0;
    const loop = () => {
      draw(canvas, nodes, theme);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [nodes, theme]);

  return (
    <section className="sensor" data-instrument="eq">
      <header className="zone-title">
        <span>ЭКВАЛАЙЗЕР-СПЕКТРОГРАФ</span>
        <span className="zone-en">EQ · БЛИЖЕ → ДАЛЬШЕ</span>
      </header>
      <canvas ref={ref} className="sensor-canvas" data-eq="bands" />
      <p className="sensor-caption" data-eq-caption="1">8 NODES</p>
    </section>
  );
}

function draw(canvas: HTMLCanvasElement, nodes: NodeRec[], theme: 'dark' | 'light'): void {
  const frame = live.frame;
  const rect = canvas.getBoundingClientRect();
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = Math.max(2, Math.floor(rect.width * dpr));
  const h = Math.max(2, Math.floor(rect.height * dpr));
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = theme === 'dark' ? '#080c12' : '#f7fbff';
  ctx.fillRect(0, 0, w, h);
  const nodeCount = nodes.length;
  const bands = frame && nodeCount > 0 ? Math.round(frame.bandCount / nodeCount) : 6;
  const gap = 8 * dpr;
  const groupW = (w - gap * (nodeCount + 1)) / Math.max(1, nodeCount);
  const barW = groupW / bands;
  const base = h - 16 * dpr;
  const grid = theme === 'dark' ? 0.16 : 0.34;
  ctx.strokeStyle = `rgba(140, 170, 200, ${grid})`;
  ctx.lineWidth = 1;
  [0.25, 0.5, 0.75].forEach((p) => {
    const y = base - p * (base - 8 * dpr);
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
  });
  if (!frame) return;
  const breath = 1 + 0.07 * Math.sin(frame.time * (0.55 + frame.speed * 0.35) * Math.PI * 2);
  for (let n = 0; n < nodeCount; n += 1) {
    const color = hueRgb(nodes[n].hue, theme);
    const selected = frame.clusters[n]?.selected ?? false;
    for (let b = 0; b < bands; b += 1) {
      const idx = n * bands + b;
      const level = frame.bins[idx] ?? 0;
      const peak = frame.peaks[idx] ?? 0;
      const gain = selected ? breath : 1;
      const bh = level * gain * (base - 10 * dpr);
      const x = gap + n * (groupW + gap) + b * barW;
      ctx.fillStyle = rgbCss(color, selected ? 0.95 : 0.72);
      ctx.fillRect(x + 1, base - bh, Math.max(1, barW - 2), bh);
      ctx.fillStyle = rgbCss(color, 0.95);
      const py = base - peak * gain * (base - 10 * dpr);
      ctx.fillRect(x + 1, py, Math.max(1, barW - 2), Math.max(1, dpr));
    }
    ctx.fillStyle = rgbCss(color, 0.9);
    ctx.font = `${9 * dpr}px Consolas, monospace`;
    ctx.fillText(nodes[n].id.slice(3), gap + n * (groupW + gap), h - 3 * dpr);
  }
  const caption = canvas.parentElement?.querySelector('[data-eq-caption]');
  if (caption) {
    caption.textContent = `${nodeCount} NODES · ${nodeCount * bands} BANDS · SEL ${frame.selectedCount}`;
  }
}
