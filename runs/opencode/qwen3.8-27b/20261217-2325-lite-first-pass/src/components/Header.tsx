import { useEffect, useRef, useState } from 'react';
import { useSyncExternalStore } from 'react';
import type { SceneData } from '../types';
import { useStore } from '../state';
import { synth } from '../audio/synth';

function fmtUptime(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  const p = (x: number): string => String(x).padStart(2, '0');
  return `${p(h)}:${p(m)}:${p(s)}`;
}

/** Шапка: бренд, выпадашка акцента (+ точка текущего), UPTIME, статус, кнопка темы. */
export function Header({ data }: { data: SceneData }): React.JSX.Element {
  const store = useStore();
  const st = useSyncExternalStore(store.subscribe, store.get);
  const [uptime, setUptime] = useState(0);
  const startRef = useRef(performance.now());

  useEffect(() => {
    const id = window.setInterval(
      () => setUptime((performance.now() - startRef.current) / 1000),
      1000,
    );
    return () => window.clearInterval(id);
  }, []);

  return (
    <header className="header-zone panel">
      <div className="brand">
        <span className="brand-dot" />
        <span className="brand-title">{data.core.project}</span>
        <span className="brand-sub">{data.core.subtitle}</span>
      </div>
      <div className="header-right">
        <div className="header-item">
          <select
            className="accent-select"
            value={st.accentId}
            aria-label="Акцент"
            onChange={(e) => {
              store.set({ accentId: e.target.value });
              synth.press();
            }}
          >
            {data.accents.map((a) => (
              <option key={a.id} value={a.id}>
                {a.label}
              </option>
            ))}
          </select>
          <span className="accent-dot" />
        </div>
        <div className="header-item">
          UPTIME <span className="val">{fmtUptime(uptime)}</span>
        </div>
        <div className="header-item status-online">
          <span className="dot" /> CORE ONLINE
        </div>
        <div className="header-item status-offline-src" title="Режим lite: данные сцены — из data.json, сервер не требуется">
          DATA: LOCAL · data.json
        </div>
        <button
          className="btn"
          onClick={() => {
            store.toggleTheme();
            synth.press();
          }}
          aria-label="Переключить тему"
        >
          {st.theme === 'dark' ? '☾ dark' : '☀ light'}
        </button>
      </div>
    </header>
  );
}
