/**
 * Осциллограф: второй canvas с двумя каналами, скользящим окном и градиентным шлейфом.
 *
 * Почему волны считаются аналитически, а не из буфера: окно времени маленькое (≈1.6 с), и
 * функция от времени даёт ту же картину без состояния — при смене частоты импульсов картинка
 * перестраивается сразу, без «дотягивания» буфера.
 */

import type { ChannelDatum, Theme } from '../types';
import { useCanvas } from './useCanvas';
import { chrome } from './paint';

interface OscilloscopeProps {
  channels: ChannelDatum[];
  pulseHz: number;
  theme: Theme;
}

const WINDOW_SECONDS = 1.6;

/** Значение канала в момент времени: импульсы — затухающие пики, энергия — медленная волна. */
function sample(channel: ChannelDatum, time: number, pulseHz: number): number {
  const rate = pulseHz * channel.rateScale;
  if (channel.kind === 'impulse') {
    const phase = (time * rate) % 1;
    const spike = Math.exp(-phase * 8) * 0.92;
    return spike + 0.03 * Math.sin(time * 21) + 0.02;
  }
  return 0.5 + 0.33 * Math.sin(time * 0.9) + 0.12 * Math.sin(time * 2.3 + 1.1);
}

/**
 * Панель осциллографа.
 */
export function Oscilloscope({ channels, pulseHz, theme }: OscilloscopeProps): JSX.Element {
  const canvasRef = useCanvas((ctx, width, height) => {
    const paint = chrome(theme);
    const time = performance.now() / 1000;
    ctx.clearRect(0, 0, width, height);

    ctx.strokeStyle = paint.grid;
    ctx.lineWidth = 1;
    for (let x = 0; x <= width; x += 24) {
      ctx.beginPath();
      ctx.moveTo(x + 0.5, 0);
      ctx.lineTo(x + 0.5, height);
      ctx.stroke();
    }
    for (let y = 0; y <= height; y += Math.max(12, height / 5)) {
      ctx.beginPath();
      ctx.moveTo(0, y + 0.5);
      ctx.lineTo(width, y + 0.5);
      ctx.stroke();
    }

    for (const channel of channels) {
      const trace = (offsetX: number, alpha: number, lineWidth: number): void => {
        const gradient = ctx.createLinearGradient(0, 0, width, 0);
        gradient.addColorStop(0, 'rgba(0,0,0,0)');
        gradient.addColorStop(0.55, `${channel.color}${Math.round(alpha * 55).toString(16).padStart(2, '0')}`);
        gradient.addColorStop(1, `${channel.color}${Math.round(alpha * 255).toString(16).padStart(2, '0')}`);
        ctx.strokeStyle = gradient;
        ctx.lineWidth = lineWidth;
        ctx.beginPath();
        for (let x = 0; x <= width; x += 2) {
          const t = time - WINDOW_SECONDS + (x / width) * WINDOW_SECONDS;
          const value = sample(channel, t, pulseHz);
          const y = height - 8 - value * (height - 18);
          if (x === 0) ctx.moveTo(x + offsetX, y);
          else ctx.lineTo(x + offsetX, y);
        }
        ctx.stroke();
      };
      // Шлейф: два «призрачных» прохода позади луча, основной — поверх.
      trace(-6, 0.25, 1);
      trace(-3, 0.45, 1.2);
      trace(0, 1, 1.6);
    }

    ctx.font = '10px ui-monospace, monospace';
    channels.forEach((channel, index) => {
      const x = 8 + index * 118;
      ctx.fillStyle = channel.color;
      ctx.fillRect(x, height - 12, 6, 2);
      ctx.fillStyle = paint.label;
      ctx.fillText(channel.label, x + 11, height - 8);
    });
  });

  return (
    <div className="widget widget--scope">
      <div className="zone__title zone__title--sub">
        <span>ОСЦИЛЛОГРАФ</span>
        <span className="zone__divider">•</span>
        <span className="zone__term">SCOPE</span>
      </div>
      <canvas ref={canvasRef} className="widget__canvas widget__canvas--scope" data-testid="scope" />
    </div>
  );
}
