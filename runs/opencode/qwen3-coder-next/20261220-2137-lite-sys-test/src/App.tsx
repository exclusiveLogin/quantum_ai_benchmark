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

/** Библиотека топологий (spec PROMPT.md/MATH §6): сфера — база, всего 14 карточек. */
const TOPOLOGY_PRESETS: { id: TopologyId; label: string; desc: string }[] = [
  { id: 'sphere', label: 'Fibonacci sphere', desc: 'golden-ratio spiral' },
  { id: 'torus', label: 'Torus ring', desc: 'XZ-plane donut' },
  { id: 'disc', label: 'Flat disc', desc: 'XZ spiral fill' },
  { id: 'helix', label: 'Double helix', desc: 'two strands, 180°' },
  { id: 'bundle', label: 'Bundle', desc: 'dense axial swarm' },
  { id: 'bundle-broken', label: 'Broken bundle', desc: 'zig-zag segments' },
  { id: 'fractal-tree', label: 'Fractal tree', desc: 'recursive branches' },
  { id: 'fractal-shell', label: 'Fractal shell', desc: 'nested spheres' },
  { id: 'fractal-snowflake', label: 'Snowflake', desc: 'recursive star' },
  { id: 'fractal-tetra', label: 'Sierpinski tetra', desc: 'recursive tetrahedra' },
  { id: 'shard-field', label: 'Shard field', desc: 'clustered shards' },
  { id: 'vortex', label: 'Vortex', desc: 'funnel spiral' },
  { id: 'lattice-cube', label: 'Cube lattice', desc: 'axial grid' },
  { id: 'nebula', label: 'Nebula', desc: 'dense core, haze' },
];

/** UPTIME — время работы ядра от старта сессии, ЧЧ:ММ:СС (DESIGN §Телеметрия). */
const formatUptime = (seconds: number): string => {
  const s = Math.floor(seconds);
  const hh = String(Math.floor(s / 3600)).padStart(2, '0');
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
};

/** App shell: сетка из трёх рядов и трёх колонок (DESIGN §Сетка экрана).
 * Правая колонка — четыре панели сверху вниз: терминал, осциллограф,
 * эквалайзер-спектрограф, локус. EQ+локус — самый крупный блок. */
const Shell = () => {
  const { topology, setTopology, accentColor, uptime, theme, setTheme } = useScene();

  return (
    <div className="app" style={{ '--accent-color': accentColor } as React.CSSProperties}>
      {/* Ряд 1: шапка на всю ширину */}
      <header className="header">
        <div className="header-left">
          <span className="app-title">◉ QUANTUM NEURAL CORE</span>
          <span className="app-subtitle">монитор нейро-ядра и телеметрии</span>
        </div>
        <div className="header-right">
          <AccentSelector />
          <div className="uptime">UPTIME {formatUptime(uptime)}</div>
          <div className="status status-online">CORE ONLINE</div>
          {/* Кнопка темы совпадает с фактом: подпись — куда переключим */}
          <button
            className="theme-toggle"
            onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
            aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
          >
            {theme === 'dark' ? '☀ light' : '☾ dark'}
          </button>
        </div>
      </header>

      {/* Ряд 2: инспектор | сцена | телеметрия */}
      <main className="main-grid">
        <aside className="inspector-zone">
          <Inspector />
          <div className="spec-cards">
            <div className="zone-head">СПЕЦИФИКАЦИЯ ЯДРА</div>
            <div className="topology-selector">
              {TOPOLOGY_PRESETS.map((t) => (
                <button
                  key={t.id}
                  className={`topology-card ${topology === t.id ? 'active' : ''}`}
                  onClick={() => setTopology(t.id)}
                  aria-pressed={topology === t.id}
                >
                  <span className="topology-name">{t.label}</span>
                  <span className="topology-desc">{t.desc}</span>
                </button>
              ))}
            </div>
          </div>
        </aside>

        <Scene />

        {/* Четыре панели справа, сверху вниз (DESIGN §Телеметрия) */}
        <section className="telemetry-zone">
          <div className="telemetry-panel telemetry-log">
            <div className="zone-head">ТЕЛЕМЕТРИЯ • TERMINAL</div>
            <Telemetry />
          </div>
          <div className="telemetry-panel scope-panel">
            <div className="zone-head">ОСЦИЛЛОГРАФ</div>
            <Oscilloscope />
          </div>
          <div className="telemetry-panel eq-panel">
            <div className="zone-head">ЭКВАЛАЙЗЕР-СПЕКТРОГРАФ</div>
            <EqualizerWidget />
          </div>
          <div className="telemetry-panel locus-panel">
            <div className="zone-head">ЛОКУС РАСПРЕДЕЛЕНИЯ ЭНЕРГИИ</div>
            <LocusWidget />
          </div>
        </section>
      </main>

      {/* Ряд 3: док на всю ширину — 4 ползунка + 4 пресета + звук */}
      <footer className="dock-zone">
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
