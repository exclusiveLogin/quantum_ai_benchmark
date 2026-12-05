import { useEffect, useRef, useState } from 'react';
import type { LogLine } from '../log';

interface Props {
  lines: LogLine[];
  accentHex: string;
}

/**
 * Терминальный лог: анимируется ТОЛЬКО новая строка (всплывает внизу),
 * остальные съезжают вверх плавным сдвигом — весь блок не мерцает.
 * Ключи строк стабильны (id), автопрокрутка не навязывается, если отлистали вверх.
 */
export function Telemetry({ lines, accentHex }: Props): JSX.Element {
  const boxRef = useRef<HTMLDivElement>(null);
  const [stick, setStick] = useState(true);
  const prevLen = useRef(0);

  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const isNew = lines.length > prevLen.current;
    prevLen.current = lines.length;
    if (!stick || !isNew) return;
    // Плавный твин к низу (~0.18 с), не прыжок.
    box.scrollTo({ top: box.scrollHeight, behavior: 'smooth' });
  }, [lines, stick]);

  const onScroll = () => {
    const box = boxRef.current;
    if (!box) return;
    const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 24;
    setStick(atBottom);
  };

  return (
    <div className="panel panel-log" style={{ '--accent': accentHex } as React.CSSProperties}>
      <div className="panel-title">ТЕЛЕМЕТРИЯ • TERMINAL</div>
      <div className="log-box" ref={boxRef} onScroll={onScroll} data-testid="log-box">
        {lines.map((line, i) => (
          <div
            key={line.id}
            className={`log-line log-${line.level.toLowerCase()}${i === lines.length - 1 ? ' log-new' : ''}`}
            data-testid="log-line"
          >
            <span className="log-t">[{line.t}]</span>{' '}
            <span className={`log-src src-${line.source === 'CORE' ? 'core' : 'node'}`}>{line.source}</span>
            {' • '}
            <span className="log-level">{line.level}</span>
            {' • '}
            <span className="log-text">{line.text}</span>
            {' '}<span className="log-code">{line.code}</span> · <span className="log-value">{line.value}</span>
          </div>
        ))}
      </div>
    </div>
  );
}