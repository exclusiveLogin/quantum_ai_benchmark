/**
 * Equalizer.tsx (T5): эквалайзер-спектрограф — полосы группами по узлам, 6 полос
 * на узел (48 при 8 узлах), цвет группы — акцент, бин 0 — ближайшие к камере.
 * Данные — domain/stats.ts (clusterDepthHistograms). Пик-холд, выбранный узел —
 * ярче и «дышит» темпом. Без собственного rAF: кадр рисует Telemetry (один rAF).
 */

import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import type { AppData } from '../../types';
import type { SceneEngine } from '../../domain/engine';
import { Palette, readPalette, rgba } from './palette';

export interface EqualizerProps {
  engine?: SceneEngine;
  data?: AppData;
  focused?: string[]; // id выбранных узлов
}

export interface EqualizerDrawHandle {
  draw: (engine: SceneEngine, data: AppData, focused: string[]) => void;
}

/**
 * Отрисовка кадра эквалайзера.
 */
function drawBars(
  ctx: CanvasRenderingContext2D,
  engine: SceneEngine,
  data: AppData,
  palette: Palette,
  peaks: Float32Array,
  focused: string[],
): void {
  const w = palette.canvasW;
  const h = palette.canvasH;
  const histograms = engine.clusterDepthHistograms(6);
  const nodeCount = histograms.length; // 8
  const bins = histograms[0]!.bins.length; // 6
  const total = nodeCount * bins;

  // глобальный максимум для единого масштаба
  let max = 0.0001;
  for (let n = 0; n < nodeCount; n++) {
    const binsArr = histograms[n]!.bins;
    for (let b = 0; b < bins; b++) {
      const v = binsArr[b]!;
      if (v > max) max = v;
    }
  }

  const padT = 2;
  const padB = 12; // место для узловых засечек
  const plotH = Math.max(0, h - padT - padB);
  const barW = w / total;
  const gap = Math.max(0.5, barW * 0.25);
  const accent = palette.accentRgb;

  // пик-холд: растёт мгновенно, затухает
  for (let i = 0; i < total; i++) {
    const node = Math.floor(i / bins);
    const bin = i % bins;
    const cur = histograms[node]!.bins[bin]! / max;
    peaks[i] = Math.min(1, Math.max(cur, peaks[i]! * 0.94));
  }

  for (let i = 0; i < total; i++) {
    const node = Math.floor(i / bins);
    const x = i * barW;
    const peak = peaks[i]!;
    const barH = peak * plotH;
    const isFocused = focused.includes(data.nodes[node]!.id);
    const breathe = isFocused ? 0.85 + 0.15 * Math.abs(Math.sin((engine.pulse() ?? 0) * Math.PI * 2 * 2)) : 1;

    ctx.fillStyle = isFocused
      ? rgba(accent, 0.95 * breathe)
      : rgba(accent, 0.55 * breathe);
    ctx.fillRect(x, padT + plotH - barH, Math.max(0.5, barW - gap), barH);
  }

  // узловые засечки: тонкие разделители групп полос (UI-CONTRACT §7.2)
  ctx.fillStyle = rgba(accent, 0.3);
  for (let n = 0; n < nodeCount; n++) {
    const x = n * bins * barW;
    ctx.fillRect(x, padT + plotH, 1, padB);
  }
}

const EqualizerInner = forwardRef<EqualizerDrawHandle, EqualizerProps>(
  function EqualizerInner(props, ref): JSX.Element {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const ctxRef = useRef<CanvasRenderingContext2D | null>(null);
    const palRef = useRef<Palette | null>(null);
    const peaksRef = useRef<Float32Array | null>(null);
    const capRef = useRef<HTMLSpanElement>(null);
    const dataRef = useRef<AppData | null>(props.data ?? null);
    const engineRef = useRef<SceneEngine | null>(props.engine ?? null);
    const focusedRef = useRef<string[]>(props.focused ?? []);

    useEffect(() => {
      dataRef.current = props.data ?? null;
      engineRef.current = props.engine ?? null;
      focusedRef.current = props.focused ?? [];
    }, [props.data, props.engine, props.focused]);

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
        if (peaksRef.current === null) peaksRef.current = new Float32Array(8 * 6);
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
        draw: (engine: SceneEngine, data: AppData, focused: string[]): void => {
          const canvas = canvasRef.current;
          const ctx = ctxRef.current ?? canvas?.getContext('2d') ?? null;
          if (!ctx || !canvas) return;
          const w = Math.round(canvas.getBoundingClientRect().width);
          const h = Math.round(canvas.getBoundingClientRect().height);
          const palette: Palette = data
            ? readPalette(data, w, h)
            : (palRef.current ?? { accentRgb: [0, 240, 255] as const, canvasBg: '#05070c', gridLine: 'rgba(151,175,205,0.16)', light: false, nodeColors: [], canvasW: w, canvasH: h });
          if (data) {
            palRef.current = palette;
            palRef.current.canvasW = w;
            palRef.current.canvasH = h;
          }
          const peaks = peaksRef.current ?? new Float32Array(8 * 6);
          peaksRef.current = peaks;
          const engineToDraw = engine ?? engineRef.current!;
          const dataToDraw = data ?? dataRef.current!;
          const focusedToDraw = focused ?? focusedRef.current;

          const n = dataToDraw.nodes.length;
          if (capRef.current) {
            capRef.current.textContent = `${n} NODES · ${n * 6} BANDS · SEL ${focusedToDraw.length}`;
          }

          ctx.clearRect(0, 0, w, h);
          ctx.fillStyle = palette.canvasBg;
          ctx.fillRect(0, 0, w, h);
          drawBars(ctx, engineToDraw, dataToDraw, palette, peaks, focusedToDraw);
        },
      }),
      [],
    );

    return (
      <section className="panel panel--equalizer" data-testid="equalizer-panel">
        <div className="panel-header">
          <span className="zone-title">ЭКЛАЙЗЕР-СПЕКТРОГРАФ</span>
          <span className="caption" data-testid="eq-caption" ref={capRef}>
            {props.data ? `${props.data.nodes.length} NODES · ${props.data.nodes.length * 6} BANDS · SEL 0` : ''}
          </span>
        </div>
        <canvas ref={canvasRef} className="eq-canvas" data-testid="eq-canvas" />
      </section>
    );
  },
);

export default EqualizerInner;
