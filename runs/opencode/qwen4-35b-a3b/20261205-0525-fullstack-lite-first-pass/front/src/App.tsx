import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { LoadState, SceneData } from './types';
import { loadSceneData, validateSceneData } from './data';
import {
  ApiError,
  api,
  clearTokens,
  hasRefreshToken,
  logout as apiLogout,
  me as apiMe,
  probeServer,
  type CoreProjection,
} from './api';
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
import { LoginCard } from './components/LoginCard';
import { MetricsPanel } from './components/MetricsPanel';
import { Notices } from './components/Notices';

/**
 * Корень приложения. Машина состояний (fullstack PROMPT §1–4):
 *   сеть:  probing → online | offline (heartbeat сам ловит обрыв и возврат, E1/E5);
 *   вход:  guest (экран входа, сцена НЕ грузится — C1)
 *        | anonymous (сцена из data.json + плашка, C6/C7)
 *        | authed (сцена из /scene, запись через API, B1/D6).
 * Офлайн при любом входе: сцена на снимке data.json + плашка «офлайн» (E2/H1).
 */

type Net = 'probing' | 'online' | 'offline';
type Auth = 'guest' | 'anonymous' | 'authed';

export function App(): JSX.Element {
  const [net, setNet] = useState<Net>('probing');
  const [auth, setAuth] = useState<Auth>('guest');
  const [load, setLoad] = useState<LoadState>({ status: 'loading' });
  const [reloadTick, setReloadTick] = useState(0);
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
  const [writeError, setWriteError] = useState<string | null>(null);

  const engineRef = useRef<SceneEngine | null>(null);
  const audioRef = useRef<SceneAudio | null>(null);
  const logGenRef = useRef<LogGenerator | null>(null);
  const startedAt = useRef(performance.now());
  /** Серверное ядро: id + версия для If-Match (оптимистичная блокировка). */
  const coreRef = useRef<{ id: string; version: number } | null>(null);
  /** Защита от гонок: только последний вызов applyProjection имеет силу. */
  const projectionTick = useRef(0);

  /** Запись возможна только под входом и при живой связи; иначе — честно недоступна. */
  const canWrite = auth === 'authed' && net === 'online';

  // ---- Разведка сети и восстановление сессии при старте ----
  useEffect(() => {
    let alive = true;
    (async () => {
      const online = await probeServer();
      if (!alive) return;
      setNet(online ? 'online' : 'offline');
      if (online && hasRefreshToken()) {
        try {
          await apiMe(); // внутри тихое обновление по refresh (C2)
          if (alive) setAuth('authed');
        } catch {
          if (alive) setAuth('guest');
        }
      }
    })();
    return () => { alive = false; };
  }, []);

  // ---- Heartbeat: обрыв и возврат ловятся сами, без перезагрузки (E1/E5) ----
  useEffect(() => {
    if (net === 'probing') return;
    const timer = window.setInterval(async () => {
      const online = await probeServer();
      setNet((prev) => {
        if (prev === 'online' && !online) return 'offline';
        if (prev === 'offline' && online) return 'online';
        return prev;
      });
    }, 5000);
    return () => window.clearInterval(timer);
  }, [net]);

  // ---- Refresh отозван: возврат к экрану входа, без белого экрана (C3) ----
  useEffect(() => {
    const onLost = (): void => {
      clearTokens();
      coreRef.current = null;
      setAuth('guest');
    };
    window.addEventListener('qnc:auth-lost', onLost);
    return () => window.removeEventListener('qnc:auth-lost', onLost);
  }, []);

  // ---- Данные сцены: API под входом, иначе снимок data.json (B1, E2) ----
  useEffect(() => {
    if (net === 'probing') return;
    // C1: без токена при живом сервере — экран входа, данные НЕ грузятся.
    if (auth === 'guest' && net === 'online') return;
    let alive = true;
    setLoad({ status: 'loading' });
    const fromApi = auth === 'authed' && net === 'online';
    const source = fromApi
      ? api<SceneData>('/scene', { timeoutMs: 6000 }).then((d) => {
          // B3: битый ответ — состояние ошибки, а не пустой экран.
          validateSceneData(d);
          return d;
        })
      : loadSceneData();
    source
      .then((data) => { if (alive) setLoad({ status: 'ready', data }); })
      .catch((e: unknown) => {
        if (alive) setLoad({ status: 'error', message: e instanceof Error ? e.message : String(e) });
      });
    return () => { alive = false; };
  }, [auth, net, reloadTick]);

  const data: SceneData | null = load.status === 'ready' ? load.data : null;

  // ---- Серверное ядро: найти или создать, применить проекцию (B1, D6) ----
  const applyProjection = useCallback((p: CoreProjection): void => {
    projectionTick.current += 1;
    coreRef.current = { id: p.id, version: p.version };
    setParticleCount(p.particleCount);
    setSpeed(p.speed);
    setLinkDensity(p.linkDensity);
    setPulseHz(p.pulseHz);
    setTopologyId(p.topologyId);
    setPresetId(p.activePresetId);
    setAccentId(p.accent.mode === 'auto' ? 'auto' : p.accent.effectiveId);
    setSelection(new Set());
  }, []);

  useEffect(() => {
    if (!canWrite || !data) return;
    let alive = true;
    (async () => {
      try {
        const cores = await api<CoreProjection[]>('/cores');
        let core = Array.isArray(cores) ? cores[0] : null;
        if (!core) {
          core = await api<CoreProjection>('/cores', {
            method: 'POST',
            body: { name: 'Моё ядро' },
            idempotencyKey: crypto.randomUUID(),
          });
        }
        if (alive && core) applyProjection(core);
      } catch {
        // Ядро не создалось — сцена работает локально; ошибка записи появится на действии.
      }
    })();
    return () => { alive = false; };
  }, [canWrite, data, applyProjection]);

  /** Команда записи с Idempotency-Key и If-Match; конфликт версий → синхронизация проекции. */
  const runWrite = useCallback(async (
    method: 'POST' | 'PUT' | 'DELETE',
    path: string,
    body?: unknown,
  ): Promise<CoreProjection | null> => {
    const core = coreRef.current;
    if (!core) return null;
    try {
      setWriteError(null);
      const res = await api<CoreProjection>(path, {
        method,
        body,
        idempotencyKey: crypto.randomUUID(),
        ifMatch: core.version,
      });
      if (res && typeof res.version === 'number') {
        coreRef.current = { id: res.id, version: res.version };
      }
      return res;
    } catch (e) {
      if (e instanceof ApiError && e.shape.code === 'VERSION_CONFLICT') {
        // Кто-то опередил: подтягиваем актуальную проекцию и не теряем связь версий.
        try {
          const fresh = await api<CoreProjection>(`/cores/${core.id}`);
          if (fresh) applyProjection(fresh);
        } catch { /* не получилось — повторим с следующей попытки */ }
        return null;
      }
      setWriteError(e instanceof ApiError ? `${e.shape.code}: ${e.shape.message}` : 'сервер недоступен');
      return null;
    }
  }, [applyProjection]);

  // ---- Движок и генератор лога — на готовые данные ----
  useEffect(() => {
    if (!data) return;
    if (!engineRef.current) engineRef.current = new SceneEngine(data);
    if (!logGenRef.current) logGenRef.current = new LogGenerator(data);
    if (!audioRef.current) audioRef.current = new SceneAudio();
    // Параметры из проекции наложены отдельно (applyProjection); дефолты — только если ядра ещё нет.
    if (!coreRef.current) {
      setParticleCount((v) => v || data.scene.particleCount.default);
      setSpeed((v) => v || data.sliders.speed.default);
      setLinkDensity((v) => v || data.sliders.linkDensity.default);
      setPulseHz((v) => v || data.sliders.pulseHz.default);
      setTopologyId((v) => v || data.scene.topologyDefault);
    }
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

  // ---- Действия: локально всегда, через API — под входом и при живой связи ----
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
    if (canWrite && coreRef.current) {
      const core = coreRef.current;
      void runWrite('POST', `/cores/${core.id}/preset`, { presetId: id });
    }
  }, [data, canWrite, runWrite]);

  const changeTopology = useCallback((id: string) => {
    setTopologyId(id);
    audioRef.current?.click();
    if (canWrite && coreRef.current) {
      void runWrite('PUT', `/cores/${coreRef.current.id}/topology`, { topologyId: id });
    }
  }, [canWrite, runWrite]);

  const changeAccent = useCallback((id: string) => {
    setAccentId(id);
    if (canWrite && coreRef.current) {
      void runWrite('PUT', `/cores/${coreRef.current.id}/accent`, { accentId: id });
    }
  }, [canWrite, runWrite]);

  const changeParticles = useCallback((v: number) => {
    setParticleCount(v);
    if (canWrite && coreRef.current) {
      void runWrite('PUT', `/cores/${coreRef.current.id}/particles`, { particleCount: v });
    }
  }, [canWrite, runWrite]);

  // Слайдеры: локально мгновенно, на сервер — с задержкой (перетаскивание не должно дробить API).
  const sliderTimer = useRef<number | null>(null);
  const pushSliders = useCallback((patch: { speed?: number; linkDensity?: number; pulseHz?: number }) => {
    if (!canWrite || !coreRef.current) return;
    if (sliderTimer.current !== null) window.clearTimeout(sliderTimer.current);
    const coreId = coreRef.current.id;
    sliderTimer.current = window.setTimeout(() => {
      void runWrite('PUT', `/cores/${coreId}/sliders`, patch);
    }, 400);
  }, [canWrite, runWrite]);

  const changeSpeed = useCallback((v: number) => { setSpeed(v); pushSliders({ speed: v }); }, [pushSliders]);
  const changeDensity = useCallback((v: number) => { setLinkDensity(v); pushSliders({ linkDensity: v }); }, [pushSliders]);
  const changePulse = useCallback((v: number) => { setPulseHz(v); pushSliders({ pulseHz: v }); }, [pushSliders]);

  const toggleNode = useCallback((idx: number) => {
    if (!data) return;
    const nodeId = data.nodes[idx].id;
    const selected = !selection.has(idx);
    setSelection((prev) => {
      const next = new Set(prev);
      if (next.has(idx)) next.delete(idx);
      else next.add(idx);
      return next;
    });
    // CLICK-MAP §3: отметка фокуса в логе.
    const gen = logGenRef.current;
    if (gen) {
      const line = gen.focus(nodeId, selected);
      setLines((prev) => {
        const nl = [...prev, line];
        return nl.length > data.scene.historyLimit ? nl.slice(-data.scene.historyLimit) : nl;
      });
    }
    audioRef.current?.click();
    if (canWrite && coreRef.current) {
      const coreId = coreRef.current.id;
      if (selected) {
        void runWrite('POST', `/cores/${coreId}/selection`, { nodeId });
      } else {
        void runWrite('DELETE', `/cores/${coreId}/selection/${nodeId}`);
      }
    }
  }, [data, selection, canWrite, runWrite]);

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

  const doLogout = useCallback(async () => {
    await apiLogout();
    coreRef.current = null;
    setAuth('guest');
    setLoad({ status: 'loading' });
  }, []);

  const goFullLogin = useCallback(() => {
    // Путь из анонимного/офлайна к полному входу (C8): если сервер жив — экран входа.
    setAuth('guest');
    if (net === 'online') setLoad({ status: 'loading' });
  }, [net]);

  const retryConnection = useCallback(() => {
    setReloadTick((t) => t + 1);
    (async () => {
      const online = await probeServer();
      setNet(online ? 'online' : 'offline');
    })();
  }, []);

  // ---- Рендер по состояниям ----
  if (net === 'probing') {
    return <div className="boot" data-testid="boot">Проверка связи с сервисом…</div>;
  }

  // C1: сервер жив, входа нет — экран входа; данные сцены не грузятся.
  if (auth === 'guest' && net === 'online') {
    return (
      <div className="app" data-theme={theme}>
        <LoginCard
          onAuthed={() => setAuth('authed')}
          onAnonymous={() => setAuth('anonymous')}
        />
      </div>
    );
  }

  if (load.status === 'loading') {
    return <div className="boot" data-testid="boot">Загрузка данных сцены…</div>;
  }
  if (load.status === 'error' || !data) {
    const message = load.status === 'error' ? load.message : 'нет данных';
    return (
      <div className="boot boot-error" data-testid="load-error">
        <div>Сцена не загружена: {message}</div>
        <div className="boot-sub">
          {auth === 'authed' && net === 'online'
            ? 'Сервер ответил битыми данными. Повторите загрузку.'
            : 'Источник: снимок data.json (сервер недоступен).'}
        </div>
        <button onClick={() => setReloadTick((t) => t + 1)}>Повторить</button>
      </div>
    );
  }

  return (
    <div className="app" data-theme={theme}>
      {/* Плашки — сверху в потоке: вытесняют страницу вниз, не перекрывают UI (C7, T15). */}
      <Notices
        anonymous={auth === 'anonymous'}
        offline={net === 'offline'}
        onFullLogin={goFullLogin}
        onRetry={retryConnection}
      />
      <Header
        data={data}
        accentId={accentId}
        onAccent={changeAccent}
        accentHex={accentHex}
        theme={theme}
        onTheme={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
        uptime={uptime}
        fps={fps}
        audio={audioRef.current}
        authed={auth === 'authed'}
        onLogout={doLogout}
      />
      {writeError && (
        <div className="write-error" role="alert" data-testid="write-error">
          Не удалось сохранить: {writeError}
        </div>
      )}
      <main className="grid">
        <Inspector
          data={data}
          selection={selection}
          onToggleNode={toggleNode}
          topologyId={topologyId}
          onTopology={changeTopology}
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
          {/* Панель ресурсов — рядом с приборами (PROMPT §3, D1). */}
          <MetricsPanel authed={auth === 'authed'} online={net === 'online'} fps={fps} />
        </section>
      </main>
      <Dock
        data={data}
        presetId={presetId}
        onPreset={applyPreset}
        particleCount={particleCount}
        onParticleCount={changeParticles}
        speed={speed}
        onSpeed={changeSpeed}
        linkDensity={linkDensity}
        onLinkDensity={changeDensity}
        pulseHz={pulseHz}
        onPulseHz={changePulse}
        soundOn={soundOn}
        onSound={toggleSound}
        accentHex={accentHex}
        audio={audioRef.current}
        canWrite={canWrite}
      />
    </div>
  );
}