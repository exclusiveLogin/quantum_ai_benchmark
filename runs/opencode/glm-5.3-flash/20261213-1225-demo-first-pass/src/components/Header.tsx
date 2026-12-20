import { useEffect, useRef, useState } from 'react';
import { useStore } from '../state/useStore';
import {
  DEFAULT_ACCENT,
  appState,
  resolveAccentHex,
  setAccent,
  setTheme,
  type AccentChoice,
} from '../state/appState';
import { formatUptime, uptimeMs } from '../lib/clock';
import { audioEngine } from '../audio/engine';
import { logFeed } from '../state/logFeed';

/**
 * Точка-цвет текущего акцента. Цвет приходит из стора/данных, поэтому
 * инлайн-стиль — единственный способ без хардкода в разметке.
 */
function Swatch({ hex, glow = true }: { hex: string; glow?: boolean }) {
  return (
    <span
      className="swatch"
      style={{ background: hex, boxShadow: glow ? `0 0 7px ${hex}b3` : undefined }}
    />
  );
}

/**
 * Выпадашка акцента: «Авто (по пресету)» + палитра из данных.
 * Ручной выбор перебивает пресет, «Авто» возвращает акцент активного пресета.
 */
function AccentMenu() {
  const state = useStore(appState);
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const currentHex = resolveAccentHex(state);
  // Точка строки «Авто» показывает, ЧТО вернёт авто: пресет ещё не выбран — дефолт.
  const autoHex = state.accent.kind === 'auto' ? currentHex : DEFAULT_ACCENT;
  const selectedId = state.accent.kind === 'manual' ? state.accent.optionId : null;

  const pick = (choice: AccentChoice) => {
    setAccent(choice);
    setOpen(false);
  };

  return (
    <div className="accent-wrap" ref={wrapRef}>
      <button
        type="button"
        className="btn accent-trigger"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <Swatch hex={currentHex} />
        <span>АКЦЕНТ</span>
      </button>
      {open && (
        <div className="accent-menu" role="listbox" aria-label="Акцент интерфейса">
          <button
            type="button"
            role="option"
            aria-selected={selectedId === null}
            className={`accent-item${selectedId === null ? ' selected' : ''}`}
            onClick={() => pick({ kind: 'auto' })}
          >
            <Swatch hex={autoHex} glow={false} />
            Авто (по пресету)
          </button>
          {state.accentOptions.map((option) => (
            <button
              type="button"
              key={option.id}
              role="option"
              aria-selected={option.id === selectedId}
              className={`accent-item${option.id === selectedId ? ' selected' : ''}`}
              onClick={() => pick({ kind: 'manual', optionId: option.id })}
            >
              <Swatch hex={option.hex} />
              {option.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Шапка HUD: бренд, UPTIME (живой счётчик), статус ядра, акцент, тема. */
export function Header() {
  const state = useStore(appState);
  const [now, setNow] = useState(uptimeMs);
  // Звук по умолчанию выключен; включение — только явный клик (T9).
  const [soundOn, setSoundOn] = useState(audioEngine.enabled());

  useEffect(() => {
    const id = window.setInterval(() => setNow(uptimeMs()), 250);
    return () => window.clearInterval(id);
  }, []);

  return (
    <header className="panel app-header zone-header">
      <div className="brand">
        <span className="brand-marker" />
        <span className="brand-title">QUANTUM NEURAL CORE</span>
        <span className="brand-subtitle">монитор нейро-ядра и телеметрии</span>
      </div>
      <div className="header-spacer" />
      <div className="header-cluster">
        <div className="header-stat">
          <span className="stat-label">UPTIME</span>
          <span className="stat-value">{formatUptime(now)}</span>
        </div>
        <div className="status">
          <span className="status-dot" />
          <span className="status-ok">CORE ONLINE</span>
        </div>
        <AccentMenu />
        <button
          type="button"
          className="btn"
          data-sound={soundOn ? 'on' : 'off'}
          title="Процедурный звук (Web Audio)"
          onClick={() => {
            // Явный жест: контекст Web Audio создаётся именно здесь.
            const next = audioEngine.toggle();
            setSoundOn(next);
            logFeed.event(
              'AUDIO',
              'INFO',
              next ? 'звук включён: дрон и клики интерфейса' : 'звук выключен',
            );
          }}
        >
          {soundOn ? '♪ вкл' : '♪ выкл'}
        </button>
        <button
          type="button"
          className="btn"
          title="Переключить тему"
          onClick={() => setTheme(state.theme === 'dark' ? 'light' : 'dark')}
        >
          {state.theme === 'dark' ? '☀ light' : '☾ dark'}
        </button>
      </div>
    </header>
  );
}
