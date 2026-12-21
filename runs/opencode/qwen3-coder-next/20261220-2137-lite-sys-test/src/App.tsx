import { useState, useRef, useEffect } from 'react';
import { useSimulation } from './hooks/useSimulation';
import { useAudio } from './hooks/useAudio';
import { Inspector } from './components/Inspector';
import { Telemetry } from './components/Telemetry';
import { AccentSelector } from './components/AccentSelector';
import { Dock } from './components/Dock';
import { SimulationCanvas } from './components/SimulationCanvas';
import { EqualizerWidget } from './components/EqualizerWidget';
import { LocusWidget } from './components/LocusWidget';
import { Oscilloscope } from './components/Oscilloscope';
import { PresetButtons } from './components/PresetButtons';
import { nodes } from './data/nodes';

/** Full topology library (spec PROMPT.md): sphere is the base, the rest are distinct forms. */
const TOPOLOGY_PRESETS = [
  { id: 'sphere', label: 'Fibonacci sphere', desc: 'Golden-ratio spiral' },
  { id: 'torus', label: 'Torus ring', desc: 'XZ-plane donut' },
  { id: 'disc', label: 'Flat disc', desc: 'XZ spiral fill' },
  { id: 'helix', label: 'Double helix', desc: 'Two strands, 180°' },
  { id: 'bundle', label: 'Bundle', desc: 'Dense axial swarm' },
  { id: 'bundle-broken', label: 'Broken bundle', desc: 'Zig-zag segments' },
  { id: 'fractal-tree', label: 'Fractal tree', desc: 'Recursive branches' },
  { id: 'fractal-shell', label: 'Fractal shell', desc: 'Nested spheres' },
  { id: 'fractal-snowflake', label: 'Snowflake', desc: 'Recursive star' },
  { id: 'fractal-tetra', label: 'Sierpinski tetra', desc: 'Recursive tetrahedra' },
  { id: 'shard-field', label: 'Shard field', desc: 'Clustered shards' },
  { id: 'vortex', label: 'Vortex', desc: 'Funnel spiral' },
  { id: 'lattice-cube', label: 'Cube lattice', desc: 'Axial grid' },
  { id: 'nebula', label: 'Nebula', desc: 'Dense core, haze' },
];

const THEME_KEY = 'qnc-theme';

export const App = () => {
  const containerRef = useRef<HTMLDivElement>(null);
  const {
    particleCount,
    setParticleCount,
    topology,
    setTopology,
    rotationSpeed,
    setRotationSpeed,
    linkDensity,
    setLinkDensity,
    pulseHz,
    setPulseHz,
    accentColor,
    setAccentColor,
    nodeSelection,
    handleNodeSelect,
    logs,
    currentTime,
    uptime,
    applyPreset,
    addLog,
    engineReady,
    canvasRef,
    simRef,
    terminalRef,
    terminalScrolled,
    handleTerminalScroll,
  } = useSimulation(containerRef);

  // Theme (one variable set, persisted).
  const [light, setLight] = useState(() => {
    try {
      return localStorage.getItem(THEME_KEY) === 'light';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem(THEME_KEY, light ? 'light' : 'dark');
    } catch { /* ignore */ }
    document.documentElement.dataset.theme = light ? 'light' : 'dark';
    document.documentElement.style.setProperty('--accent', accentColor);
  }, [light, accentColor]);

  // Seed node hues into the engine so a selected cluster lights in its node's colour.
  useEffect(() => {
    if (engineReady && simRef.current) {
      simRef.current.setNodeHues(nodes.map((n) => n.hue));
    }
  }, [engineReady, simRef]);

  // Pointer interaction on the scene: cursor repulsion + click shockwave.
  const handlePointerMove = (e: React.PointerEvent<HTMLElement>) => {
    if (!simRef.current) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    const y = ((e.clientY - rect.top) / rect.height) * 2 - 1;
    simRef.current.setCursor(x, y, 0.34);
  };
  const handlePointerLeave = () => {
    if (simRef.current) simRef.current.setCursor(0, 0, 1000);
  };

  const { soundOn, toggleSound, playClick } = useAudio();

  return (
    <div className="app" ref={containerRef} style={{ '--accent-color': accentColor } as React.CSSProperties}>
      {/* Header */}
      <header className="header">
        <div className="header-left">
          <span className="app-title">◉ QUANTUM NEURAL CORE</span>
          <span className="app-subtitle">«монитор нейро-ядра и телеметрии»</span>
        </div>
        <div className="header-right">
          <AccentSelector
            accentColor={accentColor}
            onAccentChange={setAccentColor}
          />
          <div className="uptime">UPTIME {currentTime.toISOString().substr(11, 8)}</div>
          <div className="status status-online">CORE ONLINE</div>
          <button
            className="theme-toggle"
            onClick={() => setLight(!light)}
            aria-label="Toggle theme"
          >
            {light ? '☾' : '☀'}
          </button>
        </div>
      </header>

      {/* Main Grid */}
      <main className="main-grid">
        {/* Inspector (Left) */}
        <aside className="inspector-zone">
          <Inspector
            nodes={nodes.map((n, i) => ({
              id: i,
              label: n.label,
              channel: n.channel,
              voltage: n.voltage,
              selected: nodeSelection.includes(i),
              hue: n.hue,
            }))}
            onNodeSelect={handleNodeSelect}
          />
          <div className="spec-cards">
            <h4>TOPOLOGY</h4>
            <div className="topology-selector">
              {TOPOLOGY_PRESETS.map((t) => (
                <button
                  key={t.id}
                  className={`topology-card ${topology === t.id ? 'active' : ''}`}
                  onClick={() => { playClick(); setTopology(t.id as never); }}
                >
                  <span className="topology-name">{t.label}</span>
                  <span className="topology-desc">{t.desc}</span>
                </button>
              ))}
            </div>
            <p className="spec-note">
              {TOPOLOGY_PRESETS.find((t) => t.id === topology)?.desc || ''}
            </p>
          </div>
        </aside>

        {/* Scene (Center) */}
        <section
          className="scene-zone"
          onPointerMove={handlePointerMove}
          onPointerLeave={handlePointerLeave}
        >
          <SimulationCanvas
            ref={canvasRef}
            width={600}
            height={450}
            onMount={() => {}}
            onUpdate={() => {}}
            onClick={(nx, ny) => {
              if (!simRef.current) return;
              // world coords: expand [-1,1] to the particle extent and fire the shockwave.
              simRef.current.triggerWave(nx * 1.4, ny * 1.4);
              addLog('CORE', 'INFO', 'Shockwave triggered', 200);
            }}
          />
          <div className="scene-info">
            <div className="info-item">Rotation: {rotationSpeed.toFixed(2)}x</div>
            <div className="info-item">Links: {(linkDensity * 100).toFixed(0)}%</div>
            <div className="info-item">Pulse: {pulseHz.toFixed(1)} Hz</div>
            <div className="info-item">Selected: {nodeSelection.length} nodes</div>
            <div className="info-item">Topology: {topology}</div>
          </div>
        </section>

        {/* Telemetry (Right) */}
        <section className="telemetry-zone">
          <Telemetry
            terminalRef={terminalRef}
            onTerminalScroll={handleTerminalScroll}
            terminalScrolled={terminalScrolled}
          />
          <div className="widgets-container">
            <div className="widget">
              <h4>ЭКВАЛАЙЗЕР-СПЕКТРОГРАФ</h4>
              <EqualizerWidget simRef={simRef} />
            </div>
            <div className="widget">
              <h4>ЛОКУС РАСПРЕДЕЛЕНИЯ ЭНЕРГИИ</h4>
              <LocusWidget simRef={simRef} />
            </div>
            <div className="widget">
              <h4>ОСЦИЛЛОГРАФ</h4>
              <Oscilloscope />
            </div>
          </div>
        </section>
      </main>

      {/* Dock (Bottom) */}
      <footer className="dock-zone">
        <PresetButtons topology={topology} applyPreset={applyPreset} />
        <Dock
          rotationSpeed={rotationSpeed}
          setRotationSpeed={setRotationSpeed}
          linkDensity={linkDensity}
          setLinkDensity={setLinkDensity}
          pulseHz={pulseHz}
          setPulseHz={setPulseHz}
          particleCount={particleCount}
          setParticleCount={setParticleCount}
          soundOn={soundOn}
          onToggleSound={toggleSound}
        />
      </footer>
    </div>
  );
};
