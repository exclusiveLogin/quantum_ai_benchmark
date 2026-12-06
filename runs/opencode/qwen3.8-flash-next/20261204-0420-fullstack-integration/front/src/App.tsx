// Связка: сессия, загрузка данных (API или офлайн-снимок), состояние сцены и хрома, движок, лог,
// звук, наблюдаемый хук, панель ресурсов.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { loadSceneData, loadSceneSnapshot, type SceneData } from './data/source';
import { ApiError, NetworkError } from './api/client';
import { AuthProvider, useAuth } from './state/auth';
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
import { ResourcePanel, type ResourcesState } from './presentation/ResourcePanel';
import { Login } from './presentation/Login';
import { Dock } from './presentation/Dock';

export const THEME_KEY = 'qnc-theme';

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
  return (
    <AuthProvider>
      <Root />
    </AuthProvider>
  );
}

/** Маршрут по состоянию сессии: boot → проверка, anon → вход, authed/guest/offline → сцена (C1/C6). */
function Root(): JSX.Element {
  const { status } = useAuth();
  if (status === 'boot') return <BootScreen label="ПРОВЕРКА СЕССИИ · восстановление токенов…" />;
  if (status === 'anon') return <Login />;
  if (status === 'guest') return <SceneApp guest />; // C6: сцена без токена, чтение на общих правах
  return <SceneApp initialOffline={status === 'offline'} />;
}

/** Жив ли бэкенд: /health должен ответить JSON со status (статика отдаёт HTML — это не сервер). */
async function probeBackend(): Promise<boolean> {
  try {
    const res = await fetch('/health', { method: 'GET', signal: AbortSignal.timeout(5000) });
    if (!res.ok || res.status >= 500) return false; // 502/503 прокси при остановленном app — офлайн
    const body = await res.json().catch(() => null) as { status?: unknown } | null;
    return typeof body?.status === 'string';
  } catch {
    return false;
  }
}

/** Сцена + полллер ресурсов/живости (D, E1/E5: офлайн и возврат без перезагрузки). */
function SceneApp({ initialOffline = false, guest = false }: { initialOffline?: boolean; guest?: boolean }): JSX.Element {
  const { client, user, logout, exitToLogin } = useAuth();
  const [scene, setScene] = useState<SceneData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  // гость при старте не знает, жив ли сервер: первая же проверка поллера расставит всё честно
  const [resources, setResources] = useState<ResourcesState>({ online: !initialOffline && !guest, snapshot: null, lastRequestMs: null, guest });

  // загрузка сцены: authed — из API; offline-старт — сразу снимок (E2); гость — публичное чтение API, при сбое — снимок
  useEffect(() => {
    let alive = true;
    setLoadError(null);
    void (async () => {
      try {
        if (initialOffline) {
          const data = await loadSceneSnapshot();
          if (alive) setScene(data);
          return;
        }
        const result = await loadSceneData(client); // гость: без Authorization — GET /scene открыт анонимно
        if (alive) setScene(result.data);
      } catch (e) {
        if (!alive) return;
        if (guest && !(e instanceof ApiError)) {
          // сервер лёг/недоступен до загрузки сцены — гость честно доезжает на снимке, без экрана ошибки
          const data = await loadSceneSnapshot();
          if (alive) { setScene(data); setResources((r) => ({ ...r, online: false })); }
          return;
        }
        if (e instanceof ApiError && e.status === 401) { void logout(); return; } // сессия протухла — на вход (C3)
        setLoadError(e instanceof Error ? e.message : 'загрузка не удалась');
      }
    })();
    return () => { alive = false; };
  }, [client, initialOffline, guest, logout, reloadTick]);

  // полллер живости + метрик: офлайн определяется сам, без перезагрузки (E1), возврат в онлайн — тоже (E5)
  useEffect(() => {
    let alive = true;
    const tick = async (): Promise<void> => {
      const online = await probeBackend();
      if (!alive) return;
      if (!online) { setResources((r) => ({ ...r, online: false })); return; }
      if (guest) {
        // сервер жив, но метрики для гостя закрыты (401 на /metrics) — не стучимся; панель скажет «нет доступа» (C7/C8)
        setResources((r) => ({ ...r, online: true, snapshot: null, lastRequestMs: null }));
        return;
      }
      let snapshot = null as ResourcesState['snapshot'];
      let lastRequestMs = null as number | null;
      try {
        const t0 = performance.now();
        snapshot = await client.metrics();
        lastRequestMs = Math.round((performance.now() - t0) * 10) / 10;
      } catch (e) {
        if (!(e instanceof NetworkError)) { /* 401 и прочее — сервер жив, метрик нет */ }
        else { setResources((r) => ({ ...r, online: false })); return; }
      }
      if (alive) setResources({ online: true, snapshot, lastRequestMs });
    };
    void tick();
    const timer = setInterval(() => void tick(), 5000);
    return () => { alive = false; clearInterval(timer); };
  }, [client, guest]);

  if (loadError !== null) {
    return (
      <div className="app load-error" data-app="true">
        <div className="load-error__card" data-load-error="true" role="alert">
          <h1>СЦЕНА НЕ ЗАГРУЖЕНА</h1>
          <p>Сервер ответил ошибкой: {loadError}</p>
          <button className="btn" data-retry="true" onClick={() => setReloadTick((t) => t + 1)}>Повторить загрузку</button>
        </div>
      </div>
    );
  }

  if (!scene) return <BootScreen label="ИНИЦИАЛИЗАЦИЯ ЯДРА · загрузка данных сцены…" />;

  return (
    <>
      {/* верхняя плашка в потоке: вытесняет страницу вниз, не перекрывает шапку/сцену/панели (C7/E2) */}
      <div className="top-strip" data-testid="top-strip">
        {!resources.online && (
          <div className="offline-banner" data-offline="true" role="status">
            ОФЛАЙН — сервер недоступен; сцена работает на встроенном снимке данных
          </div>
        )}
        {/* плашка анонимного входа (C7): не исчезает сама, честно перечисляет недоступное */}
        {!user && (
          <div className="anon-banner" data-testid="guest-banner" role="status">
            Вход анонимный — запись и серверные метрики недоступны
          </div>
        )}
        <div className="session-bar" data-testid="session-bar">
          <span data-testid="session-email">{user?.email ?? 'анонимный вход'}</span>
          {!user && <button className="btn btn--ghost" data-testid="to-login" onClick={exitToLogin}>Войти полностью</button>}
          {user && <button className="btn btn--ghost" data-logout="true" onClick={() => void logout()}>Выйти</button>}
        </div>
      </div>
      <Core data={scene} resources={resources} />
    </>
  );
}

/** Экран загрузки: состояние загрузки данных, а не заглушки зон. */
function BootScreen({ label }: { label: string }): JSX.Element {
  return (
    <div className="boot" role="status">
      <span className="boot__logo" aria-hidden="true" />
      <p>{label}</p>
    </div>
  );
}

function Core({ data, resources }: { data: SceneData; resources: ResourcesState }): JSX.Element {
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

        <ResourcePanel state={resources} />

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
