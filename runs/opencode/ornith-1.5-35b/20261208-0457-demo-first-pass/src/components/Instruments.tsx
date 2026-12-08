/** Приборы: ЭКЛАЛАЙЗЕР-СПЕКТРОГРАФ (полос = узлов×6 по глубине, группы по узлам) и ЛОКУС энергии
 *  (эллипс 1σ на узел из моментов облака) — оба от геометрии сцены, не от осциллографа/частоты.
 *  Плюс виджеты НАГРУЗКА ЯДРА и СПЕКТР ЧАСТОТ (группы = число узлов, цвет узла). Единый rAF-loop рисует всё. */

import { useEffect, useRef } from 'react';
import { useStore } from '../store';
import { useScene } from './SceneContext';

export function Instruments() {
  const { state } = useStore();
  const scene = useScene();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  // пик-холд эквалайзера: [узел][бин глубины] — растёт мгновенно, затухает медленно
  const eqPeak = useRef<number[][]>(Array.from({ length: Math.max(1, state.nodes.length) }, () => new Array<number>(6).fill(0)));
  const nodeCount = state.nodes.length;

  useEffect(() => {
    // сброс пик-холда при смене числа узлов
    eqPeak.current = Array.from({ length: nodeCount }, () => new Array<number>(6).fill(0));
  }, [nodeCount]);

  /** Буфер instrument-main = размер дисплея (дефолт 300×150 → размытие эквалайзера/локуса). Ресайз-следим. */
  useEffect(() => {
    const canvas = canvasRef.current; if (!canvas) return;
    const sync = () => { canvas.width = Math.round(canvas.clientWidth); canvas.height = Math.round(canvas.clientHeight); };
    sync();
    const ro = new ResizeObserver(sync); ro.observe(canvas);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current!;
    const ctx = canvas.getContext('2d')!;
    let raf = 0;
    const loop = () => {
      const w = canvas.width, h = canvas.height;
      ctx.clearRect(0, 0, w, h);
      if (!scene) { raf = requestAnimationFrame(loop); return; }

      const nodeHues = state.nodes.map((n) => n.hue);
      // ЭКЛАЛАЙЗЕР-СПЕКТРОГРАФ: верхняя half — полосы по узлам и бинам глубины
      drawEQ(ctx, scene.eqHistogram(), nodeHues, w, h * 0.48, eqPeak.current, state.selectedNodes, nodeCount);
      // ЛОКУС энергии: нижняя half — эллипсы 1σ + ядра по энергии
      drawLocus(ctx, scene.locus(), w, h * 0.52, state.selectedNodes);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [scene, state.nodes, state.selectedNodes]);

  const loadW = useRef<HTMLCanvasElement>(null);
  const specW = useRef<HTMLCanvasElement>(null);

  /** Буфер виджетов = размер дисплея (дефолт 300×150 → размытие). Ресайз-следим за каждым. */
  useEffect(() => {
    const sync = (canvas: HTMLCanvasElement | null) => { if (!canvas) return; canvas.width = Math.round(canvas.clientWidth); canvas.height = Math.round(canvas.clientHeight); };
    sync(loadW.current); sync(specW.current);
    const ro = new ResizeObserver(() => { sync(loadW.current); sync(specW.current); });
    if (loadW.current) ro.observe(loadW.current);
    if (specW.current) ro.observe(specW.current);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const drawLoad = () => { if (!loadW.current || !scene) return; drawLoadWidget(loadW.current.getContext('2d')!, state.nodes, state.selectedNodes, state.sliders.pulseHz); };
    const drawSpec = () => { if (!specW.current || !scene) return; drawSpectrumWidget(specW.current.getContext('2d')!, state.nodes, state.channels, state.selectedNodes, state.sliders.pulseHz); };
    let raf = 0;
    const loop = () => { drawLoad(); drawSpec(); raf = requestAnimationFrame(loop); };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [state.nodes, state.channels, state.selectedNodes, state.sliders.pulseHz]);

  return (
    <section className="zone instruments">
      <h2 className="zone-title">Датчики • SENSORS</h2>
      <canvas ref={canvasRef} className="instrument-main" />
      <div className="widget-row">
        <canvas ref={loadW} className="widget-canvas" aria-label="нагрузка ядра" />
        <canvas ref={specW} className="widget-canvas" aria-label="спекр частот" />
      </div>
    </section>
  );
}

/** Эквалайзер: по узлу — 6 бинов глубины (0 = ближние), группы окрашены по узлам, пик-холд. */
function drawEQ(ctx: CanvasRenderingContext2D, hist: number[][], hues: number[], w: number, h: number, peak: number[][], selected: number[], nodeCount: number): void {
  ctx.fillStyle = 'rgba(120,140,160,0.14)'; ctx.fillRect(0, 0, w, h);
  const groupW = w / nodeCount;
  const bins = 6;
  for (let n = 0; n < nodeCount; n++) {
    const hue = hues[n];
    const sel = selected.includes(n);
    const barW = groupW / (bins + 1);
    for (let b = 0; b < bins; b++) {
      const v = hist[n]?.[b] ?? 0;
      // пик-холд: растёт мгновенно, затухает медленно
      peak[n][b] = v > peak[n][b] ? v : peak[n][b] * 0.985;
      const bh = peak[n][b] * (h - 6);
      const x = groupW * n + barW * (b + 1);
      const y = h - bh;
      ctx.fillStyle = `hsla(${hue % 360}, 85%, ${sel ? 62 : 52}%, ${sel ? 0.95 : 0.75})`;
      if (sel) { ctx.shadowColor = `hsla(${hue % 360}, 90%, 60%, 0.6)`; ctx.shadowBlur = 5; } else ctx.shadowBlur = 0;
      ctx.fillRect(x, y, barW - 1, bh);
    }
  }
  ctx.shadowBlur = 0;
  ctx.fillStyle = 'rgba(150,165,180,0.5)'; ctx.font = '9px monospace';
  ctx.fillText('EQ · БЛИЖЕ → ДАЛЬШЕ', 4, 11);
  ctx.fillText(`${nodeCount} NODES · ${bins * nodeCount} BANDS · SEL ${selected.length}`, 4, h - 3);
}

/** Локус: по узлу — эллипс 1σ (центроид/полуоси/наклон) + ядро √(энергия). Координаты относительно
 *  общего центроида облака, единый масштаб по осям (форма не искажается); выбор по индексу узла. */
function drawLocus(ctx: CanvasRenderingContext2D, L: { points: { cx: number; cy: number; rx: number; ry: number; tilt: number; energy: number; hue: number }[]; totalEnergy: number }, w: number, h: number, selected: number[]): void {
  ctx.fillStyle = 'rgba(120,140,160,0.14)'; ctx.fillRect(0, 0, w, h);
  const pts = L.points;
  // общий centроид облака (относительно него рисуем — единый масштаб)
  let gcx = 0, gcy = 0;
  for (const p of pts) { gcx += p.cx; gcy += p.cy; }
  gcx = pts.length ? gcx / pts.length : w / 2;
  gcy = pts.length ? gcy / pts.length : h / 2;
  // максимальный разброс для единого масштаба (шар остаётся шаром)
  let range = 1;
  for (const p of pts) { range = Math.max(range, Math.abs(p.cx - gcx), Math.abs(p.cy - gcy), p.rx, p.ry); }
  const s = Math.min(w, h) / (range * 2.4);
  const maxE = Math.max(1, ...pts.map((p) => p.energy));
  // кривая по centроидам в порядке узлов
  ctx.strokeStyle = 'rgba(150,165,180,0.3)'; ctx.lineWidth = 1;
  ctx.beginPath();
  pts.forEach((p, i) => { const px = w / 2 + (p.cx - gcx) * s, py = h / 2 + (p.cy - gcy) * s; i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py); });
  ctx.stroke();
  pts.forEach((p, i) => {
    const sel = selected.includes(i);
    const px = w / 2 + (p.cx - gcx) * s, py = h / 2 + (p.cy - gcy) * s;
    ctx.save();
    ctx.translate(px, py); ctx.rotate(p.tilt);
    ctx.strokeStyle = `hsla(${p.hue % 360}, 85%, 55%, ${sel ? 0.9 : 0.5})`;
    ctx.lineWidth = sel ? 1.5 : 1;
    if (sel) { ctx.shadowColor = `hsla(${p.hue % 360}, 90%, 60%, 0.6)`; ctx.shadowBlur = 6; }
    ctx.beginPath(); ctx.ellipse(0, 0, Math.max(1, p.rx * s), Math.max(1, p.ry * s), 0, 0, Math.PI * 2); ctx.stroke();
    ctx.shadowBlur = 0;
    const r = Math.sqrt(p.energy / maxE) * s * 3;
    ctx.fillStyle = `hsla(${p.hue % 360}, 85%, 60%, ${sel ? 0.95 : 0.7})`;
    ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  });
  ctx.fillStyle = 'rgba(150,165,180,0.5)'; ctx.font = '9px monospace';
  ctx.fillText(`${pts.length} NODES · LOCUS · ΣE ${L.totalEnergy.toFixed(1)}`, 4, h - 3);
}

/** Виджет НАГРУЗКА ЯДРА: сегменты = число узлов, цвет узла, длина = нагрузка, стрелка — общая. */
function drawLoadWidget(ctx: CanvasRenderingContext2D, nodes: { load: number; hue: number }[], selected: number[], pulseHz: number): void {
  const w = ctx.canvas.width, h = ctx.canvas.height;
  ctx.clearRect(0, 0, w, h);
  const t = performance.now() / 1000;
  const segW = w / nodes.length;
  let total = 0;
  for (let i = 0; i < nodes.length; i++) {
    const load = nodes[i].load * (1 + 0.06 * Math.sin(t * pulseHz * Math.PI * 2 + i));
    total += load;
    const bh = load * (h - 8);
    ctx.fillStyle = `hsla(${nodes[i].hue % 360}, 85%, 58%, ${selected.includes(i) ? 0.95 : 0.7})`;
    if (selected.includes(i)) { ctx.shadowColor = `hsla(${nodes[i].hue % 360}, 90%, 60%, 0.5)`; ctx.shadowBlur = 4; } else ctx.shadowBlur = 0;
    ctx.fillRect(segW * i + 1, h - bh, segW - 2, bh);
  }
  ctx.shadowBlur = 0;
  const avg = total / nodes.length;
  ctx.strokeStyle = 'rgba(220,230,240,0.7)'; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(0, h - avg * (h - 8)); ctx.lineTo(w, h - avg * (h - 8)); ctx.stroke();
}

/** Виджет СПЕКТР ЧАСТОТ: группы = число узлов, цвет узла, макушка = цвет канала, темп от load×pulseHz. */
function drawSpectrumWidget(ctx: CanvasRenderingContext2D, nodes: { load: number; hue: number }[], channels: { color: string }[], selected: number[], pulseHz: number): void {
  const w = ctx.canvas.width, h = ctx.canvas.height;
  ctx.clearRect(0, 0, w, h);
  const t = performance.now() / 1000;
  const groupW = w / nodes.length;
  for (let i = 0; i < nodes.length; i++) {
    const tempo = nodes[i].load * pulseHz;
    const v = 0.3 + 0.7 * Math.abs(Math.sin(t * tempo * Math.PI * 2 + i)) * nodes[i].load;
    const bh = v * (h - 6);
    const baseHue = nodes[i].hue;
    // макушка — цвет канала (CH1/CH2)
    const chColor = channels[i % channels.length]?.color ?? '#00f0ff';
    const g = ctx.createLinearGradient(0, h, 0, h - bh);
    g.addColorStop(0, `hsla(${baseHue % 360}, 85%, 55%, ${selected.includes(i) ? 0.95 : 0.7})`);
    g.addColorStop(1, chColor);
    ctx.fillStyle = g;
    if (selected.includes(i)) { ctx.shadowColor = chColor; ctx.shadowBlur = 4; } else ctx.shadowBlur = 0;
    ctx.fillRect(groupW * i + 1, h - bh, groupW - 2, bh);
  }
  ctx.shadowBlur = 0;
}
