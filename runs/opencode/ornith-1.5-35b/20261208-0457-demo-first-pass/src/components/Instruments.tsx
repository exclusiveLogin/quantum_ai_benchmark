/** Приборы: ЭКЛАЛАЙЗЕР-СПЕКТРОГРАФ (полос = узлов×6 по глубине, группы по узлам) и ЛОКУС энергии
 *  (эллипс 1σ на узел из моментов облака) — оба от геометрии сцены, не от осциллографа/частоты.
 *  Плюс виджеты НАГРУЗКА ЯДРА (дуга) и СПЕКТР ЧАСТОТ (столбики). ЭКЛАЛАЙЗЕР и ЛОКУС — в отдельных канвасах, друг под другом; виджеты — вертикально. */

import { useEffect, useRef } from 'react';
import { useStore, resolveActive, resolveAccent } from '../store';
import { useSceneRef } from './SceneContext';

export function Instruments() {
  const { state } = useStore();
  /** Стабильный реф на движок. Читаем .current в каждом кадре rAF — а не в теле рендера: сцена
   *  создаётся мутацией рефа (без re-render), поэтому захваченное из рендера значение старит и приборы
   *  видят сцену только после следующего state-изменения. */
  const sceneRef = useSceneRef();
  /** Отдельные канвасы для ЭКЛАЛАЙЗЕР и ЛОКУС — каждый во всю ширину, друг под другом (settings.json
   *  widgets.columns=1). Раньше оба рисовались в one-canvas с наложением → визуальный хаос. */
  const eqCanvasRef = useRef<HTMLCanvasElement>(null);
  const locusCanvasRef = useRef<HTMLCanvasElement>(null);
  // пик-холд эквалайзера: [узел][бин глубины] — растёт мгновенно, затухает медленно
  const eqPeak = useRef<number[][]>(Array.from({ length: Math.max(1, state.nodes.length) }, () => new Array<number>(6).fill(0)));
  const nodeCount = state.nodes.length;

  useEffect(() => {
    // сброс пик-холда при смене числа узлов
    eqPeak.current = Array.from({ length: nodeCount }, () => new Array<number>(6).fill(0));
  }, [nodeCount]);

  /** Буферы канвасов = размер дисплея (дефолт 300×150 → размытие эквалайзера/локуса). Ресайз-следим. */
  useEffect(() => {
    const sync = (canvas: HTMLCanvasElement | null) => { if (!canvas) return; canvas.width = Math.round(canvas.clientWidth); canvas.height = Math.round(canvas.clientHeight); };
    sync(eqCanvasRef.current); sync(locusCanvasRef.current);
    const ro = new ResizeObserver(() => { sync(eqCanvasRef.current); sync(locusCanvasRef.current); });
    if (eqCanvasRef.current) ro.observe(eqCanvasRef.current);
    if (locusCanvasRef.current) ro.observe(locusCanvasRef.current);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const eqCanvas = eqCanvasRef.current!;
    const eqCtx = eqCanvas.getContext('2d')!;
    const locusCanvas = locusCanvasRef.current!;
    const locusCtx = locusCanvas.getContext('2d')!;
    let raf = 0;
    const loop = () => {
      const scene = sceneRef.current; // свежее в каждом кадре (сцена создаётся мутацией рефа)
      if (!scene) { raf = requestAnimationFrame(loop); return; }
      const eqW = eqCanvas.width, eqH = eqCanvas.height;
      eqCtx.clearRect(0, 0, eqW, eqH);
      const locW = locusCanvas.width, locH = locusCanvas.height;
      locusCtx.clearRect(0, 0, locW, locH);

      const nodeHues = state.nodes.map((n) => n.hue);
      // подсветка — «активные» узлы: пресет-свечение + фокус клика (selectionDrivesPulsation).
      const active = [...resolveActive(state)];
      // ЭКЛАЛАЙЗЕР-СПЕКТРОГРАФ: весь канвас — полосы по узлам и бинам глубины
      drawEQ(eqCtx, scene.eqHistogram(), nodeHues, eqW, eqH, eqPeak.current, active, nodeCount);
      // ЛОКУС энергии — весь канвас: эллипсы 1σ + ядра по энергии
      drawLocus(locusCtx, scene.locus(), locW, locH, active);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [sceneRef, state.nodes, state.selectedNodes, state.litNodes]);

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
    const active = [...resolveActive(state)];
    const accent = resolveAccent(state); // виджеты красятся в акцент (accentControl.bindsTo: widgets)
    const drawLoad = () => { if (!loadW.current || !sceneRef.current) return; drawLoadWidget(loadW.current.getContext('2d')!, state.nodes, accent, state.sliders.pulseHz); };
    const drawSpec = () => { if (!specW.current || !sceneRef.current) return; drawSpectrumWidget(specW.current.getContext('2d')!, state.nodes, state.channels, active, state.sliders.pulseHz); };
    let raf = 0;
    const loop = () => { drawLoad(); drawSpec(); raf = requestAnimationFrame(loop); };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [state.nodes, state.channels, state.selectedNodes, state.litNodes, state.sliders.pulseHz]);

  return (
    <section className="zone instruments">
      <h2 className="zone-title">Датчики • SENSORS</h2>
      {/* датчики — друг под другом, каждый во всю ширину (settings.json widgets.columns=1) */}
      <div className="sensor-stack">
        <canvas ref={eqCanvasRef} className="instrument-main" aria-label="эквалайзер-спектрограф" />
        <canvas ref={locusCanvasRef} className="locus-canvas" aria-label="локус энергии" />
      </div>
      {/* виджеты — вертикально, каждый во всю ширину */}
      <div className="widget-col">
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

/** Виджет НАГРУЗКА ЯДРА — дуга-индикатор (CLICK-MAP «дуга»): полукруг, заполнение = средняя нагрузка
 *  узлов, стрелка по краю, процент в центре. Пульсация от pulseHz — виджет «оживает» на слайдере
 *  частоты импульсов (ACCEPTANCE п.15). */
function drawLoadWidget(ctx: CanvasRenderingContext2D, nodes: { load: number; hue: number }[], accent: string, pulseHz: number): void {
  const w = ctx.canvas.width, h = ctx.canvas.height;
  ctx.clearRect(0, 0, w, h);
  const t = performance.now() / 1000;
  let total = 0;
  for (let i = 0; i < nodes.length; i++) total += nodes[i].load;
  const avg = total / nodes.length;
  // лёгкий пульс темпом импульсов — виджет «оживает» на слайдере частоты (ACCEPTANCE п.15)
  const pulse = 1 + 0.08 * Math.sin(t * pulseHz * Math.PI * 2);
  const val = Math.min(1, avg * pulse); // доля заполнения дуги
  // полукруг: центр внизу, дуга от 180° до 360°
  const cx = w / 2, cy = h - 6;
  const R = Math.max(6, Math.min(w, h) * 0.78);
  const lw = Math.max(3, R * 0.18); // широкая полоса — дуга читается, а не нить
  const a = accent || '#00f0ff';
  const ahue = accentHue(a);
  // дорожка дуги — приглушённый насыщенный акцент (определяет форму и сам индикатор)
  ctx.strokeStyle = `hsla(${ahue}, 45%, 45%, 0.6)`; ctx.lineWidth = lw;
  ctx.beginPath(); ctx.arc(cx, cy, R, Math.PI, 2 * Math.PI); ctx.stroke();
  // заполнение дуги — акцент со свечением, до текущей нагрузки
  ctx.strokeStyle = a; ctx.shadowColor = a; ctx.shadowBlur = 6; ctx.lineWidth = lw;
  const sweepEnd = Math.PI + Math.PI * val;
  ctx.beginPath(); ctx.arc(cx, cy, R, Math.PI, sweepEnd); ctx.stroke();
  ctx.shadowBlur = 0;
  // деления (0/25/50/75/100) — радиальные черты по краю дуги
  ctx.strokeStyle = `hsla(${ahue}, 80%, 62%, 0.85)`; ctx.lineWidth = 1.5;
  for (let k = 0; k <= 4; k++) {
    const ang = Math.PI + Math.PI * (k / 4);
    const x1 = cx + R * Math.cos(ang), y1 = cy + R * Math.sin(ang);
    const x2 = cx + (R - lw - 5) * Math.cos(ang), y2 = cy + (R - lw - 5) * Math.sin(ang);
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
  }
  // стрелка из центра к краю заполнения
  const nx = cx + R * Math.cos(sweepEnd), ny = cy + R * Math.sin(sweepEnd);
  ctx.strokeStyle = 'rgba(230,240,250,0.9)'; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(nx, ny); ctx.stroke();
  ctx.fillStyle = a; ctx.beginPath(); ctx.arc(nx, ny, Math.max(2, R * 0.05), 0, Math.PI * 2); ctx.fill();
  // ядро в центре
  ctx.fillStyle = a; ctx.beginPath(); ctx.arc(cx, cy, Math.max(2, R * 0.08), 0, Math.PI * 2); ctx.fill();
  // процент по центру — цвет акцента
  const fontSize = Math.max(8, R * 0.24);
  ctx.fillStyle = a; ctx.font = `${fontSize}px monospace`;
  const prevAlign = ctx.textAlign;
  ctx.textAlign = 'center';
  ctx.fillText(`${Math.round(val * 100)}%`, cx, cy - R * 0.12);
  ctx.textAlign = prevAlign;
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

/** Hue (0..360) из hex-цвета (#rrggbb) — для приглушённых оттенков акцента на дуге НАГРУЗКИ. */
function accentHue(hex: string): number {
  const s = (hex || '#00f0ff').replace('#', '');
  const r = parseInt(s.substring(0, 2), 16) / 255;
  const g = parseInt(s.substring(2, 4), 16) / 255;
  const b = parseInt(s.substring(4, 6), 16) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d !== 0) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60; if (h < 0) h += 360;
  }
  return h;
}
