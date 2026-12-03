import { useEffect, useRef } from 'react';
import { hueRgb, rgbCss } from '../domain/color';
import { live } from '../domain/live';
import type { NodeRec } from '../domain/types';

interface Props {
  nodes: NodeRec[];
  theme: 'dark' | 'light';
}

/**
 * Локус: центроид, σ и эллипс 1σ по облаку узла.
 * Масштаб осей общий, энергия = нагрузка × напряжение × число частиц.
 */
export function Locus({ nodes, theme }: Props) {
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
    <section className="sensor" data-instrument="locus">
      <header className="zone-title">
        <span>ЛОКУС РАСПРЕДЕЛЕНИЯ ЭНЕРГИИ</span>
        <span className="zone-en">1σ</span>
      </header>
      <canvas ref={ref} className="sensor-canvas" data-locus="energy" />
      <p className="sensor-caption" data-locus-caption="1">LOCUS</p>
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
  if (!ctx || !frame || frame.clusters.length === 0) return;
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = theme === 'dark' ? '#080c12' : '#f7fbff';
  ctx.fillRect(0, 0, w, h);
  let maxE = 0.0001;
  let extent = 0.2;
  frame.clusters.forEach((c) => {
    maxE = Math.max(maxE, c.energy);
    extent = Math.max(extent, Math.abs(c.cx) + c.major, Math.abs(c.cy) + c.major);
  });
  const pad = 14 * dpr;
  const scale = (Math.min(w, h) - pad * 2) / (extent * 2);
  const ox = w / 2;
  const oy = h / 2;
  const toX = (x: number) => ox + x * scale;
  const toY = (y: number) => oy - y * scale;
  ctx.strokeStyle = theme === 'dark' ? 'rgba(160,190,220,0.16)' : 'rgba(40,70,100,0.28)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(pad, oy);
  ctx.lineTo(w - pad, oy);
  ctx.moveTo(ox, pad);
  ctx.lineTo(ox, h - pad);
  ctx.stroke();
  ctx.beginPath();
  frame.clusters.forEach((c, i) => {
    const x = toX(c.cx);
    const y = toY(c.cy);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.strokeStyle = theme === 'dark' ? 'rgba(210,230,245,0.35)' : 'rgba(30,50,70,0.45)';
  ctx.stroke();
  frame.clusters.forEach((c, i) => {
    const color = hueRgb(nodes[i]?.hue ?? c.hue, theme);
    const x = toX(c.cx);
    const y = toY(c.cy);
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(-c.angle);
    ctx.beginPath();
    ctx.ellipse(0, 0, Math.max(2, c.major * scale), Math.max(2, c.minor * scale), 0, 0, Math.PI * 2);
    ctx.strokeStyle = rgbCss(color, c.selected ? 0.95 : 0.55);
    ctx.lineWidth = c.selected ? 1.6 : 1;
    ctx.stroke();
    ctx.restore();
    const rad = 3 * dpr + Math.sqrt(c.energy / maxE) * 10 * dpr;
    if (c.selected) {
      const g = ctx.createRadialGradient(x, y, 0, x, y, rad * 2.2);
      g.addColorStop(0, rgbCss(color, theme === 'dark' ? 0.45 : 0.3));
      g.addColorStop(1, rgbCss(color, 0));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, y, rad * 2.2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = rgbCss(color, 0.95);
    ctx.beginPath();
    ctx.arc(x, y, rad, 0, Math.PI * 2);
    ctx.fill();
  });
  const caption = canvas.parentElement?.querySelector('[data-locus-caption]');
  if (caption) {
    caption.textContent = `${frame.nodeCount} NODES · LOCUS · ΣE ${frame.energySum.toFixed(1)}`;
  }
}
