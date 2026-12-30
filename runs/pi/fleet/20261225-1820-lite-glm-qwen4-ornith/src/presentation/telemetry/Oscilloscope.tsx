/**
 * Oscilloscope.tsx (T5): осциллограф — CH1 «импульсы» (пульс сцены, 0…1) и
 * CH2 «энергия ядра» (суммарная энергия кластеров из domain/stats.ts). Шлейф
 * затухания, сетка. Один <canvas>, размер по devicePixelRatio + ResizeObserver,
 * без собственного rAF: кадр рисует Scene (один rAF на приложение) через
 * draw(), который Telemetry вызывает в своём frame-цикле.
 */

import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import type { AppData } from '../../types';
import type { SceneEngine } from '../../domain/engine';
import { CH1_RGB, CH2_RGB, Palette, Rgb, readPalette, rgba } from './palette';

export interface OscilloscopeProps {
  engine?: SceneEngine;
  data?: AppData;
}

/** Кривая: буфер отсчётов + автомасштаб с затуханием (для «живого» шлейфа). */
class Trace {
  samples: number[] = [];
  max = 1;
  constructor(private readonly cap: number) {}

  push(v: number): void {
    this.samples.push(Math.max(0, Math.min(1.15, v)));
    if (this.samples.length > this.cap) this.samples.shift();
    this.max = Math.max(this.max * 0.985, v);
    if (this.max < 0.0001) this.max = 0.0001;
  }

  /** Значение в пиксель: 0 снизу, 1 ≈ вверху. */
  toY(v: number, h: number): number {
    const t = this.max > 0 ? Math.max(0, Math.min(1, v / this.max)) : 0;
    return h - t * (h - 8) - 4;
  }
}

export interface OscilloscopeDrawHandle {
  draw: (engine: SceneEngine, data: AppData) => void;
}

function drawGrid(ctx: CanvasRenderingContext2D, w: number, h: number, palette: Palette): void {
  ctx.strokeStyle = palette.gridLine;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let i = 1; i < 4; i++) {
    const y = (h / 4) * i;
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
  }
  for (let i = 1; i < 8; i++) {
    const x = (w / 8) * i;
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
  }
  ctx.stroke();
}

function drawTrace(
  ctx: CanvasRenderingContext2D,
  trace: Trace,
  w: number,
  h: number,
  rgb: Rgb,
): void {
  const n = trace.samples.length;
  if (n < 2) return;
  const step = w / Math.max(1, n - 1);
  ctx.save();
  ctx.strokeStyle = rgba(rgb, 0.9);
  ctx.lineWidth = 1.6;
  ctx.shadowColor = rgba(rgb, 0.7);
  ctx.shadowBlur = 5;
  ctx.beginPath();
  for (let i = 0; i < n; i++) {
    const x = i * step;
    const y = trace.toY(trace.samples[i]!, h);
    i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
  }
  ctx.stroke();
  ctx.restore();
}

const OscilloscopeInner = forwardRef<OscilloscopeDrawHandle, OscilloscopeProps>(
  function OscilloscopeInner(props, ref): JSX.Element {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const ctxRef = useRef<CanvasRenderingContext2D | null>(null);
    const palRef = useRef<Palette | null>(null);
    const tracesRef = useRef<[Trace, Trace] | null>(null);
    const dataRef = useRef<AppData | null>(props.data ?? null);
    const engineRef = useRef<SceneEngine | null>(props.engine ?? null);

    useEffect(() => {
      dataRef.current = props.data ?? null;
      engineRef.current = props.engine ?? null;
    }, [props.data, props.engine]);

    // resize: devicePixelRatio, без пересоздания
    useEffect(() => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctxRef.current = ctx;

      const resize = (): void => {
        const rect = canvas.getBoundingClientRect();
        const dpr = window.devicePixelRatio || 1;
        const w = Math.max(1, Math.round(rect.width));
        const h = Math.max(1, Math.round(rect.height));
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        if (tracesRef.current === null) {
          // ёмкость буфера — ~1 отсчёт на пиксель, но не меньше 120 и не больше 400
          const cap = Math.max(120, Math.min(400, Math.ceil(w)));
          tracesRef.current = [new Trace(cap), new Trace(cap)];
        }
        if (palRef.current) {
          palRef.current.canvasW = w;
          palRef.current.canvasH = h;
        }
      };
      resize();
      const observer = new ResizeObserver(resize);
      observer.observe(canvas);
      return () => observer.disconnect();
    }, []);

    useImperativeHandle(
      ref,
      () => ({
        draw: (engine: SceneEngine, data: AppData): void => {
          const canvas = canvasRef.current;
          const ctx = ctxRef.current ?? canvas?.getContext('2d') ?? null;
          if (!ctx || !canvas) return;
          const w = Math.round(canvas.getBoundingClientRect().width);
          const h = Math.round(canvas.getBoundingClientRect().height);
          const palette: Palette = data
            ? (readPalette(data, w, h))
            : (palRef.current ?? { accentRgb: [0, 240, 255] as const, canvasBg: '#05070c', gridLine: 'rgba(151,175,205,0.16)', light: false, nodeColors: [], canvasW: w, canvasH: h });
          if (data) {
            palRef.current = palette;
            palRef.current.canvasW = w;
            palRef.current.canvasH = h;
          }
          const traces = tracesRef.current ?? [new Trace(200), new Trace(200)];
          tracesRef.current = traces;
          const engineToDraw = engine ?? engineRef.current!;
          const dataToDraw = data ?? dataRef.current!;

          ctx.clearRect(0, 0, w, h);
          ctx.fillStyle = palette.canvasBg;
          ctx.fillRect(0, 0, w, h);
          drawGrid(ctx, w, h, palette);

          // CH2 — суммарная энергия кластеров (energy = load × voltage × √размер кластера).
          const energy = engineToDraw.clusterStats().reduce((acc, s) => acc + s.energy, 0);
          const [ch1, ch2] = traces;
          ch1.push(engineToDraw.pulse()); // CH1 «импульсы» — пульс сцены 0…1
          ch2.push(Math.min(1, energy / (dataToDraw.nodes.length * 4)));

          drawTrace(ctx, ch1, w, h, CH1_RGB);
          drawTrace(ctx, ch2, w, h, CH2_RGB);
        },
      }),
      [],
    );

    return (
      <section className="panel panel--oscilloscope" data-testid="oscilloscope-panel">
        <canvas ref={canvasRef} className="scope-canvas" data-testid="scope-canvas" />
        <div className="scope-legend" aria-hidden>
          <span className="scope-ch scope-ch--1">CH1 импульсы</span>
          <span className="scope-ch scope-ch--2">CH2 энергия ядра</span>
        </div>
      </section>
    );
  },
);

export default OscilloscopeInner;
