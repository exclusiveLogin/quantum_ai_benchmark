import { useState, useEffect } from 'react';

interface AccentOption { id: string; label: string; hex: string }

interface HeaderProps {
  theme: 'dark' | 'light';
  onThemeToggle: () => void;
  accents: AccentOption[];
  accentHex: string;
  accentAuto: boolean;
  setAccentAuto: (v: boolean) => void;
  manualAccent: string;
  setManualAccent: (hex: string) => void;
}

/** Шапка: название ядра, выпадашка акцента, живой UPTIME, статус CORE ONLINE, кнопка темы. */
export default function Header({
  theme, onThemeToggle, accents, accentHex,
  accentAuto, setAccentAuto, manualAccent, setManualAccent,
}: HeaderProps) {
  const [uptimeSec, setUptimeSec] = useState(0);

  // Живой счётчик UPTIME — значение растёт.
  useEffect(() => {
    const t = setInterval(() => setUptimeSec(s => s + 1), 1000);
    return () => clearInterval(t);
  }, []);

  const fmtTime = (sec: number) => {
    const m = Math.floor(sec / 60).toString().padStart(2, '0');
    const s = (sec % 60).toString().padStart(2, '0');
    return `${m}:${s}`;
  };

  // Точка текущего акцента — чтобы цвет было видно не только в подписи.
  const accentDot = accentAuto ? '#ffffff' : accentHex;

  return (
    <header className="qnc-header">
      <div className="qnc-header__left">
        <span className="qnc-header__dot" style={{ background: accentDot }} />
        <span className="qnc-header__title">QUANTUM NEURAL CORE</span>
        <span className="qnc-header__subtitle">монитор нейро-ядра и телеметрии</span>
      </div>

      <div className="qnc-header__right">
        {/* Выпадашка акцента */}
        <select
          value={accentAuto ? 'auto' : manualAccent}
          onChange={(e) => {
            const v = e.target.value;
            if (v === 'auto') setAccentAuto(true); else { setAccentAuto(false); setManualAccent(v); }
          }}
          className="qnc-accent-select"
        >
          <option value="auto">Авто (по пресету)</option>
          {accents.filter(a => a.id !== 'auto').map(a => (
            <option key={a.id} value={a.hex}>{a.label}</option>
          ))}
        </select>

        {/* Точка текущего акцента рядом со списком */}
        <span className="qnc-header__accent-dot" style={{ background: accentHex }} />

        {/* UPTIME + статус */}
        <span className="qnc-uptime">UPTIME {fmtTime(uptimeSec)}</span>
        <span className="qnc-status qnc-status--online">CORE ONLINE</span>

        {/* Кнопка темы */}
        <button
          onClick={onThemeToggle}
          className="qnc-theme-btn"
          aria-label="Переключить тему"
        >
          {theme === 'dark' ? '☾ dark' : '☀ light'}
        </button>
      </div>
    </header>
  );
}
