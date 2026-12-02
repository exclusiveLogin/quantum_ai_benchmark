import { useEffect, useState } from 'react';
import { useTheme } from '../context';

interface HeaderProps {
  /** Callback to start audio on first interaction (autoplay policy). */
  onStart: () => Promise<void>;
}

/** Format elapsed ms as HH:MM:SS. */
function formatUptime(ms: number): string {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(h)}:${pad(m)}:${pad(sec)}`;
}

export function Header({ onStart }: HeaderProps) {
  const { isDark, toggle: toggleTheme } = useTheme();
  const [uptime, setUptime] = useState(0);
  const [audioOn, setAudioOn] = useState(false);

  useEffect(() => {
    const start = Date.now();
    const id = setInterval(() => setUptime(Date.now() - start), 1000);
    return () => clearInterval(id);
  }, []);

  async function handleStart() {
    await onStart();
    setAudioOn(true);
  }

  return (
    <header className="panel zone-header">
      <div className="header-brand">
        <span className="header-dot" />
        <div>
          <h1 className="header-title">QUANTUM NEURAL CORE</h1>
          <p className="header-sub">монитор нейро-ядра и телеметрия</p>
        </div>
      </div>
      <div className="header-meta">
        <span>
          UPTIME {formatUptime(uptime)}
        </span>
        <span className="header-status">CORE ONLINE</span>
        <button
          className="icon-btn"
          onClick={toggleTheme}
          aria-label="Переключить тему"
          title="Переключить тему"
        >
          <span aria-hidden>{isDark ? '☀' : '☾'}</span> {isDark ? 'light' : 'dark'}
        </button>
        <button
          className="icon-btn"
          onClick={audioOn ? undefined : handleStart}
          aria-label="Звук"
          title="Включить звук"
          disabled={audioOn}
          style={audioOn ? { opacity: 0.5 } : undefined}
        >
          <span aria-hidden>♪</span> Звук {audioOn ? 'вкл' : 'выкл'}
        </button>
      </div>
    </header>
  );
}
