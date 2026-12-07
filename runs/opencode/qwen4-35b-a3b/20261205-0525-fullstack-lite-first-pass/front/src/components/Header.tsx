import { useMemo } from 'react';
import type { SceneData } from '../types';
import type { SceneAudio } from '../audio';

interface Props {
  data: SceneData;
  accentId: string;
  onAccent: (id: string) => void;
  accentHex: string;
  theme: 'dark' | 'light';
  onTheme: () => void;
  uptime: string;
  fps: number;
  audio: SceneAudio | null;
  /** Пользователь вошёл: видна кнопка выхода (C4). */
  authed: boolean;
  onLogout: () => void;
}

/** Шапка: название, выпадашка акцента, живой UPTIME, статус, тема, fps, выход. */
export function Header({ data, accentId, onAccent, accentHex, theme, onTheme, uptime, fps, audio, authed, onLogout }: Props): JSX.Element {
  const accentOptions = useMemo(() => data.accents, [data]);
  return (
    <header className="zone zone-header" style={{ '--accent': accentHex } as React.CSSProperties}>
      <div className="brand">
        <span className="brand-dot" style={{ background: accentHex }} aria-hidden="true" />
        <h1>QUANTUM NEURAL CORE</h1>
        <span className="subtitle">монитор нейро-ядра и телеметрии</span>
      </div>
      <div className="header-right">
        <label className="accent-select">
          АКЦЕНТ
          <select
            data-testid="accent-select"
            value={accentId}
            onChange={(e) => { onAccent(e.target.value); audio?.click(); }}
            onMouseEnter={() => audio?.hover()}
          >
            {accentOptions.map((a) => (
              <option key={a.id} value={a.id}>{a.label}</option>
            ))}
          </select>
          <span className="accent-dot" style={{ background: accentHex }} aria-hidden="true" />
        </label>
        <span className="uptime" data-testid="uptime">UPTIME {uptime}</span>
        <span className="core-online"><span className="online-dot" />CORE ONLINE</span>
        <span className="fps" data-testid="fps" title="кадров в секунду">{fps} fps</span>
        <button
          className="theme-btn"
          data-testid="theme-btn"
          onClick={() => { onTheme(); audio?.click(); }}
          onMouseEnter={() => audio?.hover()}
          aria-label="Переключить тему"
        >
          {theme === 'dark' ? '☾ dark' : '☀ light'}
        </button>
        {authed && (
          <button
            className="theme-btn logout-btn"
            data-testid="logout-btn"
            onClick={() => { onLogout(); audio?.click(); }}
            onMouseEnter={() => audio?.hover()}
            aria-label="Выйти из учётной записи"
          >
            Выйти
          </button>
        )}
      </div>
    </header>
  );
}