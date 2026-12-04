import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Synth } from './audio/synth';
import { hexToRgb, hslRgb } from './domain/color';
import { fmtLogClock, fmtVolt } from './domain/format';
import type { Catalog, LogRec, SceneBridge } from './domain/types';
import { loadCatalog } from './load/catalog';
import { Dock, Header, Inspector, type UiState } from './ui/Chrome';
import { Equalizer } from './ui/Equalizer';
import { Locus } from './ui/Locus';
import { LogView, type LogLine } from './ui/LogView';
import { SceneView } from './ui/SceneView';
import { Scope } from './ui/Scope';

const MOOD: Record<string, string[]> = {
  calm: ['BOOT', 'INFO'],
  warn: ['WARN'],
  info: ['INFO', 'DRIFT'],
  pulse: ['PULSE'],
};

function readTheme(): 'dark' | 'light' {
  try {
    return localStorage.getItem('qnc-theme') === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

function hash01(n: number): number {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

function pickLog(pool: LogRec[], mood: string, salt: number): LogRec {
  const levels = MOOD[mood] ?? MOOD.calm;
  const level = levels[Math.floor(hash01(salt) * levels.length)] ?? levels[0];
  const bag = pool.filter((item) => item.level === level);
  const src = bag.length ? bag : pool;
  return src[Math.floor(hash01(salt + 3) * src.length)] ?? pool[0];
}

/**
 * Корень экрана. Каталог грузится один раз из `data.json`, канва и приборы живут отдельно.
 * Состояние не дублирует числа сцены: они остаются в снимке.
 */
export function App() {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [state, setState] = useState<UiState | null>(null);
  const [lines, setLines] = useState<LogLine[]>([]);
  const [sound, setSound] = useState(false);
  const [now, setNow] = useState(() => performance.now());
  const [error, setError] = useState('');
  const started = useRef(performance.now());
  const seq = useRef(1);
  const salt = useRef(1);
  const bridgeRef = useRef<SceneBridge>(emptyBridge());
  const pulseRef = useRef(1.2);
  const synth = useRef(new Synth());
  const catalogRef = useRef<Catalog | null>(null);
  const stateRef = useRef<UiState | null>(null);
  const seeded = useRef(false);

  useEffect(() => {
    let live = true;
    loadCatalog()
      .then((data) => {
        if (!live) return;
        const preset = data.presets[0];
        const next: UiState = {
          theme: readTheme(),
          accentId: 'auto',
          presetId: preset.id,
          topologyId: preset.topology,
          speed: preset.speed,
          density: preset.linkDensity,
          pulseHz: preset.pulseHz,
          particles: data.core.particleDefault,
          selected: [],
        };
        catalogRef.current = data;
        stateRef.current = next;
        setCatalog(data);
        setState(next);
      })
      .catch((err: unknown) => {
        if (live) setError(err instanceof Error ? err.message : 'сбой загрузки данных');
      });
    return () => {
      live = false;
    };
  }, []);

  const pushLine = useCallback((mood: string, fresh: boolean, focusIndex: number | null) => {
    const data = catalogRef.current;
    const ui = stateRef.current;
    if (!data || !ui) return;
    salt.current += 1;
    const rec = focusIndex === null
      ? pickLog(data.logs, mood, salt.current)
      : { level: 'INFO', source: 'NODE', tone: 'info' };
    const nodeIndex = focusIndex === null
      ? Math.floor(hash01(salt.current + 9) * data.nodes.length)
      : focusIndex;
    const node = data.nodes[nodeIndex] ?? data.nodes[0];
    const source = rec.source === 'CORE' ? 'CORE' : node.id;
    const wobble = 0.9 + hash01(salt.current + node.voltage) * 0.22;
    const id = seq.current;
    seq.current += 1;
    const line: LogLine = {
      id,
      clock: fmtLogClock(performance.now() - started.current),
      source,
      sourceKind: source === 'CORE' ? 'core' : 'node',
      level: rec.level,
      hex: `0x${Math.floor(hash01(salt.current + 4) * 0xffffff).toString(16).toUpperCase().padStart(6, '0')}`,
      value: fmtVolt(node.voltage * wobble),
      fresh,
    };
    setLines((prev) => [...prev, line].slice(-data.core.historyLimit));
    window.setTimeout(() => {
      setLines((prev) => prev.map((item) => (item.id === id ? { ...item, fresh: false } : item)));
    }, 260);
  }, []);

  useEffect(() => {
    if (!catalog || !state || seeded.current) return;
    seeded.current = true;
    pushLine('calm', false, null);
    pushLine('calm', false, null);
    pushLine('info', false, null);
  }, [catalog, pushLine, state]);

  useEffect(() => {
    if (!catalog) return undefined;
    let timer = 0;
    let stop = false;
    const tick = () => {
      if (stop) return;
      const mood = catalogRef.current?.presets.find((p) => p.id === stateRef.current?.presetId)?.logMood ?? 'calm';
      pushLine(mood, true, null);
      const hz = Math.max(0.4, pulseRef.current);
      timer = window.setTimeout(tick, Math.max(240, 1400 / hz));
    };
    timer = window.setTimeout(tick, 700);
    return () => {
      stop = true;
      window.clearTimeout(timer);
    };
  }, [catalog, pushLine]);

  useEffect(() => {
    const id = window.setInterval(() => setNow(performance.now()), 250);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (!state) return;
    stateRef.current = state;
    pulseRef.current = state.pulseHz;
    const root = document.documentElement;
    root.dataset.theme = state.theme;
    try {
      localStorage.setItem('qnc-theme', state.theme);
    } catch {
      /* приватный режим — тема живёт только в сессии */
    }
  }, [state]);

  const accentHex = useMemo(() => {
    if (!catalog || !state) return '#00f0ff';
    const preset = catalog.presets.find((item) => item.id === state.presetId) ?? catalog.presets[0];
    if (state.accentId === 'auto') return preset.accent;
    const manual = catalog.accents.find((item) => item.id === state.accentId);
    return manual?.hex || preset.accent;
  }, [catalog, state]);

  useEffect(() => {
    const [r, g, b] = hexToRgb(accentHex);
    const root = document.documentElement;
    root.style.setProperty('--accent', accentHex);
    root.style.setProperty('--accent-rgb', `${r} ${g} ${b}`);
    root.style.setProperty('--scroll-thumb', `rgba(${r}, ${g}, ${b}, 0.55)`);
    root.style.setProperty('--scroll-thumb-hot', `rgba(${r}, ${g}, ${b}, 0.95)`);
    const track = root.dataset.theme === 'light' ? 'rgba(198, 214, 228, 0.95)' : 'rgba(8, 12, 18, 0.95)';
    root.style.setProperty('--scroll-track', track);
  }, [accentHex, state?.theme]);

  useEffect(() => {
    if (!sound) return undefined;
    const down = (event: PointerEvent) => {
      const el = event.target instanceof Element ? event.target : null;
      if (el?.closest('button, select, input')) synth.current.click();
    };
    const over = (event: PointerEvent) => {
      const el = event.target instanceof Element ? event.target : null;
      if (!el?.closest('button, select')) return;
      const from = event.relatedTarget instanceof Element ? event.relatedTarget : null;
      if (from?.closest('button, select') === el.closest('button, select')) return;
      synth.current.hover();
    };
    window.addEventListener('pointerdown', down);
    window.addEventListener('pointerover', over);
    return () => {
      window.removeEventListener('pointerdown', down);
      window.removeEventListener('pointerover', over);
    };
  }, [sound]);

  if (error) {
    return <div className="boot-fail">{error}</div>;
  }
  if (!catalog || !state) {
    return (
      <div className="app booting" data-zone="header">
        <header className="header panel">
          <div className="brand"><strong>QUANTUM NEURAL CORE</strong></div>
          <span className="status">СИНХРОНИЗАЦИЯ</span>
        </header>
      </div>
    );
  }

  const topo = catalog.topologies.find((item) => item.id === state.topologyId) ?? catalog.topologies[0];
  const tintIndex = state.selected.length ? state.selected[state.selected.length - 1] : null;
  const tintNode = tintIndex === null ? null : catalog.nodes[tintIndex];
  bridgeRef.current = {
    topologyId: state.topologyId,
    particleCount: state.particles,
    speed: state.speed,
    density: state.density,
    pulseHz: state.pulseHz,
    selected: state.selected,
    accent: hexToRgb(accentHex),
    sceneTint: tintNode ? hslRgb(tintNode.hue, 0.8, 0.62) : null,
    theme: state.theme,
    hues: catalog.nodes.map((node) => node.hue),
    loads: catalog.nodes.map((node) => node.load),
    voltages: catalog.nodes.map((node) => node.voltage),
    morphMs: catalog.core.morphMs,
    bandsPerNode: catalog.core.bandsPerNode,
    targetPitch: topo.pitch,
  };
  const energy = catalog.nodes.reduce((sum, node) => sum + node.load * node.voltage, 0) / catalog.nodes.length;

  return (
    <div className="app" data-ready="1">
      <Header
        catalog={catalog}
        state={state}
        accentHex={accentHex}
        uptimeMs={now - started.current}
        onAccent={(accentId) => setState((prev) => (prev ? { ...prev, accentId } : prev))}
        onTheme={() => setState((prev) => (prev ? { ...prev, theme: prev.theme === 'dark' ? 'light' : 'dark' } : prev))}
      />
      <Inspector
        catalog={catalog}
        state={state}
        onNode={(index) => {
          setState((prev) => {
            if (!prev) return prev;
            const has = prev.selected.includes(index);
            const selected = has ? prev.selected.filter((item) => item !== index) : [...prev.selected, index];
            stateRef.current = { ...prev, selected };
            return stateRef.current;
          });
          pushLine('info', true, index);
        }}
        onTopology={(topologyId) => setState((prev) => (prev ? { ...prev, topologyId } : prev))}
      />
      <SceneView bridge={bridgeRef} caption={catalog.core.sceneCaption} detail={catalog.core.sceneDetail} />
      <aside className="telemetry" data-zone="telemetry">
        <LogView lines={lines} />
        <Scope
          pulseRef={pulseRef}
          energy={energy}
          channels={catalog.channels}
          theme={state.theme}
          caption={catalog.core.scopeCaption}
        />
        <Equalizer nodes={catalog.nodes} theme={state.theme} />
        <Locus nodes={catalog.nodes} theme={state.theme} />
      </aside>
      <Dock
        catalog={catalog}
        state={state}
        sound={sound}
        onSpeed={(speed) => setState((prev) => (prev ? { ...prev, speed } : prev))}
        onDensity={(density) => setState((prev) => (prev ? { ...prev, density } : prev))}
        onPulse={(pulseHz) => setState((prev) => (prev ? { ...prev, pulseHz } : prev))}
        onParticles={(particles) => setState((prev) => (prev ? { ...prev, particles } : prev))}
        onPreset={(presetId) => {
          const nextPreset = catalog.presets.find((item) => item.id === presetId);
          if (!nextPreset) return;
          setState((prev) => (prev ? {
            ...prev,
            presetId: nextPreset.id,
            topologyId: nextPreset.topology,
            speed: nextPreset.speed,
            density: nextPreset.linkDensity,
            pulseHz: nextPreset.pulseHz,
            accentId: 'auto',
          } : prev));
          stateRef.current = stateRef.current ? {
            ...stateRef.current,
            presetId: nextPreset.id,
            topologyId: nextPreset.topology,
            speed: nextPreset.speed,
            density: nextPreset.linkDensity,
            pulseHz: nextPreset.pulseHz,
            accentId: 'auto',
          } : stateRef.current;
          pushLine(nextPreset.logMood, true, null);
        }}
        onSound={() => {
          void synth.current.toggle().then((on) => setSound(on));
        }}
      />
    </div>
  );
}

function emptyBridge(): SceneBridge {
  return {
    topologyId: 'sphere',
    particleCount: 150,
    speed: 1,
    density: 0.55,
    pulseHz: 1.2,
    selected: [],
    accent: [0, 240, 255],
    sceneTint: null,
    theme: 'dark',
    hues: [],
    loads: [],
    voltages: [],
    morphMs: 850,
    bandsPerNode: 6,
    targetPitch: 0.42,
  };
}
