import { useEffect, useRef, useState } from 'react';
import './styles/app.css';
import './styles/tokens.css';
import './presentation/telemetry.css';
import Scene, { type SceneProps } from './presentation/Scene';
import Telemetry, { type TelemetryHandle } from './presentation/Telemetry';
import Header from './presentation/Header';
import Inspector from './presentation/Inspector';
import Dock from './presentation/Dock';
import {
  StoreContext,
  createStore,
  useAppStore,
  useAppState,
  type Store,
} from './application/store';
import { SceneEngine } from './domain/engine';
import { loadAppData } from './data';
import type { Preset } from './types';

/**
 * Корневой компонент. Один CSS Grid 3×3 на элементе `.app`, пять зон по
 * grid-template-areas. Сцена и телеметрия разделяют ОДИН SceneEngine и один
 * rAF-цикл: Scene тикает движок и рисует кадр, Telemetry рисует приборы в том
 * же кадре через onFrame. Состояние шапки, инспектора и дока — единый store
 * (application/store.ts): зоны читают его хуками, пишут только действиями;
 * значения состояния уходят в Scene/Telemetry props (движок и приборы читают
 * то же состояние). При ошибке загрузки данных — плашка «офлайн» в потоке.
 */

/** Скелет зоны до появления данных (плашка зоны). */
function ZoneSkeleton(props: { area: string; testid: string; label: string }): JSX.Element {
  return (
    <section className={`zone zone--${props.area}`} data-testid={props.testid}>
      <span className="zone-placeholder">{props.label}</span>
    </section>
  );
}

/** Каркас без данных: пять зон-заготовки, содержимое появится после загрузки. */
function LoadingApp(): JSX.Element {
  return (
    <div className="app" data-testid="app">
      <ZoneSkeleton area="header" testid="header" label="ШАПКА" />
      <ZoneSkeleton area="inspector" testid="inspector" label="ИНСПЕКТОР" />
      <ZoneSkeleton area="scene" testid="scene-zone" label="СЦЕНА" />
      <ZoneSkeleton area="telemetry" testid="telemetry" label="ТЕЛЕМЕТРИЯ" />
      <ZoneSkeleton area="dock" testid="dock" label="ДОК" />
    </div>
  );
}

/** Данные недоступны: явная плашка офлайна сверху в потоке, сетка ниже. */
function OfflineApp(): JSX.Element {
  return (
    <div className="app-frame">
      <div className="data-banner" data-testid="data-banner" role="status">
        ОФЛАЙН • данные: data.json
      </div>
      <LoadingApp />
    </div>
  );
}

interface ShellProps {
  /** Единственный движок сцены (создан при загрузке данных). */
  engine: SceneEngine | null;
}

/** Каркас с данными и стором: пять зон, общий движок, общий rAF-цикл. */
function Shell(props: ShellProps): JSX.Element {
  const store = useAppStore();
  const state = useAppState();
  const data = store.getData();
  const engine = props.engine;
  const telemetryRef = useRef<TelemetryHandle | null>(null);

  // активный пресет — из данных по состоянию стора (тон лога, частота прибора)
  const preset: Preset | undefined =
    data.presets.find((p) => p.id === state.presetId) ?? data.presets[0];

  const onFrame: SceneProps['onFrame'] = (frame) => {
    telemetryRef.current?.renderFrame(frame);
  };

  return (
    <div className="app" data-testid="app">
      <Header />

      <Inspector />

      <Scene
        engine={engine ?? undefined}
        data={data}
        onFrame={onFrame}
        topologyId={state.topologyId}
        focus={state.focus}
        speed={state.sliders.speed}
        linkDensity={state.sliders.linkDensity / 100}
        pulseHz={state.sliders.pulseHz}
        particles={state.sliders.particles}
      />

      <section className="zone zone--telemetry" data-testid="telemetry">
        {engine ? (
          <Telemetry
            ref={telemetryRef}
            engine={engine}
            data={data}
            focus={state.focus}
            preset={preset}
          />
        ) : null}
      </section>

      <Dock />
    </div>
  );
}

export default function App(): JSX.Element {
  const [store, setStore] = useState<Store | null>(null);
  const [failed, setFailed] = useState(false);
  const engineRef = useRef<SceneEngine | null>(null);

  // загрузка данных + создание общего engine и стора (один на приложение)
  useEffect(() => {
    let live = true;
    loadAppData()
      .then((d) => {
        if (!live) return;
        engineRef.current = new SceneEngine(d);
        const created = createStore(d);
        created.dispatch({ type: 'data/loaded', data: d });
        setStore(created);
      })
      .catch(() => {
        if (live) setFailed(true);
      });
    return () => {
      live = false;
    };
  }, []);

  if (failed) return <OfflineApp />;
  if (!store) return <LoadingApp />;

  return (
    <StoreContext.Provider value={store}>
      <Shell engine={engineRef.current} />
    </StoreContext.Provider>
  );
}
