import { useEffect, useRef } from 'react';
import type { ChannelDatum } from '../domain/types';

export interface ScopeCanvasProps {
  channels: ChannelDatum[];
  pulseHz: number;
  theme: 'dark' | 'light';
}

interface Sample { ch1: number; ch2: number }

/** Двухканальный осциллограф: скользящее окно, затухающий шлейф и независимый характер каналов. */
export function ScopeCanvas({ channels, pulseHz, theme }: ScopeCanvasProps): JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const pulseRef = useRef(pulseHz);
  const themeRef = useRef(theme);
  const samplesRef = useRef<Sample[]>([]);
  useEffect(() => { pulseRef.current = pulseHz; }, [pulseHz]);
  useEffect(() => { themeRef.current = theme; }, [theme]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Canvas 2D недоступен браузеру');
    let frame = 0;
    let last = performance.now();
    let time = 0;
    const draw = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      time += dt;
      const width = canvas.clientWidth, height = canvas.clientHeight;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
        canvas.width = Math.round(width * dpr); canvas.height = Math.round(height * dpr);
      }
      context.setTransform(dpr, 0, 0, dpr, 0, 0);
      context.fillStyle = getComputedStyle(canvas).backgroundColor;
      context.fillRect(0, 0, width, height);
      const light = themeRef.current === 'light';
      context.strokeStyle = light ? 'rgba(35, 65, 88, 0.34)' : 'rgba(150, 183, 207, 0.16)';
      context.lineWidth = 0.5;
      for (let x = 0; x <= width; x += Math.max(24, width / 8)) { context.beginPath(); context.moveTo(x, 0); context.lineTo(x, height); context.stroke(); }
      for (let y = 0; y <= height; y += Math.max(20, height / 4)) { context.beginPath(); context.moveTo(0, y); context.lineTo(width, y); context.stroke(); }
      const sampleMs = channels[0]?.sampleMs ?? 40;
      const samples = samplesRef.current;
      const next: Sample = {
        ch1: Math.tanh(Math.sin(time * pulseRef.current * Math.PI * 2) * 2.4) * 0.62 + Math.sin(time * pulseRef.current * 11.3) * 0.16,
        ch2: Math.sin(time * 0.72) * 0.36 + Math.sin(time * 1.31 + 0.4) * 0.2,
      };
      samples.push(next);
      const windowSamples = Math.ceil((channels[0]?.windowMs ?? 6000) / sampleMs);
      if (samples.length > windowSamples) samples.splice(0, samples.length - windowSamples);
      channels.forEach((channel, channelIndex) => {
        context.beginPath();
        for (let i = 0; i < samples.length; i++) {
          const x = (i / Math.max(1, windowSamples - 1)) * width;
          const value = channelIndex === 0 ? samples[i].ch1 : samples[i].ch2;
          const y = height * (0.5 + value * (channelIndex === 0 ? -0.32 : -0.18));
          if (i === 0) context.moveTo(x, y); else context.lineTo(x, y);
        }
        const color = light ? channel.colorLight : channel.colorDark;
        const gradient = context.createLinearGradient(0, 0, width, 0);
        const rgb = color.replace('#', '');
        const rgba = (a: number) => `rgba(${parseInt(rgb.slice(0, 2), 16)},${parseInt(rgb.slice(2, 4), 16)},${parseInt(rgb.slice(4, 6), 16)},${a})`;
        gradient.addColorStop(0, rgba(0)); gradient.addColorStop(0.65, rgba(0.28)); gradient.addColorStop(1, rgba(0.9));
        context.strokeStyle = gradient; context.lineWidth = 1.15; context.stroke();
      });
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [channels, pulseHz]);

  return <canvas ref={canvasRef} className="scope-canvas" data-testid="scope-canvas" data-pulse-hz={pulseHz} aria-label="Двухканальный осциллограф" />;
}
