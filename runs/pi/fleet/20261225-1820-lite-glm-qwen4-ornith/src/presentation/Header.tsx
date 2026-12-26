import { useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { useAppStore, useAppState } from '../application/store';
import { audioClick } from '../application/audio';
import './Header.css';

/**
 * Header.tsx (T6): шапка — бренд с маркером-точкой акцента, подзаголовок,
 * выпадашка акцента с точкой текущего акцента, живой UPTIME (тик 1 с),
 * статус CORE ONLINE и кнопка темы. Все значения — из store/data.json,
 * цвета — только CSS-переменные; testid и подписи — UI-CONTRACT §6.1, §9.
 */

/** Формат UPTIME: ЧЧ:ММ:СС от начала сессии (bootTime из store). */
function formatUptime(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const pad = (n: number): string => String(n).padStart(2, '0');
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return `${pad(h)}:${pad(m)}:${pad(s)}`;
}

export default function Header(): JSX.Element {
  const store = useAppStore();
  const state = useAppState();
  const data = store.getData();
  const themes = data.themes; // ['dark', 'light'] — из данных

  const [menuOpen, setMenuOpen] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const pickerRef = useRef<HTMLDivElement>(null);

  // UPTIME: живой счётчик, тик 1 с (UI-CONTRACT §8)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  // выпадашка акцента: закрытие по клику вне и по Escape
  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: PointerEvent): void => {
      if (!pickerRef.current?.contains(e.target as Node | null)) setMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [menuOpen]);

  const current = data.accents.find((a) => a.id === state.accentId) ?? data.accents[0];

  const pick = (accent: typeof current.id): void => {
    store.dispatch({ type: 'accent/set', accent });
    setMenuOpen(false);
    audioClick('press');
  };

  const toggleTheme = (): void => {
    audioClick('press');
    const next = state.theme === themes[0] ? themes[1] : themes[0];
    store.dispatch({ type: 'theme/set', theme: next });
  };

  return (
    <section className="zone zone--header" data-testid="header">
      <header className="header">
        <div className="brand-block">
          <span className="brand-dot" aria-hidden />
          <div className="brand-text">
            <div className="brand" data-testid="brand-title">
              QUANTUM NEURAL CORE
            </div>
            <div className="brand-sub">монитор нейро-ядра и телеметрии</div>
          </div>
        </div>

        <div className="header-controls">
          <div className="accent-picker" ref={pickerRef}>
            <button
              type="button"
              className="accent-trigger"
              data-testid="accent-select"
              aria-haspopup="listbox"
              aria-expanded={menuOpen}
              onMouseEnter={() => audioClick('hover')}
              onClick={() => {
                setMenuOpen((v) => !v);
                audioClick('press');
              }}
            >
              <span className="accent-trigger-dot" aria-hidden />
              <span className="accent-trigger-label">{current.label}</span>
              <span className="accent-caret" aria-hidden>
                ▾
              </span>
            </button>
            {menuOpen && (
              <div className="accent-menu" role="listbox" aria-label="Акцент интерфейса">
                {data.accents.map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    role="option"
                    className={`accent-option${option.id === state.accentId ? ' is-current' : ''}`}
                    aria-selected={option.id === state.accentId}
                    data-accent-id={option.id}
                    onMouseEnter={() => audioClick('hover')}
                    onClick={() => pick(option.id)}
                  >
                    <span
                      className="accent-option-dot"
                      aria-hidden
                      style={
                        {
                          '--dot': option.id === 'auto' ? 'var(--accent)' : option.hex,
                        } as CSSProperties
                      }
                    />
                    <span className="accent-option-label">{option.label}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
          <span
            className="accent-dot"
            data-testid="accent-dot"
            aria-hidden
            title={current.label}
          />

          <div className="uptime" data-testid="uptime">
            <span className="uptime-label">UPTIME</span>
            <span className="uptime-value">{formatUptime(now - state.bootTime)}</span>
          </div>

          <div className="status" data-testid="core-status">
            <span className="status-dot" aria-hidden />
            CORE ONLINE
          </div>

          <button
            type="button"
            className="theme-toggle"
            data-testid="theme-toggle"
            onMouseEnter={() => audioClick('hover')}
            onClick={toggleTheme}
          >
            {/* подпись по факту темы экрана: в тёмной — цель светлая, и наоборот */}
            {state.theme === 'dark' ? '☀ light' : '☾ dark'}
          </button>
        </div>
      </header>
    </section>
  );
}
