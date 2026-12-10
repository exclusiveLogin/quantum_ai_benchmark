interface Props {
  speed: number
  density: number
  pulse: number
  particles: number
  presets: { id: string; label: string; accent: string }[]
  activePresetId: string
  soundOn: boolean
  onChangeSpeed: (v: number) => void
  onChangeDensity: (v: number) => void
  onChangePulse: (v: number) => void
  onChangeParticles: (v: number) => void
  onPickPreset: (id: string) => void
  onToggleSound: () => void
}

/** Док: слайдеры мгновенно меняют сцену; пресеты-эталоны; звук — только по явному клику. */
export function Dock(p: Props): JSX.Element {
  return (
    <footer className="zone area-dock" style={{ boxShadow: 'none', borderLeft: 'none', borderRight: 'none', borderBottom: 'none' }}>
      <div className="dock-inner">
        <label className="slider">
          <span className="lab"><span>Скорость вращения</span><b>{p.speed.toFixed(2)}x</b></span>
          <input type="range" min={0.2} max={3.5} step={0.05} value={p.speed}
            onChange={(e) => p.onChangeSpeed(parseFloat(e.target.value))} />
        </label>
        <label className="slider">
          <span className="lab"><span>Плотность связей</span><b>{Math.round(p.density * 100)}%</b></span>
          <input type="range" min={0.05} max={1} step={0.05} value={p.density}
            onChange={(e) => p.onChangeDensity(parseFloat(e.target.value))} />
        </label>
        <label className="slider">
          <span className="lab"><span>Частота импульсов</span><b>{p.pulse.toFixed(1)} Hz</b></span>
          <input type="range" min={0.5} max={5} step={0.1} value={p.pulse}
            onChange={(e) => p.onChangePulse(parseFloat(e.target.value))} />
        </label>
        <label className="slider" style={{ maxWidth: 170 }}>
          <span className="lab"><span>Число частиц</span><b>{p.particles}</b></span>
          <input type="range" min={60} max={400} step={10} value={p.particles}
            onChange={(e) => p.onChangeParticles(parseInt(e.target.value, 10))} />
        </label>

        <div className="dock-presets">
          <span className="cap" style={{ fontSize: 10, letterSpacing: '0.14em', color: 'var(--ink-faint)', textTransform: 'uppercase', marginRight: 4 }}>Пресеты</span>
          {p.presets.map((pr) => (
            <button
              key={pr.id}
              className="preset-btn"
              aria-pressed={p.activePresetId === pr.id}
              onClick={() => p.onPickPreset(pr.id)}
            >
              <span className="swatch" style={{ background: pr.accent, boxShadow: `0 0 7px ${pr.accent}` }} />
              {pr.label}
            </button>
          ))}
          <button className="sound-btn" aria-pressed={p.soundOn} onClick={p.onToggleSound}>
            {p.soundOn ? '♪ Звук ВКЛ' : '♪ Звук ВЫКЛ'}
          </button>
        </div>
      </div>
    </footer>
  )
}
