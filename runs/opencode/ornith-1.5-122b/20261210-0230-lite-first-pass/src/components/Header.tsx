import { useEffect, useRef, useState } from 'react'

export interface AccentOption { id: string; label: string; hex: string }

interface Props {
  accents: AccentOption[]
  value: string
  uptimeSec: number
  theme: 'dark' | 'light'
  onSelect: (id: string) => void
  onToggleTheme: () => void
}

function fmtUptime(sec: number): string {
  const m = String(Math.floor(sec / 60)).padStart(2, '0')
  const s = String(sec % 60).padStart(2, '0')
  return `${m}:${s}`
}

/**
 * Шапка: бренд, выпадашка акцента (один цвет на весь интерфейс), живой UPTIME, статус, тема.
 * Текущий акцент — CSS-переменная --accent, которую каждый кадр подставляет движок: поэтому
 * смена акцента красит шапку и весь UI «единым движением» без перерисовки компонентов.
 */
export function Header({ accents, value, uptimeSec, theme, onSelect, onToggleTheme }: Props): JSX.Element {
  const [open, setOpen] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)
  const current = accents.find((a) => a.id === value) ?? accents[0]
  const accentVar = 'var(--accent)'

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent): void => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent): void => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <header className="zone area-header" style={{ boxShadow: 'none', borderLeft: 'none', borderRight: 'none', borderTop: 'none' }}>
      <div className="header-inner">
        <div className="brand">
          <span className="mark" />
          <span className="title">QUANTUM NEURAL CORE</span>
          <span className="sub">монитор нейро-ядра и телеметрии</span>
        </div>
        <div className="header-right">
          <div className="accent-wrap" ref={wrapRef}>
            <button className="accent-btn" aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
              <span className="swatch" style={{ background: accentVar, boxShadow: '0 0 8px var(--accent)' }} />
              АКЦЕНТ · {value === 'auto' ? 'Авто' : current.label}
            </button>
            {open && (
              <div className="accent-menu" role="listbox">
                {accents.map((a) => (
                  <button
                    key={a.id}
                    role="option"
                    aria-checked={value === a.id}
                    onClick={() => { onSelect(a.id); setOpen(false) }}
                  >
                    <span className="swatch" style={{ background: a.hex === '' ? accentVar : a.hex, color: a.hex || 'var(--accent)' }} />
                    {a.label}
                  </button>
                ))}
              </div>
            )}
          </div>
          <span className="uptime">UPTIME <b>{fmtUptime(uptimeSec)}</b></span>
          <span className="status-ok"><span className="dot" />CORE ONLINE</span>
          <button className="theme-btn" onClick={onToggleTheme} aria-label="сменить тему">
            {theme === 'dark' ? '☀ light' : '☾ dark'}
          </button>
        </div>
      </div>
    </header>
  )
}
