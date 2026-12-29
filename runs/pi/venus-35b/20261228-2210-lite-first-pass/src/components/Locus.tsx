/**
 * Локус: 8 эллипсов — по одному на узел, сеткой 4×2 (small multiples).
 * Центр, разброс и ориентация — из облака узла в координатах топологии;
 * масштаб осей единый (один k на эллипс по X и Y), ядро — по энергии.
 * Отдельные ячейки нужны потому, что облака узлов в сцене могут
 * перекрывать друг друга; в одной проекции они слипались бы в комок.
 */
import { useCallback } from 'react';
import { useCanvasFrame } from './useCanvasFrame';
import { makePalette } from '../engine/palette';
import { hexToRgb } from '../engine/color';
import { store, useStoreVersion } from '../state/store';
import type { SceneEngine } from '../engine/scene';

const COLS = 4;
const ROWS = 2;

export const Locus = ({ engine }: { engine: SceneEngine }) => {
  useStoreVersion();
  const draw = useCallback((ctx: CanvasRenderingContext2D, w: number, h: number) => {
    const d = store.data;
    if (!d) return;
    const pal = makePalette(store.theme, store.accentHex(), d.accents);
    ctx.fillStyle = pal.bg;
    ctx.fillRect(0, 0, w, h);
    const accent = store.accentHex();
    const ar = hexToRgb(accent);
    const bg = hexToRgb(pal.bg);
    const tone = (t: number) => `rgb(${Math.round(bg.r + (ar.r - bg.r) * t)},${Math.round(bg.g + (ar.g - bg.g) * t)},${Math.round(bg.b + (ar.b - bg.b) * t)})`;
    const stats = engine.locus;
    if (!stats.length) return;
    let total = 0;
    let maxE = 0.0001;
    for (const s of stats) { total += s.energy; maxE = Math.max(maxE, s.energy); }
    const gapX = 6;
    const gapY = 6;
    const pad = 3;
    const cellW = (w - pad * 2 - gapX * (COLS - 1)) / COLS;
    const cellH = (h - pad * 2 - gapY * (ROWS - 1)) / ROWS;
    for (const s of stats) {
      const g = s.node;
      const col = g % COLS;
      const row = (g - col) / COLS;
      const cx = pad + cellW * (col + 0.5) + gapX * col;
      const cy = pad + cellH * (row + 0.5) + gapY * row;
      // один коэффициент на obie оси: форма эллипса не искажается
      const k = Math.max(0.01, Math.min((cellW / 2 - 2) / Math.max(0.001, s.ax), (cellH / 2 - 2) / Math.max(0.001, s.ay)));
      const ax = s.ax * k;
      const ay = s.ay * k;
      const sel = store.selected.has(g);
      const eN = Math.sqrt(Math.max(0, s.energy) / maxE);
      const coreX = ax * (0.25 + 0.55 * eN);
      const coreY = ay * (0.25 + 0.55 * eN);
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(s.angle);
      ctx.globalAlpha = 1;
      ctx.beginPath();
      ctx.ellipse(0, 0, ax, ay, 0, 0, Math.PI * 2);
      ctx.fillStyle = tone(0.2);
      ctx.fill();
      if (pal.selectedGlow && sel) {
        ctx.shadowBlur = 10;
        ctx.shadowColor = accent;
      }
      ctx.strokeStyle = sel ? accent : pal.locusRing;
      ctx.lineWidth = sel ? 1.8 : 1.3;
      ctx.stroke();
      ctx.shadowBlur = 0;
      ctx.beginPath();
      ctx.ellipse(0, 0, coreX, coreY, 0, 0, Math.PI * 2);
      ctx.fillStyle = tone(sel ? 0.82 : 0.58);
      ctx.fill();
      ctx.fillStyle = sel ? accent : pal.scopeGrid;
      ctx.beginPath();
      ctx.arc(0, 0, 1.1 + eN, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }, []);

  const ref = useCanvasFrame(draw);
  const d = store.data;
  if (!d) return null;
  let total = 0;
  for (const s of engine.locus) total += s.energy;
  return (
    <section className="panel locus">
      <div className="panel-title">{d.specs.widgets.locus.title}</div>
      <canvas ref={ref} />
      <div className="locus-caption">8 NODES • LOCUS • ΣE {total.toFixed(2)}</div>
    </section>
  );
};
