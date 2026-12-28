/**
 * Шапка (зона 1): бренд, выпадашка акцента + точка текущего акцента,
 * UPTIME (живьём), статус CORE ONLINE и кнопка темы.
 *
 * Подписи и data-testid — контракт docs/UI-CONTRACT.md §4–5.
 * Кнопка темы отражает факт экрана: тёмный экран предлагает `☀ light`,
 * светлый показывает `☾ dark`.
 */
import { useEffect, useState } from 'react';
import type { AccentId, ThemeId } from '../domain/types';
import './Header.css';

export interface AccentOption {
  id: AccentId;
  label: string;
}

export interface HeaderProps {
  /** Выбранный акцент (может быть 'auto'). */
  accentId: AccentId;
  /** Фактический акцент после разрешения 'auto' (hex). */
  effectiveAccentHex: string;
  /** Варианты выпадашки из данных (7 штук, первый — 'auto'). */
  accentOptions: AccentOption[];
  /** Текущая тема. */
  theme: ThemeId;
  /** CORE ONLINE — зелёный статус (lite: всегда online). */
  coreOnline: boolean;
  onAccentChange: (id: AccentId) => void;
  onToggleTheme: () => void;
}

/** Формат счётчика: 'MM:SS', секунды идут. */
function formatUptime(totalSeconds: number): string {
  const mm = String(Math.floor(totalSeconds / 60)).padStart(2, '0');
  const ss = String(totalSeconds % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

export function Header({
  accentId,
  effectiveAccentHex,
  accentOptions,
  theme,
  coreOnline,
  onAccentChange,
  onToggleTheme,
}: HeaderProps) {
  const [uptime, setUptime] = useState(0);

  useEffect(() => {
    const start = Date.now();
    const timer = window.setInterval(() => {
      setUptime(Math.floor((Date.now() - start) / 1000));
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <header className="header" data-testid="header">
      <div className="header__brand" data-testid="brand">
        <span className="header__dot" aria-hidden="true" />
        <span className="header__brand-text">
          <span className="header__brand-title">QUANTUM NEURAL CORE</span>
          <span className="header__brand-sub">монитор нейро-ядра и телеметрии</span>
        </span>
      </div>

      <div className="header__controls">
        <label className="header__accent">
          <span className="header__accent-label">АКЦЕНТ</span>
          <span className="header__accent-row">
            <select
              className="header__accent-select"
              data-testid="accent-select"
              value={accentId}
              onChange={(e) => onAccentChange(e.target.value as AccentId)}
              aria-label="Акцент"
            >
              {accentOptions.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
            </select>
            <span
              className="header__accent-dot"
              data-testid="accent-dot"
              style={{ background: effectiveAccentHex }}
              aria-hidden="true"
            />
          </span>
        </label>

        <div className="header__uptime" data-testid="uptime">
          <span className="header__meta-label">UPTIME</span>
          <span className="header__uptime-value">{formatUptime(uptime)}</span>
        </div>

        <div className="header__status" data-testid="core-status">
          <span
            className="header__status-dot"
            data-status={coreOnline ? 'online' : 'offline'}
            aria-hidden="true"
          />
          {coreOnline ? 'CORE ONLINE' : 'CORE OFFLINE'}
        </div>

        <button
          type="button"
          className="header__theme"
          data-testid="theme-toggle"
          onClick={onToggleTheme}
          aria-label={theme === 'dark' ? 'Переключить на светлую тему' : 'Переключить на тёмную тему'}
        >
          {theme === 'dark' ? '☀ light' : '☾ dark'}
        </button>
      </div>
    </header>
  );
}
