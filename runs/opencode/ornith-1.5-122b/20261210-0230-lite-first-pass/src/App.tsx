import { useEffect, useRef, useState } from 'react'
import { Engine } from './scene/engine'
import { loadSceneData, type SceneData } from './lib/load'
import { AudioEngine } from './audio/audio'
import { Header } from './components/Header'
import { Inspector } from './components/Inspector'
import { SceneCanvas } from './components/SceneCanvas'
import { Equalizer } from './components/Equalizer'
import { Locus } from './components/Locus'
import { LoadWidget } from './components/LoadWidget'
import { SpectrumWidget } from './components/SpectrumWidget'
import { Scope } from './components/Scope'
import { Telemetry } from './components/Telemetry'
import { Dock } from './components/Dock'

type Params = { particleCount: number; speed: number; linkDensity: number; pulseHz: number }

function hexToRgb3(hex: string): string {
  const m = hex.replace('#', '')
  const n = parseInt(m.length === 3 ? m.split('').map((c) => c + c).join('') : m, 16)
  return `${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}`
}

/** Корневой компонент: собирает сетку 3×3 (5 зон), шагает движок и управляет состоянием UI. */
export function App(): JSX.Element {
  const [data, setData] = useState<SceneData | null>(null)
  const [theme, setTheme] = useState<'dark' | 'light'>('dark')
  const [accentChoice, setAccentChoice] = useState('auto')
  const [presetId, setPresetId] = useState('neuronal-calm')
  const [soundOn, setSoundOn] = useState(false)
  const [uptime, setUptime] = useState(0)
  const [params, setParams] = useState<Params>({ particleCount: 150, speed: 1.0, linkDensity: 0.55, pulseHz: 1.2 })

  const engineRef = useRef<Engine | null>(null)
  const audioRef = useRef<AudioEngine | null>(null)
  const lastAccentRef = useRef<string>('')

  // загрузка источников значений (ленивый динамический import)
  useEffect(() => {
    let alive = true
    loadSceneData().then((d) => { if (alive) setData(d) })
    return () => { alive = false }
  }, [])

  // тема: восстановление из localStorage + применение переменной
  useEffect(() => {
    const saved = localStorage.getItem('qnc-theme')
    setTheme(saved === 'light' || saved === 'dark' ? saved : 'dark')
  }, [])
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme)
    localStorage.setItem('qnc-theme', theme)
  }, [theme])

  // живой UPTIME (секунды)
  useEffect(() => {
    const t = setInterval(() => setUptime((s) => s + 1), 1000)
    return () => clearInterval(t)
  }, [])

  // создание движка — один раз, после данных
  if (!engineRef.current && data) {
    engineRef.current = new Engine({
      nodes: data.nodes,
      presets: data.presets,
      channels: data.channels,
      accents: data.accents,
      logPool: data.logPool,
    })
  }
  const engine = engineRef.current

  // rAF-цикл: шаг движка + подстановка --accent при изменении (единым движением красит UI).
  // Объявлен ДО раннего возврата — иначе число хуков менялось бы между рендерами (React #310).
  useEffect(() => {
    if (!engine) return
    let raf = 0
    let last = performance.now()
    const loop = (now: number): void => {
      const dt = Math.min(0.05, (now - last) / 1000)
      last = now
      engine.step(dt)
      const hex = engine.sceneAccentHex()
      if (hex !== lastAccentRef.current) {
        lastAccentRef.current = hex
        const root = document.documentElement
        root.style.setProperty('--accent', hex)
        root.style.setProperty('--accent-rgb', hexToRgb3(hex))
      }
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => { cancelAnimationFrame(raf); audioRef.current?.stop() }
  }, [engine])

  if (!engine || !data) {
    return <LoadingScreen />
  }

  // --- обработчики (движок уже создан) ---
  const onToggleTheme = (): void => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))
  const onSelectAccent = (id: string): void => { setAccentChoice(id); engine.setAccent(id) }
  const onChangeSpeed = (v: number): void => { setParams((p) => ({ ...p, speed: v })); engine.setSpeed(v) }
  const onChangeDensity = (v: number): void => { setParams((p) => ({ ...p, linkDensity: v })); engine.setLinkDensity(v) }
  const onChangePulse = (v: number): void => { setParams((p) => ({ ...p, pulseHz: v })); engine.setPulseHz(v) }
  const onChangeParticles = (v: number): void => { setParams((p) => ({ ...p, particleCount: v })); engine.setParticleCount(v) }
  const onPickPreset = (id: string): void => {
    setPresetId(id)
    const pr = data.presets.find((x) => x.id === id)
    if (pr) setParams((p) => ({ ...p, speed: pr.speed, linkDensity: pr.linkDensity, pulseHz: pr.pulseHz }))
    engine.applyPreset(id)
  }
  const onToggleSound = (): void => {
    if (!audioRef.current) audioRef.current = new AudioEngine()
    const next = !soundOn
    if (audioRef.current.toggle(next)) {
      setSoundOn(next)
      if (next) audioRef.current.blip(880, 'up')
    }
  }

  return (
    <div className="hud">
      <Header
        accents={data.accents}
        value={accentChoice}
        uptimeSec={uptime}
        theme={theme}
        onSelect={onSelectAccent}
        onToggleTheme={onToggleTheme}
      />
      <Inspector engine={engine} topoCards={data.topologyCards} />

      <section className="zone area-scene scene-zone">
        <div className="scene-canvas-wrap">
          <SceneCanvas engine={engine} theme={theme} />
          <div className="scene-hint">движение — отталкивание · клик — ударная волна</div>
        </div>
      </section>

      <section className="zone area-telemetry">
        <div className="telemetry-body">
          <Equalizer engine={engine} theme={theme} />
          <Locus engine={engine} theme={theme} />
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6, minHeight: 0 }}>
            <LoadWidget engine={engine} theme={theme} />
            <SpectrumWidget engine={engine} theme={theme} />
          </div>
          <Scope engine={engine} theme={theme} />
          <Telemetry engine={engine} />
        </div>
      </section>

      <Dock
        speed={params.speed}
        density={params.linkDensity}
        pulse={params.pulseHz}
        particles={params.particleCount}
        presets={data.presets}
        activePresetId={presetId}
        soundOn={soundOn}
        onChangeSpeed={onChangeSpeed}
        onChangeDensity={onChangeDensity}
        onChangePulse={onChangePulse}
        onChangeParticles={onChangeParticles}
        onPickPreset={onPickPreset}
        onToggleSound={onToggleSound}
      />
    </div>
  )
}

/** Экран ожидания при ленивой загрузке данных — скелеты зон без строк-заглушек. */
function LoadingScreen(): JSX.Element {
  return (
    <div className="hud" aria-busy="true">
      <div className="zone area-header" style={{ opacity: 0.5 }} />
      <div className="zone area-inspector"><div className="skeleton-pulse" /></div>
      <div className="zone area-scene"><div className="skeleton-pulse" /></div>
      <div className="zone area-telemetry"><div className="skeleton-pulse" /></div>
      <div className="zone area-dock" style={{ opacity: 0.5 }} />
    </div>
  )
}
