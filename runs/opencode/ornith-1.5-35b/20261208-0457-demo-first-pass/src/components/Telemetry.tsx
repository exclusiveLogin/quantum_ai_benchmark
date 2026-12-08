/** Телеметрия: живой терминальный лог (появляется только новая строка, остальные съезжают плавно —
 *  без мерцания; стабильные ключи не индекс массива) + осциллограф: 2 канала со шлейфом «ЭПТ-луч».
 *  Частота импульсов гоняет осциллограф (CH1), но не приборы. */

import { useEffect, useRef, useState } from 'react';
import { useStore } from '../store';
import type { LogLevel } from '../engine/types';

interface LogRow { id: number; time: string; source: string; level: LogLevel; code: string; value: string; }

/** Пул сообщений (MATH: 12 сообщений, уровни BOOT/INFO/PULSE/WARN/DRIFT). */
const POOL: Array<{ level: LogLevel; source: string; mood: string[] }> = [
  { level: 'BOOT', source: 'CORE', mood: ['calm', 'info', 'drift', 'warn', 'pulse'] },
  { level: 'INFO', source: 'CORE', mood: ['calm', 'info', 'drift'] },
  { level: 'INFO', source: 'NX-03', mood: ['calm', 'info', 'drift'] },
  { level: 'PULSE', source: 'NX-07', mood: ['pulse', 'warn'] },
  { level: 'PULSE', source: 'NX-01', mood: ['pulse'] },
  { level: 'WARN', source: 'NX-07', mood: ['warn', 'pulse'] },
  { level: 'WARN', source: 'CORE', mood: ['warn'] },
  { level: 'DRIFT', source: 'NX-08', mood: ['drift', 'info'] },
  { level: 'INFO', source: 'NX-05', mood: ['calm', 'info', 'drift'] },
  { level: 'PULSE', source: 'NX-03', mood: ['pulse'] },
  { level: 'WARN', source: 'NX-02', mood: ['warn'] },
  { level: 'INFO', source: 'NX-06', mood: ['calm', 'info'] },
];

const LEVEL_COLOR: Record<LogLevel, string> = {
  BOOT: '#a06cff', INFO: '#8b98a8', PULSE: '#00f0ff', WARN: '#ff2d7a', DRIFT: '#0066ff',
};

function detJitter(i: number): number {
  const s = Math.sin(i * 12.9898 + 78.233) * 43758.5453;
  return (s - Math.floor(s)) * 2 - 1;
}

/** Правка нуля слева: pad(n, len=2). */
function pad(n: number, len = 2): string {
  return String(n).padStart(len, '0');
}

export function Telemetry() {
  const { state } = useStore();
  const [rows, setRows] = useState<LogRow[]>([]);
  const nextIdRef = useRef(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const sessionStartRef = useRef(Date.now());

  /** Генерация строк: тон привязан к пресету (logMood), частота — к pulseHz. */
  useEffect(() => {
    if (!state.loaded) return;
    const mood = state.presets.find((p) => p.id === state.activePreset)?.logMood ?? 'calm';
    const period = 1 / Math.max(0.4, state.sliders.pulseHz); // секунды между строками
    let i = 0;
    const id = setInterval(() => {
      const candidates = POOL.filter((c) => c.mood.includes(mood));
      const entry = candidates[i % candidates.length] ?? POOL[0];
      const node = entry.source.startsWith('NX-') ? state.nodes[parseInt(entry.source.slice(3), 10) - 1] : null;
      const v = node ? node.voltage.toFixed(3) : (0.5 + 0.5 * Math.abs(detJitter(i))).toFixed(3);
      const code = '0x' + ((i * 0x6D5961 + 0xABC) & 0xffffff).toString(16).padStart(6, '0').toUpperCase();
      const elapsed = Date.now() - sessionStartRef.current;
      const h = Math.floor(elapsed / 3600), m = Math.floor((elapsed % 3600) / 60), sec = elapsed % 60, ms = elapsed % 1000;
      const time = `${pad(h)}:${pad(m)}:${pad(sec)}.${pad(ms, 3)}`;
      setRows((prev) => [...prev.slice(-239), {
        id: nextIdRef.current++, time, source: entry.source, level: entry.level, code, value: `${v} V`,
      }]);
      i++;
    }, period * 1000);
    return () => clearInterval(id);
  }, [state.loaded, state.activePreset, state.sliders.pulseHz, state.nodes]);

  /** Плавная прокрутка к низу (твин ~180ms), только если пользователь не отлистал вверх. */
  useEffect(() => {
    const el = containerRef.current;
    if (!el || rows.length === 0) return;
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
    if (!atBottom) return; // отлистал вверх — не тащить насильно
    const start = el.scrollTop, target = el.scrollHeight - el.clientHeight;
    const t0 = performance.now();
    const tween = (now: number) => {
      const p = Math.min(1, (now - t0) / 180);
      const e = p * p * (3 - 2 * p);
      el.scrollTop = start + (target - start) * e;
      if (p < 1) requestAnimationFrame(tween);
    };
    requestAnimationFrame(tween);
  }, [rows]);

  return (
    <section className="zone telemetry">
      <h2 className="zone-title">ТЕЛЕМЕТРИЯ • TERMINAL</h2>
      <div className="log" ref={containerRef}>
        {rows.map((r) => (
          <div key={r.id} className={`log-row level-${r.level}`}>
            <span className="log-time">[{r.time}]</span>
            <span className="log-source">{r.source}</span>
            <span className="log-level" style={{ color: LEVEL_COLOR[r.level] }}>{r.level}</span>
            <span className="log-code">{r.code}</span>
            <span className="log-value">· {r.value}</span>
          </div>
        ))}
      </div>
      <Oscilloscope channels={state.channels} pulseHz={state.sliders.pulseHz} />
    </section>
  );
}

/** Осциллограф: второй canvas, сетка, 2 канала со шлейфом, легенда цветом канала. */
function Oscilloscope({ channels, pulseHz }: {
  channels: ReturnType<typeof useStore>['state']['channels']; pulseHz: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const buf1 = useRef<number[]>(new Array(128).fill(0.5)); // CH1 импульсы
  const buf2 = useRef<number[]>(new Array(128).fill(0.5)); // CH2 энергия ядра
  const timeRef = useRef(0);

  /** Буфер canvas осциллографа = размер дисплея (дефолт 300×150 растягивается → размытие). Ресайз-следим. */
  useEffect(() => {
    const canvas = canvasRef.current!;
    const sync = () => { canvas.width = Math.round(canvas.clientWidth); canvas.height = Math.round(canvas.clientHeight); };
    sync();
    const ro = new ResizeObserver(sync); ro.observe(canvas);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current!;
    const ctx = canvas.getContext('2d')!;
    let raf = 0, last = performance.now();
    const loop = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000); last = now;
      timeRef.current += dt;
      const t = timeRef.current;
      // CH1: частые пики, частота = pulseHz; CH2: медленная волна от энергии ядра
      const ch1 = 0.5 + 0.5 * Math.abs(Math.sin(2 * Math.PI * pulseHz * t)) * (0.6 + 0.4 * Math.max(0, detJitter(Math.floor(t * 20))));
      const ch2 = 0.5 + 0.4 * Math.sin(2 * Math.PI * 0.3 * t) + 0.1 * detJitter(Math.floor(t * 4));
      buf1.current.push(Math.min(1, Math.max(0, ch1))); buf1.current.shift();
      buf2.current.push(Math.min(1, Math.max(0, ch2))); buf2.current.shift();

      const w = canvas.width, h = canvas.height;
      ctx.clearRect(0, 0, w, h);
      drawGrid(ctx, w, h);
      drawChannel(ctx, buf1.current, channels[0]?.color ?? '#00f0ff', w, h);
      drawChannel(ctx, buf2.current, channels[1]?.color ?? '#ff2d7a', w, h);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [pulseHz, channels]);

  const ch1Color = channels[0]?.color ?? '#00f0ff';
  const ch2Color = channels[1]?.color ?? '#ff2d7a';

  return (
    <div className="scope">
      <h3 className="panel-title">ОСЦИЛЛОГРАФ</h3>
      <canvas ref={canvasRef} className="scope-canvas" />
      <div className="scope-legend">
        <span style={{ color: ch1Color }}>CH1 импульсы</span>
        <span style={{ color: ch2Color }}>CH2 энергия ядра</span>
      </div>
    </div>
  );
}

function drawGrid(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.strokeStyle = 'rgba(120,140,160,0.16)'; ctx.lineWidth = 1;
  for (let x = 0; x <= w; x += w / 12) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke(); }
  for (let y = 0; y <= h; y += h / 4) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke(); }
}

function drawChannel(ctx: CanvasRenderingContext2D, buf: number[], color: string, w: number, h: number): void {
  // шлейф: горизонтальный градиент затухания за лучом
  const g = ctx.createLinearGradient(w, 0, 0, 0);
  g.addColorStop(0, color); g.addColorStop(0.6, 'rgba(0,0,0,0)');
  ctx.strokeStyle = g; ctx.lineWidth = 1.5;
  ctx.beginPath();
  for (let i = 0; i < buf.length; i++) {
    const x = (i / buf.length) * w;
    const y = (1 - buf[i]) * h;
    i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
  }
  ctx.stroke();
}
