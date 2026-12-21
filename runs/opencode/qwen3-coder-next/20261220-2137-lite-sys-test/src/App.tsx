import { useScene, SceneProvider } from './state/SceneContext';
import type { TopologyId } from './domain/types';
import { Inspector } from './components/Inspector';
import { Telemetry } from './components/Telemetry';
import { AccentSelector } from './components/AccentSelector';
import { Dock } from './components/Dock';
import { Scene } from './components/Scene';
import { EqualizerWidget } from './components/EqualizerWidget';
import { LocusWidget } from './components/LocusWidget';
import { Oscilloscope } from './components/Oscilloscope';
import { PresetButtons } from './components/PresetButtons';

/** Full topology library (spec PROMPT.md): sphere is the base, the rest are distinct forms. */
const TOPOLOGY_PRESETS: { id: TopologyId; label: string; desc: string }[] = [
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

/** App shell. Owns the layout + header/topology controls; everything else reads
 * the scene from context. No prop drilling — the SceneProvider feeds the tree. */
const Shell = () => {
  const { topology, setTopology, accentColor, currentTime, theme, setTheme } = useScene();

  return (
    <div className="app" style={{ '--accent-color': accentColor } as React.CSSProperties}>
      {/* Header */}
      <header className="header">
        <div className="header-left">
          <span className="app-title">◉ QUANTUM NEURAL CORE</span>
          <span className="app-subtitle">«монитор нейро-ядра и телеметрии»</span>
        </div>
        <div className="header-right">
          <AccentSelector />
          <div className="uptime">UPTIME {currentTime.toISOString().substr(11, 8)}</div>
          <div className="status status-online">CORE ONLINE</div>
          <button
            className="theme-toggle"
            onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
            aria-label="Toggle theme"
          >
            {theme === 'light' ? '☾' : '☀'}
          </button>
        </div>
      </header>

      {/* Main Grid */}
      <main className="main-grid">
        {/* Inspector + topology (Left) */}
        <aside className="inspector-zone">
          <Inspector />
          <div className="spec-cards">
            <h4>TOPOLOGY</h4>
            <div className="topology-selector">
              {TOPOLOGY_PRESETS.map((t) => (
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
              {TOPOLOGY_PRESETS.find((t) => t.id === topology)?.desc || ''}
            </p>
          </div>
        </aside>

        {/* Scene (Center) */}
        <Scene />

        {/* Telemetry + widgets (Right) */}
        <section className="telemetry-zone">
          <Telemetry />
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
        <PresetButtons />
        <Dock />
      </footer>
    </div>
  );
};

export const App = () => (
  <SceneProvider>
    <Shell />
  </SceneProvider>
);
