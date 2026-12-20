import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { loadAppData, type LoadedData } from './data/load';
import type { AppData } from './data/types';
import { hexToRgb, inkForLight, mix, rgbTriplet } from './engine/color';
import type { SceneEngine } from './engine/engine';
import { sound } from './audio/sound';
import { Header } from './ui/Header';
import { Inspector } from './ui/Inspector';
import { SceneView } from './ui/SceneView';
import { LogView } from './ui/LogView';
import { Equalizer, FreqSpectrum, LoadGauge, Locus, Oscilloscope } from './ui/Instruments';
import { Dock, type DockValues } from './ui/Dock';
import { createLive, type LiveState } from './ui/live';
import { pushLog } from './ui/logBus';

const THEME_KEY = 'qnc-theme';

/** Корень приложения: грузит данные и показывает состояние загрузки до их прихода. */
export function App() {
  const [loaded, setLoaded] = useState<LoadedData | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    loadAppData().then(setLoaded, (e: unknown) => setError(String(e)));
  }, []);
  if (error) return <div className="boot boot-error" role="alert">{error}</div>;
  if (!loaded) return <Skeleton />;
  return <Core data={loaded.data} source={loaded.source} />;
}

/** Скелет пяти зон на время ленивой загрузки данных — без строк-заглушек. */
function Skeleton() {
  return (
    <div className="app is-loading" aria-busy="true" data-testid="loading">
      <div className="zone header skel" />
      <div className="zone inspector skel" />
      <div className="zone scene skel" />
      <div className="zone telemetry skel" />
      <div className="zone dock skel" />
    </div>
  );
}

/** Тема из localStorage (выбор запоминается между перезапусками). */
function initialTheme(): 'dark' | 'light' {
  try {
    return localStorage.getItem(THEME_KEY) === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

/**
 * Состояние интерфейса на верхнем уровне: пресет, топология, акцент, тема, регуляторы,
 * мультивыбор узлов и звук. Сцена и приборы получают его сеттерами/по ссылке, не пересоздаваясь.
 */
function Core({ data, source }: { data: AppData; source: LoadedData['source'] }) {
  const ui = data.core.core.ui;
  const presetById = useMemo(() => new Map(data.presets.map((p) => [p.id, p])), [data]);
  const first = presetById.get(data.core.presetDefault) ?? data.presets[0];
  const [presetId, setPresetId] = useState(first.id);
  const preset = presetById.get(presetId) ?? first;
  const [topology, setTopology] = useState(data.core.scene.topologyDefault);
  const [accentChoice, setAccentChoice] = useState('auto');
  const [theme, setTheme] = useState<'dark' | 'light'>(initialTheme);
  const [values, setValues] = useState<DockValues>({
    speed: first.speed,
    density: first.linkDensity,
    pulse: first.pulseHz,
    particles: data.core.scene.particleCount.default,
  });
  const [selected, setSelected] = useState<ReadonlySet<number>>(() => new Set());
  const [lastSel, setLastSel] = useState<number | null>(null);
  const [soundOn, setSoundOn] = useState(false);

  const accentHex = accentChoice === 'auto' ? preset.accent : data.accents.find((a) => a.id === accentChoice)?.hex || preset.accent;
  const liveRef = useRef<LiveState>(createLive(data, first));
  const live = liveRef.current;
  live.pulseHz = values.pulse;
  live.density = values.density;
  live.preset = preset;
  live.selected = selected;
  live.accent = accentHex;
  live.theme = theme;

  // Акцент и тема — один набор CSS-переменных на корне документа: разметку не трогаем.
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = theme;
    const c = hexToRgb(accentHex);
    const ui = theme === 'light' ? inkForLight(c) : c;
    const hot = theme === 'light' ? ui : mix(c, { r: 255, g: 255, b: 255 }, 0.25);
    root.style.setProperty('--accent', `rgb(${rgbTriplet(ui)})`);
    root.style.setProperty('--accent-rgb', rgbTriplet(ui));
    root.style.setProperty('--accent-raw', accentHex);
    root.style.setProperty('--scroll-thumb', `rgba(${rgbTriplet(ui)}, 0.55)`);
    root.style.setProperty('--scroll-thumb-hot', `rgba(${rgbTriplet(hot)}, 0.95)`);
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      /* приватный режим без хранилища: тема просто не запомнится */
    }
  }, [accentHex, theme]);

  // Звук: мягкие клики при наведении и нажатии на интерактивные элементы (только если звук включён).
  useEffect(() => {
    let lastEl: Element | null = null;
    const over = (e: PointerEvent) => {
      const el = (e.target as Element | null)?.closest('button, select, input, [role=button]') ?? null;
      if (el && el !== lastEl) sound.blip('hover');
      lastEl = el;
    };
    const down = (e: PointerEvent) => {
      if ((e.target as Element | null)?.closest('button, select, input')) sound.blip('press');
    };
    window.addEventListener('pointerover', over);
    window.addEventListener('pointerdown', down);
    return () => {
      window.removeEventListener('pointerover', over);
      window.removeEventListener('pointerdown', down);
    };
  }, []);

  const onEngine = useCallback(
    (e: SceneEngine) => {
      live.engine = e;
      (window as unknown as { __QNC__: unknown }).__QNC__ = { stats: () => e.stats, live };
    },
    [live],
  );

  const applyPreset = (id: string) => {
    const p = presetById.get(id);
    if (!p) return;
    setPresetId(id);
    setTopology(p.topology);
    setAccentChoice('auto');
    setValues((v) => ({ ...v, speed: p.speed, density: p.linkDensity, pulse: p.pulseHz }));
    pushLog({ source: 'CORE', level: p.logMood === 'warn' ? 'WARN' : 'INFO', text: `preset ${p.label}`, value: `${p.pulseHz.toFixed(1)} Hz` });
  };

  const toggleNode = (i: number) => {
    const nd = data.nodes[i];
    const next = new Set(selected);
    if (next.has(i)) next.delete(i);
    else next.add(i);
    const on = next.has(i);
    setSelected(next);
    setLastSel(on ? i : next.size ? Math.max(...next) : null);
    pushLog({ source: nd.id, level: 'INFO', text: on ? 'focus on' : 'focus off', value: `${nd.voltage.toFixed(3)} V` });
  };

  const changeTopology = (id: string) => {
    setTopology(id);
    const t = data.topologies.find((x) => x.id === id);
    pushLog({ source: 'CORE', level: 'DRIFT', text: `morph → ${t?.label ?? id}`, value: `${data.core.scene.morphMs} ms` });
  };

  const onSpec = (id: string) => {
    const st = live.engine?.stats;
    const s = data.specs.find((x) => x.id === id);
    pushLog({
      source: 'CORE',
      level: 'INFO',
      text: `${s?.title ?? id}: ${st ? `${st.particleCount} particles · ${st.linkDrawn} links · ${Math.round(st.fps)} fps` : 'engine idle'}`,
      value: `${values.pulse.toFixed(1)} Hz`,
    });
  };

  const onSound = async () => {
    if (sound.on) {
      sound.disable();
      setSoundOn(false);
    } else {
      await sound.enable();
      setSoundOn(true);
    }
  };

  const onShock = useCallback(() => {
    sound.blip('shock');
    pushLog({ source: 'CORE', level: 'PULSE', text: 'shockwave', value: `${(live.preset.pulseGain * 10).toFixed(2)} mJ` });
  }, [live]);

  const tint = lastSel !== null && selected.has(lastSel) ? data.nodes[lastSel].hue : null;

  return (
    <div className="app" data-testid="app">
      <Header
        core={data.core.core}
        source={source}
        accents={data.accents}
        accentChoice={accentChoice}
        accentHex={accentHex}
        theme={theme}
        startedAt={live.startedAt}
        onAccent={(id) => {
          setAccentChoice(id);
          pushLog({ source: 'CORE', level: 'INFO', text: `accent ${data.accents.find((a) => a.id === id)?.label ?? id}`, value: '100 %' });
        }}
        onTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
      />
      <Inspector
        title={ui.inspector}
        specTitle={ui.spec}
        hint={ui.selectHint}
        nodes={data.nodes}
        selected={selected}
        topologies={data.topologies}
        topology={topology}
        specs={data.specs}
        onToggleNode={toggleNode}
        onTopology={changeTopology}
        onSpec={onSpec}
      />
      <SceneView
        data={data}
        title={ui.scene}
        topology={topology}
        particles={values.particles}
        speed={values.speed}
        density={values.density}
        pulseHz={values.pulse}
        pulseGain={preset.pulseGain}
        accent={accentHex}
        tint={tint}
        selected={selected}
        theme={theme}
        onEngine={onEngine}
        onShock={onShock}
      />
      <section className="zone telemetry" data-zone="telemetry">
        <LogView live={live} title={ui.telemetry} />
        <Oscilloscope live={live} title={ui.scope} />
        <Equalizer live={live} title={ui.eq} axis={ui.eqAxis} />
        <Locus live={live} title={ui.locus} />
        <div className="widgets">
          <LoadGauge live={live} title={ui.load} />
          <FreqSpectrum live={live} title={ui.spectrum} />
        </div>
      </section>
      <Dock
        title={ui.dock}
        presetsTitle={ui.presets}
        soundLabel={ui.sound}
        controls={data.core.controls}
        particleRange={data.core.scene.particleCount}
        values={values}
        presets={data.presets}
        activePreset={presetId}
        soundOn={soundOn}
        onChange={(k, v) => setValues((prev) => ({ ...prev, [k]: v }))}
        onPreset={applyPreset}
        onSound={onSound}
      />
    </div>
  );
}
