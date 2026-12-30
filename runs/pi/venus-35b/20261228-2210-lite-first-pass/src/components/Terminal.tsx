/**
 * Терминал на 240 строк: подгрузка по 1–2 строки, плавный автоскролл,
 * «прилипающий» низ и ручной скролл пользователя уважается.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { store, useStoreVersion } from '../state/store';
import type { LogLine } from '../engine/types';

function fmtTime(ms: number): string {
  const t = ms / 1000;
  const h = String(Math.floor(t / 3600)).padStart(2, '0');
  const m = String(Math.floor((t % 3600) / 60)).padStart(2, '0');
  const s = String(Math.floor(t % 60)).padStart(2, '0');
  const millis = String(Math.floor(ms % 1000)).padStart(3, '0');
  return `${h}:${m}:${s}.${millis}`;
}

const LogLineView = ({ line, colors }: { line: LogLine; colors: Record<string, string> }) => {
  const color = colors[line.sourceKind] ?? colors.default;
  return (
    <div className={`log-line${line.fresh ? ' fresh' : ''}`}>
      <span className="log-time">[{fmtTime(line.timeMs)}]</span>
      {' '}
      <span className="log-src" style={{ color }}>{line.source}</span>
      {' • '}
      <span className="log-level" style={{ color }}>{line.level}</span>
      {' • '}
      <span className="log-code">0x{line.code.toString(16).toUpperCase().padStart(6, '0')}</span>
      {' · '}
      <span className="log-text">{line.text}</span>
      {' · '}
      <span className="log-value">{line.value}{line.unit ? ` ${line.unit}` : ''}</span>
    </div>
  );
};

export const Terminal = () => {
  useStoreVersion();
  const d = store.data;
  const viewRef = useRef<HTMLDivElement>(null);
  const [stick, setStick] = useState(true);
  const logs = store.logs;

  useEffect(() => {
    const el = viewRef.current;
    if (!el || !stick) return;
    if (typeof el.scrollTo === 'function') el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    else el.scrollTop = el.scrollHeight;
  }, [logs.length, stick]);

  const onScroll = useCallback(() => {
    const el = viewRef.current;
    if (!el) return;
    setStick(el.scrollHeight - el.scrollTop - el.clientHeight < 12);
  }, []);

  if (!d) return null;
  const colors: Record<string, string> = {
    CORE: d.accents.coreSource,
    NODE: d.accents.nodeSource,
    PULSE: d.accents.pulseSource,
    WARN: d.accents.warn,
    DRIFT: d.accents.infoSource,
    default: d.accents.infoSource,
  };

  return (
    <section className="panel terminal" aria-label="ЖУРНАЛ">
      <div className="panel-title">{d.specs.widgets.terminal.title}</div>
      <div className="log-view" ref={viewRef} onScroll={onScroll} data-line-count={logs.length}>
        {logs.map((line) => (
          <LogLineView key={line.id} line={line} colors={colors} />
        ))}
      </div>
    </section>
  );
};
