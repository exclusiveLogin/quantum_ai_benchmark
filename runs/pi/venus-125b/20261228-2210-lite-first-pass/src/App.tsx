import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SceneCanvas } from './components/SceneCanvas';
import { ScopeCanvas } from './components/ScopeCanvas';
import { WidgetCanvas } from './components/WidgetCanvas';
import { loadSceneData, type SceneData } from './domain/data';
import { SceneEngine } from './domain/scene';
import { ProceduralAudio } from './domain/audio';
import type { SceneSettings } from './domain/types';
import './components.css';

interface LogEntry {
  id: number;
  time: number;
  source: string;
  level: string;
  code: string;
  value: number;
  unit: string;
  message: string;
}

const timeCode = (ms: number): string => {
  const total = Math.max(0, Math.floor(ms));
  const h = String(Math.floor(total / 3600000)).padStart(2, '0');
  const m = String(Math.floor(total / 60000) % 60).padStart(2, '0');
  const s = String(Math.floor(total / 1000) % 60).padStart(2, '0');
  return `${h}:${m}:${s}.${String(total % 1000).padStart(3, '0')}`;
};

const uptime = (ms: number): string => {
  const seconds = Math.floor(ms / 1000);
  if (seconds < 3600) return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
  return `${String(Math.floor(seconds / 3600)).padStart(2, '0')}:${String(Math.floor(seconds / 60) % 60).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
};

/** Корень lite-демо: все значения сцены идут из JSON, каждый контрол меняет наблюдаемое состояние. */
export default function App(): JSX.Element {
  const [data, setData] = useState<SceneData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    if (typeof localStorage === 'undefined') return 'dark';
    return localStorage.getItem('qnc-theme') === 'light' ? 'light' : 'dark';
  });
  const [settings, setSettings] = useState<SceneSettings>({ particleCount: 150, rotationSpeed: 1, linkDensity: 0.55, pulseHz: 1.2, morphMs: 850, maxLinksPerParticle: 5, linkCutoff: 0.42 });
  const [presetId, setPresetId] = useState('neuronal-calm');
  const [topologyId, setTopologyId] = useState('sphere');
  const [accentId, setAccentId] = useState('auto');
  const [selected, setSelected] = useState<ReadonlySet<number>>(new Set());
  const [soundOn, setSoundOn] = useState(false);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [uptimeMs, setUptimeMs] = useState(0);
  const engineRef = useRef<SceneEngine | null>(null);
  const audioRef = useRef<ProceduralAudio | null>(null);
  const logRef = useRef<HTMLDivElement>(null);
  const stickLogRef = useRef(true);
  const logSequence = useRef(0);
  const started = useRef(performance.now());

  useEffect(() => {
    let mounted = true;
    void loadSceneData().then((next) => {
      if (!mounted) return;
      setData(next);
      const calm = next.presets.find((p) => p.id === 'neuronal-calm') ?? next.presets[0];
      setPresetId(calm.id);
      setTopologyId(calm.topology);
      setSettings({ particleCount: next.core.particleCount.default, rotationSpeed: calm.speed, linkDensity: calm.linkDensity, pulseHz: calm.pulseHz, morphMs: next.core.morphMs, maxLinksPerParticle: next.core.maxLinksPerParticle, linkCutoff: next.core.linkCutoff });
      setLoading(false);
    }).catch((cause: unknown) => {
      if (!mounted) return;
      setError(cause instanceof Error ? cause.message : 'Не удалось прочитать JSON-данные');
      setLoading(false);
    });
    return () => { mounted = false; };
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => setUptimeMs(performance.now() - started.current), 100);
    return () => window.clearInterval(timer);
  }, []);

  const preset = useMemo(() => data?.presets.find((p) => p.id === presetId) ?? data?.presets[0], [data, presetId]);
  const accentRgb = useMemo(() => {
    const hex = (data?.accents.find((a) => a.id === accentId)?.hex || preset?.accent || '#00f0ff').replace('#', '');
    return [0, 2, 4].map((i) => Number.parseInt(hex.slice(i, i + 2), 16)).join(',');
  }, [data, accentId, preset]);
  const accent = accentId === 'auto' ? preset?.accent ?? '#00f0ff' : data?.accents.find((a) => a.id === accentId)?.hex ?? '#00f0ff';
  const topologyTilt = data?.topologies.find((t) => t.id === topologyId)?.tilt ?? 0.22;

  const appendLog = useCallback((entry: Omit<LogEntry, 'id' | 'time'>) => {
    setLogs((old) => {
      const next = [...old, { ...entry, id: logSequence.current++, time: performance.now() - started.current }];
      return next.length > 240 ? next.slice(next.length - 240) : next;
    });
  }, []);

  useEffect(() => {
    if (!data) return;
    const calm = data.logs.find((l) => l.level === 'BOOT') ?? data.logs[0];
    appendLog({ source: calm.source, level: calm.level, code: calm.code, value: calm.value, unit: calm.unit, message: 'CORE STANDBY · OFFLINE SNAPSHOT' });
  }, [data, appendLog]);

  useEffect(() => {
    if (!data || !preset) return;
    const interval = data.core.logIntervalMs[preset.logMood] ?? 1300;
    const timer = window.setInterval(() => {
      const candidates = data.logs.filter((l) => preset.logMood === 'warn' ? l.level === 'WARN' : preset.logMood === 'pulse' ? l.level === 'PULSE' : l.mood === preset.logMood);
      const source = candidates[Math.floor(Math.random() * candidates.length)] ?? data.logs[0];
      const node = source.source.startsWith('NX-') ? data.nodes.find((n) => n.id === source.source) : undefined;
      const value = node ? (source.unit === 'V' ? node.voltage : node.load) : source.value * (0.94 + Math.random() * 0.12);
      appendLog({ source: source.source, level: source.level, code: source.code, value, unit: source.unit, message: 'LIVE TELEMETRY · LOCAL BUFFER' });
    }, interval);
    return () => window.clearInterval(timer);
  }, [data, preset, appendLog]);

  useEffect(() => {
    const el = logRef.current;
    if (el && stickLogRef.current) {
      const behavior = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
      el.scrollTo({ top: el.scrollHeight, behavior });
    }
  }, [logs]);

  const changeTheme = () => {
    setTheme((old) => {
      const next = old === 'dark' ? 'light' : 'dark';
      localStorage.setItem('qnc-theme', next);
      return next;
    });
  };

  const applyPreset = (id: string) => {
    const next = data?.presets.find((p) => p.id === id);
    if (!next || !data) return;
    setPresetId(id);
    setTopologyId(next.topology);
    setSettings((old) => ({ ...old, rotationSpeed: next.speed, linkDensity: next.linkDensity, pulseHz: next.pulseHz, morphMs: data.core.morphMs }));
    appendLog({ source: 'CORE', level: next.logMood === 'warn' ? 'WARN' : next.logMood === 'pulse' ? 'PULSE' : 'INFO', code: '0x50524554', value: next.speed, unit: 'x', message: `PRESET ${next.label.toUpperCase()} · TOPOLOGY ${next.topology.toUpperCase()}` });
    audioRef.current?.playAction();
  };

  const chooseTopology = (id: string) => {
    setTopologyId(id);
    setPresetId('');
    appendLog({ source: 'CORE', level: 'DRIFT', code: '0x544F504F', value: data?.core.morphMs ?? 850, unit: 'ms', message: `MORPH ${id.toUpperCase()} · CANVAS 2D` });
    audioRef.current?.playAction();
  };

  const chooseNode = (index: number) => {
    setSelected((old) => {
      const next = new Set(old);
      if (next.has(index)) next.delete(index); else next.add(index);
      return next;
    });
    const node = data?.nodes[index];
    if (node) appendLog({ source: node.id, level: selected.has(index) ? 'INFO' : 'PULSE', code: '0x464F4355', value: node.voltage, unit: 'V', message: selected.has(index) ? `FOCUS RELEASED ${node.id}` : `FOCUS LOCKED ${node.id}` });
    audioRef.current?.playAction();
  };

  const pulseScene = (x: number, y: number) => {
    appendLog({ source: 'CORE', level: 'PULSE', code: '0x57415645', value: Math.hypot(x, y), unit: 'u', message: `SHOCK WAVE ${Math.abs(x).toFixed(2)},${Math.abs(y).toFixed(2)}` });
    audioRef.current?.playAction();
  };

  const toggleSound = () => {
    audioRef.current ??= new ProceduralAudio();
    const next = audioRef.current.toggle();
    setSoundOn(next);
    appendLog({ source: 'CORE', level: 'INFO', code: '0x57454241', value: next ? 0.045 : 0, unit: 'gain', message: next ? 'PROCEDURAL AMBIENT ON' : 'PROCEDURAL AMBIENT OFF' });
  };

  if (loading || error) {
    return <main className="loading-screen" data-theme={theme} data-state={error ? 'error' : 'loading'}>
      <div className="loading-panel" role="status" aria-live="polite">{error || 'ЗАГРУЗКА ДАННЫХ ЯДРА • JSON SNAPSHOT'}</div>
    </main>;
  }
  if (!data) return <main className="loading-screen" data-theme={theme}>ОЖИДАНИЕ СЦЕНЫ</main>;

  return <main className="hud" data-theme={theme} data-mode="lite" data-selected={selected.size} data-accent-id={accentId} style={{ '--accent': accent, '--scroll-thumb': `rgba(${accentRgb},0.7)`, '--scroll-thumb-hot': `rgba(${accentRgb},0.95)`, '--scroll-track': theme === 'dark' ? '#0b0f16' : '#dfe7f0' } as React.CSSProperties}>
    <header className="hud-header" data-zone="header" data-testid="zone-header">
      <div className="brand"><span className="brand-dot" /> <strong>QUANTUM NEURAL CORE</strong> <span>монитор нейро-ядра и телеметрии</span></div>
      <div className="header-controls">
        <label className="accent-control"><span className="accent-dot" style={{ background: accent }} /> <span>АКЦЕНТ</span>
          <select value={accentId} data-testid="accent-select" onChange={(e) => { setAccentId(e.target.value); audioRef.current?.playAction(); }}>
            {data.accents.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
          </select>
        </label>
        <span data-testid="uptime">UPTIME {uptime(uptimeMs)}</span>
        <span className="online" data-testid="core-status"><i /> CORE ONLINE</span>
        <button className="theme-button" data-testid="theme-toggle" data-theme={theme} onClick={changeTheme}>{theme === 'dark' ? '☀ light' : '☾ dark'}</button>
      </div>
    </header>
    <section className="hud-body" data-zone="body">
      <aside className="inspector" data-zone="inspector" data-testid="zone-inspector">
        <h2>ИНСПЕКТОР • NODES</h2>
        <div className="node-list" data-testid="node-list">
          {data.nodes.map((node, index) => <button
            type="button"
            key={node.id}
            className="node"
            data-testid={`node-${node.id}`}
            data-node-id={node.id}
            data-selected={selected.has(index)}
            data-selected-count={selected.size}
            style={{ '--node-color': node.hex } as React.CSSProperties}
            onClick={() => chooseNode(index)}
          ><b>{node.id}</b><span>{node.name}</span><em>{node.channel} • {node.voltage.toFixed(2)} V</em></button>)}
        </div>
        <h3>СПЕЦИФИКАЦИЯ ЯДРА</h3>
        <div className="spec-grid">{data.specs.map((spec) => <button type="button" key={spec.id} data-testid={`spec-${spec.id}`} data-active={topologyId === spec.topology} onClick={() => chooseTopology(spec.topology)}><strong>{spec.title}</strong><small>{spec.description}</small></button>)}</div>
        <div className="topology-library" data-testid="topology-library">
          {data.topologies.map((topology) => <button type="button" key={topology.id} data-testid={`topology-${topology.id}`} data-active={topologyId === topology.id} onClick={() => chooseTopology(topology.id)}><b>{topology.label}</b><small>{topology.id} · {topology.family}</small></button>)}
        </div>
      </aside>
      <section className="scene-zone" data-zone="scene" data-testid="zone-scene">
        <div className="zone-title"><span>СЦЕНА • CANVAS 2D</span><span data-testid="scene-topology">{topologyId} · {settings.particleCount} PARTICLES</span></div>
        <SceneCanvas settings={settings} topology={topologyId} tilt={topologyTilt} accent={accent} theme={theme} selectedNodes={selected} onPulse={pulseScene} engineRef={engineRef} />
      </section>
      <aside className="telemetry" data-zone="telemetry" data-testid="zone-telemetry">
        <section className="panel log-panel" data-testid="panel-terminal">
          <h2>ТЕЛЕМЕТРИЯ • TERMINAL</h2>
          <div className="log" ref={logRef} data-testid="telemetry-log" onScroll={(e) => { const el = e.currentTarget; stickLogRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 54; }}>
            {logs.map((entry, index) => <div key={entry.id} className={index === logs.length - 1 ? 'log-row log-row-new' : 'log-row'} data-testid="log-row" data-level={entry.level} data-source={entry.source}>[{timeCode(entry.time)}] {entry.source} • {entry.level} • {entry.code} · {entry.value.toFixed(3)} {entry.unit} <small>{entry.message}</small></div>)}
          </div>
        </section>
        <section className="panel scope-panel" data-testid="panel-scope">
          <h2>ОСЦИЛЛОГРАФ</h2>
          <ScopeCanvas channels={data.channels} pulseHz={settings.pulseHz} theme={theme} />
          <div className="scope-legend">{data.channels.map((c) => <span key={c.id} data-testid={`channel-${c.id}`} data-color={theme === 'dark' ? c.colorDark : c.colorLight}>{c.label}</span>)}</div>
        </section>
        <section className="panel eq-panel" data-testid="panel-equalizer">
          <h2>ЭКВАЛАЙЗЕР-СПЕКТРОГРАФ</h2>
          <WidgetCanvas engineRef={engineRef} mode="equalizer" nodes={data.nodes} accent={accent} theme={theme} selectedNodes={selected} bandsPerNode={data.core.bandsPerNode} />
        </section>
        <section className="panel locus-panel" data-testid="panel-locus">
          <h2>ЛОКУС РАСПРЕДЕЛЕНИЯ ЭНЕРГИИ</h2>
          <WidgetCanvas engineRef={engineRef} mode="locus" nodes={data.nodes} accent={accent} theme={theme} selectedNodes={selected} bandsPerNode={data.core.bandsPerNode} />
        </section>
      </aside>
    </section>
    <footer className="hud-dock" data-zone="dock" data-testid="zone-dock">
      <div className="sliders" data-testid="dock-controls">
        {([['rotationSpeed', 'Скорость вращения', `${settings.rotationSpeed.toFixed(2)}x`, data.core.rotationSpeed, 'rotation', settings.rotationSpeed], ['linkDensity', 'Плотность связей', `${Math.round(settings.linkDensity * 100)}%`, data.core.linkDensity, 'density', settings.linkDensity], ['pulseHz', 'Частота импульсов', `${settings.pulseHz.toFixed(1)} Hz`, data.core.pulseHz, 'pulse', settings.pulseHz], ['particleCount', 'Число частиц', String(settings.particleCount), data.core.particleCount, 'particles', settings.particleCount]] as const).map(([key, label, display, range, testid, raw]) => <label key={key} data-testid={`slider-${testid}`}>
          <span>{label}</span><output>{display}</output>
          <input type="range" data-testid={`slider-input-${testid}`} aria-label={label} min={range.min} max={range.max} step={range.step} value={raw} onChange={(e) => { const next = Number(e.target.value); setSettings((old) => ({ ...old, [key]: next })); audioRef.current?.playAction(); }} />
        </label>)}
      </div>
      <div className="presets" data-testid="preset-controls">
        <span>ПРЕСЕТЫ</span>
        {data.presets.map((p) => <button type="button" key={p.id} data-testid={`preset-${p.id}`} data-active={presetId === p.id} onClick={() => applyPreset(p.id)}><i style={{ background: p.accent }} />{p.label}</button>)}
        <button type="button" className="sound" data-testid="sound-toggle" data-sound={soundOn ? 'on' : 'off'} onClick={toggleSound}>♪ Звук <b>{soundOn ? 'ON' : 'OFF'}</b></button>
      </div>
    </footer>
  </main>;
}
