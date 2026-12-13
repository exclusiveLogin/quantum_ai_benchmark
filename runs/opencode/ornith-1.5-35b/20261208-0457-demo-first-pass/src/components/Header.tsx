/** Шапка: маркер + название/подзаголовок, выпадашка акцента с точкой текущего цвета,
 *  живой UPTIME, статус CORE ONLINE, кнопка темы. */

import { useEffect, useRef, useState } from 'react';
import { useStore, resolveAccent } from '../store';

export function Header() {
  const { state, dispatch } = useStore();
  const accent = resolveAccent(state);
  /** Время старта сессии — один раз, от него идёт UPTIME. */
  const startRef = useRef<number>(Date.now());
  const [uptime, setUptime] = useState(0);

  useEffect(() => {
    const id = setInterval(() => setUptime(Math.floor((Date.now() - startRef.current) / 1000)), 250);
    return () => clearInterval(id);
  }, []);

  const fmt = (s: number) => {
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
  };

  return (
    <header className="zone header">
      <div className="header-left">
        <span className="marker" style={{ '--accent': accent } as React.CSSProperties} />
        <span className="title">{state.core?.title ?? 'QUANTUM NEURAL CORE'}</span>
        <span className="subtitle">{state.core?.subtitle ?? ''}</span>
      </div>
      <div className="header-right">
        <div className="accent-control">
          <label className="accent-label">АКЦЕНТ</label>
          <select
            className="accent-select"
            value={state.accentMode}
            onChange={(e) => dispatch({ type: 'setAccent', mode: e.target.value })}
            style={{ '--accent': accent } as React.CSSProperties}
          >
            {state.accents.map((a) => (
              <option key={a.id} value={a.id}>{a.label}</option>
            ))}
          </select>
          <span className="accent-dot" style={{ backgroundColor: accent }} />
        </div>
        <span className="uptime">UPTIME {fmt(uptime)}</span>
        <span className="status core-online">{state.core?.status ?? 'CORE ONLINE'}</span>
        <button
          className="theme-btn"
          style={{ '--accent': accent } as React.CSSProperties}
          onClick={() => dispatch({ type: 'setTheme', theme: state.theme === 'dark' ? 'light' : 'dark' })}
          aria-label="переключить тему"
        >
          {state.theme === 'dark' ? '☀ light' : '☾ dark'}
        </button>
      </div>
    </header>
  );
}
