/**
 * Осциллограф: CH1 импульсы (циан), CH2 энергия ядра (розовый),
 * прореживание пробы, сетка по глубине, «шлейф» устаревших проб.
 */
import { useCallback } from 'react';
import { useCanvasFrame } from './useCanvasFrame';
import { makePalette } from '../engine/palette';
import { store } from '../state/store';
import type { SceneEngine } from '../engine/scene';

export const Oscilloscope = ({ engine }: { engine: SceneEngine }) => {
  const draw = useCallback((ctx: CanvasRenderingContext2D, w: number, h: number) => {
    const d = store.data;
    if (!d) return;
    const pal = makePalette(store.theme, store.accentHex(), d.accents);
    const mid = h / 2;

    ctx.fillStyle = pal.scopeBg;
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = pal.scopeGrid;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 1; i < 8; i++) {
      const x = (w / 8) * i;
      ctx.moveTo(x, 0); ctx.lineTo(x, h);
    }
    for (let i = 1; i < 4; i++) {
      const y = (h / 4) * i;
      ctx.moveTo(0, y); ctx.lineTo(w, y);
    }
    ctx.stroke();

    const scope = engine.getScope(0);
    const len = scope.len;
    const amp = h * 0.36;
    const chans: Array<[0 | 1, string]> = [[0, pal.scopeCh1], [1, pal.scopeCh2]];
    for (const [ch, color] of chans) {
      const buf = engine.getScope(ch).buf;
      ctx.strokeStyle = color;
      ctx.lineWidth = ch === 0 ? 1.4 : 1.1;
      ctx.lineJoin = 'round';
      // 20 сегментов по 12 выборок — дёшево и с «шлейфом»
      const stepX = w / (len / 12);
      let prevX = 0;
      let prevY = 0;
      for (let s = 0; s < len; s += 12) {
        let maxX = -Infinity;
        let minX = Infinity;
        let maxY = -Infinity;
        let minY = Infinity;
        for (let k = s; k < Math.min(len, s + 12); k++) {
          const idx = (scope.head - len + k + len * 2) % len;
          const x = k * stepX;
          const y = mid - Math.max(-1, Math.min(1, buf[idx])) * amp;
          if (x > maxX) maxX = x;
          if (x < minX) minX = x;
          if (y > maxY) maxY = y;
          if (y < minY) minY = y;
          if (k === s) { prevX = x; prevY = y; }
        }
        ctx.globalAlpha = 0.12 + 0.88 * (s / len);
        ctx.beginPath();
        ctx.moveTo(prevX, prevY);
        for (let k = s; k < Math.min(len, s + 12); k++) {
          const idx = (scope.head - len + k + len * 2) % len;
          ctx.lineTo(k * stepX, mid - Math.max(-1, Math.min(1, buf[idx])) * amp);
        }
        ctx.stroke();
        // огибающая пробы — «глубина»
        ctx.globalAlpha = 0.10 + 0.25 * (s / len);
        ctx.beginPath();
        ctx.moveTo(minX, maxY); ctx.lineTo(maxX, minY);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }
  }, [engine]);

  const ref = useCanvasFrame(draw);
  const d = store.data;
  if (!d) return null;
  return (
    <section className="panel scope">
      <div className="panel-title">{d.specs.widgets.oscilloscope.title}</div>
      <canvas ref={ref} />
      <div className="scope-legend">
        <span style={{ color: d.channels[0].hex }}>CH1 {d.channels[0].label.toUpperCase()}</span>
        <span style={{ color: d.channels[1].hex }}>{d.channels[1].label.toUpperCase()}</span>
      </div>
    </section>
  );
};
