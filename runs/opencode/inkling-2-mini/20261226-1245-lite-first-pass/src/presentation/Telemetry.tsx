/**
 * Телеметрия правой колонки (Canvas 2D + React).
 *
 * 4 панели сверху вниз: ТЕЛЕМЕТРИЯ • TERMINAL (лог из domain/log.ts, 240 строк,
 * стабильные ключи), ОСЦИЛЛОГРАФ (CH1 импульсы / CH2 энергия ядра, сетка,
 * шлейф затухания за лучом), ЭКВАЛАЙЗЕР-СПЕКТРОГРАФ (8 групп × 6 полос,
 * распределение частиц по глубине, пик-холд), ЛОКУС РАСПРЕДЕЛЕНИЯ ЭНЕРГИИ
 * (центроид, rms, 1-сигма эллипс, ядро от энергии).
 *
 * Собственного rAF у телеметрии нет: кадр приходит от сцены через onFrame.
 * Канвасы рисуются прямо в колбэке кадра; React-состояние меняется только
 * для строк лога (~1 раз в 650 мс) — рендер не зависит от частоты кадров.
 */
import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import type { DataBundle, LogLine, LogMood } from '../domain/types';
import {
  LogHistory,
  LOG_HISTORY_LIMIT,
  coreValue,
  formatLogLine,
  hexCode,
  nodeValue,
  pickMessage,
} from '../domain/log';
import { clusterDepthHistograms, clusterStats, eqLevels, totalEnergy } from '../domain/stats';
import type { SceneFrame } from './Scene';
import './Telemetry.css';

/** Шаг генерации строк лога: не чаще ~1 раза в 650 мс (+ детерминированный джиттер). */
const LOG_INTERVAL_MS = 650;
/** Окно осциллографа в кадрах (~4 с при 60 fps). */
const SCOPE_WINDOW = 240;
/** Число бинов эквалайзера на узел (settings.json). */
const EQ_BINS = 6;

/** hex '#rrggbb' (или '#rgb') → [r, g, b]. */
function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '').trim();
  if (h.length === 6) {
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }
  if (h.length === 3) {
    return [parseInt(h[0] + h[0], 16), parseInt(h[1] + h[1], 16), parseInt(h[2] + h[2], 16)];
  }
  return [0, 240, 255];
}

function rgba([r, g, b]: [number, number, number], a: number): string {
  return `rgba(${r},${g},${b},${a.toFixed(3)})`;
}

/** Детерминированный rand для строк лога (по номеру строки). */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Подгонка канваса под контейнер (DPR) и получение 2D-контекста. */
function fitCanvas(canvas: HTMLCanvasElement) {
  const parent = canvas.parentElement;
  if (!parent) return null;
  const rect = parent.getBoundingClientRect();
  const w = Math.max(1, Math.round(rect.width));
  const h = Math.max(1, Math.round(rect.height));
  const dpr = window.devicePixelRatio || 1;
  const pw = Math.round(w * dpr);
  const ph = Math.round(h * dpr);
  if (canvas.width !== pw || canvas.height !== ph) {
    canvas.width = pw;
    canvas.height = ph;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, w, h };
}

/** Токен CSS с фолбэком (светлая тема подключается в T5). */
function readToken(canvas: HTMLCanvasElement, name: string, fallback: string): string {
  return getComputedStyle(canvas).getPropertyValue(name).trim() || fallback;
}

export interface TelemetryHandle {
  onFrame: (frame: SceneFrame) => void;
}

export interface TelemetryProps {
  bundle: DataBundle;
  /** Акцент hex (из данных). */
  accent: string;
  /** id выбранных узлов (мультивыбор). */
  selection: string[];
  /** Частота импульсов из стора (state.pulseHz) — гоняет CH1 осциллографа. */
  pulseHz: number;
  /** Тон лога активного пресета — выбирает сообщения пула (calm/warn/info/pulse). */
  logMood: LogMood;
}

export const Telemetry = forwardRef<TelemetryHandle, TelemetryProps>(function Telemetry(
  { bundle, accent, selection, pulseHz, logMood },
  ref,
) {
  const [lines, setLines] = useState<LogLine[]>([]);

  const accentRef = useRef(accent);
  const bundleRef = useRef(bundle);
  const selectionRef = useRef(selection);
  const pulseHzRef = useRef(pulseHz);
  const logMoodRef = useRef(logMood);
  accentRef.current = accent;
  bundleRef.current = bundle;
  selectionRef.current = selection;
  pulseHzRef.current = pulseHz;
  logMoodRef.current = logMood;

  const scopeCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const eqCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const locusCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const logScrollRef = useRef<HTMLDivElement | null>(null);
  const locusEnergyRef = useRef<HTMLSpanElement | null>(null);
  const userScrolledUpRef = useRef(false);

  const logHistoryRef = useRef<LogHistory | null>(null);
  if (!logHistoryRef.current) logHistoryRef.current = new LogHistory(LOG_HISTORY_LIMIT);
  const lastLogMsRef = useRef<number>(-Infinity);
  const lineCounterRef = useRef(0);
  const peaksRef = useRef<number[][]>([]);
  const scopeSamplesRef = useRef<{ ch1: number; ch2: number }[]>([]);
  const smoothedAlphaRef = useRef(0);
  const lastFrameMsRef = useRef<number>(-1);

  // Авто-скролл лога вниз, пока пользователь не отлистал вверх.
  useEffect(() => {
    const box = logScrollRef.current;
    if (box && !userScrolledUpRef.current) box.scrollTop = box.scrollHeight;
  }, [lines]);

  const onFrame = useCallback((frame: SceneFrame) => {
    const b = bundleRef.current;
    const sel = selectionRef.current;
    const accentRgb = hexToRgb(accentRef.current);
    const nowMs = frame.nowMs;
    const dt = lastFrameMsRef.current < 0 ? 16 : Math.min(100, Math.max(0, nowMs - lastFrameMsRef.current));
    lastFrameMsRef.current = nowMs;

    // --- Лог: новая строка не чаще ~1 раза в 650 мс. Тон задаёт активный пресет.
    const mood = logMoodRef.current;
    const interval = LOG_INTERVAL_MS + (lineCounterRef.current % 3) * 90;
    if (nowMs - lastLogMsRef.current >= interval) {
      lastLogMsRef.current = nowMs;
      const counter = ++lineCounterRef.current;
      const rand = mulberry32(counter * 2654435761);
      const msg = pickMessage(mood, b.logMessages, rand);
      const isCore = msg.source === 'CORE';
      const node = isCore ? null : b.nodes[Math.floor(rand() * b.nodes.length)];
      const source = isCore ? 'CORE' : (node?.id ?? 'CORE');
      const code = hexCode(source, msg.level, counter);
      const val = isCore ? coreValue(b.nodes, rand) : nodeValue(source, b.nodes, rand);
      const line = logHistoryRef.current!.push({
        t: nowMs,
        source,
        level: msg.level,
        code,
        value: val.value,
        unit: val.unit,
        text: msg.text,
      });
      setLines([...logHistoryRef.current!.lines]);
    }

    // --- Осциллограф: CH1 импульсы / CH2 энергия ядра (медленная волна).
    const scopeCanvas = scopeCanvasRef.current;
    if (scopeCanvas) {
      const fitted = fitCanvas(scopeCanvas);
      if (fitted) {
        const { ctx, w, h } = fitted;
        const pulseHz = pulseHzRef.current;
        const period = 1000 / Math.max(0.2, pulseHz);
        const phase = (((nowMs % period) + period) % period) / period;
        const ch1 = 0.08 + (phase < 0.16 ? Math.pow(1 - phase / 0.16, 1.4) * 0.86 : 0);
        const smooth = smoothedAlphaRef.current + (frame.meanAlpha - smoothedAlphaRef.current) * 0.2;
        smoothedAlphaRef.current = smooth;
        const ch2 = 0.15 + smooth * 0.85;

        const samples = scopeSamplesRef.current;
        samples.push({ ch1, ch2 });
        if (samples.length > SCOPE_WINDOW) samples.splice(0, samples.length - SCOPE_WINDOW);

        const bg = readToken(scopeCanvas, '--canvas-instrument', '#0a0d13');
        const gridLine = readToken(scopeCanvas, '--grid-line', 'rgba(255,255,255,0.12)');
        const ch1Color = hexToRgb(readToken(scopeCanvas, '--ch1', '#00f0ff'));
        const ch2Color = hexToRgb(readToken(scopeCanvas, '--ch2', '#ff5f9e'));

        ctx.fillStyle = bg;
        ctx.fillRect(0, 0, w, h);
        ctx.strokeStyle = gridLine;
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (let i = 1; i < 8; i++) {
          const x = (i * w) / 8;
          ctx.moveTo(x, 0);
          ctx.lineTo(x, h);
        }
        for (let i = 1; i < 4; i++) {
          const y = (i * h) / 4;
          ctx.moveTo(0, y);
          ctx.lineTo(w, y);
        }
        ctx.stroke();

        const n = samples.length;
        const xOf = (i: number) => w * (1 - (n - 1 - i) / (SCOPE_WINDOW - 1));
        const yOf = (v: number) => h * 0.88 - v * h * 0.72;
        const drawTrace = (getVal: (s: { ch1: number; ch2: number }) => number, color: [number, number, number]) => {
          if (n < 2) return;
          for (let i = 1; i < n; i++) {
            const t = i / (n - 1);
            ctx.strokeStyle = rgba(color, 0.06 + 0.94 * t * t);
            ctx.lineWidth = 1.4;
            ctx.beginPath();
            ctx.moveTo(xOf(i - 1), yOf(getVal(samples[i - 1])));
            ctx.lineTo(xOf(i), yOf(getVal(samples[i])));
            ctx.stroke();
          }
          const hv = getVal(samples[n - 1]);
          ctx.fillStyle = rgba(color, 1);
          ctx.beginPath();
          ctx.arc(xOf(n - 1), yOf(hv), 2.2, 0, Math.PI * 2);
          ctx.fill();
        };
        drawTrace((s) => s.ch1, ch1Color);
        drawTrace((s) => s.ch2, ch2Color);
      }
    }

    // --- Эквалайзер: 8 групп × 6 полос по гистограммам глубины.
    const eqCanvas = eqCanvasRef.current;
    if (eqCanvas) {
      const fitted = fitCanvas(eqCanvas);
      if (fitted) {
        const { ctx, w, h } = fitted;
        const nodeIds = b.nodes.map((n) => n.id);
        const hist = clusterDepthHistograms(EQ_BINS, frame.depths, frame.nodeIndices, nodeIds);
        const levels = hist.map(eqLevels);
        if (peaksRef.current.length !== levels.length) {
          peaksRef.current = levels.map(() => new Array<number>(EQ_BINS).fill(0));
        }
        const peaks = peaksRef.current;

        const bg = readToken(eqCanvas, '--canvas-instrument', '#0a0d13');
        const gridLine = readToken(eqCanvas, '--grid-line', 'rgba(255,255,255,0.12)');
        ctx.fillStyle = bg;
        ctx.fillRect(0, 0, w, h);

        const usableTop = 6;
        const usableBottom = 6;
        const usableH = h - usableTop - usableBottom;
        const groupW = w / levels.length;
        const innerPad = 2;
        const gap = 1.5;
        const barW = Math.max(1.5, (groupW - innerPad * 2 - gap * (EQ_BINS - 1)) / EQ_BINS);

        ctx.strokeStyle = gridLine;
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (const f of [0.33, 0.66]) {
          const y = usableTop + usableH * (1 - f);
          ctx.moveTo(0, y);
          ctx.lineTo(w, y);
        }
        ctx.stroke();

        for (let g = 0; g < levels.length; g++) {
          const isSel = sel.includes(nodeIds[g]);
          const breathe = isSel ? 0.72 + 0.28 * Math.sin(nowMs * 0.0045) : 0.55;
          const gx = g * groupW;
          for (let bIdx = 0; bIdx < EQ_BINS; bIdx++) {
            const lvl = Math.min(1, Math.max(0, levels[g][bIdx]));
            const peak = Math.max(lvl, peaks[g][bIdx] - dt * 0.00045);
            peaks[g][bIdx] = peak;
            const barH = Math.max(1, lvl * usableH);
            const x = gx + innerPad + bIdx * (barW + gap);
            const y = usableTop + (usableH - barH);
            if (isSel) {
              ctx.shadowColor = rgba(accentRgb, 0.7);
              ctx.shadowBlur = 5;
            }
            ctx.fillStyle = rgba(accentRgb, isSel ? breathe : 0.5);
            ctx.fillRect(x, y, barW, barH);
            ctx.shadowBlur = 0;
            // пик-холд
            const py = usableTop + (usableH - peak * usableH);
            ctx.fillStyle = rgba(accentRgb, isSel ? 0.9 : 0.35);
            ctx.fillRect(x, Math.max(usableTop, py - 1), barW, 2);
          }
          // волосяная метка узла внизу
          ctx.fillStyle = rgba(accentRgb, 0.25);
          ctx.fillRect(gx + innerPad, h - 2, groupW - innerPad * 2, 1);
        }
      }
    }

    // --- Локус: центроид, rms, 1-сигма эллипс, ядро от энергии.
    const locusCanvas = locusCanvasRef.current;
    if (locusCanvas) {
      const fitted = fitCanvas(locusCanvas);
      if (fitted) {
        const { ctx, w, h } = fitted;
        const nodeIds = b.nodes.map((n) => n.id);
        const nodeData = b.nodes.map((n) => ({ voltage: n.voltage, load: n.load }));
        const stats = clusterStats(frame.positions, frame.nodeIndices, nodeIds, nodeData, sel);
        const maxEnergy = Math.max(1e-6, ...stats.map((s) => s.energy));
        const total = totalEnergy(stats);
        if (locusEnergyRef.current) locusEnergyRef.current.textContent = `ΣE ${total.toFixed(1)}`;

        const bg = readToken(locusCanvas, '--canvas-instrument', '#0a0d13');
        const gridLine = readToken(locusCanvas, '--grid-line', 'rgba(255,255,255,0.12)');
        ctx.fillStyle = bg;
        ctx.fillRect(0, 0, w, h);

        // Масштаб 0.55 — чтобы скопления читались как 8 пятен, а не одна капля;
        // панель широкая, но шар остаётся шаром (анти-анизотропность, канон §1).
        const scale = Math.min(w, h) * 0.55;
        const cx = w / 2;
        const cy = h / 2;
        ctx.strokeStyle = gridLine;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(cx - 5, cy);
        ctx.lineTo(cx + 5, cy);
        ctx.moveTo(cx, cy - 5);
        ctx.lineTo(cx, cy + 5);
        ctx.stroke();

        for (const s of stats) {
          const isSel = sel.includes(s.nodeId);
          const breathe = isSel ? 0.72 + 0.28 * Math.sin(nowMs * 0.0045) : 0.55;
          const px = cx + s.centroid.x * scale;
          const py = cy + s.centroid.y * scale;
          const rx = s.sigmaX * scale;
          const ry = s.sigmaY * scale;

          // rms — пунктирное кольцо
          if (s.rms > 0) {
            ctx.strokeStyle = rgba(accentRgb, isSel ? 0.5 : 0.28);
            ctx.setLineDash([3, 4]);
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.arc(px, py, s.rms * scale, 0, Math.PI * 2);
            ctx.stroke();
            ctx.setLineDash([]);
          }
          // 1-σ эллипс
          ctx.fillStyle = rgba(accentRgb, isSel ? 0.20 : 0.08);
          ctx.strokeStyle = rgba(accentRgb, breathe);
          ctx.lineWidth = isSel ? 2 : 1.25;
          if (isSel) {
            ctx.shadowColor = rgba(accentRgb, 0.6);
            ctx.shadowBlur = 6;
          }
          ctx.beginPath();
          ctx.ellipse(px, py, Math.max(0.5, rx), Math.max(0.5, ry), s.angle, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          ctx.shadowBlur = 0;
          // центроид — перекрестие
          ctx.strokeStyle = rgba(accentRgb, 0.9);
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(px - 3.5, py);
          ctx.lineTo(px + 3.5, py);
          ctx.moveTo(px, py - 3.5);
          ctx.lineTo(px, py + 3.5);
          ctx.stroke();
          // ядро — монотонно от энергии
          const coreR = 2 + 7 * Math.sqrt(s.energy / maxEnergy);
          ctx.fillStyle = rgba(accentRgb, isSel ? 0.95 : 0.6);
          ctx.beginPath();
          ctx.arc(px, py, coreR, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
  }, []);

  useImperativeHandle(ref, () => ({ onFrame }), [onFrame]);

  const nodeCount = bundle.nodes.length;

  return (
    <aside className="telemetry" data-testid="telemetry">
      <section className="panel panel--terminal" data-testid="terminal">
        <h2 className="panel__title">ТЕЛЕМЕТРИЯ • TERMINAL</h2>
        <div
          ref={logScrollRef}
          className="log"
          data-testid="log-list"
          onScroll={() => {
            const box = logScrollRef.current;
            if (!box) return;
            userScrolledUpRef.current = box.scrollHeight - box.scrollTop - box.clientHeight >= 24;
          }}
        >
          {lines.map((line) => (
            <div
              key={line.key}
              className="log__row"
              data-testid={`log-row-${line.key}`}
              data-level={line.level}
              data-source={line.source}
              title={line.text}
            >
              {formatLogLine(line)}
            </div>
          ))}
        </div>
      </section>

      <section className="panel panel--scope" data-testid="oscilloscope">
        <h2 className="panel__title">ОСЦИЛЛОГРАФ</h2>
        <div className="scope__canvas-wrap">
          <canvas ref={scopeCanvasRef} className="scope__canvas" aria-label="Осциллограф CH1 CH2" />
        </div>
        <div className="scope__legend">
          <span className="scope__legend-item" data-testid="scope-legend-ch1" style={{ color: 'var(--ch1, #00f0ff)' }}>
            CH1 {bundle.channels[0]?.label ?? 'импульсы'}
          </span>
          <span className="scope__legend-item" data-testid="scope-legend-ch2" style={{ color: 'var(--ch2, #ff5f9e)' }}>
            CH2 {bundle.channels[1]?.label ?? 'энергия ядра'}
          </span>
        </div>
      </section>

      <section className="panel panel--eq" data-testid="equalizer">
        <h2 className="panel__title">ЭКВАЛАЙЗЕР-СПЕКТРОГРАФ</h2>
        <div className="eq__canvas-wrap">
          <canvas ref={eqCanvasRef} className="eq__canvas" aria-label="Эквалайзер-спектрограф" />
        </div>
        <p className="panel__caption">
          {nodeCount} NODES · {nodeCount * EQ_BINS} BANDS · SEL {selection.length}
        </p>
      </section>

      <section className="panel panel--locus" data-testid="locus">
        <h2 className="panel__title">ЛОКУС РАСПРЕДЕЛЕНИЯ ЭНЕРГИИ</h2>
        <div className="locus__canvas-wrap">
          <canvas ref={locusCanvasRef} className="locus__canvas" aria-label="Локус распределения энергии" />
        </div>
        <p className="panel__caption">
          {nodeCount} NODES · LOCUS · <span ref={locusEnergyRef}>ΣE —</span>
        </p>
      </section>
    </aside>
  );
});
