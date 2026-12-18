import { useEffect, useMemo, useState } from 'react';
import type { SceneData } from './types';
import { loadSceneData } from './data/load';
import { StoreProvider, UiStore } from './state';
import { Core } from './components/Core';

/**
 * Корень: ленивая загрузка данных сцены (dynamic import) с состоянием загрузки.
 * В режиме lite данные вшиты в сборку из data.json — сервер не требуется,
 * состояние «офлайн» помечено явно в шапке (DATA: LOCAL · data.json).
 */
export default function App(): React.JSX.Element {
  const [data, setData] = useState<SceneData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    loadSceneData()
      .then((d) => {
        if (alive) setData(d);
      })
      .catch((e: unknown) => {
        if (alive) setError(e instanceof Error ? e.message : String(e));
      });
    return () => {
      alive = false;
    };
  }, []);

  const store = useMemo(() => (data ? new UiStore(data) : null), [data]);

  if (error) {
    return (
      <div className="boot">
        <div className="boot-core" />
        CORE OFFLINE
        <span style={{ letterSpacing: '0.05em', textTransform: 'none' }}>{error}</span>
      </div>
    );
  }

  if (!data || !store) {
    return (
      <div className="boot">
        <div className="boot-core" />
        ЗАГРУЗКА QUANTUM NEURAL CORE…
      </div>
    );
  }

  return (
    <StoreProvider value={store}>
      <Core data={data} store={store} />
    </StoreProvider>
  );
}
