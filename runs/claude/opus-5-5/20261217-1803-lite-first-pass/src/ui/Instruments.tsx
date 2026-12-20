import { useRef } from 'react';
import { rgba } from '../engine/color';
import { gridColor, themed, useCanvasLoop } from './canvas';
import type { LiveState } from './live';

/**
 * Осциллограф: второй canvas, сетка, два канала (CH1 импульсы — частые пики с частотой импульсов,
 * CH2 энергия ядра — медленная волна от нагрузки ядра), скользящее окно ~3 с и горизонтальный
 * градиентный шлейф затухания («ЭПТ-луч»).
 */
export function Oscilloscope({ live, title }: { live: LiveState; title: string }) {
  const buf = useRef<{ t: number[]; c1: number[]; c2: number[]; last: number }>({ t: [], c1: [], c2: [], last: 0 });
  const ref = useCanvasLoop((ctx, w, h, t) => {
    const b = buf.current;
    const windowSec = 3;
    const rate = 90;
    if (!b.last) b.last = t;
    // Сэмплируем фиксированным шагом, фазу импульсов накапливаем — смена частоты не рвёт линию.
    while (b.last < t) {
      b.last += 1 / rate;
      const ph = (b.t.length ? b.t[b.t.length - 1] : 0) + live.pulseHz / rate;
      const frac = ph - Math.floor(ph);
      const c1 = Math.exp(-frac * 10) * 0.85 + 0.06 * Math.sin(b.last * 47) + 0.04 * (Math.random() - 0.5);
      const c2 = 0.35 + 0.28 * live.preset.coreLoad * (Math.sin(b.last * 1.3) + 0.4 * Math.sin(b.last * 0.47 + 1));
      b.t.push(ph);
      b.c1.push(c1);
      b.c2.push(c2);
      if (b.t.length > windowSec * rate) {
        b.t.shift();
        b.c1.shift();
        b.c2.shift();
      }
    }
    ctx.strokeStyle = gridColor(live.theme);
    ctx.lineWidth = 1;
    for (let i = 1; i < 10; i++) {
      const x = Math.round((w * i) / 10) + 0.5;
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
    }
    for (let i = 1; i < 4; i++) {
      const y = Math.round((h * i) / 4) + 0.5;
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
    }
    const chans = live.data.channels;
    const series = [b.c1, b.c2];
    chans.forEach((ch, k) => {
      const s = series[k];
      if (!s || s.length < 2) return;
      const col = themed(ch.color, live.theme);
      const grad = ctx.createLinearGradient(0, 0, w, 0);
      grad.addColorStop(0, rgba(col, 0));
      grad.addColorStop(0.6, rgba(col, 0.45));
      grad.addColorStop(1, rgba(col, 1));
      ctx.strokeStyle = grad;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      const n = windowSec * 90;
      const off = n - s.length;
      for (let i = 0; i < s.length; i++) {
        const x = ((i + off) / (n - 1)) * w;
        const y = h - 6 - s[i] * (h - 12);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
      const yHead = h - 6 - s[s.length - 1] * (h - 12);
      const g = ctx.createRadialGradient(w - 2, yHead, 0, w - 2, yHead, 7);
      g.addColorStop(0, rgba(col, 0.9));
      g.addColorStop(1, rgba(col, 0));
      ctx.fillStyle = g;
      ctx.fillRect(w - 10, yHead - 8, 12, 16);
    });
  });
  return (
    <div className="panel scope-panel">
      <h2 className="zone-title">{title}</h2>
      <canvas ref={ref} className="scope" data-testid="scope" />
      <div className="legend">
        {live.data.channels.map((c) => (
          <span key={c.id} className="legend-item" style={{ color: c.color }}>
            <span className="legend-swatch" style={{ background: c.color }} aria-hidden />
            {c.label}
          </span>
        ))}
      </div>
    </div>
  );
}

/**
 * ЭКВАЛАЙЗЕР-СПЕКТРОГРАФ: полос = узлов × 6, группы по узлам в их цвете. Столбик — доля частиц
 * узла в слое глубины (бин 0 — ближе к камере), нормировка на общий максимум. Источник — гистограммы
 * движка, поэтому вращение, наклон и морфинг двигают полосы; частота импульсов сюда не входит.
 * Выбранные узлы подсвечены и «дышат» темпом вращения сцены. Пик-холд, шкала 25/50/75 %.
 */
export function Equalizer({ live, title, axis }: { live: LiveState; title: string; axis: string }) {
  const lv = useRef<Float32Array | null>(null);
  const pk = useRef<Float32Array | null>(null);
  const pkAge = useRef<Float32Array | null>(null);
  const capRef = useRef<HTMLSpanElement | null>(null);
  const boxRef = useRef<HTMLDivElement | null>(null);
  const lastT = useRef(0);
  const ref = useCanvasLoop((ctx, w, h, t) => {
    const st = live.engine?.stats;
    const nodes = live.data.nodes;
    const N = nodes.length;
    const per = live.data.core.instruments.eqBarsPerNode;
    const bands = N * per;
    const dt = Math.min(0.1, lastT.current ? t - lastT.current : 0.016);
    lastT.current = t;
    if (!lv.current || lv.current.length !== bands) {
      lv.current = new Float32Array(bands);
      pk.current = new Float32Array(bands);
      pkAge.current = new Float32Array(bands);
    }
    const L = lv.current, P = pk.current!, A = pkAge.current!;
    let max = 1;
    if (st) for (let i = 0; i < st.depthHist.length; i++) max = Math.max(max, st.depthHist[i]);
    const labelH = 12;
    const H = h - labelH - 2;
    ctx.strokeStyle = gridColor(live.theme);
    ctx.lineWidth = 1;
    ctx.setLineDash([2, 3]);
    for (const q of [0.25, 0.5, 0.75]) {
      const y = Math.round(H - q * (H - 4)) + 0.5;
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
    }
    ctx.setLineDash([]);
    const gap = 4;
    const groupW = (w - gap * (N - 1)) / N;
    const barW = Math.max(1, groupW / per - 1);
    const anySel = live.selected.size > 0;
    let total = 0;
    for (let k = 0; k < N; k++) {
      const col = themed(nodes[k].hue, live.theme);
      const sel = live.selected.has(k);
      const breath = sel ? 1 + 0.08 * Math.sin((st?.spin ?? t) * 4 + k) : 1;
      for (let b = 0; b < per; b++) {
        const idx = k * per + b;
        const target = st ? st.depthHist[k * st.bins + b] / max : 0;
        L[idx] += (target - L[idx]) * (1 - Math.exp(-dt * 10));
        const v = Math.min(1, L[idx] * breath);
        total += L[idx];
        if (v >= P[idx]) { P[idx] = v; A[idx] = 0; } else { A[idx] += dt; if (A[idx] > 0.6) P[idx] = Math.max(v, P[idx] - dt * 0.45); }
        const x = k * (groupW + gap) + b * (barW + 1);
        const bh = v * (H - 4);
        const alpha = anySel && !sel ? 0.32 : sel ? 1 : 0.78;
        const g = ctx.createLinearGradient(0, H, 0, H - bh);
        g.addColorStop(0, rgba(col, alpha * 0.45));
        g.addColorStop(1, rgba(col, alpha));
        ctx.fillStyle = g;
        if (sel && live.theme === 'dark') {
          ctx.shadowColor = rgba(col, 0.8);
          ctx.shadowBlur = 6;
        }
        ctx.fillRect(x, H - bh, barW, bh);
        ctx.shadowBlur = 0;
        ctx.fillStyle = rgba(col, Math.min(1, alpha + 0.1));
        ctx.fillRect(x, H - P[idx] * (H - 4) - 1.5, barW, 1.5);
      }
      ctx.fillStyle = rgba(col, anySel && !sel ? 0.45 : 1);
      ctx.font = '9px var(--mono, monospace)';
      ctx.textAlign = 'center';
      ctx.fillText(nodes[k].id.replace('NX-', ''), k * (groupW + gap) + groupW / 2, h - 2);
    }
    if (capRef.current) capRef.current.textContent = `${N} NODES · ${bands} BANDS · SEL ${live.selected.size}`;
    if (boxRef.current && st && st.frame % 6 === 0) {
      boxRef.current.dataset.bands = String(bands);
      boxRef.current.dataset.sel = String(live.selected.size);
      boxRef.current.dataset.total = total.toFixed(4);
    }
  });
  return (
    <div className="panel sensor eq-panel" ref={boxRef} data-testid="eq">
      <h2 className="zone-title">{title}</h2>
      <canvas ref={ref} className="sensor-canvas" />
      <div className="sensor-cap">
        <span>{axis}</span>
        <span ref={capRef} />
      </div>
    </div>
  );
}

/**
 * ЛОКУС РАСПРЕДЕЛЕНИЯ ЭНЕРГИИ: по каждому кластеру — центроид, ковариация и эллипс 1σ
 * (полуоси √λ, наклон главной оси), ядро радиусом √(E/Emax), где E = нагрузка × напряжение × частицы.
 * Масштаб единый по обеим осям; локус-кривая идёт по центроидам в порядке узлов.
 */
export function Locus({ live, title }: { live: LiveState; title: string }) {
  const capRef = useRef<HTMLSpanElement | null>(null);
  const boxRef = useRef<HTMLDivElement | null>(null);
  const ref = useCanvasLoop((ctx, w, h) => {
    const st = live.engine?.stats;
    if (!st) return;
    const nodes = live.data.nodes;
    const N = nodes.length;
    const s = Math.min(w, h) / 2.3;
    const ox = w / 2, oy = h / 2;
    ctx.strokeStyle = gridColor(live.theme);
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(0, oy + 0.5); ctx.lineTo(w, oy + 0.5); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(ox + 0.5, 0); ctx.lineTo(ox + 0.5, h); ctx.stroke();
    ctx.beginPath(); ctx.arc(ox, oy, s, 0, Math.PI * 2); ctx.stroke();
    const E: number[] = nodes.map((nd, k) => nd.load * nd.voltage * st.count[k]);
    const emax = Math.max(...E, 1e-6);
    const sumE = E.reduce((a, b) => a + b, 0);
    const accent = themed(live.accent, live.theme);
    ctx.strokeStyle = rgba(accent, 0.55);
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let k = 0; k < N; k++) {
      const x = ox + st.cx[k] * s, y = oy - st.cy[k] * s;
      if (k === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    const anySel = live.selected.size > 0;
    for (let k = 0; k < N; k++) {
      const col = themed(nodes[k].hue, live.theme);
      const sel = live.selected.has(k);
      const a = st.sxx[k], d = st.syy[k], b = st.sxy[k];
      const tr = (a + d) / 2;
      const disc = Math.sqrt(Math.max(0, ((a - d) / 2) ** 2 + b * b));
      const l1 = tr + disc, l2 = Math.max(0, tr - disc);
      const ang = 0.5 * Math.atan2(2 * b, a - d);
      const x = ox + st.cx[k] * s, y = oy - st.cy[k] * s;
      const alpha = anySel && !sel ? 0.3 : 1;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(-ang);
      ctx.beginPath();
      ctx.ellipse(0, 0, Math.sqrt(l1) * s, Math.sqrt(l2) * s, 0, 0, Math.PI * 2);
      ctx.fillStyle = rgba(col, (sel ? 0.22 : 0.09) * alpha);
      ctx.fill();
      ctx.strokeStyle = rgba(col, (sel ? 0.95 : 0.6) * alpha);
      ctx.lineWidth = sel ? 1.5 : 1;
      ctx.stroke();
      ctx.restore();
      const r = 2 + 6 * Math.sqrt(E[k] / emax);
      if (sel && live.theme === 'dark') {
        ctx.shadowColor = rgba(col, 0.9);
        ctx.shadowBlur = 10;
      }
      ctx.fillStyle = rgba(col, alpha);
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowBlur = 0;
    }
    if (capRef.current) capRef.current.textContent = `${N} NODES · LOCUS · ΣE ${sumE.toFixed(2)}`;
    if (boxRef.current && st.frame % 6 === 0) {
      boxRef.current.dataset.points = String(N);
      boxRef.current.dataset.sel = String(live.selected.size);
      boxRef.current.dataset.spread = Array.from(st.cx).map((v, k) => `${v.toFixed(2)},${st.cy[k].toFixed(2)}`).join(';');
    }
  });
  return (
    <div className="panel sensor locus-panel" ref={boxRef} data-testid="locus">
      <h2 className="zone-title">{title}</h2>
      <canvas ref={ref} className="sensor-canvas" />
      <div className="sensor-cap">
        <span>CENTROID · 1σ ELLIPSE · √E</span>
        <span ref={capRef} />
      </div>
    </div>
  );
}

/** Живая нагрузка узла: базовая нагрузка × режим ядра, дыхание с частотой импульсов. */
function liveLoad(live: LiveState, k: number, t: number): number {
  const nd = live.data.nodes[k];
  // Общая фаза дыхания с малым сдвигом по узлу: иначе при усреднении по узлам дыхание взаимно гасится.
  const breath = 1 + 0.1 * Math.sin(2 * Math.PI * live.pulseHz * 0.5 * t + k * 0.2);
  return Math.min(1, nd.load * (0.45 + live.preset.coreLoad) * breath);
}

/**
 * НАГРУЗКА ЯДРА: дуга из сегментов по числу узлов (цвет узла, длина — живая нагрузка узла),
 * стрелка и процент — общая нагрузка. Смена пресета переводит дугу, частота импульсов ускоряет дыхание.
 */
export function LoadGauge({ live, title }: { live: LiveState; title: string }) {
  const valRef = useRef<HTMLSpanElement | null>(null);
  const boxRef = useRef<HTMLDivElement | null>(null);
  const shown = useRef(0);
  const ref = useCanvasLoop((ctx, w, h, t) => {
    const N = live.data.nodes.length;
    const loads = Array.from({ length: N }, (_, k) => liveLoad(live, k, t));
    const overall = loads.reduce((a, b) => a + b, 0) / N;
    shown.current += (overall - shown.current) * 0.08;
    const cx = w / 2, cy = h - 6;
    const R = Math.max(4, Math.min(w / 2 - 6, h - 12));
    ctx.lineWidth = 7;
    ctx.strokeStyle = gridColor(live.theme);
    ctx.beginPath();
    ctx.arc(cx, cy, R, Math.PI, 2 * Math.PI);
    ctx.stroke();
    let a0 = Math.PI;
    const anySel = live.selected.size > 0;
    const scale = shown.current / (overall || 1);
    loads.forEach((l, k) => {
      const span = ((l * scale) / N) * Math.PI;
      const col = themed(live.data.nodes[k].hue, live.theme);
      const sel = live.selected.has(k);
      ctx.strokeStyle = rgba(col, anySel && !sel ? 0.35 : 1);
      ctx.lineWidth = sel ? 10 : 7;
      ctx.beginPath();
      ctx.arc(cx, cy, R, a0, a0 + Math.max(0.001, span - 0.01));
      ctx.stroke();
      a0 += span;
    });
    const ang = Math.PI + shown.current * Math.PI;
    const accent = themed(live.accent, live.theme);
    ctx.strokeStyle = rgba(accent, 1);
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(ang) * (R - 2), cy + Math.sin(ang) * (R - 2));
    ctx.stroke();
    ctx.fillStyle = rgba(accent, 1);
    ctx.beginPath();
    ctx.arc(cx, cy, 2.5, 0, Math.PI * 2);
    ctx.fill();
    if (valRef.current) valRef.current.textContent = `${Math.round(shown.current * 100)}%`;
    if (boxRef.current) boxRef.current.dataset.load = shown.current.toFixed(3);
  });
  return (
    <div className="panel widget" ref={boxRef} data-testid="load-gauge">
      <h2 className="zone-title">{title}</h2>
      <canvas ref={ref} className="widget-canvas" />
      <div className="sensor-cap">
        <span ref={valRef} className="widget-val" />
        <span>{live.data.nodes.length} NODES · {live.data.channels.length} CH</span>
      </div>
    </div>
  );
}

/**
 * СПЕКТР ЧАСТОТ: группы столбиков по узлам в их цвете, макушки — цвета каналов CH1/CH2.
 * Высота и темп — от нагрузки узла и частоты импульсов (этот виджет, в отличие от датчиков, от неё зависит).
 */
export function FreqSpectrum({ live, title }: { live: LiveState; title: string }) {
  const boxRef = useRef<HTMLDivElement | null>(null);
  const phase = useRef(0);
  const lastT = useRef(0);
  const ref = useCanvasLoop((ctx, w, h, t) => {
    const nodes = live.data.nodes;
    const N = nodes.length;
    const per = live.data.core.instruments.spectrumBarsPerNode;
    const dt = Math.min(0.1, lastT.current ? t - lastT.current : 0.016);
    lastT.current = t;
    phase.current += dt * live.pulseHz * Math.PI;
    const gap = 3;
    const gw = (w - gap * (N - 1)) / N;
    const bw = Math.max(1, gw / per - 1);
    const chCols = live.data.channels.map((c) => themed(c.color, live.theme));
    const amp = 0.45 + 0.55 * Math.min(1, live.pulseHz / 5);
    const anySel = live.selected.size > 0;
    let sum = 0;
    for (let k = 0; k < N; k++) {
      const col = themed(nodes[k].hue, live.theme);
      const sel = live.selected.has(k);
      for (let b = 0; b < per; b++) {
        const osc = 0.5 + 0.5 * Math.abs(Math.sin(phase.current * (1 + b * 0.37) + k * 1.3 + b));
        const v = Math.min(1, nodes[k].load * (0.5 + live.preset.coreLoad) * amp * osc * 1.3);
        sum += v;
        const x = k * (gw + gap) + b * (bw + 1);
        const bh = v * (h - 4);
        ctx.fillStyle = rgba(col, anySel && !sel ? 0.3 : 0.85);
        ctx.fillRect(x, h - bh, bw, bh);
        ctx.fillStyle = rgba(chCols[b % chCols.length], 1);
        ctx.fillRect(x, h - bh - 2, bw, 2);
      }
    }
    if (boxRef.current) boxRef.current.dataset.level = (sum / (N * per)).toFixed(3);
  });
  return (
    <div className="panel widget" ref={boxRef} data-testid="freq-spectrum">
      <h2 className="zone-title">{title}</h2>
      <canvas ref={ref} className="widget-canvas" />
      <div className="sensor-cap">
        <span>{live.data.channels.map((c) => c.id.toUpperCase()).join(' / ')}</span>
        <span>{live.data.nodes.length} NODES · {live.data.channels.length} CH</span>
      </div>
    </div>
  );
}
