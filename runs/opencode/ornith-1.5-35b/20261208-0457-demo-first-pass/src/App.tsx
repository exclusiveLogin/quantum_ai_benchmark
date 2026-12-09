/** App: прогрузка данных (loadAll), reducer состояния, применение темы/акцента в CSS-переменные,
 *  сетка HUD 3 колонки: шапка · (инспектор · сцена · телеметрия) · док. */

import { useReducer, useEffect, useRef } from 'react';
import { StoreProvider, reducer, type AppState } from './store';
import { loadAll } from './engine/loader';
import { resolveAccent, litIndicesFor } from './store';
import { Header } from './components/Header';
import { Inspector } from './components/Inspector';
import { SceneCanvas } from './components/SceneCanvas';
import { Telemetry } from './components/Telemetry';
import { Instruments } from './components/Instruments';
import { Dock } from './components/dock';
import { SceneProvider } from './components/SceneContext';
import type { Scene } from './engine/scene';

const THEME_KEY = 'qnc-theme';

/** Предсостояние до загрузки: данные пустые, дефолтые слайдеры за пресетом Neuronal Calm. */
function preloaded(): AppState {
  return {
    loaded: false, core: undefined,
    nodes: [], presets: [], topologies: [], channels: [], accents: [], specs: [],
    theme: (localStorage.getItem(THEME_KEY) as 'dark' | 'light') ?? 'dark',
    accentMode: 'auto', activePreset: 'neuronal-calm', topology: 'sphere',
    sliders: { speed: 1, linkDensity: 0.55, pulseHz: 1.2, particleCount: 150 },
    selectedNodes: [], litNodes: [],
  };
}

export function App() {
  const [state, dispatch] = useReducer(reducer, preloaded());
  /** Единый реф на движок сцены: создается в SceneCanvas, читается приборами (эквалайзер/локус) через
   *  SceneContext. Првайдер лежит здесь — над всей сеткой, чтобы приборы (соседние зоны) его видели. */
  const sceneRef = useRef<Scene | null>(null);

  useEffect(() => {
    loadAll().then((d) => {
      const first = d.presets[0];
      dispatch({ type: 'loaded', payload: {
        core: d.core, nodes: d.nodes, presets: d.presets,
        topologies: d.topologies, channels: d.channels, accents: d.accents, specs: d.specs,
        theme: (localStorage.getItem(THEME_KEY) as 'dark' | 'light') ?? 'dark',
        accentMode: 'auto', activePreset: first?.id ?? 'neuronal-calm',
        topology: first?.topology ?? 'sphere',
        selectedNodes: [], litNodes: litIndicesFor(first, d.nodes),
        sliders: { speed: first?.speed ?? 1, linkDensity: first?.linkDensity ?? 0.55,
          pulseHz: first?.pulseHz ?? 1.2, particleCount: d.core?.particleCount.default ?? 150 },
      } });
    }).catch((e: unknown) => console.error('data load failed:', (e as Error).message));
  }, []);

  useEffect(() => { if (state.loaded) localStorage.setItem(THEME_KEY, state.theme); }, [state.theme, state.loaded]);

  const accent = resolveAccent(state);

  return (
    <StoreProvider state={state} dispatch={dispatch}>
      <div className={`app app-${state.theme}`} style={{ '--accent': accent } as React.CSSProperties}>
        {state.core?.deployment?.backend === 'offline' && (
          <div className="mode-banner" role="status" aria-live="polite">
            <span className="mode-dot" />
            <span className="mode-tag">ОФЛАЙН</span>
            <span className="mode-mode">· {state.core?.deployment?.mode ?? 'lite'}</span>
            <span className="mode-note">— без сервера и БД · данные из data.json</span>
          </div>
        )}
        <SceneProvider value={sceneRef}>
          <main className="hud-grid">
            <Header />
            <Inspector />
            <SceneCanvas />
            <div className="telemetry-col">
              <Telemetry />
              <Instruments />
            </div>
            <Dock />
          </main>
        </SceneProvider>
      </div>
    </StoreProvider>
  );
}
