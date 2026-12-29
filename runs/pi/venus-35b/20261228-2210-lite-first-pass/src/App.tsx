import { useEffect, useState } from 'react';
import { loadSceneData } from './data/load';
import { SceneEngine } from './engine/scene';
import { store, useStoreVersion } from './state/store';
import { Header } from './components/Header';
import { Inspector } from './components/Inspector';
import { SceneCanvas } from './components/SceneCanvas';
import { Terminal } from './components/Terminal';
import { Oscilloscope } from './components/Oscilloscope';
import { Equalizer } from './components/Equalizer';
import { Locus } from './components/Locus';
import { Dock } from './components/Dock';

/** singleton движка: один на приложение, переживает смену темы/пресета. */
const engine = new SceneEngine();

if (typeof window !== 'undefined') {
  (window as unknown as { __qnc: unknown }).__qnc = { engine, store };
}

export default function App() {
  useStoreVersion();
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    loadSceneData()
      .then((d) => {
        if (!alive) return;
        store.setData(d);
        engine.attach(d);
        store.attachEngine(engine);
        setReady(true);
      })
      .catch((e: unknown) => {
        if (alive) setError(e instanceof Error ? e.message : String(e));
      });
    return () => {
      alive = false;
    };
  }, []);

  if (error) return <div className="boot">ОШИБКА ДАННЫХ: {error}</div>;
  if (!ready) {
    return (
      <div className="boot">
        <span className="boot-dot" />
        ЗАГРУЗKA ДАННЫХ…
      </div>
    );
  }

  return (
    <div className="hud">
      <Header />
      <Inspector engine={engine} />
      <SceneCanvas engine={engine} />
      <section className="telemetry" aria-label="ТЕЛЕМЕТРИЯ">
        <Terminal />
        <Oscilloscope engine={engine} />
        <Equalizer engine={engine} />
        <Locus engine={engine} />
      </section>
      <Dock />
    </div>
  );
}
