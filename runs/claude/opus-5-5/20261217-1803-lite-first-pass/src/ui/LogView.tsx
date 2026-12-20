import { useEffect, useLayoutEffect, useRef, useState, type WheelEvent } from 'react';
import type { LiveState } from './live';
import type { LogLevel, LogMessageData } from '../data/types';
import { onLog } from './logBus';

/** Строка лога со стабильной идентичностью: ключ — порядковый id, а не индекс массива. */
interface Line {
  id: number;
  time: string;
  source: string;
  isCore: boolean;
  level: LogLevel;
  code: string;
  value: string;
  text: string;
}

/** Время от начала сессии в формате [чч:мм:сс.ммм]. */
function stamp(ms: number): string {
  const p = (v: number, n = 2) => String(Math.floor(v)).padStart(n, '0');
  return `${p(ms / 3600000)}:${p((ms / 60000) % 60)}:${p((ms / 1000) % 60)}.${p(ms % 1000, 3)}`;
}

/** Взвешенный выбор уровня по тону пресета. */
function pickLevel(weights: Record<LogLevel, number>, r: number): LogLevel {
  const entries = Object.entries(weights).filter(([k]) => k !== 'coreShare') as Array<[LogLevel, number]>;
  const total = entries.reduce((a, [, w]) => a + w, 0) || 1;
  let acc = 0;
  for (const [lvl, w] of entries) {
    acc += w / total;
    if (r <= acc) return lvl;
  }
  return entries[entries.length - 1][0];
}

/**
 * Терминальный лог: строки живые, уровень связан с текстом и тоном пресета, значение — с данными
 * узлов и каналов. Анимируется только новая строка (стабильные ключи), прокрутка к низу — твином
 * ~0.18 с; если пользователь отлистал вверх, автопрокрутки нет, пока он не вернётся к низу.
 */
export function LogView({ live, title }: { live: LiveState; title: string }) {
  const cfg = live.data.logs;
  const [lines, setLines] = useState<Line[]>([]);
  const seq = useRef(0);
  const box = useRef<HTMLDivElement | null>(null);
  const stick = useRef(true);
  const tween = useRef<{ raf: number; active: boolean }>({ raf: 0, active: false });

  const append = (l: Omit<Line, 'id' | 'time'>) => {
    const id = ++seq.current;
    const time = stamp(performance.now() - live.startedAt);
    setLines((prev) => {
      const next = prev.length >= cfg.history ? prev.slice(prev.length - cfg.history + 1) : prev.slice();
      next.push({ ...l, id, time });
      return next;
    });
  };

  /** Значение строки из данных: напряжение узла, нагрузка, частота, энергия ядра и т.п. */
  const valueOf = (m: LogMessageData, nodeIdx: number, t: number): string => {
    const nd = live.data.nodes[nodeIdx];
    const wob = 1 + 0.06 * Math.sin(t * 1.7 + nodeIdx) + (Math.random() - 0.5) * 0.04;
    const e = live.engine?.stats;
    switch (m.value) {
      case 'voltage': return `${(nd.voltage * wob).toFixed(3)} ${m.unit}`;
      case 'load': return `${(nd.load * (0.6 + live.preset.coreLoad) * wob * 100).toFixed(1)} ${m.unit}`;
      case 'pulse': return `${(live.pulseHz * wob).toFixed(2)} ${m.unit}`;
      case 'energy': {
        const cnt = e ? e.count[nodeIdx] : 18;
        return `${(nd.load * nd.voltage * cnt * wob).toFixed(2)} ${m.unit}`;
      }
      case 'density': return `${(live.density * 100 * wob).toFixed(1)} ${m.unit}`;
      case 'drift': return `${(Math.sin(t * 0.37 + nodeIdx) * 42).toFixed(1)} ${m.unit}`;
      case 'coherence':
      default: return `${(96 + 3 * Math.sin(t * 0.5) * wob).toFixed(2)} ${m.unit}`;
    }
  };

  // Генератор строк: темп растёт с частотой импульсов (всплески в логе), тон — от пресета.
  useEffect(() => {
    let timer = 0;
    let alive = true;
    const tick = () => {
      if (!alive) return;
      const t = (performance.now() - live.startedAt) / 1000;
      const mood = cfg.moods[live.preset.logMood] ?? Object.values(cfg.moods)[0];
      const level = pickLevel(mood, Math.random());
      const isCore = Math.random() < mood.coreShare;
      const pool = cfg.messages.filter((m) => m.level === level && m.source === (isCore ? 'core' : 'node'));
      const byLevel = cfg.messages.filter((m) => m.level === level);
      // В data.json может не оказаться шаблона нужного уровня — тогда берём любой, лог не замолкает.
      const msgs = pool.length ? pool : byLevel.length ? byLevel : cfg.messages;
      const m = msgs[Math.floor(Math.random() * msgs.length)];
      const nodeIdx = Math.floor(Math.random() * live.data.nodes.length);
      const nd = live.data.nodes[nodeIdx];
      const code = ((nodeIdx + 1) * 0x1f3a7 + Math.floor(t * 1000) * 0x9e3) & 0xffffff;
      if (m) append({
        source: m.source === 'core' ? 'CORE' : nd.id,
        isCore: m.source === 'core',
        level: m.level,
        code: '0x' + code.toString(16).toUpperCase().padStart(6, '0'),
        value: valueOf(m, nodeIdx, t),
        text: m.text,
      });
      const base = 1000 / (0.8 + live.pulseHz * 0.9);
      timer = window.setTimeout(tick, base * (0.55 + Math.random() * 0.9));
    };
    timer = window.setTimeout(tick, 300);
    const off = onLog((ev) =>
      append({ source: ev.source, isCore: ev.source === 'CORE', level: ev.level, code: '0x' + (Math.floor(performance.now() * 977) & 0xffffff).toString(16).toUpperCase().padStart(6, '0'), value: ev.value, text: ev.text }),
    );
    return () => {
      alive = false;
      window.clearTimeout(timer);
      off();
    };
    // Генератор живёт всё время работы и читает живое состояние по ссылке.
  }, []);

  // Прокрутка к низу коротким твином (ease-out), только если пользователь «прижат» к низу.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || !stick.current) return;
    const from = el.scrollTop;
    const to = el.scrollHeight - el.clientHeight;
    if (to - from < 1) return;
    cancelAnimationFrame(tween.current.raf);
    const t0 = performance.now();
    const dur = cfg.scrollMs;
    tween.current.active = true;
    const step = (now: number) => {
      const k = Math.min(1, (now - t0) / dur);
      const e = 1 - Math.pow(1 - k, 3);
      el.scrollTop = from + (el.scrollHeight - el.clientHeight - from) * e;
      if (k < 1) tween.current.raf = requestAnimationFrame(step);
      else tween.current.active = false;
    };
    tween.current.raf = requestAnimationFrame(step);
  }, [lines, cfg.scrollMs]);

  const onScroll = () => {
    const el = box.current;
    if (!el || tween.current.active) return;
    const gap = el.scrollHeight - el.clientHeight - el.scrollTop;
    stick.current = gap < 24;
  };
  const onWheel = (e: WheelEvent) => {
    // Пользователь крутит колесо вверх — останавливаем твин и отпускаем прижатие к низу.
    if (e.deltaY < 0) {
      cancelAnimationFrame(tween.current.raf);
      tween.current.active = false;
      stick.current = false;
    }
  };

  // Цвета уровней и источника CORE — из данных (палитра не вшита в разметку), анимация — из данных.
  const logStyle: Record<string, string> = { '--log-anim': `${cfg.animMs}ms` };
  for (const [k, v] of Object.entries(cfg.colors)) logStyle[`--c-${k}`] = v;

  return (
    <div className="panel log-panel">
      <h2 className="zone-title">{title}</h2>
      <div className="log" ref={box} onScroll={onScroll} onWheel={onWheel} data-testid="log" style={logStyle}>
        {lines.map((l) => (
          <div key={l.id} className={`log-line lvl-${l.level}`} data-id={l.id}>
            <span className="log-time">[{l.time}]</span> <span className={l.isCore ? 'log-src src-core' : 'log-src src-node'}>{l.source}</span>
            <span className="log-sep"> • </span>
            <span className="log-lvl">{l.level}</span>
            <span className="log-sep"> • </span>
            <span className="log-code">{l.code}</span>
            <span className="log-sep"> · </span>
            <span className="log-val">{l.value}</span>
            <span className="log-text"> · {l.text}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
