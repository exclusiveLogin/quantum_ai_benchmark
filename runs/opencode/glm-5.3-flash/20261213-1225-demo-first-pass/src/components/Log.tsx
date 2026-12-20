/**
 * Терминальный лог: моноширинные строки со штампом аптайма, источником,
 * уровнем и текстом. Анимация — только у новой строки; остальные съезжают
 * твин-прокруткой к низу (~0.18с ease-out), пока пользователь прижат к низу.
 */

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { getSceneData } from '../data/sceneData';
import { logFeed, type LogLine } from '../state/logFeed';
import { formatLogStamp } from '../lib/clock';

function useLogLines(): readonly LogLine[] {
  const [list, setList] = useState<readonly LogLine[]>(logFeed.list());
  useEffect(() => logFeed.subscribe(setList), []);
  return list;
}

/** Твин прокрутки к низу: ease-out за smoothScrollMs из данных. */
function tweenToBottom(el: HTMLElement, durationMs: number): void {
  const from = el.scrollTop;
  const to = el.scrollHeight - el.clientHeight;
  if (Math.abs(to - from) < 1) return;
  const start = performance.now();
  const step = (now: number) => {
    const t = Math.min(1, (now - start) / durationMs);
    const ease = 1 - Math.pow(1 - t, 3);
    el.scrollTop = from + (to - from) * ease;
    if (t < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

export function Log() {
  const lines = useLogLines();
  const bodyRef = useRef<HTMLDivElement>(null);
  const pinnedRef = useRef(true);

  // Пользователь отлистал вверх — прижатие снимается до возврата в низ.
  const onScroll = () => {
    const el = bodyRef.current;
    if (!el) return;
    pinnedRef.current = el.scrollHeight - el.clientHeight - el.scrollTop < 8;
  };

  useLayoutEffect(() => {
    const el = bodyRef.current;
    if (!el || !pinnedRef.current) return;
    const data = getSceneData();
    tweenToBottom(el, data?.logs.smoothScrollMs ?? 180);
  }, [lines]);

  const data = getSceneData();
  const animMs = data?.logs.animMs ?? 240;

  return (
    <div
      className="log-panel"
      style={{ '--log-anim': `${animMs}ms` } as React.CSSProperties}
    >
      <div className="log-scroll" ref={bodyRef} onScroll={onScroll}>
        {lines.map((line) => (
          <div className="log-line" key={line.id}>
            <span className="t-stamp">[{formatLogStamp(line.stampMs)}]</span>
            <span className={line.source === 'CORE' ? 't-src src-core' : 't-src src-node'}>
              {line.source}
            </span>
            <span className="t-sep">•</span>
            <span className={`t-lvl lv-${line.level.toLowerCase()}`}>{line.level}</span>
            <span className="t-sep">•</span>
            <span className="t-text">{line.text}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
