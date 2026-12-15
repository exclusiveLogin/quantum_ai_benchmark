/**
 * Эквалайзер-спектрограф: полос ровно узлы × 6 слоёв глубины, сгруппированы
 * по узлам в цвете узла. Столбик — доля нот узла в слое глубины (бин 0 —
 * ближние к камере), нормировка на общий максимум кадра; пик-холд держит
 * вершину и опадает медленно. Гистограммы считает движок каждый кадр —
 * виджет только рисует. Выбранные узлы подсвечены и дышат темпом сцены.
 */

import { useEffect, useRef } from 'react';
import { getSceneData } from '../data/sceneData';
import { sceneBridge } from '../state/sceneBridge';
import { appState } from '../state/appState';
import { cssVar } from '../lib/ink';

const TWO_PI = Math.PI * 2;
const DEPTH_BINS = 6; // как в движке: бин 0 — ближние к камере
const PEAK_FALL = 0.35; // спад пик-холда, доли высоты в секунду

export function Equalizer({ selectedIds = [] }: { selectedIds?: string[] }) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const data = getSceneData();
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    if (!data || !wrap || !canvas) return;
    const ctx = canvas.getContext('2d')!;
    const nodes = data.nodes.items;

    let cssW = 1;
    let cssH = 1;
    const resize = () => {
      const rect = wrap.getBoundingClientRect();
      cssW = Math.max(1, rect.width);
      cssH = Math.max(1, rect.height);
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.round(cssW * dpr);
      canvas.height = Math.round(cssH * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    const ro = new ResizeObserver(resize);
    ro.observe(wrap);
    resize();

    // Пик-холд на полосу: вершина держится и опадает медленно.
    const peaks = new Float32Array(nodes.length * DEPTH_BINS);

    let raf = 0;
    let last = performance.now();
    let tSec = 0;

    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      tSec += dt;

      ctx.clearRect(0, 0, cssW, cssH);
      const stats = sceneBridge.frameStats();
      if (!stats) return;

      // Прыжок выбранных групп — темпом сцены (частота пульса из дока):
      // выбранная группа подпрыгивает, остальные стоят.
      const pulseHz = appState.get().sceneParams.pulseHz;
      const breathe = 1 + 0.22 * Math.sin(tSec * pulseHz * TWO_PI);

      const pad = 10;
      const groupGap = 12;
      const barGap = 2;
      const groups = nodes.length;
      const groupW = (cssW - 2 * pad - (groups - 1) * groupGap) / groups;
      const barW = (groupW - (DEPTH_BINS - 1) * barGap) / DEPTH_BINS;
      const bottom = cssH - 12;
      const innerH = bottom - 16;

      for (let k = 0; k < groups; k++) {
        const selected = selectedIds.includes(nodes[k].id);
        const gx = pad + k * (groupW + groupGap);

        // Подсветка выбранного узла: тонированная подложка группы.
        if (selected) {
          ctx.fillStyle = `rgba(${hexRgb(nodes[k].hue)},0.1)`;
          ctx.fillRect(gx - 3, 12, groupW + 6, cssH - 24);
        }

        for (let b = 0; b < DEPTH_BINS; b++) {
          const idx = k * DEPTH_BINS + b;
          const v = Math.max(0, Math.min(1, stats.depthBins[idx] / stats.binMax));
          // Пик-холд: вершина поднимается мгновенно, опадает по PEAK_FALL.
          peaks[idx] = v >= peaks[idx] ? v : Math.max(v, peaks[idx] - PEAK_FALL * dt);
          const h = Math.min(1, v * (selected ? breathe : 1)) * innerH;
          const x = gx + b * (barW + barGap);

          // Столбик: цвет узла, у выбранного группы дышит и ярче.
          ctx.fillStyle = `rgba(${hexRgb(nodes[k].hue)},${selected ? 0.95 : 0.7})`;
          ctx.fillRect(x, bottom - h, barW, h);

          // Вершина пик-холда над столбиком.
          const py = bottom - peaks[idx] * innerH;
          ctx.fillStyle = `rgba(${hexRgb(nodes[k].hue)},1)`;
          ctx.fillRect(x, py - 2, barW, 2);
        }
      }

      // Базовая линия под группами: цвет сетки живёт в теме (T9) —
      // в светлой он контрастнее, чем в тёмной.
      ctx.strokeStyle = cssVar('--scope-grid') || 'rgba(255,255,255,0.08)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(pad, bottom + 0.5);
      ctx.lineTo(cssW - pad, bottom + 0.5);
      ctx.stroke();
    };
    raf = requestAnimationFrame(frame);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [selectedIds]);

  const data = getSceneData();

  return (
    <div className="sensor-wrap" ref={wrapRef}>
      <canvas className="sensor-canvas" ref={canvasRef} />
      {data && (
        <div className="scope-legend">
          <span className="scope-ch" style={{ color: 'var(--ink-dim)' }}>
            СПЕКТР ГЛУБИНЫ
          </span>
          <span className="scope-ch" style={{ color: 'var(--ink-dim)', opacity: 0.7 }}>
            {data.nodes.count} × {DEPTH_BINS}
          </span>
        </div>
      )}
    </div>
  );
}

/** hex → «r,g,b» для склейки rgba(). */
function hexRgb(hex: string): string {
  const v = hex.replace('#', '');
  const r = parseInt(v.slice(0, 2), 16);
  const g = parseInt(v.slice(2, 4), 16);
  const b = parseInt(v.slice(4, 6), 16);
  return `${r},${g},${b}`;
}
