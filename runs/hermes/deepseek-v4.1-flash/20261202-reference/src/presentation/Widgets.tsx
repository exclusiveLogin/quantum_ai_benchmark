import { useEffect, useRef } from 'react';
import type { SceneEngine } from '../domain/engine';
import type { NodeRec } from '../domain/types';

const nodeHue = (n: NodeRec, light: boolean, alpha = 1): string =>
  `hsl(${n.hue} 88% ${light ? 42 : 62}% / ${alpha})`;

const paint = (canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D): { w: number; h: number } => {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  return { w, h };
};

const theme = (canvas: HTMLCanvasElement): Record<string, string> => {
  const cs = getComputedStyle(canvas);
  const get = (k: string, fb: string): string => cs.getPropertyValue(k).trim() || fb;
  return {
    line: get('--grid-line', get('--line', '#1b232e')),
    dim: get('--muted', '#7590a5'),
    text: get('--text', '#d7e3ee'),
  };
};

interface InstProps {
  nodes: NodeRec[];
  engine: SceneEngine | null;
  selected: number[];
  light: boolean;
}

/**
 * ЭКВАЛАЙЗЕР-СПЕКТРОГРАФ. Полос ровно `узлов × 6`, каждая в цвете своего узла.
 * Уровень — из данных узла (нагрузка × напряжение), а НЕ от осциллографа: привязки к «частоте
 * импульсов» нет. Пульсируют только ВЫБРАННЫЕ узлы (пресет + клик по узлу) — они подпрыгивают
 * своим цветом; остальные стоят по своим данным. Темп пульса фазы — темп самой сцены (её вращение).
 */
export function EqualizerSpectrograph({ nodes, engine, selected, light }: InstProps): JSX.Element {
  const ref = useRef<HTMLCanvasElement>(null);
  const perNode = 6;

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const bars = Math.max(1, nodes.length * perNode);
    const peaks = new Float32Array(bars);
    const isSel = (k: number): boolean => selected.includes(k);
    let raf = 0;

    const draw = (): void => {
      const { w, h } = paint(canvas, ctx);
      const { line, dim, text } = theme(canvas);
      const base = h - 13;
      const gap = 1.4;
      const bw = Math.max(2, (w - gap * (bars - 1)) / bars);
      const spin = engine ? engine.spinPhase : 0;
      const hist = engine ? engine.clusterDepthHistograms(perNode) : { counts: [] as number[][], max: 1 };
      const selCount = nodes.reduce((acc, _n, k) => acc + (isSel(k) ? 1 : 0), 0);

      ctx.strokeStyle = line;
      ctx.lineWidth = 1;
      for (const frac of [0.25, 0.5, 0.75]) {
        const y = base - (base - 8) * frac;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
        ctx.stroke();
      }

      for (let b = 0; b < bars; b++) {
        const k = Math.floor(b / perNode);
        const j = b % perNode;                      // бин 0 — ближние к камере ноты
        const node = nodes[k];
        const on = isSel(k);
        const count = hist.counts[k]?.[j] ?? 0;
        // высота = доля нот узла в этом слое глубины: подошёл ближе — полосы выросли
        const share = count / hist.max;
        const beat = on ? 0.94 + 0.08 * Math.sin(spin * 2.2 + k * 0.7 + j * 0.5) : 1;
        const level = Math.min(1, Math.max(count > 0 ? 0.06 : 0.015, share) * beat);
        const bh = 3 + level * (base - 12);
        const x = b * (bw + gap);
        const grad = ctx.createLinearGradient(0, base, 0, base - bh);
        grad.addColorStop(0, nodeHue(node, light, on ? 0.5 : 0.25));
        grad.addColorStop(1, nodeHue(node, light, on ? 1 : 0.6));
        ctx.fillStyle = grad;
        if (on) { ctx.shadowBlur = 7; ctx.shadowColor = nodeHue(node, light, 0.6) }
        ctx.fillRect(x, base - bh, bw, bh);
        ctx.shadowBlur = 0;

        const prev = peaks[b] ?? 0;
        const peak = level > prev ? level : prev * 0.97;
        peaks[b] = peak;
        ctx.fillStyle = nodeHue(node, light, on ? 0.9 : 0.35);
        ctx.fillRect(x, base - (3 + peak * (base - 12)) - 1.5, bw, 1.5);
      }

      ctx.font = '600 8px Consolas, ui-monospace, monospace';
      ctx.textAlign = 'center';
      for (let k = 0; k < nodes.length; k++) {
        const centre = (k * perNode + perNode / 2) * (bw + gap) - gap / 2;
        ctx.fillStyle = nodeHue(nodes[k], light, isSel(k) ? 1 : 0.3);
        ctx.fillText(isSel(k) ? '▮' : '▍', centre, h - 3);
      }
      ctx.textAlign = 'left';
      ctx.fillStyle = text;
      ctx.fillText('EQ', 1, 9);
      ctx.textAlign = 'right';
      ctx.fillStyle = dim;
      ctx.fillText(`${nodes.length}N · SEL ${selCount}`, w - 1, 9);
      // подпись смысла столбиков — внизу слева, чтобы не наезжать на верхнюю строку
      ctx.font = '600 7px Consolas, ui-monospace, monospace';
      ctx.textAlign = 'left';
      ctx.fillText('БЛИЖЕ→ДАЛЬШЕ', 1, h - 2);
      raf = requestAnimationFrame(draw);
    };

    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [nodes, engine, selected, light]);

  return (
    <canvas id="qnc-eq" className="widget__canvas" ref={ref} aria-label="Эквалайзер-спектрограф"
      data-bars={nodes.length * perNode} data-node-groups={nodes.length} data-selected={selected.length}
      data-source="depth-histogram" />
  );
}

/**
 * ЛОКУС РАСПРЕДЕЛЕНИЯ ЭНЕРГИИ — математическая модель того, что в окне.
 * Для каждого кластера узла берутся ФАКТИЧЕСКИЕ моменты облака частиц из последнего кадра:
 * центроид, σ и ковариация (→ эллипс 1σ с наклоном главной оси), число частиц и суммарная энергия
 * узла (нагрузка × напряжение × частицы). Цвет — цвет узла, размер ядра — √(энергия), выбранные
 * узлы подсвечены. Масштаб единый по обеим осям: форма не искажается.
 */
export function EnergyLocus({ nodes, engine, selected, light }: InstProps): JSX.Element {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    let raf = 0;

    const draw = (): void => {
      const { w, h } = paint(canvas, ctx);
      const { line, dim } = theme(canvas);
      const stats = engine ? engine.clusterStats() : [];
      if (stats.length === 0) {
        raf = requestAnimationFrame(draw);
        return;
      }
      const maxEnergy = Math.max(1e-6, ...stats.map((s) => s.energy));
      const totalEnergy = stats.reduce((a, s) => a + s.energy, 0);

      // авто-подгонка: облако (центроид ± 2σ) вписываем ОДНИМ масштабом, чтобы форма не искажалась
      const xs: number[] = [], ys: number[] = [];
      stats.forEach((s) => {
        const a = Math.sqrt(Math.max(0, s.cov.xx));
        const b = Math.sqrt(Math.max(0, s.cov.yy));
        xs.push(s.cx - 2 * a, s.cx + 2 * a);
        ys.push(s.cy - 2 * b, s.cy + 2 * b);
      });
      const bx = Math.max((Math.max(...xs) - Math.min(...xs)) / 2, 0.35);
      const by = Math.max((Math.max(...ys) - Math.min(...ys)) / 2, 0.35);
      const midX = (Math.max(...xs) + Math.min(...xs)) / 2;
      const midY = (Math.max(...ys) + Math.min(...ys)) / 2;
      const scale = Math.min((w / 2 - 8) / bx, (h / 2 - 10) / by);
      const px = (x: number): number => w / 2 + (x - midX) * scale;
      const py = (y: number): number => h / 2 + (y - midY) * scale;

      ctx.strokeStyle = line;
      ctx.lineWidth = 1;
      for (const k of [0.45, 0.75, 1]) {
        ctx.beginPath();
        ctx.ellipse(w / 2, h / 2, (w / 2 - 6) * k, (h / 2 - 9) * k, 0, 0, Math.PI * 2);
        ctx.stroke();
      }

      // эллипсы 1σ по ковариации: главная ось (θ) и полуоси √λ
      stats.forEach((s, k) => {
        const node = nodes[k];
        if (!node) return;
        const tr = s.cov.xx + s.cov.yy;
        const det = Math.max(0, s.cov.xx * s.cov.yy - s.cov.xy * s.cov.xy);
        const disc = Math.max(0, (tr * tr) / 4 - det);
        const l1 = tr / 2 + Math.sqrt(disc);
        const l2 = Math.max(0, tr / 2 - Math.sqrt(disc));
        const theta = 0.5 * Math.atan2(2 * s.cov.xy, s.cov.xx - s.cov.yy);
        const a1 = Math.max(0.7, Math.sqrt(l1) * scale);
        const b1 = Math.max(0.5, Math.sqrt(l2) * scale);
        const e = s.energy / maxEnergy;
        const on = selected.includes(k) || s.active;

        ctx.save();
        ctx.beginPath();
        ctx.ellipse(px(s.cx), py(s.cy), a1, b1, theta, 0, Math.PI * 2);
        ctx.setLineDash([4, 4]);
        ctx.lineWidth = 1;
        ctx.strokeStyle = nodeHue(node, light, on ? 0.85 : 0.4);
        ctx.stroke();
        ctx.setLineDash([]);
        const fill = ctx.createRadialGradient(px(s.cx), py(s.cy), 0, px(s.cx), py(s.cy), Math.max(a1, b1));
        fill.addColorStop(0, nodeHue(node, light, 0.34 * (0.4 + 0.6 * e)));
        fill.addColorStop(1, nodeHue(node, light, 0));
        ctx.fillStyle = fill;
        ctx.fill();
        ctx.restore();
      });

      // локус по центроидам в порядке узлов
      if (stats.length >= 2) {
        ctx.beginPath();
        ctx.moveTo(px(stats[0].cx), py(stats[0].cy));
        for (let a = 1; a < stats.length - 1; a++) {
          const mx = (px(stats[a].cx) + px(stats[a + 1].cx)) / 2;
          const my = (py(stats[a].cy) + py(stats[a + 1].cy)) / 2;
          ctx.quadraticCurveTo(px(stats[a].cx), py(stats[a].cy), mx, my);
        }
        ctx.lineTo(px(stats[stats.length - 1].cx), py(stats[stats.length - 1].cy));
        ctx.strokeStyle = dim;
        ctx.globalAlpha = 0.5;
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.globalAlpha = 1;
      }

      // ядра: размер √(энергия), цвет — цвет узла, выбранные светятся
      stats.forEach((s, k) => {
        const node = nodes[k];
        if (!node) return;
        const on = selected.includes(k) || s.active;
        const r = 1.3 + 3.4 * Math.sqrt(s.energy / maxEnergy);
        if (on) { ctx.shadowBlur = 9; ctx.shadowColor = nodeHue(node, light, 0.8) }
        ctx.fillStyle = nodeHue(node, light, on ? 1 : 0.75);
        ctx.beginPath();
        ctx.arc(px(s.cx), py(s.cy), r, 0, Math.PI * 2);
        ctx.fill();
        ctx.shadowBlur = 0;
      });

      ctx.font = '600 8px Consolas, ui-monospace, monospace';
      ctx.textAlign = 'right';
      ctx.fillStyle = dim;
      ctx.fillText(`${nodes.length} NODES · LOCUS · ΣE ${totalEnergy.toFixed(1)}V`, w - 1, 9);
      raf = requestAnimationFrame(draw);
    };

    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [nodes, engine, selected, light]);

  return (
    <canvas id="qnc-locus" className="widget__canvas" ref={ref} aria-label="Локус распределения энергии"
      data-dots={nodes.length} data-node-groups={nodes.length} data-selected={selected.length} />
  );
}
