import { useCallback, useEffect, useRef, useState } from 'react';
import type { LogLevel, SceneData } from '../types';
import { useStore } from '../state';
import { synth } from '../audio/synth';

interface LogLine {
  key: number;
  time: string;
  src: string;
  srcKind: 'core' | 'node';
  level: LogLevel;
  code: string;
  value: string;
}

const LEVELS: LogLevel[] = ['BOOT', 'INFO', 'PULSE', 'WARN', 'DRIFT'];
const HISTORY = 240;

function fmtClock(ms: number): string {
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const mm = Math.floor(ms % 1000);
  const p = (x: number, w: number): string => String(x).padStart(w, '0');
  return `${p(h, 2)}:${p(m, 2)}:${p(s, 2)}.${p(mm, 3)}`;
}

/**
 * Терминальный лог: строка = время от начала сессии · источник · уровень · hex-код · значение.
 * Анимация: всплывает ТОЛЬКО новая строка (стабильные ключи — старые DOM-узлы сохраняются),
 * остальные съезжают плавным твином; прижатие к низу, пока пользователь не отлистал вверх.
 */
export function TerminalLog({ data }: { data: SceneData }): React.JSX.Element {
  const store = useStore();
  const [lines, setLines] = useState<LogLine[]>([]);
  const idRef = useRef(0);
  const t0Ref = useRef(performance.now());
  const bodyRef = useRef<HTMLDivElement>(null);
  const stickRef = useRef(true);

  const push = useCallback(
    (forced?: LogLevel): void => {
      const s = store.get();
      const preset = data.presets.find((p) => p.id === s.presetId) ?? data.presets[0];
      const weights = data.log.moods[preset.logMood];
      let level: LogLevel;
      if (forced) {
        level = forced;
      } else {
        const total = LEVELS.reduce((sum, l) => sum + (weights[l] ?? 0), 0) || 1;
        let r = Math.random() * total;
        level = 'INFO';
        for (const l of LEVELS) {
          const w = weights[l] ?? 0;
          if (r < w) {
            level = l;
            break;
          }
          r -= w;
        }
      }
      const pool = data.log.pool.filter((m) => m.level === level);
      const msg = pool.length
        ? pool[Math.floor(Math.random() * pool.length)]
        : data.log.pool[2];
      const isCore = msg.src === 'core';
      const node = data.nodes[Math.floor(Math.random() * data.nodes.length)];
      const v = isCore
        ? 0.9 + Math.random() * 0.35
        : node.voltage * (0.86 + Math.random() * 0.28);
      const line: LogLine = {
        key: idRef.current++,
        time: fmtClock(performance.now() - t0Ref.current),
        src: isCore ? 'CORE' : node.id,
        srcKind: isCore ? 'core' : 'node',
        level,
        code:
          '0x' +
          Math.floor(Math.random() * 0xffffff)
            .toString(16)
            .toUpperCase()
            .padStart(6, '0'),
        value: `${v.toFixed(3)} V`,
      };
      setLines((prev) => {
        const next = prev.length >= HISTORY ? prev.slice(prev.length - HISTORY + 1) : prev.slice();
        next.push(line);
        return next;
      });
      if (level === 'PULSE') synth.pulse();
    },
    [data, store],
  );

  // живой поток: стартовые BOOT + темп от частоты импульсов
  useEffect(() => {
    push('BOOT');
    push('BOOT');
    let alive = true;
    let timer = 0;
    const tick = (): void => {
      if (!alive) return;
      push();
      const hz = store.get().pulseHz;
      const base = Math.max(360, 980 - hz * 120);
      timer = window.setTimeout(tick, base * (0.7 + Math.random() * 0.6));
    };
    timer = window.setTimeout(tick, 650);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [data, store, push]);

  // плавная прокрутка к низу (~180 ms, ease-out), только пока прижаты к низу
  useEffect(() => {
    const el = bodyRef.current;
    if (!el || !stickRef.current) return;
    const to = el.scrollHeight - el.clientHeight;
    const from = el.scrollTop;
    if (to - from < 2) {
      el.scrollTop = to;
      return;
    }
    const t0 = performance.now();
    let raf = 0;
    const step = (now: number): void => {
      const k = Math.min(1, (now - t0) / 180);
      el.scrollTop = from + (to - from) * (1 - Math.pow(1 - k, 3));
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [lines]);

  return (
    <div className="panel log-panel">
      <div className="zone-title">
        ТЕЛЕМЕТРИЯ <span className="en">• TERMINAL</span>
      </div>
      <div
        className="log-body"
        ref={bodyRef}
        onScroll={() => {
          const el = bodyRef.current;
          if (!el) return;
          stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 30;
        }}
      >
        {lines.map((l) => (
          <div className="log-line" key={l.key}>
            <span className="t">[{l.time}]</span>{' '}
            <span className={l.srcKind === 'core' ? 'src-core' : 'src-node'}>{l.src}</span>
            {' • '}
            <span className={`lv-${l.level}`}>{l.level}</span>
            {' • '}
            {l.code} · <span className="val">{l.value}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
