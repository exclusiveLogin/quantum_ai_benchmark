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
import { useRef, useEffect } from 'react';

export const App = () => {
  const {
    nodeSelection,
    logs,
    uptime,
    applyPreset,
  } = useSimulation();

  // Refs for simulation
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const simRef = useRef<any>(null);

  // Initialize simulation on mount
  useEffect(() => {
    // Lazy load simulation
    import('./domain/simulation').then(({ Simulation }) => {
      simRef.current = new Simulation(150, 'sphere');
      
      // Initial render
      const canvas = canvasRef.current;
      if (canvas) {
        const ctx = canvas.getContext('2d');
        if (ctx && simRef.current) {
          simRef.current.draw(ctx, canvas.width, canvas.height, '#00f0ff');
        }
      }
    });
  }, []);

  return (
    <div className="app" style={{ '--accent-color': '#00f0ff' } as React.CSSProperties}>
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
        </div>
      </header>

      {/* Main Grid */}
      <main className="main-grid">
        {/* Inspector (Left) */}
        <aside className="inspector-zone">
          <Inspector />
          <div className="spec-cards">
            {[
              { title: 'Fibonacci sphere', desc: 'Particles on golden-ratio spiral' },
              { title: 'Custom matrices', desc: 'Canvas 2D X/Y/Z and perspective' },
              { title: 'Dual-channel scope', desc: 'Oscilloscope with trace' },
            ].map((spec, i) => (
              <div key={i} className="spec-card">
                <h4>{spec.title}</h4>
                <p>{spec.desc}</p>
              </div>
            ))}
          </div>
        </aside>

        {/* Scene (Center) */}
        <section className="scene-zone">
          <SimulationCanvas
            ref={canvasRef}
            width={600}
            height={450}
            onMount={(canvas, ctx) => {
              if (simRef.current) {
                simRef.current.draw(ctx, canvas.width, canvas.height, '#00f0ff');
              }
            }}
          />
          <div className="scene-info">
            <div className="info-item">Rotation: 1.00x</div>
            <div className="info-item">Links: 55%</div>
            <div className="info-item">Pulse: 1.2 Hz</div>
            <div className="info-item">Selected: {nodeSelection.length} nodes</div>
          </div>
        </section>

        {/* Telemetry (Right) */}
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
