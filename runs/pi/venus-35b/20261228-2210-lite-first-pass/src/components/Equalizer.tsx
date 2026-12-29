/**
 * Эквалайзер: 8 узлов (строки инспектора) × 6 Z-полос, 48 столбиков.
 * Высота — плотность глубины, пики — peak-hold, выбранные узлы ярче.
 */
import { useCallback } from 'react';
import { useCanvasFrame } from './useCanvasFrame';
import { makePalette, nodeInk } from '../engine/palette';
import { hexToRgb } from '../engine/color';
import { store, useStoreVersion } from '../state/store';
import type { SceneEngine } from '../engine/scene';

export const Equalizer = ({ engine }: { engine: SceneEngine }) => {
  useStoreVersion();
  const draw = useCallback((ctx: CanvasRenderingContext2D, w: number, h: number) => {
    const d = store.data;
    if (!d) return;
    const pal = makePalette(store.theme, store.accentHex(), d.accents);
    ctx.fillStyle = pal.bg;
    ctx.fillRect(0, 0, w, h);
    const pad = 4;
    const groupGap = 5;
    const barGap = 1;
    // целочисленная раскладка: полосы чёткие, зазоры 1 px, группы по 6
    const gw = Math.max(12, Math.floor((w - pad * 2 - groupGap * 7) / 8));
    const bw = Math.max(1, Math.floor((gw - barGap * 5) / 6));
    const step = bw + barGap;
    const groupStep = gw + groupGap;
    const base = h - 2;
    const top = 2;

    ctx.strokeStyle = pal.eqTrack;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(pad, base);
    ctx.lineTo(w - pad, base);
    ctx.stroke();

    const focusAny = store.selected.size > 0;
    for (let g = 0; g < 8; g++) {
      const sel = store.selected.has(g);
      // цвет группы — оттенок своего узла из data.json (не акцент);
      // на светлой теме приглушён к чернилам, выбранный — чистый оттенок
      const rgb = hexToRgb(nodeInk(pal, d.nodes[g].hex, sel));
      const gx = pad + g * groupStep;
      const dim = focusAny && !sel ? pal.dimAlpha : 1;
      const boost = sel ? 1.25 : 1;
      for (let b = 0; b < 6; b++) {
        const idx = g * 6 + b;
        const v = Math.max(0.02, engine.eqPeaks[idx]);
        const bh = Math.min(base - top - 2, Math.max(1, v * (base - top - 6) * boost));
        const x = gx + b * step;
        // оттенок узла с разной долей полосы к фону темы
        const mix = pal.light ? 0.62 + b * 0.06 : 0.5 + b * 0.08;
        const ink = pal.light ? 24 : 0;
        const r = Math.round(ink + (rgb.r - ink) * mix);
        const gg = Math.round(ink + (rgb.g - ink) * mix);
        const bb = Math.round(ink + (rgb.b - ink) * mix);
        ctx.fillStyle = sel
          ? `rgb(${rgb.r},${rgb.g},${rgb.b})`
          : `rgb(${r},${gg},${bb})`;
        ctx.globalAlpha = (sel ? 1 : 0.72 + b * 0.05) * dim;
        ctx.fillRect(x, base - bh, bw, bh);
        // peak-hold: линия над текущей высотой
        ctx.globalAlpha = (sel ? 0.95 : 0.6) * dim;
        ctx.fillRect(x, Math.max(top, base - bh - 2), bw, 2);
      }
      ctx.globalAlpha = 1;
      // nodeTicks: риска на каждой группе
      ctx.strokeStyle = pal.eqTrack;
      ctx.beginPath();
      ctx.moveTo(gx - groupGap / 2, base);
      ctx.lineTo(gx - groupGap / 2, base - 4);
      ctx.stroke();
      ctx.fillStyle = sel ? nodeInk(pal, d.nodes[g].hex, true) : pal.scopeGrid;
      ctx.font = '9px monospace';
      ctx.fillText(String(g + 1), gx + 1, h - 1);
    }
  }, []);

  const ref = useCanvasFrame(draw);
  const d = store.data;
  if (!d) return null;
  const sel = store.selected.size;
  return (
    <section className="panel equalizer">
      <div className="panel-title">{d.specs.widgets.equalizer.title}</div>
      <canvas ref={ref} />
      <div className="eq-caption">8 NODES • 48 BANDS • SEL {sel}</div>
    </section>
  );
};
