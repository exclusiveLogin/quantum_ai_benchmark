import { useEffect, useState } from 'react';
import type { AccentData, CoreData } from '../data/types';

/** Свойства шапки. */
export interface HeaderProps {
  core: CoreData['core'];
  /** Источник данных: data.json рядом со сборкой или вшитый снимок. */
  source: 'data.json' | 'bundle';
  accents: AccentData[];
  accentChoice: string;
  accentHex: string;
  theme: 'dark' | 'light';
  startedAt: number;
  onAccent: (id: string) => void;
  onTheme: () => void;
}

/** Форматирует время работы: мм:сс, после часа — чч:мм:сс. */
export function formatUptime(sec: number): string {
  const s = Math.floor(sec);
  const hh = Math.floor(s / 3600), mm = Math.floor((s % 3600) / 60), ss = s % 60;
  const p = (v: number) => String(v).padStart(2, '0');
  return hh > 0 ? `${p(hh)}:${p(mm)}:${p(ss)}` : `${p(mm)}:${p(ss)}`;
}

/**
 * Шапка: маркер и название ядра, плашка источника (lite · офлайн) в потоке, выпадашка акцента
 * с точкой текущего цвета, живой UPTIME, статус CORE ONLINE и кнопка темы.
 */
export function Header({ core, source, accents, accentChoice, accentHex, theme, startedAt, onAccent, onTheme }: HeaderProps) {
  const [uptime, setUptime] = useState(0);
  useEffect(() => {
    const id = window.setInterval(() => setUptime((performance.now() - startedAt) / 1000), 250);
    return () => window.clearInterval(id);
  }, [startedAt]);
  return (
    <header className="zone header" data-zone="header">
      <div className="brand">
        <span className="brand-dot" aria-hidden />
        <span className="brand-title">{core.title}</span>
        <span className="brand-sub">{core.subtitle}</span>
      </div>
      <div className="header-right">
        <span className="source-badge" title={source === 'data.json' ? core.source.hint : core.source.fallbackHint} data-testid="source-badge" data-source={source}>
          <span className="source-dot" aria-hidden />
          {source === 'data.json' ? core.source.label : core.source.fallbackLabel} · {core.source.state}
        </span>
        <label className="accent-pick">
          <span className="hdr-label">{core.ui.accent}</span>
          <span className="accent-dot" style={{ background: accentHex }} data-testid="accent-dot" aria-hidden />
          <select value={accentChoice} onChange={(e) => onAccent(e.target.value)} data-testid="accent-select" aria-label={core.ui.accent}>
            {accents.map((a) => (
              <option key={a.id} value={a.id}>
                {a.label}
              </option>
            ))}
          </select>
        </label>
        <span className="uptime">
          <span className="hdr-label">{core.ui.uptime}</span>
          <span className="uptime-val" data-testid="uptime">{formatUptime(uptime)}</span>
        </span>
        <span className="status" style={{ color: core.statusColor }}>
          <span className="status-dot" style={{ background: core.statusColor, boxShadow: `0 0 8px ${core.statusColor}` }} aria-hidden />
          {core.status}
        </span>
        <button type="button" className="btn theme-btn" onClick={onTheme} data-testid="theme-btn" aria-label="тема">
          {theme === 'dark' ? core.ui.themeDark : core.ui.themeLight}
        </button>
      </div>
    </header>
  );
}
