// ЛОКУС РАСПРЕДЕЛЕНИЯ ЭНЕРГИИ: по каждому кластеру узла — фактические моменты облака
// частиц последнего кадра (центроид, σ, ковариация → эллипс 1σ с наклоном главной оси).
// Ядро — по корню из энергии; масштаб единый по обеим осям; локус-кривая по центроидам.

import type { NodeDatum, ThemeName } from '../domain/types';
import { useCanvasLoop } from './canvasUtil';
import { nodeRgb, rgba, hexToRgb } from '../domain/math3d';
import type { SceneEngine } from '../domain/engine';

interface Props {
  engine: SceneEngine;
  nodes: NodeDatum[];
  captionTemplate: string;
  theme: ThemeName;
  accentHex: string;
}

export function LocusWidget(props: Props): JSX.Element {
  const canvasRef = useCanvasLoop((ctx, w, h) => {
    const dark = props.theme === 'dark';
    ctx.fillStyle = dark ? '#07090e' : '#f3f6fa';
    ctx.fillRect(0, 0, w, h);

    const samples = props.engine.getLocusData();
    const captionH = Math.round(h * 0.16);
    const plotH = h - captionH - 4;
    if (samples.length === 0) return;

    // единый масштаб по обеим осям: форма не искажается
    let maxSigma = 1;
    for (const s of samples) maxSigma = Math.max(maxSigma, s.sx, s.sy);
    const scale = (Math.min(w, plotH * 1.6) * 0.42) / maxSigma;

    // перевод экранных координат центроидов в область рисования
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const s of samples) {
      minX = Math.min(minX, s.cx); maxX = Math.max(maxX, s.cx);
      minY = Math.min(minY, s.cy); maxY = Math.max(maxY, s.cy);
    }
    const spanX = Math.max(1, maxX - minX);
    const spanY = Math.max(1, maxY - minY);
    const norm = (x: number, y: number): [number, number] => [
      ((x - minX) / spanX) * (w - 40) + 20,
      ((y - minY) / spanY) * (plotH - 30) + 15,
    ];

    const accent = hexToRgb(props.accentHex);

    // эллипсы 1σ: собственные значения ковариационной матрицы → полуоси и наклон главной
    for (const s of samples) {
      const tr = s.sx * s.sx + s.sy * s.sy;
      const det = s.sx * s.sx * s.sy * s.sy - s.cov * s.cov;
      const disc = Math.sqrt(Math.max(0, (tr * tr) / 4 - det));
      const l1 = tr / 2 + disc;
      const l2 = Math.max(1e-6, tr / 2 - disc);
      const a = Math.sqrt(l1) * scale; // большая полуось
      const b = Math.sqrt(l2) * scale;
      const angle = 0.5 * Math.atan2(2 * s.cov, s.sx * s.sx - s.sy * s.sy);

      const [cx, cy] = norm(s.cx, s.cy);
      const rgb = nodeRgb(s.hue, props.theme, dark ? 1 : 0.42);
      const coreR = Math.max(2, Math.sqrt(Math.max(0.01, s.energy)) * (dark ? 3.2 : 2.6));

      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(angle);
      ctx.strokeStyle = rgba(rgb, s.selected ? (dark ? 0.95 : 0.8) : dark ? 0.45 : 0.38);
      ctx.lineWidth = s.selected ? 1.6 : 1;
      if (s.selected && !dark) {
        ctx.shadowBlur = 8;
        ctx.shadowColor = rgba(rgb, 0.6);
      } else if (s.selected) {
        ctx.shadowBlur = 8;
        ctx.shadowColor = rgba(rgb, 0.5);
      }
      ctx.beginPath();
      ctx.ellipse(0, 0, Math.max(a, 2), Math.max(b, 2), 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      // ядро узла: радиус ∝ √энергии; выбранные — с акцентной обводкой невидимой (цветом)
      ctx.fillStyle = rgba(rgb, s.selected ? 0.95 : dark ? 0.6 : 0.5);
      ctx.beginPath();
      ctx.arc(cx, cy, coreR, 0, Math.PI * 2);
      ctx.fill();

      if (s.selected) {
        ctx.strokeStyle = rgba(accent, dark ? 0.8 : 0.7);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(cx, cy, coreR + 3, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    // локус-кривая по центроидам в порядке узлов — тонкая линия
    ctx.strokeStyle = dark ? 'rgba(142,163,184,.4)' : 'rgba(40,54,72,.35)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    samples.forEach((s, i) => {
      const [cx, cy] = norm(s.cx, s.cy);
      if (i === 0) ctx.moveTo(cx, cy); else ctx.lineTo(cx, cy);
    });
    ctx.stroke();

    // подпись: узлов, точек локуса, Σ энергии
    const stats = props.engine.getStats();
    const caption = props.captionTemplate
      .replace('{nodes}', String(props.nodes.length))
      .replace('{sum}', stats.locusEnergySum.toFixed(1));
    ctx.fillStyle = dark ? 'rgba(142,163,184,.85)' : 'rgba(40,54,72,.8)';
    ctx.font = `${Math.max(8, Math.round(h * 0.1))}px "JetBrains Mono", Consolas, monospace`;
    ctx.fillText(caption, 8, h - captionH * 0.35);

    // число точек локуса — наблюдаемое для приёмки (рисунком: по точке на узел)
    ctx.textAlign = 'right';
    ctx.fillText(`PTS ${samples.length}`, w - 8, h - captionH * 0.35);
    ctx.textAlign = 'left';
  });

  return (
    <section className="panel widget widget--locus" data-widget="locus">
      <h2 className="panel__title">ЛОКУС РАСПРЕДЕЛЕНИЯ ЭНЕРГИИ</h2>
      <canvas ref={canvasRef} className="widget__canvas" />
    </section>
  );
}
