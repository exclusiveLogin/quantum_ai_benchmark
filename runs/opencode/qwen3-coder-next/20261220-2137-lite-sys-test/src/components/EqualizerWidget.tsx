import { useRef, useEffect } from 'react';
import { useScene } from '../state/SceneContext';
import { useCanvasBuffer } from '../hooks/useCanvasBuffer';
import { nodes } from '../data/nodes';

const NODE_COUNT = 8;
const BANDS_PER_NODE = 6;
const TOTAL_BANDS = NODE_COUNT * BANDS_PER_NODE;

/**
 * ЭКВАЛАЙЗЕР-СПЕКТРОГРАФ (MATH §5). Полосы идут группами по узлам (8 групп × 6
 * полос); внутри группы полосы — распределение частиц узла по глубине (ближние
 * к камере растут), поэтому вращение, наклон и морфинг двигают прибор вживую.
 * У полос пик-холд; выбранная группа ярче, крупнее и «дышит» темпом сцены.
 * Прибор не управляется частотой импульсов и не берёт каналы осциллографа.
 *
 * Цвет группы — оттенок СВОЕГО узла (8 оттенков из данных), выбранная ярче,
 * невыбранные притухают. Это осознанное отклонение от DESIGN §Роли цвета п.2
 * (канон: группы на акценте) — решение ревизии 4, зафиксировано в verdict.md.
 * Подпись: `8 NODES · 48 BANDS · SEL k`.
 */
export const EqualizerWidget = () => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const { getSnapshot, nodeSelection } = useScene().view;
  const { theme } = useScene();
  const animationRef = useRef<number>();
  const peaksRef = useRef(new Float32Array(TOTAL_BANDS));
  const lastTsRef = useRef(performance.now());
  useCanvasBuffer(canvasRef);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const isLight = theme === 'light';
    const lightness = isLight ? 32 : 62;
    const bg = isLight ? '#f7f9fc' : '#0a0e15';
    const labelInk = isLight ? 'rgba(23, 32, 44, 0.72)' : 'rgba(190, 202, 220, 0.7)';
    const selCount = nodeSelection.length;
    const hasSel = selCount > 0; // без выбора все группы полной силы

    const draw = (now: number) => {
      const dt = Math.min(0.1, Math.max(0.001, (now - lastTsRef.current) / 1000));
      lastTsRef.current = now;
      const w = canvas.width;
      const h = canvas.height;
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, w, h);

      const pts = getSnapshot(w, h);

      // Depth histogram per node: z ∈ [-1.5, 1.5] → 6 bands (правая полоса группы
      // = ближние частицы: при вращении столбики перетекают вживую).
      const bins: Float32Array[] = [];
      for (let n = 0; n < NODE_COUNT; n++) bins.push(new Float32Array(BANDS_PER_NODE));
      for (const p of pts) {
        const t = (p.z + 1.5) / 3.0;
        const bi = Math.max(0, Math.min(BANDS_PER_NODE - 1, Math.floor(t * BANDS_PER_NODE)));
        bins[p.nodeIndex][bi] += 1;
      }

      const labelTop = 12;
      const plotH = Math.max(10, h - labelTop - 2);
      const barW = w / TOTAL_BANDS;
      const gap = barW > 4 ? 1.2 : 0.6;
      const peaks = peaksRef.current;

      for (let n = 0; n < NODE_COUNT; n++) {
        const selected = nodeSelection.includes(n);
        const hue = nodes[n] ? nodes[n].hue : 196;
        const breathe = selected ? 0.85 + 0.15 * Math.sin(now / 200 + n) : 1;
        // Нормировка по самому высокому столбику узла: группа всегда читается
        // живой колонкой, ближние слои выше.
        let nodeMax = 1;
        for (let b = 0; b < BANDS_PER_NODE; b++) if (bins[n][b] > nodeMax) nodeMax = bins[n][b];

        for (let b = 0; b < BANDS_PER_NODE; b++) {
          const idx = n * BANDS_PER_NODE + b;
          const x = idx * barW;
          let v = (bins[n][b] / nodeMax) * breathe;
          if (selected) v *= 1.18; // выбранная группа заметно крупнее
          if (v > 1) v = 1;
          // Пик-холд: пиковая отметка держится и плавно падает.
          peaks[idx] = Math.max(v, peaks[idx] - 0.45 * dt);

          const barH = plotH * v;
          ctx.fillStyle = `hsla(${hue}, 80%, ${lightness}%, ${selected ? 1 : hasSel ? 0.36 : 1})`;
          if (selected) {
            ctx.shadowBlur = 6;
            ctx.shadowColor = `hsla(${hue}, 80%, ${lightness}%, 0.8)`;
          } else {
            ctx.shadowBlur = 0;
          }
          ctx.fillRect(x + gap / 2, h - barH, Math.max(1, barW - gap), barH);
          ctx.shadowBlur = 0;

          const peakH = plotH * peaks[idx];
          if (peakH > 1) {
            ctx.fillStyle = `hsla(${hue}, 80%, ${isLight ? 24 : 76}%, ${selected ? 0.95 : hasSel ? 0.5 : 0.9})`;
            ctx.fillRect(x + gap / 2, h - peakH - 1.5, Math.max(1, barW - gap), 1.5);
          }
        }
      }

      // Подпись прибора: число узлов, полос и выбранных.
      ctx.fillStyle = labelInk;
      ctx.font = '700 8px Consolas, "Courier New", monospace';
      ctx.textBaseline = 'top';
      ctx.fillText(
        `${NODE_COUNT} NODES · ${TOTAL_BANDS} BANDS · SEL ${selCount}`,
        4,
        2
      );

      animationRef.current = requestAnimationFrame(draw);
    };

    animationRef.current = requestAnimationFrame(draw);
    return () => {
      if (animationRef.current) cancelAnimationFrame(animationRef.current);
    };
  }, [getSnapshot, nodeSelection, theme]);

  return <canvas ref={canvasRef} className="widget-canvas" aria-label="Equalizer spectrograph" />;
};
