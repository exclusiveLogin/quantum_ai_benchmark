import { useEffect, useRef } from 'react';
import { hexToRgb, rgbCss, themeInk } from '../domain/color';
import type { ChannelRec } from '../domain/types';

interface Props {
  pulseRef: { current: number };
  energy: number;
  channels: ChannelRec[];
  theme: 'dark' | 'light';
  caption: string;
}

const LENGTH = 280;

/**
 * Осциллограф: CH1 — частые пики частоты импульсов, CH2 — медленная энергия ядра.
 * Шлейф — горизонтальное затухание, не приборы справа.
 */
export function Scope({ pulseRef, energy, channels, theme, caption }: Props) {
  const ref = useRef<HTMLCanvasElement>(null);
  const ch1 = useRef(new Float32Array(LENGTH));
  const ch2 = useRef(new Float32Array(LENGTH));

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return undefined;
    let raf = 0;
    let last = performance.now();
    let time = 0;
    const loop = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      time += dt;
      const hz = Math.max(0.2, pulseRef.current);
      const phase = (time * hz) % 1;
      const spike = Math.exp(-((phase - 0.12) ** 2) * 380) + 0.45 * Math.exp(-(((phase + 0.5) % 1 - 0.12) ** 2) * 380);
      const slow = Math.sin(time * 0.65) * 0.55 + Math.sin(time * 0.17 + energy) * 0.3;
      push(ch1.current, spike * 0.92);
      push(ch2.current, slow * (0.45 + energy * 0.35));
      draw(canvas, ch1.current, ch2.current, channels, theme);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [channels, energy, pulseRef, theme]);

  const c1 = channels[0];
  const c2 = channels[1];
  return (
    <section className="scope" data-instrument="scope">
      <header className="zone-title">
        <span>ОСЦИЛЛОГРАФ</span>
        <span className="zone-en">{caption}</span>
      </header>
      <canvas ref={ref} className="scope-canvas" data-scope="dual" />
      <p className="legend">
        <i style={{ background: c1?.hex ?? '#00e5ff' }} />
        <span style={{ color: c1?.hex }}>{c1?.label}</span>
        <i style={{ background: c2?.hex ?? '#ff4d8d' }} />
        <span style={{ color: c2?.hex }}>{c2?.label}</span>
      </p>
    </section>
  );
}

function push(buf: Float32Array, value: number): void {
  buf.copyWithin(0, 1);
  buf[buf.length - 1] = value;
}

function draw(
  canvas: HTMLCanvasElement,
  a: Float32Array,
  b: Float32Array,
  channels: ChannelRec[],
  theme: 'dark' | 'light',
): void {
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
  const grid = theme === 'dark' ? 0.16 : 0.34;
  ctx.strokeStyle = `rgba(120, 160, 190, ${grid})`;
  ctx.lineWidth = 1;
  for (let i = 1; i < 4; i += 1) {
    const y = (h * i) / 4;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
  }
  for (let i = 1; i < 8; i += 1) {
    const x = (w * i) / 8;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
    ctx.stroke();
  }
  const c1 = themeInk(hexToRgb(channels[0]?.hex ?? '#00e5ff'), theme);
  const c2 = themeInk(hexToRgb(channels[1]?.hex ?? '#ff4d8d'), theme);
  strokeTrail(ctx, a, w, h, c1);
  strokeTrail(ctx, b, w, h, c2);
}

function strokeTrail(
  ctx: CanvasRenderingContext2D,
  buf: Float32Array,
  w: number,
  h: number,
  color: [number, number, number],
): void {
  const mid = h * 0.5;
  const amp = h * 0.38;
  for (let i = 1; i < buf.length; i += 1) {
    const fade = i / (buf.length - 1);
    ctx.strokeStyle = rgbCss(color, 0.08 + fade * 0.92);
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.moveTo(((i - 1) / (buf.length - 1)) * w, mid - buf[i - 1] * amp);
    ctx.lineTo((i / (buf.length - 1)) * w, mid - buf[i] * amp);
    ctx.stroke();
  }
}
