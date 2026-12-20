/**
 * Осциллограф: сетка, CH1 «импульсы» (острые всплески от пульсов движка) и
 * CH2 «энергия ядра» (медленная волна), легенда цветом канала из данных,
 * скользящее окно и горизонтальный градиентный шлейф ЭПТ — свежие отсчёты
 * ярче у правого края, история тает влево.
 */

import { useEffect, useRef } from 'react';
import { getSceneData } from '../data/sceneData';
import { sceneBridge } from '../state/sceneBridge';
import { cssVar } from '../lib/ink';

const STEP_PX = 2; // плотность отсчётов окна
const GRID_PX = 48; // шаг вертикальной сетки

export function Oscilloscope() {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const data = getSceneData();
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    if (!data || !wrap || !canvas) return;
    const ctx = canvas.getContext('2d')!;
    const channels = data.channels.items;
    const scopeHeight = data.core.layout.scopeHeightPx;

    // Окно отсчётов: кольцевые массивы на максимум ширины, длина по ширине.
    let capacity = 64;
    let ch1 = new Float32Array(capacity);
    let ch2 = new Float32Array(capacity);
    let head = 0;
    let filled = 0;

    // CH1: всплеск от пульса движка с быстрым спадом; CH2: медленная волна.
    let spike = 0;
    let pulseIndex = -1;
    const unsubscribe = sceneBridge.onPulse((index) => {
      if (index !== pulseIndex) {
        pulseIndex = index;
        spike = 1;
      }
    });

    let cssW = 1;
    let cssH = scopeHeight;
    const resize = () => {
      const rect = wrap.getBoundingClientRect();
      cssW = Math.max(1, rect.width);
      cssH = scopeHeight;
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.round(cssW * dpr);
      canvas.height = Math.round(cssH * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const needed = Math.ceil(cssW / STEP_PX) + 2;
      if (needed > capacity) {
        capacity = needed;
        ch1 = new Float32Array(capacity);
        ch2 = new Float32Array(capacity);
        head = 0;
        filled = 0;
      }
    };
    const ro = new ResizeObserver(resize);
    ro.observe(wrap);
    resize();

    let raf = 0;
    let last = performance.now();
    let tSec = 0;

    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      tSec += dt;

      // Отсчёт кадра: CH1 — импульсный всплеск + шум пола; CH2 — медленная волна.
      spike *= Math.exp(-dt * 6.5);
      const v1 =
        spike * (0.72 + 0.28 * Math.sin(pulseIndex * 2.7)) +
        (Math.random() - 0.5) * 0.07;
      const v2 = 0.5 + 0.3 * Math.sin(tSec * 0.9) + 0.06 * Math.sin(tSec * 3.1);
      ch1[head] = Math.max(0, Math.min(1, v1));
      ch2[head] = Math.max(0, Math.min(1, v2));
      head = (head + 1) % capacity;
      filled = Math.min(filled + 1, capacity);

      ctx.clearRect(0, 0, cssW, cssH);

      // Сетка: вертикали по времени, горизонтали по четвертям; цвет —
      // из темы (T9): в светлой контрастнее, чем в тёмной.
      ctx.strokeStyle = cssVar('--scope-grid') || 'rgba(255,255,255,0.05)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let x = GRID_PX; x < cssW; x += GRID_PX) {
        ctx.moveTo(x + 0.5, 0);
        ctx.lineTo(x + 0.5, cssH);
      }
      for (let q = 1; q < 4; q++) {
        const y = Math.round((cssH * q) / 4) + 0.5;
        ctx.moveTo(0, y);
        ctx.lineTo(cssW, y);
      }
      ctx.stroke();

      // Каналы: линия по окну отсчётов, градиент слева (старое, тускло)
      // направо (свежее, ярко) — шлейф ЭПТ.
      const n = filled;
      for (let c = 0; c < channels.length; c++) {
        const values = c === 0 ? ch1 : ch2;
        const color = channels[c].color;
        const grad = ctx.createLinearGradient(0, 0, cssW, 0);
        grad.addColorStop(0, hexAlpha(color, 0.12));
        grad.addColorStop(0.75, hexAlpha(color, 0.55));
        grad.addColorStop(1, hexAlpha(color, 1));
        ctx.strokeStyle = grad;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        for (let i = 0; i < n; i++) {
          // От старого к новому: голова кольца — самый свежий отсчёт.
          const idx = (head - n + i + capacity * 2) % capacity;
          const x = cssW - (n - 1 - i) * STEP_PX;
          const y = cssH - 6 - values[idx] * (cssH - 12);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
    };
    raf = requestAnimationFrame(frame);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      unsubscribe();
    };
  }, []);

  const data = getSceneData();

  return (
    <div className="scope-wrap" ref={wrapRef}>
      <canvas className="scope-canvas" ref={canvasRef} />
      {data && (
        <div className="scope-legend">
          {data.channels.items.map((ch) => (
            <span key={ch.id} className="scope-ch" style={{ color: ch.color }}>
              {ch.label}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

/** hex → rgba со заданной прозрачностью. */
function hexAlpha(hex: string, alpha: number): string {
  const v = hex.replace('#', '');
  const r = parseInt(v.slice(0, 2), 16);
  const g = parseInt(v.slice(2, 4), 16);
  const b = parseInt(v.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${alpha})`;
}
