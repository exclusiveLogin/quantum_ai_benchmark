/**
 * Корневой компонент (связка): сетка 3×3, единый store, темы и акценты.
 *
 * Загрузка пакета данных (loading → ready/error), затем AppStore как единый
 * источник правды: Header/Inspector/Dock диспатчат действия через него,
 * Scene и Telemetry получают значения сцены и выбор узлов из состояния.
 * Тема и фактический акцент пишутся на <html> (data-theme / data-accent /
 * --accent / --accent-rgb) — токены читаются из CSS-переменных.
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { AppState, DataBundle, DataStatus, LogMood } from './domain/types';
import { loadAll } from './data/loader';
import { AppStore, darkenAccent } from './application/store';
import { soundEngine } from './application/audio';
import { Header } from './presentation/Header';
import { Inspector } from './presentation/Inspector';
import { Scene } from './presentation/Scene';
import { Telemetry, type TelemetryHandle } from './presentation/Telemetry';
import { Dock } from './presentation/Dock';
import './App.css';

/** Пустое состояние до готовности стора (хук вызывается безусловно). */
const EMPTY_STATE: AppState = {
  dataStatus: 'loading',
  offline: false,
  theme: 'dark',
  accentId: 'auto',
  presetId: 'neuronal-calm',
  topologyId: 'sphere',
  particleCount: 150,
  speed: 1,
  linkDensity: 0.55,
  pulseHz: 1.2,
  selection: [],
  soundOn: false,
};

export function App() {
  const [status, setStatus] = useState<DataStatus>('loading');
  const [bundle, setBundle] = useState<DataBundle | null>(null);
  const [store, setStore] = useState<AppStore | null>(null);
  const telemetryRef = useRef<TelemetryHandle | null>(null);

  useEffect(() => {
    let alive = true;
    loadAll()
      .then((data) => {
        if (!alive) return;
        setBundle(data);
        setStore(new AppStore(data));
        setStatus('ready');
      })
      .catch(() => {
        if (alive) setStatus('error');
      });
    return () => {
      alive = false;
    };
  }, []);

  const subscribe = useCallback(
    (onChange: () => void) => store?.subscribe(onChange) ?? (() => {}),
    [store],
  );
  const getSnapshot = useCallback(() => store?.getState() ?? EMPTY_STATE, [store]);
  const state = useSyncExternalStore(subscribe, getSnapshot);

  // Пишем тему и фактический акцент на <html>: атрибуты + CSS-переменные.
  // Токены тем читают html[data-theme='…'], акценты — html[data-accent='…'],
  // инлайновые переменные перебивают CSS-fallback и покрывают 'auto'.
  useEffect(() => {
    if (!store) return;
    const eff = store.effectiveAccent();
    const ink = darkenAccent(eff.hex);
    const el = document.documentElement;
    el.dataset.theme = state.theme;
    el.dataset.accent = eff.id;
    el.style.setProperty('--accent', eff.hex);
    el.style.setProperty('--accent-rgb', eff.rgb);
    // Тёмная версия акцента: чернила акцента в светлой теме и скроллбары.
    el.style.setProperty('--accent-ink', ink.hex);
    el.style.setProperty('--accent-ink-rgb', ink.rgb);
  }, [store, state]);

  if (status === 'loading' || !store || !bundle) {
    return (
      <main className="app" data-testid="app-root" data-status="loading">
        <p className="app__message">Данные загружаются…</p>
      </main>
    );
  }

  if (status === 'error') {
    return (
      <main className="app" data-testid="app-root" data-status="error">
        <p className="app__message">Данные не загружены — проверьте src/data/*.json и data.json.</p>
      </main>
    );
  }

  const eff = store.effectiveAccent();
  const currentPreset = bundle.presets.find((p) => p.id === state.presetId) ?? bundle.presets[0];
  const logMood: LogMood = currentPreset?.logMood ?? 'info';
  const accentOptions = bundle.accents.map((a) => ({ id: a.id, label: a.label }));
  // В светлой теме чернила акцента темнее (канон §1): сцена и приборы берут
  // затемнённую версию, хром (точка акцента) — фактический цвет.
  const accentInk = state.theme === 'light' ? darkenAccent(eff.hex).hex : eff.hex;

  const onAccentChange = (id: typeof state.accentId) => {
    store.setAccent(id);
    soundEngine.blip(660);
  };
  const onToggleTheme = () => {
    store.setTheme(state.theme === 'dark' ? 'light' : 'dark');
  };
  const onToggleNode = (id: string) => {
    store.toggleNode(id);
    soundEngine.blip(520);
  };
  const onSelectTopology = (id: typeof state.topologyId) => {
    store.setTopology(id);
    soundEngine.blip(740);
  };
  const onSpeedChange = (v: number) => store.setSpeed(v);
  const onLinkDensityChange = (v: number) => store.setLinkDensity(v);
  const onPulseHzChange = (v: number) => store.setPulseHz(v);
  const onParticleCountChange = (n: number) => store.setParticleCount(n);
  const onApplyPreset = (id: typeof state.presetId) => {
    store.applyPreset(id);
    soundEngine.blip(880);
  };
  const onToggleSound = () => {
    soundEngine.toggle();
    store.toggleSound();
  };

  return (
    <main
      className="app"
      data-testid="app-root"
      data-status="ready"
      data-theme={state.theme}
      data-accent={eff.id}
      data-preset={state.presetId}
    >
      <Header
        accentId={state.accentId}
        effectiveAccentHex={eff.hex}
        accentOptions={accentOptions}
        theme={state.theme}
        coreOnline={!state.offline}
        onAccentChange={onAccentChange}
        onToggleTheme={onToggleTheme}
      />

      <Inspector
        nodes={bundle.nodes}
        specs={bundle.specs}
        theme={state.theme}
        selection={state.selection}
        topologyId={state.topologyId}
        onToggleNode={onToggleNode}
        onSelectTopology={onSelectTopology}
      />

      <Scene
        bundle={bundle}
        theme={state.theme}
        topologyId={state.topologyId}
        particleCount={state.particleCount}
        speed={state.speed}
        linkDensity={state.linkDensity}
        accent={accentInk}
        selection={state.selection}
        onFrame={(frame) => telemetryRef.current?.onFrame(frame)}
      />

      <Telemetry
        ref={telemetryRef}
        bundle={bundle}
        accent={accentInk}
        selection={state.selection}
        pulseHz={state.pulseHz}
        logMood={logMood}
      />

      <Dock
        speed={state.speed}
        linkDensity={state.linkDensity}
        pulseHz={state.pulseHz}
        particleCount={state.particleCount}
        particleCountMin={bundle.particleCountMin}
        particleCountMax={bundle.particleCountMax}
        particleCountStep={bundle.particleCountStep}
        presets={bundle.presets}
        presetId={state.presetId}
        soundOn={state.soundOn}
        onSpeedChange={onSpeedChange}
        onLinkDensityChange={onLinkDensityChange}
        onPulseHzChange={onPulseHzChange}
        onParticleCountChange={onParticleCountChange}
        onApplyPreset={onApplyPreset}
        onToggleSound={onToggleSound}
      />
    </main>
  );
}
