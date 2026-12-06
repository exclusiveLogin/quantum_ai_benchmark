// Панель ресурсов (spec-fullstack D): стоит рядом с приборами в телеметрии.
// Серверные метрики приходят из App-поллера; fps и heapClient считаем здесь же, на клиенте.
// «Нет связи» — отдельное состояние, не нули (D4).

import { useEffect, useRef, useState } from 'react';
import type { MetricsSnapshot } from '../api/types';

export interface ResourcesState {
  online: boolean;
  snapshot: MetricsSnapshot | null;
  lastRequestMs: number | null; // длительность последнего запроса метрик, мс
  guest?: boolean; // гость при живом сервере: метрики закрыты — честное «нет доступа», а не «нет связи» (C7/C8)
}

const UNAVAILABLE = 'нет связи';

function useFps(): number {
  const [fps, setFps] = useState(0);
  useEffect(() => {
    let frames = 0;
    let last = performance.now();
    let raf = 0;
    const tick = (now: number): void => {
      frames++;
      if (now - last >= 1000) {
        setFps(Math.round((frames * 1000) / (now - last)));
        frames = 0;
        last = now;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);
  return fps;
}

/** performance.memory есть не во всех браузерах — честная пометка, если недоступно (D3). */
function clientHeapMb(): number | null {
  const mem = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
  return mem ? Math.round(mem.usedJSHeapSize / (1024 * 1024)) : null;
}

export function ResourcePanel({ state }: { state: ResourcesState }): JSX.Element {
  const fps = useFps();
  const heapClientRef = useRef<number | null>(null);
  heapClientRef.current = clientHeapMb();
  const [, force] = useState(0);
  useEffect(() => {
    const t = setInterval(() => force((x) => x + 1), 2000);
    return () => clearInterval(t);
  }, []);

  const live = state.online && state.snapshot !== null;
  const snap = state.snapshot;
  // сервер жив, но гость без прав — «нет доступа»; сервер лёг — «нет связи» (D4: недоступно видно, это не ноль)
  const deadLabel = state.guest ? 'нет доступа' : UNAVAILABLE;
  const val = (server: string): [string, boolean] =>
    live ? [server, false] : [deadLabel, true];

  const rows: Array<[string, string, boolean]> = [
    ['heap', ...val(snap ? `${Math.round((snap.heapUsed / (1024 * 1024)))}/${Math.round(snap.heapTotal / (1024 * 1024))} МБ` : '')],
    ['cpu', ...val(snap ? `${snap.cpuPercent}%` : '')],
    ['latency', ...val(snap ? `${snap.latencyMs} мс` : '')],
    ['lag', ...val(snap ? `${snap.eventLoopLagMs} мс` : '')],
    ['sessions', ...val(snap ? String(snap.activeSessions) : '')],
  ];

  return (
    <section className="panel widget resources" data-zone="resources" data-state={live ? 'live' : 'unavailable'}>
      <h2 className="panel__title">РЕСУРСЫ</h2>
      <table className="resources__table">
        <tbody>
          {rows.map(([key, text, dead]) => (
            <tr key={key} data-metric={key} data-dead={dead ? 'true' : 'false'}>
              <td className="resources__label">{LABELS[key] ?? key}</td>
              <td className="resources__value">{text}</td>
            </tr>
          ))}
          <tr data-metric="fps"><td className="resources__label">FPS (клиент)</td><td className="resources__value">{fps || '—'}</td></tr>
          <tr data-metric="lastRequest"><td className="resources__label">Запрос метрик</td>
            <td className="resources__value" data-dead={state.lastRequestMs === null ? 'true' : 'false'}>
              {live && state.lastRequestMs !== null ? `${state.lastRequestMs} мс` : deadLabel}
            </td></tr>
          <tr data-metric="heapClient"><td className="resources__label">Heap (клиент)</td>
            <td className="resources__value">{heapClientRef.current !== null ? `${heapClientRef.current} МБ` : 'недоступно'}</td></tr>
        </tbody>
      </table>
    </section>
  );
}

const LABELS: Record<string, string> = {
  heap: 'Heap (сервер)', cpu: 'CPU (сервер)', latency: 'Латентность', lag: 'Event loop lag', sessions: 'Сессии',
};
