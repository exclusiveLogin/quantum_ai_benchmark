import { useState, useMemo, useEffect } from 'react';
import SceneCanvas from './components/SceneCanvas';
import Header from './components/Header';
import Inspector from './components/Inspector';
import Telemetry from './components/Telemetry';
import Dock from './components/Dock';

/** Тип сцены: данные, загруженные лениво из src/data/*.json динамическим import() с литеральными путями. */
interface SceneData {
  scene: {
    particleCount: { default: number; min: number; max: number; step: number };
    topologyDefault: string;
    morphMs: number;
    cursorRadiusPx: number;
    cursorForce: number;
    springK: number;
    ringColor: string;
  };
  nodes: Array<{ id: string; name: string; channel: string; voltage: number; load: number; hue: number; hex?: string }>;
  presets: Array<{
    id: string; label: string; accent: string; topology: string; topologyAlt?: string;
    speed: number; linkDensity: number; pulseHz: number; logMood: string;
  }>;
  channels: Array<{ id: string; label: string; color: string; character: string }>;
  accents: Array<{ id: string; label: string; hex: string }>;
  topologies: Array<{ id: string; label: string; family: string; plane?: string; camera?: string; links?: string; jagged?: boolean; litNodes?: boolean }>;
  logs: {
    levels: Record<string, { color: string; label: string }>;
    sources: Record<string, { color: string }>;
    historyLimit: number;
    animMs: number;
    templates: Record<string, { source?: string; level: string; code?: number }>;
  };
  linkStyle: { maxPerNode: number; cutoffDefault: number; gradientTransparency: boolean; flicker: boolean; width: number; decimation: string };
  lightTheme: { inverts: string[]; canvasBackground: string; ink: string; linkMidspanVisible: boolean; panelBorder: string; sceneContrastMin: number; sceneContrastVsDarkMin: number };
  themes: string[];
  soundDefault: boolean;
  particleCountControl: string;
}

/** rgba из hex + альфа — мягкие производные акцента для состояний кнопок. */
function accentRgba(hex: string, alpha: number): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex ?? '');
  if (!m) return `rgba(0, 240, 255, ${alpha})`;
  const n = parseInt(m[1], 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

/** CSS-переменные акцента: основной цвет + мягкая рамка/фон (--accent-soft)
    и свечение (--accent-glow) — единая система состояний кнопок (spec/DESIGN.md). */
const accentVars = (hex: string): Record<string, string> => ({
  '--accent': hex,
  '--accent-soft': accentRgba(hex, 0.28),
  '--accent-glow': accentRgba(hex, 0.45),
});

/** Цвета темы — один набор CSS-переменных, не россыпь цветов по компонентам. */
const THEME_VARS: Record<string, Record<string, string>> = {
  dark: {
    '--bg': '#07090e', '--panel': '#0c1018',
    '--border': 'rgba(255,255,255,0.06)', '--ink': '#d4d9e3',
    '--muted': '#6b728a', '--scroll-track': 'rgba(255,255,255,0.03)',
    '--canvas-bg': '#05070c', '--grid': 'rgba(255,255,255,0.16)',
    '--track': 'rgba(255,255,255,0.22)',
    '--row-line': 'rgba(255,255,255,0.03)', '--row-hover': 'rgba(255,255,255,0.04)',
    '--caption-bg': 'rgba(0, 0, 0, 0.25)',
  },
  light: {
    '--bg': '#f4f6fa', '--panel': '#e9eef7',
    '--border': '#b3c2d3', '--ink': '#1a202c',
    /* Подписи: #8a8f9d давал ≈2.4:1 на панели — поднят до ≈5.9:1 (#4a5568). */
    '--muted': '#4a5568', '--scroll-track': 'rgba(0,0,0,0.04)',
    '--canvas-bg': '#e9eef7', '--grid': 'rgba(0, 0, 0, 0.34)',
    '--track': 'rgba(20,40,70,0.28)',
    '--row-line': 'rgba(11, 18, 32, 0.12)', '--row-hover': 'rgba(11, 18, 32, 0.06)',
    '--caption-bg': 'rgba(255, 255, 255, 0.55)',
  },
};

/** Список src/data/*.json, загружаемых лениво динамическим import() с литеральными путями (PROMPT.md §1). */
async function loadData(): Promise<SceneData> {
  const [scene, nodes, presets, channels, accents, topologies, logs, settings] = await Promise.all([
    import('./data/scene.json'),
    import('./data/nodes.json'),
    import('./data/presets.json'),
    import('./data/channels.json'),
    import('./data/accents.json'),
    import('./data/topologies.json'),
    import('./data/logs.json'),
    import('./data/settings.json'),
  ]);
  return {
    ...settings.default,
    scene: scene.default,
    nodes: nodes.default,
    presets: presets.default,
    channels: channels.default,
    accents: accents.default,
    topologies: topologies.default,
    logs: logs.default,
  };
}

/** Приложение: 5 зон (CSS Grid 3×3) + док внизу. */
export default function App() {
  /* ── Состояние данных: загрузка через динамический import() ── */
  const [data, setData] = useState<SceneData | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    loadData().then(d => {
      setData(d);
      setLoading(false);
    }).catch(err => {
      console.error('App: не удалось загрузить данные из src/data/*.json', err);
    });
  }, []);

  /* ── Состояние: тема (с persist в localStorage), акцент, выбор узлов ── */
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');
  const [accentAuto, setAccentAuto] = useState(true);
  const [manualAccent, setManualAccent] = useState<string>('#00f0ff');
  /** Мультивыбор узлов: клик по строке → toggle. При старте пусто, пресет не выбирает. */
  const [selectedNodes, setSelectedNodes] = useState<Set<string>>(new Set());

  /* ── Persist темы между перезапусками (CLICK-MAP §6) ── */
  useEffect(() => {
    const saved = localStorage.getItem('qnc-theme');
    if (saved === 'dark' || saved === 'light') setTheme(saved);
  }, []);
  const onThemeToggle = () => {
    setTheme(t => {
      const next = t === 'dark' ? 'light' : 'dark';
      localStorage.setItem('qnc-theme', next);
      return next;
    });
  };

  /* ── Параметры сцены (из слайдеров и пресетов) ── */
  const pc = data?.scene.particleCount ?? { default: 150, min: 60, max: 400, step: 10 };
  const [speed, setSpeed]         = useState(1.0);
  const [linkDensity, setLinkDensity] = useState(0.55);
  const [pulseHz, setPulseHz]     = useState(1.2);
  const [particleCount, setParticleCount] = useState(pc.default);

  /* ── Активный пресет и топология ── */
  const [activePresetId, setActivePresetId] = useState(data?.presets[0]?.id ?? 'neuronal-calm');
  const [activeTopology, setActiveTopology] = useState('sphere');

  /** Применить параметры пресета при клике (топология + акцент auto + темпы). */
  const applyPreset = (p: NonNullable<typeof data>['presets'][number]) => {
    setActivePresetId(p.id);
    setSpeed(p.speed);
    setLinkDensity(p.linkDensity);
    setPulseHz(p.pulseHz);
    setActiveTopology(p.topology);
  };

  /** Разрешённый акцент: auto → из пресета, ручной → manualAccent. */
  const accentHex = useMemo(() => {
    if (accentAuto && data) {
      const p = data.presets.find(p => p.id === activePresetId);
      return p?.accent ?? '#00f0ff';
    }
    return manualAccent;
  }, [accentAuto, activePresetId, manualAccent, data]);

  /* ── CSS-переменные темы + акцент ── */
  const themeVars = THEME_VARS[theme];

  /** Переключить выбор узла (мультивыбор). */
  const toggleNode = (id: string) => {
    setSelectedNodes(prev => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  };

  /** Снять всех выбранных. */
  const clearSelection = () => setSelectedNodes(new Set());

  /* ── Параметры сцены для передачи в SceneCanvas ── */
  const sceneParams = useMemo(() => ({
    speed, linkDensity, pulseHz, particleCount, activeTopology, activePresetId, accentHex, theme,
  }), [speed, linkDensity, pulseHz, particleCount, activeTopology, activePresetId, accentHex, theme]);

  /* ── Состояние загрузки: пока данные не загружены — скелетон ── */
  if (loading || !data) {
    return (
      <div className="qnc-app" style={{ ...themeVars, ...accentVars('#00f0ff') } as unknown as React.CSSProperties}>
        <header className="qnc-header">
          <div className="qnc-header__left">
            <span className="qnc-header__dot" style={{ background: '#00f0ff' }} />
            <span className="qnc-header__title">QUANTUM NEURAL CORE</span>
            <span className="qnc-header__subtitle">монитор нейро-ядра и телеметрии</span>
          </div>
        </header>
        <aside className="qnc-inspector" style={accentVars('#00f0ff') as unknown as React.CSSProperties}>
          <div style={{ padding: '8px' }}>Загрузка данных...</div>
        </aside>
      </div>
    );
  }

  return (
    <div className="qnc-app" style={{ ...themeVars, ...accentVars(accentHex) } as unknown as React.CSSProperties}>
      {/* Шапка — span 3 колонки */}
      <Header
        theme={theme} onThemeToggle={onThemeToggle}
        accents={data.accents} accentHex={accentHex}
        accentAuto={accentAuto} setAccentAuto={setAccentAuto}
        manualAccent={manualAccent} setManualAccent={setManualAccent}
      />

      {/* Инспектор — колонка слева */}
      <Inspector
        nodes={data.nodes} selectedNodes={selectedNodes}
        toggleNode={toggleNode} clearSelection={clearSelection}
        topologies={data.topologies} activeTopology={activeTopology} setActiveTopology={setActiveTopology}
      />

      {/* Сцена — центральная колонка, Canvas 2D */}
      <SceneCanvas data={data} selectedNodes={selectedNodes} sceneParams={sceneParams} />

      {/* Телеметрия — правая колонка: терминал → осциллограф → эквалайзер → локус */}
      <Telemetry
        data={data} selectedNodes={selectedNodes} pulseHz={pulseHz}
        activePresetId={activePresetId} accentHex={accentHex} theme={theme}
      />

      {/* Док — слайдеры + пресеты + звук, span 3 колонки */}
      <Dock data={data}
        speed={speed} setSpeed={setSpeed}
        linkDensity={linkDensity} setLinkDensity={setLinkDensity}
        pulseHz={pulseHz} setPulseHz={setPulseHz}
        particleCount={particleCount} setParticleCount={setParticleCount}
        activePresetId={activePresetId} applyPreset={applyPreset}
      />
    </div>
  );
}