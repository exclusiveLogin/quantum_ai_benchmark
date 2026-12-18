import { useRef } from 'react';
import { useSyncExternalStore } from 'react';
import type { SceneData } from '../types';
import { ink } from '../scene/engine';
import type { UiStore } from '../state';
import { useCanvasLoop } from './useCanvasLoop';

interface Sample {
  c1: number;
  c2: number;
}

/**
 * Осциллограф: второй canvas, сетка, два канала (CH1 импульсы — частые пики,
 * CH2 энергия ядра — медленная волна), скользящее окно и градиентный шлейф за лучом.
 */
export function Oscilloscope({ data, store }: { data: SceneData; store: UiStore }): React.JSX.Element {
  const bufRef = useRef<Sample[]>([]);
  const spikesRef = useRef<{ t0: number; a: number }[]>([]);
  const nextSpikeRef = useRef(0.8);

  const [canvasRef] = useCanvasLoop((ctx, w, h, t) => {
    const st = store.get();
    const light = st.theme === 'light';
    const bg = light ? '#f1f5fa' : '#05070c';

    // --- сигнал ---
    if (t >= nextSpikeRef.current) {
      spikesRef.current.push({ t0: t, a: 0.75 + Math.random() * 0.45 });
      const hz = Math.max(0.2, st.pulseHz);
      nextSpikeRef.current = t + (1 / hz) * (0.55 + Math.random() * 0.9);
    }
    spikesRef.current = spikesRef.current.filter((s) => t - s.t0 < 0.45);
    let c1 = 0.035 * Math.random();
    for (const s of spikesRef.current) c1 += s.a * Math.exp(-(t - s.t0) / 0.055);
    c1 = Math.min(1, c1);
    const c2 = Math.min(
      1,
      Math.max(
        0,
        0.52 +
          0.24 * Math.sin(t * 0.62) +
          0.11 * Math.sin(t * 1.47 + 1.2) +
          0.04 * Math.random(),
      ),
    );
    bufRef.current.push({ c1, c2 });
    if (bufRef.current.length > 240) bufRef.current.shift();

    // --- фон и сетка ---
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = light ? 'rgba(28,38,52,0.34)' : 'rgba(125,145,175,0.16)';
    ctx.lineWidth = 1;
    for (let i = 1; i < 8; i++) {
      const x = Math.round((w / 8) * i) + 0.5;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }
    for (let i = 1; i < 4; i++) {
      const y = Math.round((h / 4) * i) + 0.5;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }

    // --- каналы: правый край — «луч», слева — история ---
    const n = bufRef.current.length;
    const px = w / 240;
    const drawCh = (get: (s: Sample) => number, color: string): void => {
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      for (let i = 0; i < n; i++) {
        const x = w - (n - 1 - i) * px;
        const y = h - 5 - get(bufRef.current[i]) * (h - 10);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    };
    const ch2c = light ? ink(data.channels[1].color, 0.5) : data.channels[1].color;
    const ch1c = light ? ink(data.channels[0].color, 0.5) : data.channels[0].color;
    drawCh((s) => s.c2, ch2c);
    drawCh((s) => s.c1, ch1c);

    // шлейф затухания: горизонтальный градиент фона за лучом
    const grad = ctx.createLinearGradient(0, 0, w, 0);
    grad.addColorStop(0, bg);
    grad.addColorStop(0.72, light ? 'rgba(241,245,250,0.5)' : 'rgba(5,7,12,0.5)');
    grad.addColorStop(1, light ? 'rgba(241,245,250,0)' : 'rgba(5,7,12,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
  });

  const st = useSyncExternalStore(store.subscribe, store.get);
  const ch1c = st.theme === 'light' ? ink(data.channels[0].color, 0.5) : data.channels[0].color;
  const ch2c = st.theme === 'light' ? ink(data.channels[1].color, 0.5) : data.channels[1].color;

  return (
    <div className="panel scope-panel">
      <div className="zone-title">ОСЦИЛЛОГРАФ</div>
      <canvas ref={canvasRef} className="scope-canvas" />
      <div className="scope-legend">
        <span className="lg">
          <span className="sw" style={{ background: ch1c }} />
          {data.channels[0].id} {data.channels[0].label}
        </span>
        <span className="lg">
          <span className="sw" style={{ background: ch2c }} />
          {data.channels[1].id} {data.channels[1].label}
        </span>
      </div>
    </div>
  );
}
