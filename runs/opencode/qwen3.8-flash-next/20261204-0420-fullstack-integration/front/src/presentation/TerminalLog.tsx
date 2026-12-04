// Терминальный лог: стабильные ключи (не индексы), анимируется только новая строка,
// прокрутка к низу плавным твином; если пользователь отлистал вверх — не навязываем.

import { useEffect, useRef, useState, type CSSProperties } from 'react';
import type { LogLine } from '../domain/types';
import { easeOut } from '../domain/math3d';

interface Props {
  subscribe: (fn: (lines: LogLine[]) => void) => () => void;
  levelColors: Record<string, string>;
  sourceColors: Record<string, string>;
  animMs: number;
  scrollTweenMs: number;
}

const STICK_EPSILON_PX = 24; // «у низа» с запасом в полторы строки

export function TerminalLog(props: Props): JSX.Element {
  const [lines, setLines] = useState<LogLine[]>([]);
  const bodyRef = useRef<HTMLDivElement>(null);
  const stickRef = useRef(true);
  const tweenRef = useRef(0);
  const lastKeyRef = useRef(-1);

  useEffect(() => props.subscribe(setLines), [props.subscribe]);

  // автопрокрутка твином, только если пользователь у низа
  useEffect(() => {
    const el = bodyRef.current;
    if (!el || lines.length === 0) return;

    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight <= STICK_EPSILON_PX;
    if (lastKeyRef.current !== -1 && !atBottom && stickRef.current) {
      // пользователь уехал вверх во время анимации — отпускаем захват
    }
    if (!stickRef.current) return;

    const target = el.scrollHeight - el.clientHeight;
    const from = el.scrollTop;
    if (target <= from + 1) return;

    cancelAnimationFrame(tweenRef.current);
    const t0 = performance.now();
    const step = (now: number): void => {
      const k = Math.min(1, (now - t0) / props.scrollTweenMs);
      el.scrollTop = from + (target - from) * easeOut(k);
      if (k < 1 && stickRef.current) tweenRef.current = requestAnimationFrame(step);
    };
    tweenRef.current = requestAnimationFrame(step);
    lastKeyRef.current = lines[lines.length - 1].key;
  }, [lines, props.scrollTweenMs]);

  const onScroll = (): void => {
    const el = bodyRef.current;
    if (!el) return;
    stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight <= STICK_EPSILON_PX;
  };

  useEffect(() => () => cancelAnimationFrame(tweenRef.current), []);

  return (
    <section className="panel terminal" data-zone="terminal">
      <h2 className="panel__title">TERMINAL</h2>
      <div className="terminal__body scroll-area" ref={bodyRef} onScroll={onScroll} data-log-body="true">
        {lines.map((line) => (
          <div
            key={line.key}
            className="log-line log-line--new"
            style={{ '--anim-ms': `${props.animMs}ms` } as CSSProperties}
            data-level={line.level}
          >
            <span className="log-line__stamp">[{line.stamp}]</span>
            <span
              className="log-line__source"
              style={{ color: props.sourceColors[line.isNodeSource ? 'node' : 'core'] }}
            >
              {line.sourceLabel}
            </span>
            <span className="log-line__level" style={{ color: props.levelColors[line.level] }}>
              {line.level}
            </span>
            <span className="log-line__code">{line.code}</span>
            <span className="log-line__value">· {line.value}</span>
          </div>
        ))}
      </div>
    </section>
  );
}
