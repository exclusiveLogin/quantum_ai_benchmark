/**
 * Шапка: имя ядра, выпадашка акцента, живой UPTIME, статус и переключатель темы.
 *
 * Причина такой плотности: по канону в шапке должны одновременно жить акцент (один цвет на весь
 * интерфейс), время сессии, статус ядра и тема — и всё это без переносов на узком окне.
 */

import type { AccentDatum, Theme } from '../types';
import { accentColor } from './paint';

interface HeaderProps {
  project: string;
  subtitle: string;
  uptime: string;
  accents: AccentDatum[];
  accentId: string;
  accentHex: string;
  theme: Theme;
  onAccent: (id: string) => void;
  onToggleTheme: () => void;
  onHoverSound: () => void;
}

/**
 * Верхняя зона экрана.
 */
export function Header({
  project,
  subtitle,
  uptime,
  accents,
  accentId,
  accentHex,
  theme,
  onAccent,
  onToggleTheme,
  onHoverSound,
}: HeaderProps): JSX.Element {
  const dot = accentColor(accentHex, theme, 1).css;
  return (
    <header className="zone header">
      <div className="header__brand">
        <span className="header__marker" style={{ background: dot, boxShadow: `0 0 14px ${dot}` }} />
        <h1 className="header__title">{project}</h1>
        <p className="header__subtitle">{subtitle}</p>
      </div>

      <div className="header__controls">
        <label className="accent-picker">
          <span className="accent-picker__label">АКЦЕНТ</span>
          <span className="accent-picker__dot" style={{ background: dot, boxShadow: `0 0 10px ${dot}` }} />
          <select
            className="accent-picker__select"
            value={accentId}
            onChange={(event) => onAccent(event.target.value)}
            onMouseEnter={onHoverSound}
          >
            {accents.map((accent) => (
              <option key={accent.id} value={accent.id}>
                {accent.label}
              </option>
            ))}
          </select>
        </label>

        <span className="header__uptime">
          UPTIME <b>{uptime}</b>
        </span>

        <span className="status-chip">
          <span className="status-chip__dot" />
          CORE ONLINE
        </span>

        <button type="button" className="ghost-button" onClick={onToggleTheme} onMouseEnter={onHoverSound}>
          {theme === 'dark' ? '☀ light' : '☾ dark'}
        </button>
      </div>
    </header>
  );
}
