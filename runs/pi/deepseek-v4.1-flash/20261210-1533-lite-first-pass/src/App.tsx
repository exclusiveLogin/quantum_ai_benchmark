/**
 * Приложение: состояние прогона, связка данных, движка сцены и зон экрана.
 *
 * Почему состояние живёт здесь: параметры (скорость, плотность, частота, число частиц, топология,
 * акцент, тема, выбор узлов) — единственный источник правды для всех зон. React передаёт их
 * движку сцены, а приборы читают статистику кадра у движка; так сцена, инспектор, приборы и лог
 * всегда показывают одно и то же состояние.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { loadSceneData } from './data/loader';
import { SceneEngine } from './domain/engine';
import { hexToRgb, rgba, scaleColor } from './domain/color';
import { createAudioBus, type AudioBus } from './application/audio';
import { buildLogLine, nextLineKey } from './application/logFeed';
import type {
  DataBundle,
  LogLevel,
  LogLine,
  LogMood,
  PresetDatum,
  SceneParams,
  SliderId,
  Theme,
  TopologyId,
} from './types';
import { Header } from './presentation/Header';
import { Inspector } from './presentation/Inspector';
import { SceneCanvas } from './presentation/SceneCanvas';
import { TerminalLog } from './presentation/TerminalLog';
import { Oscilloscope } from './presentation/Oscilloscope';
import { Equalizer } from './presentation/Equalizer';
import { Locus } from './presentation/Locus';
import { KernelLoad } from './presentation/KernelLoad';
import { Spectrum } from './presentation/Spectrum';
import { Dock } from './presentation/Dock';

const THEME_KEY = 'qnc-theme';

/** Время сессии в формате ЧЧ:ММ:СС для шапки. */
function formatUptime(totalSeconds: number): string {
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
}

/** Начальная тема: сохранённый выбор пользователя, иначе тёмная. */
function readTheme(): Theme {
  try {
    const stored = localStorage.getItem(THEME_KEY);
    if (stored === 'light' || stored === 'dark') return stored;
  } catch {
    // приватный режим: хранилище недоступно — это не повод падать
  }
  return 'dark';
}

/**
 * Корень приложения: загрузка данных сцены и состояние загрузки.
 */
export default function App(): JSX.Element {
  const [data, setData] = useState<DataBundle | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    loadSceneData()
      .then((bundle) => {
        if (!cancelled) setData(bundle);
      })
      .catch((reason: unknown) => {
        if (!cancelled) setError(reason instanceof Error ? reason.message : String(reason));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (error) {
    return (
      <div className="boot boot--error">
        <b>ДАННЫЕ СЦЕНЫ НЕ ЗАГРУЖЕНЫ</b>
        <span>{error}</span>
      </div>
    );
  }
  if (!data) {
    return (
      <div className="boot">
        <b>ЗАГРУЗКА ДАННЫХ СЦЕНЫ…</b>
        <span>nodes · presets · topologies · accents · channels</span>
      </div>
    );
  }

  return <Console data={data} />;
}

/**
 * Рабочий экран: 5 зон, движок сцены и все реакции.
 */
function Console({ data }: { data: DataBundle }): JSX.Element {
  const defaultPreset = data.presets[0];
  const [presetId, setPresetId] = useState<string | null>(defaultPreset.id);
  const [params, setParams] = useState<SceneParams>({
    speed: defaultPreset.speed,
    density: defaultPreset.linkDensity,
    pulseHz: defaultPreset.pulseHz,
    particleCount: data.settings.scene.particleCount,
    topologyId: defaultPreset.topology,
    selectedNodes: [],
  });
  const [accentId, setAccentId] = useState('auto');
  const [theme, setTheme] = useState<Theme>(readTheme);
  const [soundOn, setSoundOn] = useState(false);
  const [mood, setMood] = useState<LogMood>(defaultPreset.logMood);
  const [lines, setLines] = useState<LogLine[]>([]);
  const [uptime, setUptime] = useState(0);

  const startRef = useRef(Date.now());
  const audioRef = useRef<AudioBus | null>(null);
  const paramsRef = useRef(params);
  paramsRef.current = params;
  const moodRef = useRef(mood);
  moodRef.current = mood;

  const topologyOf = useCallback(
    (id: TopologyId) => data.topologies.find((item) => item.id === id) ?? data.topologies[0],
    [data.topologies],
  );

  const engine = useMemo(
    () =>
      new SceneEngine(
        data.nodes,
        data.topologies[0],
        {
          morphMs: data.settings.scene.morphMs,
          perspective: data.settings.scene.perspective,
          sphereRadius: data.settings.scene.sphereRadius,
          linkMaxPerNode: data.settings.scene.linkMaxPerNode,
        },
        params,
      ),
    // Движок создаётся один раз на загруженные данные: параметры дальше идут через setParams.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data],
  );

  useEffect(() => {
    engine.setTopology(topologyOf(params.topologyId));
    engine.setParams(params);
  }, [engine, params, topologyOf]);

  const audio = useCallback((): AudioBus => {
    if (!audioRef.current) audioRef.current = createAudioBus();
    return audioRef.current;
  }, []);

  useEffect(() => () => audioRef.current?.dispose(), []);

  const playHover = useCallback((): void => {
    audioRef.current?.click('hover');
  }, []);

  const playPress = useCallback((): void => {
    audioRef.current?.click('press');
  }, []);

  const presetAccentRef = useRef(defaultPreset.accent);
  const activePreset = data.presets.find((preset) => preset.id === presetId) ?? null;
  if (activePreset) presetAccentRef.current = activePreset.accent;
  const manualAccent = data.accents.find((accent) => accent.id !== 'auto' && accent.id === accentId);
  const accentHex = manualAccent?.hex || presetAccentRef.current;

  useEffect(() => {
    const root = document.documentElement;
    const base = hexToRgb(accentHex);
    const ink = theme === 'light' ? scaleColor(base, 0.45) : base;
    // В светлой теме производные акцента строятся от «чернил»: неоновое гало на белом не читается,
    // а рамки и ползунки должны остаться тёмными и контрастными (канон светлой темы).
    root.style.setProperty('--accent', accentHex);
    root.style.setProperty('--accent-ink', `rgb(${ink.r},${ink.g},${ink.b})`);
    root.style.setProperty('--accent-soft', rgba(ink, theme === 'light' ? 0.5 : 0.4));
    root.style.setProperty('--accent-ghost', rgba(ink, 0.09));
    root.style.setProperty('--accent-line', rgba(ink, theme === 'light' ? 0.7 : 0.55));
    root.style.setProperty('--scroll-thumb', rgba(ink, theme === 'light' ? 0.7 : 0.55));
    root.style.setProperty('--scroll-thumb-hot', rgba(ink, 0.95));
    root.style.setProperty(
      '--scroll-track',
      theme === 'dark' ? 'rgba(255,255,255,0.05)' : 'rgba(20,40,60,0.10)',
    );
    root.dataset.theme = theme;
    engine.setTheme(theme);
    engine.setAccent(theme === 'light' ? ink : base);
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      // хранилище недоступно — тема просто не запомнится
    }
  }, [accentHex, theme, engine]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setUptime(Math.floor((Date.now() - startRef.current) / 1000));
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  const pushLine = useCallback(
    (text: string, level: LogLevel, source: string, nodeIndex: number | null): void => {
      setLines((previous) => {
        const line: LogLine = {
          key: nextLineKey(),
          time: `[${formatUptime(Math.floor((Date.now() - startRef.current) / 1000))}.000]`,
          source,
          level,
          code: `0x${Math.floor(Math.random() * 0xffffff).toString(16).toUpperCase().padStart(6, '0')}`,
          value: `${(0.6 + Math.random() * 0.6).toFixed(3)} V`,
          text,
          nodeIndex,
        };
        const next = [...previous, line];
        const limit = data.settings.scene.logHistoryLimit;
        return next.length > limit ? next.slice(-limit) : next;
      });
    },
    [data.settings.scene.logHistoryLimit],
  );

  useEffect(() => {
    const limit = data.settings.scene.logHistoryLimit;
    const push = (): void => {
      const line = buildLogLine({
        messages: data.logMessages,
        nodes: data.nodes,
        mood: moodRef.current,
        elapsedMs: Date.now() - startRef.current,
        roll: Math.random(),
      });
      setLines((previous) => {
        const next = [...previous, line];
        return next.length > limit ? next.slice(-limit) : next;
      });
    };
    for (let i = 0; i < 4; i++) push();
    let timer = 0;
    const schedule = (): void => {
      const interval = Math.max(320, 2600 / (1 + paramsRef.current.pulseHz * 1.4));
      timer = window.setTimeout(() => {
        push();
        schedule();
      }, interval);
    };
    schedule();
    return () => window.clearTimeout(timer);
  }, [data]);

  const applyPreset = useCallback(
    (preset: PresetDatum): void => {
      setPresetId(preset.id);
      setMood(preset.logMood);
      setAccentId('auto');
      setParams((previous) => ({
        ...previous,
        speed: preset.speed,
        density: preset.linkDensity,
        pulseHz: preset.pulseHz,
        topologyId: preset.topology,
      }));
      playPress();
      pushLine(`preset engaged · ${preset.label}`, 'INFO', 'CORE', null);
    },
    [playPress, pushLine],
  );

  const selectTopology = useCallback(
    (id: TopologyId): void => {
      const topology = topologyOf(id);
      setPresetId(null);
      setParams((previous) => ({ ...previous, topologyId: id }));
      playPress();
      pushLine(`topology morph · ${topology.label}`, 'INFO', 'CORE', null);
    },
    [playPress, pushLine, topologyOf],
  );

  const toggleNode = useCallback(
    (index: number): void => {
      setParams((previous) => {
        const has = previous.selectedNodes.includes(index);
        const selectedNodes = has
          ? previous.selectedNodes.filter((item) => item !== index)
          : [...previous.selectedNodes, index];
        return { ...previous, selectedNodes };
      });
      const node = data.nodes[index];
      const wasSelected = params.selectedNodes.includes(index);
      playPress();
      pushLine(
        wasSelected ? `node focus released · ${node.id}` : `node focus engaged · ${node.id}`,
        'INFO',
        node.id,
        index,
      );
    },
    [data.nodes, params.selectedNodes, playPress, pushLine],
  );

  const changeSlider = useCallback((id: SliderId, value: number): void => {
    setPresetId(null);
    setParams((previous) => ({ ...previous, [id]: value }));
  }, []);

  const toggleSound = useCallback((): void => {
    const bus = audio();
    if (soundOn) bus.disable();
    else bus.enable();
    setSoundOn(!soundOn);
    pushLine(soundOn ? 'audio bus muted' : 'audio bus armed', 'INFO', 'CORE', null);
  }, [audio, pushLine, soundOn]);

  const onWave = useCallback((): void => {
    pushLine('impact wave emitted', 'PULSE', 'CORE', null);
  }, [pushLine]);

  return (
    <div className="app">
      <Header
        project={data.settings.project}
        subtitle={data.settings.subtitle}
        uptime={formatUptime(uptime)}
        accents={data.accents}
        accentId={accentId}
        accentHex={accentHex}
        theme={theme}
        onAccent={(id) => setAccentId(id)}
        onToggleTheme={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
        onHoverSound={playHover}
      />

      <div className="workspace">
        <Inspector
          nodes={data.nodes}
          selected={params.selectedNodes}
          activeTopology={params.topologyId}
          topologies={data.topologies}
          coreSpec={data.coreSpec}
          onToggleNode={toggleNode}
          onSelectTopology={selectTopology}
          onHoverSound={playHover}
        />

        <SceneCanvas engine={engine} particleCount={params.particleCount} onWave={onWave} />

        <aside className="zone telemetry">
          <TerminalLog
            lines={lines}
            historyLimit={data.settings.scene.logHistoryLimit}
            animMs={data.settings.scene.logAnimMs}
            scrollMs={data.settings.scene.logScrollMs}
          />
          <Oscilloscope channels={data.channels} pulseHz={params.pulseHz} theme={theme} />
          <KernelLoad nodes={data.nodes} pulseHz={params.pulseHz} theme={theme} />
          <Spectrum nodes={data.nodes} channels={data.channels} pulseHz={params.pulseHz} theme={theme} />
          <Equalizer
            engine={engine}
            nodes={data.nodes}
            theme={theme}
            selectedCount={params.selectedNodes.length}
          />
          <Locus engine={engine} nodes={data.nodes} theme={theme} accentHex={accentHex} />
        </aside>
      </div>

      <Dock
        sliders={data.settings.dock.sliders}
        values={{
          speed: params.speed,
          density: params.density,
          pulseHz: params.pulseHz,
          particleCount: params.particleCount,
        }}
        presets={data.presets}
        activePreset={presetId}
        soundOn={soundOn}
        onChange={changeSlider}
        onPreset={applyPreset}
        onToggleSound={toggleSound}
        onHoverSound={playHover}
      />
    </div>
  );
}
