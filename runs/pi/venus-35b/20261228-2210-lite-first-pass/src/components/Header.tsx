/**
 * Шапка HUD: маркер, заголовок, выпадашка акцента, живой UPTIME,
 * статус CORE ONLINE и кнопка темы. Служебный бейдж источника (lite/data.json)
 * стоит в потоке и не перекрывает контролы.
 */
import { useCallback } from 'react';
import { store, useStoreVersion } from '../state/store';

function fmtUptime(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const mm = String(Math.floor(s / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

export const Header = () => {
  useStoreVersion();
  const d = store.data;
  if (!d) return null;
  const core = d.specs.core;
  const accent = store.accentHex();

  const onAccent = useCallback((e: React.ChangeEvent<HTMLSelectElement>) => {
    store.setAccent(e.target.value);
  }, []);

  return (
    <header className="panel header">
      <div className="header-left">
        <span className="marker" style={{ background: accent, boxShadow: `0 0 10px ${accent}` }} />
        <h1 className="title">{core.title}</h1>
        <span className="subtitle">{core.subtitle}</span>
      </div>
      <div className="header-right">
        <span className="badge" title="Режим lite: данные из data.json">{core.sourceBadge}</span>
        <label className="accent-picker">
          <span className="accent-label">АКЦЕНТ</span>
          <select value={store.accentId} onChange={onAccent} aria-label="АКЦЕНТ">
            {d.accents.list.map((a) => (
              <option key={a.id} value={a.id}>{a.label}</option>
            ))}
          </select>
          <span className="accent-dot" style={{ background: accent }} />
        </label>
        <span className="uptime">UPTIME <b>{fmtUptime(store.uptime)}</b></span>
        <span className="online"><i className="online-dot" />{core.online}</span>
        <button
          type="button"
          className="theme-btn"
          onClick={() => store.setTheme(store.theme === 'dark' ? 'light' : 'dark')}
          aria-label="Переключить тему"
        >
          {store.theme === 'dark' ? '☀ light' : '☾ dark'}
        </button>
      </div>
    </header>
  );
};
