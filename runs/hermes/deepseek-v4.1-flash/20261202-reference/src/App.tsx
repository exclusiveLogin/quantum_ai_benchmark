import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { loadData, type QncData } from './application/data';
import { QncAudio } from './application/audio';
import { makeLine } from './application/telemetry';
import { SceneEngine } from './domain/engine';
import { hexA, readable } from './domain/math';
import type { LogLine, PresetRec, TopologyId } from './domain/types';
import { Header } from './presentation/Header';
import { Inspector } from './presentation/Inspector';
import { Scene } from './presentation/Scene';
import { Telemetry } from './presentation/Telemetry';
import { Dock } from './presentation/Dock';

const THEME_KEY = 'qnc-theme';

export default function App(): JSX.Element {
  const [data, setData] = useState<QncData | null>(null);
  const [light, setLight] = useState<boolean>(() => localStorage.getItem(THEME_KEY) === 'light');
  const [presetId, setPresetId] = useState<string>('neuronal-calm');
  const [accentId, setAccentId] = useState<string>('auto');
  const [topology, setTopology] = useState<TopologyId>('sphere');
  const [selected, setSelected] = useState<number[]>([]);
  const [speed, setSpeed] = useState<number>(1);
  const [links, setLinks] = useState<number>(0.55);
  const [pulse, setPulse] = useState<number>(1.2);
  const [particles, setParticles] = useState<number>(150);
  const [mood, setMood] = useState<string>('calm');
  const [sound, setSound] = useState<boolean>(false);
  const [lines, setLines] = useState<LogLine[]>([]);
  const [uptimeMs, setUptimeMs] = useState<number>(0);

  const engineRef = useRef<SceneEngine | null>(null);
  const audioRef = useRef<QncAudio>(new QncAudio());
  const startRef = useRef<number>(Date.now());
  const lineIdRef = useRef<number>(0);
  const [engineReady, setEngineReady] = useState(false);
  // акцент: «авто» — за пресетом, ручной выбор из выпадашки перебивает его,
  // и от него красятся и хром (рамки/ползунки/виджеты), и сцена
  const accent = useMemo(() => {
    const manual = data?.accents.find((a) => a.id === accentId)?.hex ?? '';
    return manual || data?.presets.find((p) => p.id === presetId)?.accent || '#00f0ff';
  }, [data, accentId, presetId]);

  // Выбор узлов — пользовательский мультивыбор в инспекторе: клик добавляет/снимает узел.
  // При старте не выбрано ничего, пресет узлы не выбирает. Сцена и приборы берут один и тот же выбор.
  useEffect(() => { engineRef.current?.setActiveNodes(selected) }, [selected, engineReady]);
  useEffect(() => { void loadData().then(setData) }, []);
  // стартовое число частиц — из данных (параметр, не константа в коде)
  useEffect(() => { if (data) setParticles(data.core.particleCount.default) }, [data]);

  // Полосы прокрутки — в теме и в акценте. Значения кладём явными цветами (rgb/hex), а не color-mix:
  // в scrollbar-color смешение цветов не поддержано и полоса откатывается к системной.
  useEffect(() => {
    const root = document.documentElement;
    const tint = readable(accent, light);
    root.style.setProperty('--scroll-thumb', hexA(tint, light ? 0.5 : 0.55));
    root.style.setProperty('--scroll-thumb-hot', hexA(tint, light ? 0.78 : 0.88));
    root.style.setProperty('--scroll-track', light ? 'rgba(18, 34, 48, 0.07)' : 'rgba(255, 255, 255, 0.05)');
  }, [accent, light]);

  // engine is created once, when the data arrives, and lives for the whole session
  useEffect(() => {
    if (!data || engineRef.current) return;
    engineRef.current = new SceneEngine({ cfg: data.core, nodes: data.nodes, accent });
    setEngineReady(true);
  }, [data, accent]);

  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    engine.setTheme(light);
    engine.setAccent(accent);
    engine.setSpeed(speed);
    engine.setLinkDensity(links);
    engine.setPulseHz(pulse);
    engine.setTopology(topology);
    engine.setParticleCount(particles);
  }, [engineReady, light, accent, speed, links, pulse, topology, particles]);

  useEffect(() => {
    document.documentElement.dataset.theme = light ? 'light' : 'dark';
    document.documentElement.style.setProperty('--accent', accent);
    localStorage.setItem(THEME_KEY, light ? 'light' : 'dark');
  }, [light, accent]);

  useEffect(() => {
    const id = window.setInterval(() => setUptimeMs((v) => v + 250), 250);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (!data) return;
    const period = Math.max(140, 560 - pulse * 75);
    const id = window.setInterval(() => {
      setLines((prev) => {
        lineIdRef.current += 1;
        const line = makeLine(data.nodes, data.logs, data.channels, mood, Date.now() - startRef.current, lineIdRef.current);
        const next = [...prev, line];
        return next.length > data.core.historyLimit ? next.slice(next.length - data.core.historyLimit) : next;
      });
    }, period);
    return () => window.clearInterval(id);
  }, [data, mood, pulse]);

  const blip = useCallback((): void => { audioRef.current.blip('click') }, []);

  const onPreset = useCallback((p: PresetRec): void => {
    setPresetId(p.id);
    setTopology(p.topology);
    setSpeed(p.speed);
    setLinks(p.linkDensity);
    setPulse(p.pulseHz);
    setMood(p.mood);
  }, []);

  const onSound = useCallback((): void => {
    const audio = audioRef.current;
    if (audio.enabled) { audio.disable(); setSound(false); return; }
    void audio.enable().then(() => { setSound(true); audio.blip('click') });
  }, []);

  const onSelect = useCallback((i: number): void => {
    setSelected((cur) => (cur.includes(i) ? cur.filter((k) => k !== i) : [...cur, i]));
  }, []);
  const onSlider = useCallback((key: 'speed' | 'links' | 'pulse' | 'particles', value: number): void => {
    if (key === 'speed') setSpeed(value);
    if (key === 'links') setLinks(value);
    if (key === 'pulse') setPulse(value);
    if (key === 'particles') setParticles(value);
  }, []);

  if (!data) {
    return (
      <div className="app app--loading">
        <div className="skeleton panel">ЗАГРУЗКА ЯДРА<span className="skeleton__dots" /></div>
      </div>
    );
  }

  return (
    <div className="app">
      <Header
        cfg={data.core}
        uptimeMs={uptimeMs}
        light={light}
        accents={data.accents}
        accentId={accentId}
        onToggleTheme={() => setLight((v) => !v)}
        onAccent={setAccentId}
      />
      <Inspector
        nodes={data.nodes}
        specs={data.specs}
        topology={topology}
        selected={selected}
        onSelect={onSelect}
        onTopology={setTopology}
        onBlip={blip}
      />
      <main className="zone zone--scene panel">
        <h2 className="zone__title">СЦЕНА <span>• CORE</span></h2>
        {engineRef.current
          ? <Scene engine={engineRef.current} />
          : <div className="scene-canvas" />}
      </main>
      <Telemetry lines={lines} channels={data.channels} pulseHz={pulse} nodes={data.nodes} light={light} engine={engineRef.current} selected={selected} />
      <Dock
        speed={speed}
        links={links}
        pulse={pulse}
        particles={particles}
        particleRange={data.core.particleCount}
        presets={data.presets}
        activePreset={presetId}
        sound={sound}
        onSlider={onSlider}
        onPreset={onPreset}
        onSound={onSound}
        onBlip={blip}
      />
    </div>
  );
}
