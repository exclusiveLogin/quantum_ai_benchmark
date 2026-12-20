import { useState, useRef, useEffect, useCallback } from 'react';
import { useSimulation } from './hooks/useSimulation';
import { Inspector } from './components/Inspector';
import { Telemetry } from './components/Telemetry';
import { AccentSelector } from './components/AccentSelector';
import { Dock } from './components/Dock';
import { SimulationCanvas } from './components/SimulationCanvas';
import { EqualizerWidget } from './components/EqualizerWidget';
import { LocusWidget } from './components/LocusWidget';
import { Oscilloscope } from './components/Oscilloscope';
import { PresetButtons } from './components/PresetButtons';
import { nodes as nodesData } from './data/nodes';

export const App = () => {
  const containerRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<HTMLDivElement>(null);
  const terminalRef = useRef<HTMLDivElement>(null);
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
    terminalScrolled,
    handleTerminalScroll,
  } = useSimulation(containerRef);

  // Theme toggle
  const [light, setLight] = useState(() => {
    if (typeof window !== 'undefined') {
      return localStorage.getItem('qnc-theme') === 'light';
    }
    return false;
  });

  useEffect(() => {
    if (light) {
      document.documentElement.dataset.theme = 'light';
      document.documentElement.style.setProperty('--accent-color', accentColor);
    } else {
      document.documentElement.dataset.theme = 'dark';
      document.documentElement.style.setProperty('--accent-color', accentColor);
    }
    localStorage.setItem('qnc-theme', light ? 'light' : 'dark');
  }, [light, accentColor]);

  // Handle cursor movement over scene
  const handleSceneMouseMove = useCallback((e: React.MouseEvent) => {
    if (sceneRef.current && simRef.current) {
      const rect = sceneRef.current.getBoundingClientRect();
      const x = (e.clientX - rect.left - rect.width / 2) * 2;
      const y = (e.clientY - rect.top - rect.height / 2) * 2;
      simRef.current.setCursor(x, y, 1000);
    }
  }, [simRef]);

  // Handle click on scene (wave effect)
  const handleSceneClick = useCallback((e: React.MouseEvent) => {
    if (sceneRef.current && simRef.current) {
      const rect = sceneRef.current.getBoundingClientRect();
      const x = (e.clientX - rect.left - rect.width / 2) * 2;
      const y = (e.clientY - rect.top - rect.height / 2) * 2;
      simRef.current.triggerWave(x, y);
      addLog('CORE', 'PULSE', 'Wave generated', 270);
    }
  }, [simRef, addLog]);

  const topologyPresets = [
    { id: 'sphere', label: 'Fibonacci sphere', desc: 'Golden-ratio spiral' },
    { id: 'torus', label: 'Torus ring', desc: 'XZ plane donut' },
    { id: 'fractal-tree', label: 'Fractal tree', desc: 'Recursive branches' },
    { id: 'fractal-snowflake', label: 'Snowflake', desc: 'Hexagonal symmetry' },
    { id: 'bundle', label: 'Bundle', desc: 'Tight core' },
    { id: 'bundle-broken', label: 'Broken bundle', desc: 'Fragmented' },
    { id: 'drift', label: 'Drift ribbon', desc: 'Wavy flow' },
    { id: 'lattice', label: 'Lattice', desc: 'Grid pattern' },
    { id: 'disc', label: 'Disc', desc: 'Flat spiral' },
    { id: 'helix', label: 'Double helix', desc: 'Two strands' },
    { id: 'vortex', label: 'Vortex', desc: 'Spiral funnel' },
    { id: 'shard-field', label: 'Shard field', desc: 'Dense clusters' },
    { id: 'nebula', label: 'Nebula', desc: 'Dense core + sparse edge' },
    { id: 'fractal-shell', label: 'Fractal shell', desc: 'Nested spheres' },
    { id: 'fractal-tetra', label: 'Tetra', desc: 'Sierpinski tetrahedron' },
  ];

  return (
    <div className="app" ref={containerRef} style={{ display: 'flex', flexDirection: 'column', height: '100vh' }}>
      {/* Header */}
      <header className="header">
        <div className="header-left">
          <span className="app-title">◉ QUANTUM NEURAL CORE</span>
          <span className="app-subtitle">"монитор нейро-ядра и телеметрии"</span>
        </div>
        <div className="header-right">
          <AccentSelector />
          <div className="uptime">UPTIME {uptime.toFixed(2)}s</div>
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
            nodes={nodesData.map((node) => ({
              id: node.id,
              label: node.label,
              selected: nodeSelection.includes(node.id),
              hue: node.hue,
              channel: node.channel,
              voltage: node.voltage
            }))}
            onNodeSelect={handleNodeSelect}
          />
          <div className="spec-cards">
            <h4>СПЕЦИФИКАЦИЯ ЯДРА</h4>
            <div className="topology-selector">
              {topologyPresets.map((t) => (
                <button
                  key={t.id}
                  className={`topology-card ${topology === t.id ? 'active' : ''}`}
                  onClick={() => setTopology(t.id)}
                >
                  <span className="topology-name">{t.label}</span>
                  <span className="topology-desc">{t.desc}</span>
                </button>
              ))}
            </div>
            <p className="spec-note">
              {topologyPresets.find(t => t.id === topology)?.desc || ''}
            </p>
          </div>
        </aside>

        {/* Scene (Center) */}
        <section className="scene-zone" ref={sceneRef} onMouseMove={handleSceneMouseMove} onClick={handleSceneClick}>
          <SimulationCanvas
            ref={canvasRef}
            width={600}
            height={450}
            onMount={(canvas, ctx) => {
              // Initial draw
            }}
            onUpdate={(ctx, width, height) => {
              // Handled by animation loop in useSimulation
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
          <Telemetry terminalRef={terminalRef} onTerminalScroll={handleTerminalScroll} terminalScrolled={terminalScrolled} />
          <div className="widgets-container">
            <div className="widget">
              <h4>ЭКВАЛАЙЗЕР-СПЕКТРОГРАФ</h4>
              <EqualizerWidget />
            </div>
            <div className="widget">
              <h4>ЛОКУС РАСПРЕДЕЛЕНИЯ ЭНЕРГИИ</h4>
              <LocusWidget />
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
        <PresetButtons applyPreset={applyPreset} />
        <Dock 
          rotationSpeed={rotationSpeed} 
          setRotationSpeed={setRotationSpeed}
          linkDensity={linkDensity} 
          setLinkDensity={setLinkDensity}
          pulseHz={pulseHz} 
          setPulseHz={setPulseHz}
          particleCount={particleCount}
          setParticleCount={setParticleCount}
        />
      </footer>
    </div>
  );
};
