// Связка: загрузка данных, состояние сцены и хрома, движок, лог, звук, наблюдаемый хук.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { loadSceneData, type SceneData } from './data/source';
import { SceneEngine } from './domain/engine';
import { LogSource } from './domain/logsource';
import { AudioEngine } from './domain/audio';
import { hexToRgb } from './domain/math3d';
import type { EngineStats, ThemeName } from './domain/types';
import { Header } from './presentation/Header';
import { Inspector } from './presentation/Inspector';
import { SceneView } from './presentation/SceneView';
import { TerminalLog } from './presentation/TerminalLog';
import { Oscilloscope } from './presentation/Oscilloscope';
import { EqualizerWidget } from './presentation/EqualizerWidget';
import { LocusWidget } from './presentation/LocusWidget';
import { LoadGauge, SpectrumWidget } from './presentation/Gauges';
import { Dock } from './presentation/Dock';

const THEME_KEY = 'qnc-theme';

export interface QncHook {
  getStats(): EngineStats & { logLines: number; audioOn: boolean };
  getState(): {
    accentId: string;
    effectiveAccent: string;
    theme: ThemeName;
    activePresetId: string | null;
    topologyId: string;
    selected: number[];
    particleCount: number;
  };
}

declare global {
  interface Window { __QNC__?: QncHook }
}

function initialTheme(): ThemeName {
  const saved = window.localStorage.getItem(THEME_KEY);
  return saved === 'light' || saved === 'dark' ? saved : 'dark';
}

export function App(): JSX.Element {
  const [data, setData] = useState<SceneData | null>(null);

  useEffect(() => {
    let alive = true;
    loadSceneData().then((d) => { if (alive) setData(d); });
    return () => { alive = false; };
  }, []);

  if (!data) return <BootScreen />;
  return <Core data={data} />;
}

/** Экран загрузки: состояние загрузки данных, а не заглушки зон. */
function BootScreen(): JSX.Element {
  return (
    <div className="boot" role="status">
      <span className="boot__logo" aria-hidden="true" />
      <p>ИНИЦИАЛИЗАЦИЯ ЯДРА · загрузка данных сцены…</p>
    </div>
  );
}

function Core({ data }: { data: SceneData }): JSX.Element {
  const core = data.core;

  const [theme, setTheme] = useState<ThemeName>(initialTheme);
  const [accentId, setAccentId] = useState<string>('auto');
  const [activePresetId, setActivePresetId] = useState<string | null>(null);
  const [speed, setSpeed] = useState(1.0);
  const [density, setDensity] = useState(0.55);
  const [pulseHz, setPulseHz] = useState(1.2);
  const [particleCount, setParticleCount] = useState(core.particleCount.default);
  const [topologyId, setTopologyId] = useState('sphere');
  const [selected, setSelected] = useState<number[]>([]);
  const [audioOn, setAudioOn] = useState(false);
  const [engineReady, setEngineReady] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<SceneEngine | null>(null);
  const logRef = useRef<LogSource | null>(null);
  const audioRef = useRef<AudioEngine | null>(null);
  if (!audioRef.current) audioRef.current = new AudioEngine();

  // акцент: ручной выбор перебивает пресет, пока не вернёшь «Авто» или не выберешь пресет заново
  const activePreset = data.presets.find((p) => p.id === activePresetId) ?? null;
  const accentOverride = data.accents.find((a) => a.id === accentId && a.id !== 'auto')?.hex ?? '';
  const effectiveAccent = accentOverride || activePreset?.accent || '#00f0ff';

  // ---------- тема и акцент → CSS-переменные ----------
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    window.localStorage.setItem(THEME_KEY, theme);
  }, [theme]);

  useEffect(() => {
    const root = document.documentElement.style;
    const rgb = hexToRgb(effectiveAccent);
    const triple = `${Math.round(rgb[0])} ${Math.round(rgb[1])} ${Math.round(rgb[2])}`;
    root.setProperty('--accent', effectiveAccent);
    root.setProperty('--accent-rgb', triple);
    // скроллбары красятся напрямую значением, а не var()-токеном: приёмка сверяет вычисленное значение
    root.setProperty('--scroll-thumb', `rgba(${rgb.map(Math.round).join(',')},0.55)`);
    root.setProperty('--scroll-thumb-hot', `rgba(${rgb.map(Math.round).join(',')},0.9)`);
  }, [effectiveAccent]);

  // ---------- движок: создаём один раз, дальше только setParams (canvas не пересоздаётся) ----------
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;

    const engine = new SceneEngine(canvas, core, data.nodes, data.topologies, {
      speed: 1.0, density: 0.55, pulseHz: 1.2,
      particleCount: core.particleCount.default,
      topologyId: 'sphere', selected: [], accentHex: '#00f0ff', theme: initialTheme(),
    });
    engine.start();
    engineRef.current = engine;
    setEngineReady(true);

    const log = new LogSource({ pool: data.logs.pool, nodes: data.nodes, historyLimit: data.logs.historyLimit });
    log.start();
    logRef.current = log;

    return () => {
      engine.stop();
      log.stop();
      engineRef.current = null;
      logRef.current = null;
    };
  }, [core, data.nodes, data.topologies, data.logs]);

  // параметры → движок, без пересоздания сцены
  useEffect(() => {
    engineRef.current?.setParams({ speed, density, pulseHz, particleCount, topologyId, selected, accentHex: effectiveAccent, theme });
  }, [speed, density, pulseHz, particleCount, topologyId, selected, effectiveAccent, theme]);

  // характер лога — от пресета и частоты
  useEffect(() => {
    const log = logRef.current;
    if (!log) return;
    log.setPulseHz(pulseHz);
    log.setMood(activePreset?.logMood ?? 'info');
  }, [pulseHz, activePreset]);

  // состояние звука — в наблюдаемую статистику
  useEffect(() => { engineRef.current?.setAudio(audioOn); }, [audioOn]);

  // ---------- наблюдаемый хук приёмки ----------
  useEffect(() => {
    window.__QNC__ = {
      getStats: () => {
        const eng = engineRef.current;
        if (!eng) throw new Error('engine not ready');
        return {
          ...eng.getStats(),
          logLines: logRef.current?.getLines().length ?? 0,
          audioOn: audioRef.current?.enabled ?? false,
        };
      },
      getState: () => ({ accentId, effectiveAccent, theme, activePresetId, topologyId, selected, particleCount }),
    };
    return () => { delete window.__QNC__; };
  }, [accentId, effectiveAccent, theme, activePresetId, topologyId, selected, particleCount]);

  // ---------- обработчики ----------
  const onPreset = useCallback((id: string) => {
    const preset = data.presets.find((p) => p.id === id);
    if (!preset || !engineRef.current) return;
    setActivePresetId(id);
    setSpeed(preset.speed);
    setDensity(preset.linkDensity);
    setPulseHz(preset.pulseHz);
    setTopologyId(preset.topology);
    // выбор узлов пресет НЕ трогает (presetDoesNotSelect) — и акцент ручной не сбрасываем:
    // приоритет «ручной перебивает, пока не вернёшь Авто», но повторный выбор пресета возвращает Авто-логику
    setAccentId((cur) => (cur === 'auto' ? 'auto' : cur));
    audioRef.current?.click(660);
  }, [data.presets]);

  const onTopologyPick = useCallback((id: string) => {
    setTopologyId(id);
    audioRef.current?.click(740, 0.1);
  }, []);

  const onNodeToggle = useCallback((index: number) => {
    setSelected((cur) => {
      const next = cur.includes(index) ? cur.filter((i) => i !== index) : [...cur, index];
      logRef.current?.focusMark(index, !cur.includes(index));
      return next;
    });
    audioRef.current?.click(520, 0.1);
  }, []);

  const onAudioToggle = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.enabled) {
      audio.disable();
      setAudioOn(false);
    } else {
      void audio.enable().then(() => setAudioOn(true));
    }
  }, []);

  // мягкие клики наведения на интерактив — делегированием, только при включённом звуке
  useEffect(() => {
    let lastHover = 0;
    const onOver = (e: MouseEvent): void => {
      const audio = audioRef.current;
      if (!audio?.enabled) return;
      const target = e.target as HTMLElement | null;
      if (!target?.closest('.btn, .node, .topo-card, input[type="range"], select')) return;
      const now = performance.now();
      if (now - lastHover < 90) return;
      lastHover = now;
      audio.hover();
    };
    document.addEventListener('mouseover', onOver);
    return () => document.removeEventListener('mouseover', onOver);
  }, []);

  const eqWidget = core.widgets.find((w) => w.kind === 'equalizer')!;
  const locusWidget = core.widgets.find((w) => w.kind === 'locus')!;
  const loadWidget = core.widgets.find((w) => w.kind === 'load-gauge')!;
  const spectrumWidget = core.widgets.find((w) => w.kind === 'spectrum')!;

  const subscribeLog = useCallback(
    (fn: (lines: import('./domain/types').LogLine[]) => void): (() => void) =>
      logRef.current?.subscribe(fn) ?? (() => undefined),
    [],
  );

  const sampleChannels = useMemo(() => {
    return (tSec: number): [number, number] => engineRef.current?.sampleChannels(tSec) ?? [0, 0];
  }, []);

  return (
    <div className="app" data-app="true">
      <Header
        project={core.project}
        subtitle={core.subtitle}
        statusLabel={core.statusLabel}
        accents={data.accents}
        accentId={accentId}
        effectiveAccent={effectiveAccent}
        theme={theme}
        onAccentChange={(id) => { setAccentId(id); audioRef.current?.click(600, 0.1); }}
        onThemeToggle={() => { setTheme((t) => (t === 'dark' ? 'light' : 'dark')); audioRef.current?.click(480, 0.12); }}
      />

      <Inspector
        nodes={data.nodes}
        topologies={data.topologies}
        specFacts={core.specFacts}
        selected={selected}
        activeTopology={topologyId}
        onNodeToggle={onNodeToggle}
        onTopologyPick={onTopologyPick}
      />

      <SceneView engineRef={engineRef} canvasRef={canvasRef} onSceneClick={() => audioRef.current?.click(340, 0.12)} />

      <div className="telemetry" data-zone="telemetry">
        {engineReady && engineRef.current ? (
          <>
            <EqualizerWidget
              engine={engineRef.current} nodes={data.nodes} barsPerNode={eqWidget.barsPerNode ?? 6}
              captionTemplate={eqWidget.captionTemplate} axisCaption={eqWidget.axisCaption}
              theme={theme} accentHex={effectiveAccent}
            />
            <LocusWidget
              engine={engineRef.current} nodes={data.nodes}
              captionTemplate={locusWidget.captionTemplate} theme={theme} accentHex={effectiveAccent}
            />
          </>
        ) : (
          <>
            <section className="panel widget widget--eq"><h2 className="panel__title">ЭКВАЛАЙЗЕР-СПЕКТРОГРАФ</h2><div className="widget__canvas" /></section>
            <section className="panel widget widget--locus"><h2 className="panel__title">ЛОКУС РАСПРЕДЕЛЕНИЯ ЭНЕРГИИ</h2><div className="widget__canvas" /></section>
          </>
        )}

        <Oscilloscope
          channels={data.channels.items} windowMs={data.channels.windowMs}
          theme={theme} gridAlpha={core.themes[theme].gridAlpha} sample={sampleChannels}
        />

        {engineRef.current && (
          <div className="telemetry__gauges">
            <LoadGauge engine={engineRef.current} nodes={data.nodes} captionTemplate={loadWidget.captionTemplate} theme={theme} />
            <SpectrumWidget
              engine={engineRef.current} nodes={data.nodes} channels={data.channels.items}
              barsPerNode={spectrumWidget.barsPerNode ?? 3} captionTemplate={spectrumWidget.captionTemplate} theme={theme}
            />
          </div>
        )}

        {engineReady && (
          <TerminalLog
            subscribe={subscribeLog}
            levelColors={data.logs.levelColors}
            sourceColors={data.logs.sourceColors}
            animMs={core.logStyle.animMs}
            scrollTweenMs={core.logStyle.scrollTweenMs}
          />
        )}
      </div>

      <Dock
        ranges={core.sliderRanges}
        particleParam={core.particleCount}
        speed={speed} density={density} pulseHz={pulseHz} particleCount={particleCount}
        presets={data.presets} activePresetId={activePresetId} audioOn={audioOn}
        onSpeed={(v) => setSpeed(v)}
        onDensity={(v) => setDensity(v)}
        onPulseHz={(v) => setPulseHz(v)}
        onParticleCount={(v) => setParticleCount(v)}
        onPreset={onPreset}
        onAudioToggle={onAudioToggle}
      />
    </div>
  );
}
