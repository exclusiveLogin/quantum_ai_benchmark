// Шапка: название, выпадашка акцента с точкой цвета, живой UPTIME, статус, переключатель темы.

import { useEffect, useState } from 'react';
import type { AccentDatum, ThemeName } from '../domain/types';

interface Props {
  project: string;
  subtitle: string;
  statusLabel: string;
  accents: AccentDatum[];
  accentId: string;
  effectiveAccent: string;
  theme: ThemeName;
  onAccentChange: (id: string) => void;
  onThemeToggle: () => void;
}

function uptimeText(ms: number): string {
  const total = Math.floor(ms / 1000);
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

export function Header(props: Props): JSX.Element {
  const [uptimeMs, setUptimeMs] = useState(0);

  useEffect(() => {
    const t0 = performance.now();
    const timer = window.setInterval(() => setUptimeMs(performance.now() - t0), 1000);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <header className="hdr" data-zone="header">
      <div className="hdr__brand">
        <span className="hdr__logo" aria-hidden="true" />
        <h1 className="hdr__title">{props.project}</h1>
        <span className="hdr__subtitle">{props.subtitle}</span>
      </div>

      <div className="hdr__controls">
        <label className="hdr__accent">
          <span className="hdr__accent-label">АКЦЕНТ</span>
          <select
            className="hdr__accent-select"
            value={props.accentId}
            onChange={(e) => props.onAccentChange(e.target.value)}
            aria-label="Акцентный цвет"
          >
            {props.accents.map((a) => (
              <option key={a.id} value={a.id}>{a.label}</option>
            ))}
          </select>
          <span className="hdr__accent-dot" style={{ background: props.effectiveAccent }} aria-hidden="true" />
        </label>

        <span className="hdr__uptime">UPTIME <b>{uptimeText(uptimeMs)}</b></span>
        <span className="hdr__status"><i className="hdr__status-led" />{props.statusLabel}</span>

        <button
          type="button"
          className="btn hdr__theme"
          onClick={props.onThemeToggle}
          title="Переключить тему"
        >
          {props.theme === 'dark' ? '☀ light' : '☾ dark'}
        </button>
      </div>
    </header>
  );
}
