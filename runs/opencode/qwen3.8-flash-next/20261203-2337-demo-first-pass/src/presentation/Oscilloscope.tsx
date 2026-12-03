// Осциллограф: второй canvas, сетка, два канала с подписями цвета канала,
// скользящее окно времени и горизонтальный градиентный шлейф затухания («ЭПТ-луч»).

import { useRef } from 'react';
import type { ChannelDatum, ThemeName } from '../domain/types';
import { useCanvasLoop } from './canvasUtil';
import { hexToRgb, rgba } from '../domain/math3d';

interface Props {
  channels: ChannelDatum[];
  windowMs: number;
  theme: ThemeName;
  gridAlpha: number;
  sample: (tSec: number) => [number, number];
}

const SAMPLE_HZ = 60;

export function Oscilloscope(props: Props): JSX.Element {
  // кольцевые буферы истории по каждому каналу — окно скользит, старые точки шлейфуются
  const history = useRef<Array<Float32Array>>([new Float32Array(1024), new Float32Array(1024)]);
  const head = useRef(0);
  const filled = useRef(0);

  const canvasRef = useCanvasLoop((ctx, w, h, ts) => {
    // один шаг истории на кадр (~60 Гц): пишем свежую выборку
    const cap = history.current[0].length;
    if (filled.current < cap) filled.current += 1;
    head.current = (head.current + 1) % cap;

    const tSec = ts / 1000;
    const [v1, v2] = props.sample(tSec);
    history.current[0][head.current] = v1;
    history.current[1][head.current] = v2;

    const bg = props.theme === 'dark' ? '#07090e' : '#f3f6fa';
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // сетка
    const gridColor = props.theme === 'dark' ? 'rgba(142,163,184,' : 'rgba(40,54,72,';
    ctx.strokeStyle = `${gridColor}${props.gridAlpha})`;
    ctx.lineWidth = 1;
    for (let gx = 0; gx <= 8; gx += 1) {
      const x = (w / 8) * gx;
      ctx.beginPath(); ctx.moveTo(x + 0.5, 0); ctx.lineTo(x + 0.5, h); ctx.stroke();
    }
    for (let gy = 0; gy <= 4; gy += 1) {
      const y = (h / 4) * gy;
      ctx.beginPath(); ctx.moveTo(0, y + 0.5); ctx.lineTo(w, y + 0.5); ctx.stroke();
    }

    // каналы: окно времени скользит вправо; шлейф — градиент прозрачности по возрасту
    const n = Math.min(filled.current, Math.floor(props.windowMs / (1000 / SAMPLE_HZ)));
    const midY = h / 2;
    const amp = h * 0.42;

    for (let ch = 0; ch < 2; ch += 1) {
      const data = history.current[ch];
      const rgb = hexToRgb(props.channels[ch].color);

      // сегментами: чем старше точка, тем прозрачнее — «ЭПТ-луч» гаснет влево
      for (let i = 0; i < n - 1; i += 1) {
        const idxOld = (head.current - i + data.length * 2) % data.length; // от новых к старым
        const idxNewer = (idxOld + 1) % data.length;
        const xNow = w - (i / n) * w;
        const xPrev = w - ((i + 1) / n) * w;
        const age = i / n; // 0 — свежая точка справа, 1 — край шлейфа
        const alpha = Math.pow(1 - age, 2.2) * (props.theme === 'dark' ? 0.95 : 0.8);

        ctx.strokeStyle = rgba(rgb, alpha);
        ctx.lineWidth = ch === 0 ? 1.4 : 1.2;
        ctx.beginPath();
        ctx.moveTo(xPrev, midY - data[idxNewer] * amp);
        ctx.lineTo(xNow, midY - data[idxOld] * amp);
        ctx.stroke();
      }

      // подпись-легенда цвета канала
      ctx.fillStyle = rgba(rgb, props.theme === 'dark' ? 0.95 : 0.85);
      ctx.font = `${Math.round(h * 0.14)}px "JetBrains Mono", Consolas, monospace`;
      ctx.textBaseline = 'top';
      ctx.fillText(props.channels[ch].label, 6, ch === 0 ? 4 : h * 0.2);
    }

    // отметка окна времени
    ctx.fillStyle = props.theme === 'dark' ? 'rgba(142,163,184,.7)' : 'rgba(40,54,72,.7)';
    ctx.textAlign = 'right';
    ctx.fillText(`${(props.windowMs / 1000).toFixed(1)} s`, w - 6, h * 0.78);
    ctx.textAlign = 'left';
  });

  return (
    <section className="panel scope" data-zone="scope">
      <h2 className="panel__title">ОСЦИЛЛОГРАФ</h2>
      <canvas ref={canvasRef} className="scope__canvas" data-scope="true" />
    </section>
  );
}
