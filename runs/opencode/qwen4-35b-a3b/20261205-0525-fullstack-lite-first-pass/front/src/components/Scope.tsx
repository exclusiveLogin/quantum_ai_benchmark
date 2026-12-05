import { useEffect, useRef } from 'react';
import type { SceneData } from '../types';
import type { SceneEngine } from '../scene/engine';

interface Props {
  data: SceneData;
  pulseHz: number;
  speed: number;
  engineRef: React.MutableRefObject<SceneEngine | null>;
}

/**
 * Осциллограф: второй canvas, два канала (CH1 импульсы — частые пики,
 * CH2 энергия ядра — медленная волна), скользящее окно времени и шлейф
 * затухания («ЭПТ-луч»). Рисуется в своём rAF, данные — из фазы движка.
 */
export function Scope({ data, pulseHz, speed, engineRef }: Props): JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const phaseRef = useRef(0);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    let raf = 0;
    let last = performance.now();

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      canvas.width = Math.max(1, Math.round(rect.width * dpr));
      canvas.height = Math.max(1, Math.round(rect.height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);

    const loop = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      phaseRef.current += dt * pulseHz;
      const phase = phaseRef.current;
      const rect = canvas.getBoundingClientRect();
      const w = rect.width;
      const h = rect.height;
      ctx.clearRect(0, 0, w, h);

      // Сетка.
      ctx.strokeStyle = 'rgba(128,160,190,0.12)';
      ctx.lineWidth = 1;
      for (let gx = 0; gx <= 8; gx++) {
        const x = (w / 8) * gx;
        ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
      }
      for (let gy = 0; gy <= 4; gy++) {
        const y = (h / 4) * gy;
        ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
      }

      // Шлейф: три прохода со скользящим окном и затухающей альфой.
      const channels = data.channels;
      for (let pass = 0; pass < 3; pass++) {
        const alpha = pass === 0 ? 0.9 : pass === 1 ? 0.3 : 0.12;
        const lag = pass * 0.06;
        for (const ch of channels) {
          ctx.strokeStyle = ch.color;
          ctx.globalAlpha = alpha;
          ctx.lineWidth = pass === 0 ? 1.4 : 1;
          ctx.beginPath();
          const steps = Math.max(60, Math.floor(w / 3));
          for (let i = 0; i <= steps; i++) {
            const t = i / steps;
            const x = t * w;
            const ph = (phase - lag) * Math.PI * 2 + t * 14;
            let y: number;
            if (ch.kind === 'impulse') {
              // Частые пики: гребёнка с экспоненциальным спадом.
              const spike = Math.exp(-(((ph % (Math.PI * 2)) / 0.5) % (Math.PI * 2)) * 1.4);
              y = h * 0.62 - spike * h * 0.42;
            } else {
              // Медленная волна энергии ядра + дрожание от скорости вращения.
              y = h * 0.55 - Math.sin(ph * 0.22) * h * 0.22 - Math.sin(ph * 0.9 + speed) * h * 0.05;
            }
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.stroke();
        }
      }
      ctx.globalAlpha = 1;

      // Легенда цветом канала.
      ctx.font = '10px monospace';
      let lx = 8;
      for (const ch of channels) {
        ctx.fillStyle = ch.color;
        ctx.fillRect(lx, 6, 8, 8);
        ctx.fillText(ch.label, lx + 12, 14);
        lx += ctx.measureText(ch.label).width + 30;
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [data, pulseHz, speed, engineRef]);

  return (
    <div className="panel panel-scope" style={{ '--accent': 'var(--accent)' } as React.CSSProperties}>
      <div className="panel-title">ОСЦИЛЛОГРАФ</div>
      <canvas ref={canvasRef} data-testid="scope-canvas" />
    </div>
  );
}