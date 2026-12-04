import { useEffect, useRef } from 'react';

/** Одна строка терминала. `id` стабилен, чтобы анимация вспышки не переигрывалась на старых строках. */
export interface LogLine {
  id: number;
  clock: string;
  source: string;
  sourceKind: 'core' | 'node';
  level: string;
  hex: string;
  value: string;
  fresh: boolean;
}

interface Props {
  lines: LogLine[];
}

/** Новая строка проявляется сама. Остальные только сдвигаются и не перемонтируются. */
export function LogView({ lines }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const stick = useRef(true);

  useEffect(() => {
    const el = box.current;
    if (!el) return undefined;
    const onScroll = () => {
      const gap = el.scrollHeight - el.scrollTop - el.clientHeight;
      stick.current = gap < 28;
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => el.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    const el = box.current;
    if (!el || !stick.current) return undefined;
    const target = el.scrollHeight - el.clientHeight;
    const start = el.scrollTop;
    const t0 = performance.now();
    let raf = 0;
    const step = (now: number) => {
      const t = Math.min(1, (now - t0) / 180);
      const eased = 1 - (1 - t) ** 2;
      el.scrollTop = start + (target - start) * eased;
      if (t < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [lines]);

  return (
    <section className="log-panel" data-instrument="log">
      <header className="zone-title">
        <span>ТЕЛЕМЕТРИЯ • TERMINAL</span>
      </header>
      <div className="log-scroll" ref={box} data-log="stream">
        {lines.map((line) => (
          <div key={line.id} className={line.fresh ? 'log-line is-new' : 'log-line'} data-level={line.level}>
            <span className="log-time">[{line.clock}]</span>
            <span className={line.sourceKind === 'core' ? 'log-src is-core' : 'log-src is-node'}>{line.source}</span>
            <span className="log-sep">•</span>
            <span className={`log-lvl lvl-${line.level}`}>{line.level}</span>
            <span className="log-sep">•</span>
            <span className="log-hex">{line.hex}</span>
            <span className="log-sep">·</span>
            <span className="log-val">{line.value}</span>
          </div>
        ))}
      </div>
    </section>
  );
}
