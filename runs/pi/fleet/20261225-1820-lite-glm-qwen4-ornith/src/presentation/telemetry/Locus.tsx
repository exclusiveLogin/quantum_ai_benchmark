/**
 * Locus.tsx (T5): локус распределения энергии — точка-ядро на узел из
 * domain/stats.ts (clusterStats): размер ∝ √энергии, 1σ-эллипс разброса, единый
 * масштаб по обеим осям (шар остаётся шаром), цвет — акцент, выбранные ярче.
 * Без собственного rAF: кадр рисует Telemetry (один rAF на приложение).
 */

import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import type { AppData, ClusterStat } from '../../types';
import type { SceneEngine } from '../../domain/engine';
import { Palette, Rgb, readPalette, rgba } from './palette';

export interface LocusProps {
  engine?: SceneEngine;
  data?: AppData;
  focused?: string[]; // id выбранных узлов
}

export interface LocusDrawHandle {
  draw: (engine: SceneEngine, data: AppData, focused: string[]) => void;
}

/** Рисует один 1σ-эллипс в локальных осях (полуоси major/minor), поворот angle. */
function drawEllipse(
  ctx: CanvasRenderingContext2D,
  stat: ClusterStat,
  cx: number,
  cy: number,
  scale: number,
  fill: Rgb,
  stroke: Rgb,
): void {
  const major = Math.max(0, stat.ellipse.major) * scale;
  const minor = Math.max(0, stat.ellipse.minor) * scale;
  if (major < 0.2 && minor < 0.2) return;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(stat.ellipse.angle);
  ctx.beginPath();
  ctx.ellipse(0, 0, major, minor, 0, 0, Math.PI * 2);
  ctx.fillStyle = rgba(fill, 0.14);
  ctx.fill();
  ctx.strokeStyle = rgba(stroke, 0.7);
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.restore();
}

function drawLocus(
  ctx: CanvasRenderingContext2D,
  stats: ClusterStat[],
  palette: Palette,
  focused: string[],
): void {
  const w = palette.canvasW;
  const h = palette.canvasH;

  // единый масштаб: форма вписана в канвас, шар остаётся шаром
  const scale = Math.min(w, h) * 0.38;
  const cx0 = w / 2;
  const cy0 = h / 2;

  // фон + оси (единый масштаб по обеим осям)
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = palette.canvasBg;
  ctx.fillRect(0, 0, w, h);

  ctx.strokeStyle = palette.gridLine;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(cx0, 0);
  ctx.lineTo(cx0, h);
  ctx.moveTo(0, cy0);
  ctx.lineTo(w, cy0);
  // рамка области
  ctx.rect(2, 2, w - 4, h - 4);
  ctx.stroke();

  const accent = palette.accentRgb;
  for (let i = 0; i < stats.length; i++) {
    const stat = stats[i]!;
    const x = cx0 + stat.centroid.x * scale;
    const y = cy0 - stat.centroid.y * scale;
    const isFocused = focused.includes(stat.node);
    // stats идут в порядке узлов (clusterStats), значит индекс = номер узла
    const nodeColor = palette.nodeColors[i] ?? accent;
    const size = Math.max(1.5, Math.sqrt(stat.energy) * 2.2);

    drawEllipse(ctx, stat, x, y, scale * 2.2, accent, accent);

    ctx.save();
    ctx.fillStyle = rgba(isFocused ? (nodeColor ?? accent) : accent, 1);
    ctx.shadowColor = isFocused ? rgba(nodeColor ?? accent, 0.9) : rgba(accent, 0.6);
    ctx.shadowBlur = isFocused ? 8 : 4;
    ctx.beginPath();
    ctx.arc(x, y, size, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

const LocusInner = forwardRef<LocusDrawHandle, LocusProps>(
  function LocusInner(props, ref): JSX.Element {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const ctxRef = useRef<CanvasRenderingContext2D | null>(null);
    const palRef = useRef<Palette | null>(null);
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
          const engineToDraw = engine ?? engineRef.current!;
          const dataToDraw = data ?? dataRef.current!;
          const focusedToDraw = focused ?? focusedRef.current;

          const n = dataToDraw.nodes.length;
          const stats = engineToDraw.clusterStats();
          const sumE = stats.reduce((acc, s) => acc + s.energy, 0);
          if (capRef.current) {
            capRef.current.textContent = `${n} NODES · LOCUS · ΣE ${sumE.toFixed(2)}`;
          }

          drawLocus(ctx, stats, palette, focusedToDraw);
        },
      }),
      [],
    );

    return (
      <section className="panel panel--locus" data-testid="locus-panel">
        <div className="panel-header">
          <span className="zone-title">ЛОКУС РАСПРЕДЕЛЕНИЯ ЭНЕРГИИ</span>
          <span className="caption" data-testid="locus-caption" ref={capRef}>
            {props.data ? `${props.data.nodes.length} NODES · LOCUS · ΣE 0.00` : ''}
          </span>
        </div>
        <canvas ref={canvasRef} className="locus-canvas" data-testid="locus-canvas" />
      </section>
    );
  },
);

export default LocusInner;
