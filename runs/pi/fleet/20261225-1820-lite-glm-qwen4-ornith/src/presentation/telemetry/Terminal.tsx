/**
 * Terminal.tsx (T5): терминал-лог. Строки из domain/log.ts (makeLogLine,
 * LogHistory) — источник/уровень/текст из пула data.json, значение из данных
 * узлов, ключи стабильные (React не перемонтирует список). История ограничена
 * лимитом из data.json (logHistoryLimit). Новая строка анимируется, прижат к
 * низу, пока пользователь не отлистал вверх.
 */

import { useEffect, useRef, useState } from 'react';
import type { AppData, LogLine, Preset } from '../../types';
import { LogHistory, makeLogLine } from '../../domain/log';

export interface TerminalProps {
  data?: AppData;
  preset?: Preset;
}

interface LevelColors {
  core: string;
  node: string;
  warn: string;
  info: string;
}

// Фиксированные цвета телеметрии по уровню/источнику (UI-CONTRACT §5.4).
function getColors(light: boolean): LevelColors {
  return {
    core: light ? '#583b8c' : '#a06cff',   // CORE — фиолет
    node: light ? '#00484d' : '#00f0ff',    // NX-0N / PULSE — циан
    warn: light ? '#8c2a3c' : '#ff4d6d',    // WARN
    info: light ? '#43505f' : '#7d8b9e',    // INFO / DRIFT — --text-dim
  };
}

const CADENCE_BASE = 1200;

export default function Terminal(props: TerminalProps): JSX.Element {
  const data = props.data;
  const nodes = data?.nodes ?? [];
  const pool = data?.logMessages ?? [];
  const limit = data?.scene.logHistoryLimit ?? 240;
  const tone = props?.preset?.logMood ?? ['BOOT', 'INFO'];
  const pulseHz = props?.preset?.pulseHz ?? 1.2;

  const historyRef = useRef<LogHistory>(new LogHistory(limit));
  const bootRef = useRef<number>(Date.now());
  const listRef = useRef<HTMLDivElement>(null);
  const scrolledUpRef = useRef(false);
  const [rows, setRows] = useState<LogLine[]>([]);
  const [newKey, setNewKey] = useState<string | null>(null);
  const colorsRef = useRef<LevelColors | null>(null);

  // обновление тон/лимит при смене пресета/данных
  useEffect(() => {
    historyRef.current = new LogHistory(limit);
    bootRef.current = Date.now();
    const seed: LogLine[] = [];
    for (let i = 0; i < 5; i++) {
      seed.push(makeLogLine(i * 40, pool, tone, nodes));
    }
    seed.forEach((l) => historyRef.current.push(l));
    setRows(historyRef.current.all());
    setNewKey(seed[seed.length - 1]!.key);
  }, [limit, pool, tone, nodes]);

  useEffect(() => {
    colorsRef.current = getColors(document.documentElement.getAttribute('data-theme') === 'light');
  });

  // периодическое добавление строк — таймер из данных (частота = пульс пресета)
  useEffect(() => {
    const interval = Math.max(300, Math.round(CADENCE_BASE / pulseHz));
    const timer = setInterval(() => {
      const now = Date.now() - bootRef.current;
      const line = makeLogLine(now, pool, tone, nodes);
      historyRef.current.push(line);
      setNewKey(line.key);
      setRows(historyRef.current.all());
      if (!scrolledUpRef.current) {
        requestScrollBottom(true);
      }
      // снять класс анимации после 240 мс
      setTimeout(() => setNewKey(null), 240);
    }, interval);
    return () => clearInterval(timer);
  }, [pulseHz, pool, tone, nodes]);

  const requestScrollBottom = (smooth: boolean): void => {
    const el = listRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    // плавная прокрутка 180 мс — через CSS scroll-behavior на элементе
    void smooth;
  };

  useEffect(() => {
    // после монтирования/расширения списка — к низу, если пользователь не вверх
    if (!scrolledUpRef.current) requestScrollBottom(false);
  }, [rows]);

  const onScroll = (): void => {
    const el = listRef.current;
    if (!el) return;
    scrolledUpRef.current = el.scrollHeight - el.scrollTop - el.clientHeight > 24;
  };

  const colors = colorsRef.current ?? getColors(false);

  const levelColor = (level: string): string => {
    switch (level) {
      case 'WARN': return colors.warn;
      case 'PULSE': return colors.node;
      case 'BOOT': return colors.core;
      case 'INFO': return colors.info;
      case 'DRIFT': return colors.info;
      default: return colors.info;
    }
  };
  const sourceColor = (source: string): string =>
    source === 'CORE' ? colors.core : colors.node;

  return (
    <section className="panel panel--terminal" data-testid="terminal-panel">
      <div className="log-list" ref={listRef} data-testid="log-list" onScroll={onScroll}>
        {rows.map((row) => (
          <div
            key={row.key}
            className={`log-line${row.key === newKey ? ' log-line--new' : ''}`}
            data-testid="log-row"
            data-level={row.level}
            data-source={row.source}
            style={{ color: colors.info }}
          >
            <span className="log-time" style={{ color: colors.info }}>{row.time}</span>{' '}
            <span style={{ color: sourceColor(row.source) }}>{row.source}</span> •{' '}
            <span style={{ color: levelColor(row.level) }}>{row.level}</span> •{' '}
            <span style={{ color: colors.info }}>{row.code}</span> ·{' '}
            <span style={{ color: colors.info }}>
              {row.value.toFixed(3)} {row.unit}
            </span>{' '}
            <span className="log-text" style={{ color: colors.info }}>
              {row.text}
            </span>
          </div>
        ))}
      </div>
    </section>
  );
}
