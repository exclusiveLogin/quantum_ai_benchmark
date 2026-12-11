/**
 * Терминальный лог телеметрии.
 *
 * Главная тонкость — анимация без мерцания: у каждой строки стабильный ключ, поэтому React не
 * перемонтирует список при подрезке истории. Анимируется только последняя строка (класс
 * `log-line--fresh`), остальные просто съезжают плавной прокруткой. Если пользователь отлистал
 * историю вверх, автопрокрутка не навязывается, пока он не вернётся к низу.
 */

import { useEffect, useRef } from 'react';
import type { LogLine } from '../types';

interface TerminalLogProps {
  lines: LogLine[];
  historyLimit: number;
  animMs: number;
  scrollMs: number;
}

const STICK_THRESHOLD = 28;

/**
 * Зона лога внутри телеметрии.
 */
export function TerminalLog({ lines, historyLimit, animMs, scrollMs }: TerminalLogProps): JSX.Element {
  const boxRef = useRef<HTMLDivElement>(null);
  const stickRef = useRef(true);

  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const onScroll = (): void => {
      const distance = box.scrollHeight - box.scrollTop - box.clientHeight;
      stickRef.current = distance < STICK_THRESHOLD;
    };
    box.addEventListener('scroll', onScroll, { passive: true });
    return () => box.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    const box = boxRef.current;
    if (!box || !stickRef.current) return;
    box.scrollTo({ top: box.scrollHeight, behavior: 'smooth' });
  }, [lines.length]);

  const lastKey = lines.length ? lines[lines.length - 1].key : -1;
  const visible = lines.slice(-historyLimit);

  return (
    <div className="telemetry__log">
      <div className="zone__title">
        <span>ТЕЛЕМЕТРИЯ</span>
        <span className="zone__divider">•</span>
        <span className="zone__term">TERMINAL</span>
        <span className="zone__counter" data-testid="log-count">
          {visible.length}/{historyLimit}
        </span>
      </div>
      <div className="log-box" ref={boxRef} data-testid="log">
        {visible.map((line) => (
          <div
            key={line.key}
            data-key={line.key}
            className={line.key === lastKey ? 'log-line log-line--fresh' : 'log-line'}
            style={{ animationDuration: `${animMs}ms` }}
            data-level={line.level}
          >
            <span className="log-line__time">[{line.time}]</span>
            <span className="log-line__source">{line.source}</span>
            <span className="log-line__sep">•</span>
            <span className="log-line__level">{line.level}</span>
            <span className="log-line__sep">•</span>
            <span className="log-line__code">{line.code}</span>
            <span className="log-line__dot">·</span>
            <span className="log-line__value">{line.value}</span>
            <span className="log-line__text">{line.text}</span>
          </div>
        ))}
      </div>
      <span className="telemetry__scroll-note" style={{ ['--log-scroll-ms' as string]: `${scrollMs}ms` }}>
        автопрокрутка: плавная
      </span>
    </div>
  );
}
