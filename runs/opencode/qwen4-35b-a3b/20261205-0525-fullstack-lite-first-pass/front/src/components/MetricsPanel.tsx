import { useEffect, useRef, useState } from 'react';
import { api, getLastRequestMs, type SceneMetrics } from '../api';

/**
 * Панель ресурсов рядом с приборами телеметрии (fullstack PROMPT §3, D1–D5, H2).
 * Серверные метрики (heap/cpu/latency/eventLoopLag/sessions) — опрос /api/v1/metrics.
 * Фронтовые — fps, heapClient (если браузер отдаёт), lastRequestMs.
 * «Недоступно» отличается от нуля; при обрыве связи — явное «нет связи»,
 * устаревшие значения помечаются, а не выдаются за живые (H2).
 */
export interface MetricsPanelProps {
  /** Вошёл ли пользователь: серверные метрики только под токеном. */
  authed: boolean;
  /** Есть ли связь с сервером (иначе — «нет связи», без нулей). */
  online: boolean;
  fps: number;
}

interface PanelState {
  metrics: SceneMetrics | null;
  /** Когда последний раз получили данные успешно — для проверки свежести. */
  fetchedAt: number | null;
  /** Когда последний раз не удалось получить — для пометки stale. */
  failedAt: number | null;
}

function fmtMb(v: number): string {
  return `${v.toFixed(1)} МБ`;
}

export function MetricsPanel({ authed, online, fps }: MetricsPanelProps): JSX.Element {
  const [state, setState] = useState<PanelState>({ metrics: null, fetchedAt: null, failedAt: null });
  const [lastRequestMs, setLastRequestMs] = useState(0);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  // Опрос серверных метрик: раз в 2 с, только когда вход выполнен и связь есть.
  useEffect(() => {
    if (!authed || !online) return;
    let cancelled = false;
    const poll = async (): Promise<void> => {
      try {
        const metrics = await api<SceneMetrics>('/metrics', { timeoutMs: 4000 });
        if (!cancelled && alive.current) setState({ metrics, fetchedAt: Date.now(), failedAt: null });
      } catch {
        if (!cancelled && alive.current) {
          setState((prev) => ({ ...prev, failedAt: Date.now() }));
        }
      }
    };
    void poll();
    const timer = window.setInterval(() => void poll(), 2000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [authed, online]);

  // Фронтовые метрики тикают независимо: fps уже приходит извне, lastRequestMs — из клиента.
  useEffect(() => {
    const timer = window.setInterval(() => setLastRequestMs(getLastRequestMs()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const m = state.metrics;
  // H2: свежее ли то, что показываем. Помечруем, если прошёл запрос упал или данные старше 10 с.
  // H2: данные старше 10 секунд или последний опрос упал — помечаем устаревшими, а не выдаём за живые.
  const stale = m !== null && (state.failedAt !== null || (state.fetchedAt !== null && Date.now() - state.fetchedAt > 10_000));
  const heapClient = (() => {
    const perf = performance as Performance & { memory?: { usedJSHeapSize: number } };
    if (perf.memory && typeof perf.memory.usedJSHeapSize === 'number') {
      return fmtMb(perf.memory.usedJSHeapSize / 1024 / 1024);
    }
    return 'недоступно'; // честная пометка, не ноль (D3/D4)
  })();

  return (
    <section className="zone zone-metrics" aria-label="Ресурсы" data-testid="metrics-panel">
      <h2 className="zone-title">Ресурсы</h2>

      {!authed ? (
        <div className="metrics-note" data-testid="metrics-anon-note">
          Серверные метрики недоступны в анонимном режиме — нужен вход.
        </div>
      ) : !online ? (
        <div className="metrics-note metrics-offline" data-testid="metrics-no-connection">
          Нет связи с сервером — серверные метрики недоступны.
        </div>
      ) : (
        <div className={`metrics-grid ${stale ? 'metrics-stale' : ''}`} data-testid="metrics-server">
          <div className="metric"><span>heap</span><b data-testid="metric-heap">{m ? `${fmtMb(m.heap.usedMb)} / ${fmtMb(m.heap.totalMb)}` : '…'}</b></div>
          <div className="metric"><span>cpu</span><b data-testid="metric-cpu">{m ? `${m.cpu.processPercent.toFixed(1)}%` : '…'}</b></div>
          <div className="metric"><span>latency</span><b data-testid="metric-latency">{m ? `${m.latency.lastMs.toFixed(0)} мс (ср. ${m.latency.avgMs.toFixed(1)})` : '…'}</b></div>
          <div className="metric"><span>eventLoopLag</span><b data-testid="metric-lag">{m ? `${m.eventLoopLag.ms.toFixed(1)} мс` : '…'}</b></div>
          <div className="metric"><span>sessions</span><b data-testid="metric-sessions">{m ? String(m.sessions.active) : '…'}</b></div>
          {stale && <div className="metric metric-warning" data-testid="metric-stale">устарело — связь прерывалась</div>}
        </div>
      )}

      <div className="metrics-grid metrics-client" data-testid="metrics-client">
        <div className="metric"><span>fps</span><b data-testid="metric-fps">{fps}</b></div>
        <div className="metric"><span>heapClient</span><b data-testid="metric-heap-client">{heapClient}</b></div>
        <div className="metric"><span>lastRequestMs</span><b data-testid="metric-last-request">{lastRequestMs} мс</b></div>
      </div>
    </section>
  );
}