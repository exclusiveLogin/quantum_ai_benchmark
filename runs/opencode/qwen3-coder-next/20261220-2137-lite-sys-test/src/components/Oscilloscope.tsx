import { useRef, useEffect } from 'react';
import { useScene } from '../state/SceneContext';
import { useCanvasBuffer } from '../hooks/useCanvasBuffer';
import { channels } from '../data/channels';

/** Darken a #rrggbb colour toward black (сочные тёмные чернила светлой темы). */
function shade(hex: string, factor: number): string {
  const h = hex.replace('#', '');
  const r = Math.round(parseInt(h.slice(0, 2), 16) * factor);
  const g = Math.round(parseInt(h.slice(2, 4), 16) * factor);
  const b = Math.round(parseInt(h.slice(4, 6), 16) * factor);
  return `rgb(${r}, ${g}, ${b})`;
}

function rgba(color: string, alpha: number): string {
  if (!color.startsWith('#')) {
    // Форма 'rgb(r, g, b)' (результат shade) — тоже принимаем.
    const nums = color.replace(/[^0-9,]/g, '').split(',').map((s) => parseInt(s, 10));
    return `rgba(${nums[0]}, ${nums[1]}, ${nums[2]}, ${alpha})`;
  }
  const h = color.replace('#', '');
  return `rgba(${parseInt(h.slice(0, 2), 16)}, ${parseInt(h.slice(2, 4), 16)}, ${parseInt(h.slice(4, 6), 16)}, ${alpha})`;
}

/**
 * ОСЦИЛЛОГРАФ (MATH §4): два канала со своим характером — «импульсы» (частые
 * пики, темп от ползунка частоты) и «энергия ядра» (медленная волна),
 * скользящее окно времени, горизонтальный градиентный шлейф затухания за лучом,
 * сетка. Цвета каналов свои (циан/розовый из данных), акцент их не подменяет.
 * Шлейф живёт в refs — смена темы перерисовывает прибор, но не стирает историю.
 * Подписи CH1/CH2 — легенда СВОИМ цветом ПОД панелью: на график не наезжают.
 */
export const Oscilloscope = () => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const animationRef = useRef<number>();
  const { pulseHz, theme } = useScene();
  useCanvasBuffer(canvasRef);

  // Read changing telemetry from refs so the rAF loop is not torn down every frame.
  const pulseRef = useRef(pulseHz);
  pulseRef.current = pulseHz;

  // Скользящее окно переживает перерисовки: буферы и курс луча — в refs.
  const hist1Ref = useRef<number[]>([]);
  const hist2Ref = useRef<number[]>([]);
  const headRef = useRef(0);
  const accRef = useRef(0);
  const tSecRef = useRef(0);
  const lastTsRef = useRef(performance.now());

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const isLight = theme === 'light';
    const ch1Hex = channels[0].color; // 'импульсы' — циан
    const ch2Hex = channels[1].color; // 'энергия ядра' — розовый
    const ch1 = isLight ? shade(ch1Hex, 0.42) : ch1Hex;
    const ch2 = isLight ? shade(ch2Hex, 0.42) : ch2Hex;
    const bg = isLight ? '#f7f9fc' : '#0a0e15';
    const gridAlpha = isLight ? 0.34 : 0.16; // сетка контрастнее в светлой теме

    const hist1 = hist1Ref.current;
    const hist2 = hist2Ref.current;

    const advance = (steps: number) => {
      const w = canvas.width;
      for (let i = 0; i < steps; i++) {
        tSecRef.current += 1 / 90;
        // CH1: частые пики, темп задаёт ползунок частоты импульсов.
        const spikeIdx = Math.floor(tSecRef.current * pulseRef.current);
        const since = (tSecRef.current * pulseRef.current - spikeIdx) / pulseRef.current;
        const sr = Math.sin(spikeIdx * 127.1) * 43758.5453;
        const amp = 0.62 + 0.38 * (sr - Math.floor(sr));
        const v1 = amp * Math.exp(-since / 0.08);
        // CH2: медленная волна энергии ядра (акцент её не подменяет).
        const v2 = 0.72 + 0.26 * Math.sin(tSecRef.current * 0.9) + 0.05 * Math.sin(tSecRef.current * 2.7);
        headRef.current = (headRef.current + 1) % w;
        hist1[headRef.current] = v1;
        hist2[headRef.current] = v2;
      }
    };

    const draw = () => {
      const now = performance.now();
      const dt = Math.min(0.1, Math.max(0.001, (now - lastTsRef.current) / 1000));
      lastTsRef.current = now;
      const w = canvas.width;
      const h = canvas.height;
      if (hist1.length !== w) {
        // Буфер пересоздан ResizeObserver'ом — переносим окно без сброса картинки.
        const old1 = hist1.slice(Math.max(0, hist1.length - w));
        const old2 = hist2.slice(Math.max(0, hist2.length - w));
        hist1.length = 0;
        hist2.length = 0;
        for (let i = 0; i < w; i++) {
          hist1[i] = old1[i - (w - old1.length)] ?? 0.5;
          hist2[i] = old2[i - (w - old2.length)] ?? 0.72;
        }
        headRef.current = w - 1;
      }

      // Скользящее окно времени: луч едет вправо, история уезжает влево.
      accRef.current += dt * (70 + pulseRef.current * 9);
      const steps = Math.floor(accRef.current);
      accRef.current -= steps;
      advance(Math.min(steps, 40));

      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, w, h);

      // Сетка.
      ctx.strokeStyle = isLight ? `rgba(60, 75, 95, ${gridAlpha})` : `rgba(140, 160, 190, ${gridAlpha})`;
      ctx.lineWidth = 0.5;
      ctx.beginPath();
      for (let x = 0; x <= w; x += 34) {
        ctx.moveTo(x, 0);
        ctx.lineTo(x, h);
      }
      for (let y = 0; y <= h; y += 22) {
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
      }
      ctx.stroke();

      // Трассы: шлейф затухания за лучом (возраст точки = расстояние за головой).
      const drawTrace = (hist: number[], color: string, gain: number) => {
        const chunk = 6;
        const tau = w * 0.42;
        for (let dist = 0; dist < w; dist += chunk) {
          const age = dist / tau;
          const a = 0.07 + 0.93 * Math.exp(-age);
          ctx.strokeStyle = rgba(color, a);
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          for (let j = 0; j <= chunk; j++) {
            const off = dist + j;
            // Кольцевой буфер индексируется пикселем: hist[px] — значение в точке px.
            const px = ((headRef.current - off) % w + w) % w;
            const y = h / 2 - (hist[px] ?? 0) * h * 0.4 * gain;
            if (j === 0) ctx.moveTo(px, y);
            else ctx.lineTo(px, y);
          }
          ctx.stroke();
        }
      };

      drawTrace(hist2, ch2, 0.85);
      drawTrace(hist1, ch1, 1);

      // Луч: яркая голова на текущей позиции.
      const hx = headRef.current;
      const y1 = h / 2 - (hist1[headRef.current] ?? 0) * h * 0.4;
      const y2 = h / 2 - (hist2[headRef.current] ?? 0) * h * 0.4 * 0.85;
      ctx.fillStyle = rgba(ch1, 1);
      ctx.beginPath();
      ctx.arc(hx, y1, 2, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = rgba(ch2, 0.9);
      ctx.beginPath();
      ctx.arc(hx, y2, 1.6, 0, Math.PI * 2);
      ctx.fill();

      animationRef.current = requestAnimationFrame(draw);
    };

    animationRef.current = requestAnimationFrame(draw);
    return () => {
      if (animationRef.current) cancelAnimationFrame(animationRef.current);
    };
  }, [theme]);

  // Легенда под панелью своим цветом — не поверх графика.
  const ch1Ink = theme === 'light' ? shade(channels[0].color, 0.42) : channels[0].color;
  const ch2Ink = theme === 'light' ? shade(channels[1].color, 0.42) : channels[1].color;

  return (
    <div className="scope-canvas-box">
      <canvas ref={canvasRef} className="widget-canvas" aria-label="Dual-channel oscilloscope" />
      <div className="scope-legend">
        <span style={{ color: ch1Ink }}>CH1 {channels[0].label}</span>
        <span style={{ color: ch2Ink }}>CH2 {channels[1].label}</span>
      </div>
    </div>
  );
};
