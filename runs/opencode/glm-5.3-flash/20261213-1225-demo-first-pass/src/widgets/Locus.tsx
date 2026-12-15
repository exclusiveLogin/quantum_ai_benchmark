/**
 * Локус распределения энергии: по моментам облака текущего кадра рисует
 * эллипс 1σ каждого кластера (полуоси sqrt(λ) ковариации, наклон главной
 * оси) и ядро радиусом sqrt(энергия/макс) в цвете узла. Моменты считает
 * движок каждый кадр в экранной системе камеры — виджет только рисует,
 * переводя их в свой холст одним коэффициентом на обе оси.
 */

import { useEffect, useRef } from 'react';
import { getSceneData } from '../data/sceneData';
import { sceneBridge } from '../state/sceneBridge';

const TWO_PI = Math.PI * 2;

export function Locus({ selectedIds = [] }: { selectedIds?: string[] }) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const data = getSceneData();
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    if (!data || !wrap || !canvas) return;
    const ctx = canvas.getContext('2d')!;
    const nodes = data.nodes.items;
    // Мультивыбор (T8): эллипс и ядро выбранного узла подсвечены.
    const selectedSet = new Set(selectedIds);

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

    let raf = 0;
    const frame = () => {
      raf = requestAnimationFrame(frame);
      ctx.clearRect(0, 0, cssW, cssH);
      const stats = sceneBridge.frameStats();
      if (!stats) return;

      // Границы облака: центроиды плюс вымет наибольшей полуоси каждого
      // эллипса — всё в экранных пикселях сцены. Один коэффициент s на обе
      // оси: без него моменты уезжают за маленький холст датчика.
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (let k = 0; k < nodes.length; k++) {
        if (!stats.energies[k]) continue;
        const x = stats.centroids[k * 2];
        const y = stats.centroids[k * 2 + 1];
        const vX = stats.covs[k * 3];
        const vY = stats.covs[k * 3 + 1];
        const cXY = stats.covs[k * 3 + 2];
        const mid = (vX + vY) / 2;
        const d = Math.sqrt(((vX - vY) / 2) ** 2 + cXY * cXY);
        const ext = Math.sqrt(Math.max(mid + d, 0));
        minX = Math.min(minX, x - ext);
        maxX = Math.max(maxX, x + ext);
        minY = Math.min(minY, y - ext);
        maxY = Math.max(maxY, y + ext);
      }
      if (!isFinite(minX)) return;
      const padPx = 14;
      const spanX = Math.max(maxX - minX, 1);
      const spanY = Math.max(maxY - minY, 1);
      const s = Math.min((cssW - 2 * padPx) / spanX, (cssH - 2 * padPx) / spanY);
      const midX = (minX + maxX) / 2;
      const midY = (minY + maxY) / 2;

      // Базовый радиус ядра: максимум энергии → полный радиус.
      const coreR = Math.min(cssW, cssH) * 0.14;

      for (let k = 0; k < nodes.length; k++) {
        const e = stats.energies[k];
        if (!e) continue;
        const hue = nodes[k].hue;
        const selected = selectedSet.has(nodes[k].id);
        const muX = cssW / 2 + (stats.centroids[k * 2] - midX) * s;
        const muY = cssH / 2 + (stats.centroids[k * 2 + 1] - midY) * s;
        const vX = stats.covs[k * 3];
        const vY = stats.covs[k * 3 + 1];
        const cXY = stats.covs[k * 3 + 2];

        // Ядро кластера: радиус sqrt(энергия/макс) — сферу энергии видно;
        // у выбранного узла ядро крупнее и с мягким ореолом.
        const r = Math.sqrt(e / stats.energyMax) * coreR * (selected ? 1.3 : 1);
        if (selected) {
          ctx.fillStyle = `rgba(${hexRgb(hue)},0.09)`;
          ctx.beginPath();
          ctx.arc(muX, muY, r * 2.1, 0, TWO_PI);
          ctx.fill();
        }
        ctx.fillStyle = `rgba(${hexRgb(hue)},${selected ? 0.4 : 0.26})`;
        ctx.beginPath();
        ctx.arc(muX, muY, r, 0, TWO_PI);
        ctx.fill();
        ctx.strokeStyle = `rgba(${hexRgb(hue)},${selected ? 1 : 0.75})`;
        ctx.lineWidth = selected ? 2 : 1;
        ctx.stroke();

        // Эллипс 1σ: собственные значения ковариации дают полуоси,
        // наклон главной оси — половина atan2(2cov, varX−varY); выбранный
        // узел рисуется толще и ярче.
        const mid = (vX + vY) / 2;
        const d = Math.sqrt(Math.pow((vX - vY) / 2, 2) + cXY * cXY);
        const a = Math.sqrt(Math.max(mid + d, 0));
        const b = Math.sqrt(Math.max(mid - d, 0));
        const tilt = 0.5 * Math.atan2(2 * cXY, vX - vY);
        ctx.strokeStyle = `rgba(${hexRgb(hue)},${selected ? 0.95 : 0.7})`;
        ctx.lineWidth = selected ? 2.6 : 1.25;
        ctx.beginPath();
        ctx.ellipse(muX, muY, Math.max(a * s, 1.5), Math.max(b * s, 1.5), tilt, 0, TWO_PI);
        ctx.stroke();

        // Центроид — точка отсчёта эллипса.
        ctx.fillStyle = `rgba(${hexRgb(hue)},1)`;
        ctx.beginPath();
        ctx.arc(muX, muY, 2, 0, TWO_PI);
        ctx.fill();
      }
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
            ЛОКУС ЭНЕРГИИ
          </span>
          <span className="scope-ch" style={{ color: 'var(--ink-dim)', opacity: 0.7 }}>
            1σ • {data.nodes.count} КЛАСТЕРА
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
