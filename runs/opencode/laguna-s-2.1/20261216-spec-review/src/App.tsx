import { useState, useMemo } from 'react';
import SceneCanvas from './components/SceneCanvas';
import Header from './components/Header';
import Inspector from './components/Inspector';
import Telemetry from './components/Telemetry';
import Dock from './components/Dock';

/** data.json в корне прогона — единственный источник данных для lite режима. */
// eslint-disable-next-line @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access
import sceneDataRaw from '../data.json';

type SceneData = typeof sceneDataRaw;
const DATA: SceneData = sceneDataRaw as unknown as SceneData;

/** Цвета темы — один набор CSS-переменных, не россыпь цветов по компонентам. */
const THEME_VARS: Record<string, Record<string, string>> = {
  dark: { '--bg': '#07090e', '--panel': '#0c1018', '--border': 'rgba(255,255,255,0.06)', '--ink': '#d4d9e3', '--muted': '#6b728a', '--scroll-track': 'rgba(255,255,255,0.03)' },
  light: { '--bg': '#f4f6fa', '--panel': '#e9eef7', '--border': 'rgba(0,0,0,0.10)', '--ink': '#1a202c', '--muted': '#8a8f9d', '--scroll-track': 'rgba(0,0,0,0.04)' },
};

/** Приложение: 5 зон (CSS Grid 3×3) + док внизу. */
export default function App() {
  // ── Состояние на верхнем уровне — прокидывается в движок сцены без пересоздания ──
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');
  const [accentAuto, setAccentAuto] = useState(true);
  const [manualAccent, setManualAccent] = useState<string>('#00f0ff');
  /** Мультивыбор узлов: клик по строке → toggle. При старте пусто, пресет не выбирает. */
  const [selectedNodes, setSelectedNodes] = useState<Set<string>>(new Set());

  // ── Параметры сцены (из слайдеров и пресетов) — влияют на рендеринг без пересоздания canvas ──
  const pc = DATA.scene.particleCount;
  const [speed, setSpeed]         = useState(1.0);      // скорость вращения: 0.2x…3.5x
  const [linkDensity, setLinkDensity] = useState(0.55); // плотность связей: 0%…100%
  const [pulseHz, setPulseHz]     = useState(1.2);       // частота импульсов: 0.5 Hz…6.0 Hz
  const [particleCount, setParticleCount] = useState(pc.default); // число частиц: 60…400

  // Активный пресет — определяет топологию, акцент (auto), темпы и тон лога.
  const [activePresetId, setActivePresetId] = useState(DATA.presets[0].id); // Neuronal Calm

  // Активная топология — меняется по пресету или клику на карточку. Базовая — сфера.
  const [activeTopology, setActiveTopology] = useState('sphere');

  /** Применить параметры пресета при клике (топология + акцент auto + темпы). */
  const applyPreset = (p: typeof DATA.presets[number]) => {
    setActivePresetId(p.id);
    setSpeed(p.speed);
    setLinkDensity(p.linkDensity);
    setPulseHz(p.pulseHz);
    setActiveTopology(p.topology); // топология берётся из пресета
  };

  /** Разрешённый акцент: auto → из пресета, ручной → manualAccent. */
  const accentHex = useMemo(() => {
    if (accentAuto) {
      const p = DATA.presets.find(p => p.id === activePresetId);
      return p?.accent ?? '#00f0ff';
    }
    return manualAccent;
  }, [accentAuto, activePresetId, manualAccent]);

  // Применяем CSS-переменные темы + акцент.
  const themeVars = THEME_VARS[theme];

  /** Переключить выбор узла (мультивыбор). */
  const toggleNode = (id: string) => {
    setSelectedNodes(prev => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  };

  /** Снять всех выбранных. */
  const clearSelection = () => setSelectedNodes(new Set());

  // ── Собираем параметры сцены в один объект для передачи в SceneCanvas ──
  const sceneParams = useMemo(() => ({
    speed, linkDensity, pulseHz, particleCount, activeTopology, activePresetId, accentHex, theme,
  }), [speed, linkDensity, pulseHz, particleCount, activeTopology, activePresetId, accentHex, theme]);

  return (
    <div className="qnc-app" style={{ ...themeVars, '--accent': accentHex }}>
      {/* Шапка — span 3 колонки */}
      <Header
        theme={theme} onThemeToggle={() => setTheme(t => t === 'dark' ? 'light' : 'dark')}
        accents={DATA.accents} accentHex={accentHex}
        accentAuto={accentAuto} setAccentAuto={setAccentAuto}
        manualAccent={manualAccent} setManualAccent={setManualAccent}
      />

      {/* Инспектор — колонка слева */}
      <Inspector
        nodes={DATA.nodes} selectedNodes={selectedNodes}
        toggleNode={toggleNode} clearSelection={clearSelection}
        topologies={DATA.topologies} activeTopology={activeTopology} setActiveTopology={setActiveTopology}
      />

      {/* Сцена — центральная колонка, Canvas 2D */}
      <SceneCanvas data={DATA} selectedNodes={selectedNodes} sceneParams={sceneParams} />

      {/* Телеметрия — правая колонка: лог, осциллограф, приборы */}
      <Telemetry data={DATA} selectedNodes={selectedNodes} pulseHz={pulseHz} activePresetId={activePresetId} />

      {/* Док — слайдеры + пресеты + звук, span 3 колонки */}
      <Dock data={DATA}
        speed={speed} setSpeed={setSpeed}
        linkDensity={linkDensity} setLinkDensity={setLinkDensity}
        pulseHz={pulseHz} setPulseHz={setPulseHz}
        particleCount={particleCount} setParticleCount={setParticleCount}
        activePresetId={activePresetId} applyPreset={applyPreset}
      />
    </div>
  );
}
