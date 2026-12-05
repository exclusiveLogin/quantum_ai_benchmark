import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { LoadState, SceneData } from './types';
import { loadSceneData } from './data';
import { SceneEngine } from './scene/engine';
import { LogGenerator, formatUptime, type LogLine } from './log';
import { SceneAudio } from './audio';
import { Header } from './components/Header';
import { Inspector } from './components/Inspector';
import { SceneCanvas } from './components/SceneCanvas';
import { Telemetry } from './components/Telemetry';
import { Scope } from './components/Scope';
import { Equalizer } from './components/Equalizer';
import { Locus } from './components/Locus';
import { Dock } from './components/Dock';

/**
 * Корень приложения (режим lite): данные — из снимка data.json,
 * состояние «офлайн» (нет сервера) видно явно.
 */
export function App(): JSX.Element {
  const [load, setLoad] = useState<LoadState>({ status: 'loading' });
  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    const saved = localStorage.getItem('qnc-theme');
    return saved === 'light' ? 'light' : 'dark';
  });
  const [accentId, setAccentId] = useState('auto');
  const [presetId, setPresetId] = useState('neuronal-calm');
  const [particleCount, setParticleCount] = useState(150);
  const [speed, setSpeed] = useState(1.0);
  const [linkDensity, setLinkDensity] = useState(0.55);
  const [pulseHz, setPulseHz] = useState(1.2);
  const [topologyId, setTopologyId] = useState('sphere');
  const [selection, setSelection] = useState<Set<number>>(new Set());
  const [soundOn, setSoundOn] = useState(false);
  const [lines, setLines] = useState<LogLine[]>([]);
  const [uptime, setUptime] = useState('00:00');
  const [fps, setFps] = useState(60);

  const engineRef = useRef<SceneEngine | null>(null);
  const audioRef = useRef<SceneAudio | null>(null);
  const logGenRef = useRef<LogGenerator | null>(null);
  const startedAt = useRef(performance.now());

  // Загрузка снимка данных с состоянием: идёт / пришла / не пришла.
  useEffect(() => {
    let alive = true;
    loadSceneData()
      .then((data) => { if (alive) setLoad({ status: 'ready', data }); })
      .catch((e: unknown) => {
        if (alive) setLoad({ status: 'error', message: e instanceof Error ? e.message : String(e) });
      });
    return () => { alive = false; };
  }, []);

  const data: SceneData | null = load.status === 'ready' ? load.data : null;

  // Движок и генератор лога — на готовые данные.
  useEffect(() => {
    if (!data) return;
    if (!engineRef.current) engineRef.current = new SceneEngine(data);
    if (!logGenRef.current) logGenRef.current = new LogGenerator(data);
    if (!audioRef.current) audioRef.current = new SceneAudio();
    setParticleCount(data.scene.particleCount.default);
    setSpeed(data.sliders.speed.default);
    setLinkDensity(data.sliders.linkDensity.default);
    setPulseHz(data.sliders.pulseHz.default);
    setTopologyId(data.scene.topologyDefault);
  }, [data]);

  // Акцент: авто — за пресетом; ручной выбор перебивает, пока не вернут «Авто».
  const accentHex = useMemo(() => {
    if (!data) return '#00f0ff';
    if (accentId === 'auto') {
      const preset = data.presets.find((p) => p.id === presetId);
      const acc = data.accents.find((a) => a.id === preset?.accent);
      return acc?.hex || '#00f0ff';
    }
    return data.accents.find((a) => a.id === accentId)?.hex || '#00f0ff';
  }, [data, accentId, presetId]);

  // Тема — один набор переменных, выбор запоминается.
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem('qnc-theme', theme);
  }, [theme]);

  // Синхронизация параметров в движок.
  useEffect(() => {
    engineRef.current?.setParams({
      particleCount, speed, linkDensity, pulseHz, topologyId, accentHex, selection,
      logMood: data?.presets.find((p) => p.id === presetId)?.logMood ?? 'calm',
    });
  }, [data, particleCount, speed, linkDensity, pulseHz, topologyId, accentHex, selection, presetId]);

  // Живой лог: частота привязана к pulseHz, история ограничена.
  useEffect(() => {
    if (!data) return;
    const timer = window.setInterval(() => {
      const gen = logGenRef.current;
      if (!gen) return;
      const mood = data.presets.find((p) => p.id === presetId)?.logMood ?? 'calm';
      const nodeIds = data.nodes.map((n) => n.id);
      setLines((prev) => {
        const next = [...prev, gen.next(mood, nodeIds)];
        return next.length > data.scene.historyLimit ? next.slice(-data.scene.historyLimit) : next;
      });
    }, Math.max(220, 1000 / (pulseHz * 1.6)));
    return () => window.clearInterval(timer);
  }, [data, presetId, pulseHz]);

  // Uptime и fps для шапки.
  useEffect(() => {
    const timer = window.setInterval(() => {
      setUptime(formatUptime((performance.now() - startedAt.current) / 1000));
      const st = engineRef.current?.getStats();
      if (st) setFps(Math.round(st.fps));
    }, 500);
    return () => window.clearInterval(timer);
  }, []);

  // Хук приёмки: сумма частиц по бинам эквалайзера — чтобы замерить,
  // что частота импульсов НЕ управляет приборами (они едут от геометрии).
  useEffect(() => {
    const w = window as unknown as {
      __qnc?: { eqSum: () => number | null; linkStats: () => { count: number; maxWorld: number; maxScreen: number } };
    };
    w.__qnc = {
      eqSum: () => {
        const st = engineRef.current?.getStats();
        if (!st) return null;
        return st.eq.reduce((s, row) => s + row.reduce((a, b) => a + b, 0), 0);
      },
      linkStats: () => engineRef.current?.debugLinkStats() ?? { count: 0, maxWorld: 0, maxScreen: 0 },
    };
    return () => { delete w.__qnc; };
  }, []);

  const applyPreset = useCallback((id: string) => {
    if (!data) return;
    const preset = data.presets.find((p) => p.id === id);
    if (!preset) return;
    setPresetId(id);
    setSpeed(preset.speed);
    setLinkDensity(preset.linkDensity);
    setPulseHz(preset.pulseHz);
    setTopologyId(preset.topology);
    // Пресет НЕ меняет выбор узлов.
    audioRef.current?.click();
  }, [data]);

  const toggleNode = useCallback((idx: number) => {
    const selected = !selection.has(idx);
    setSelection((prev) => {
      const next = new Set(prev);
      if (next.has(idx)) next.delete(idx);
      else next.add(idx);
      return next;
    });
    // CLICK-MAP §3: отметка фокуса в логе.
    const gen = logGenRef.current;
    if (gen && data) {
      const line = gen.focus(data.nodes[idx].id, selected);
      setLines((prev) => {
        const nl = [...prev, line];
        return nl.length > data.scene.historyLimit ? nl.slice(-data.scene.historyLimit) : nl;
      });
    }
    audioRef.current?.click();
  }, [data, selection]);

  const toggleSound = useCallback(async () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.isEnabled()) {
      audio.disable();
      setSoundOn(false);
    } else {
      await audio.enable();
      setSoundOn(true);
    }
  }, []);

  if (load.status === 'loading') {
    return <div className="boot" data-testid="boot">Загрузка данных сцены…</div>;
  }
  if (load.status === 'error' || !data) {
    const message = load.status === 'error' ? load.message : 'нет данных';
    return (
      <div className="boot boot-error" data-testid="load-error">
        <div>Сцена не загружена: {message}</div>
        <div className="boot-sub">Источник: снимок data.json (режим lite, сервера нет).</div>
        <button onClick={() => window.location.reload()}>Повторить</button>
      </div>
    );
  }

  return (
    <div className="app" data-theme={theme}>
      <Header
        data={data}
        accentId={accentId}
        onAccent={setAccentId}
        accentHex={accentHex}
        theme={theme}
        onTheme={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
        uptime={uptime}
        fps={fps}
        audio={audioRef.current}
      />
      <main className="grid">
        <Inspector
          data={data}
          selection={selection}
          onToggleNode={toggleNode}
          topologyId={topologyId}
          onTopology={setTopologyId}
          audio={audioRef.current}
        />
        <SceneCanvas
          engineRef={engineRef}
          data={data}
          audio={audioRef.current}
          onFps={setFps}
        />
        <section className="zone zone-telemetry" aria-label="Телеметрия">
          <Telemetry lines={lines} accentHex={accentHex} />
          <Scope data={data} pulseHz={pulseHz} speed={speed} engineRef={engineRef} />
          <Equalizer engineRef={engineRef} data={data} selection={selection} accentHex={accentHex} />
          <Locus engineRef={engineRef} data={data} selection={selection} accentHex={accentHex} />
        </section>
      </main>
      <Dock
        data={data}
        presetId={presetId}
        onPreset={applyPreset}
        particleCount={particleCount}
        onParticleCount={setParticleCount}
        speed={speed}
        onSpeed={setSpeed}
        linkDensity={linkDensity}
        onLinkDensity={setLinkDensity}
        pulseHz={pulseHz}
        onPulseHz={setPulseHz}
        soundOn={soundOn}
        onSound={toggleSound}
        accentHex={accentHex}
        audio={audioRef.current}
      />
      <footer className="offline-bar" data-testid="offline-bar">
        <span className="offline-dot" aria-hidden="true" />
        Офлайн: режим lite — данные из снимка <code>data.json</code>, сервер не подключён
      </footer>
    </div>
  );
}