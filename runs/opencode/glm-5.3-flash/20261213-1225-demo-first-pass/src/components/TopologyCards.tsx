/**
 * Библиотека топологий (T7): карточки-кнопки в инспекторе, состав — из
 * data/topologies.json. Активная подсвечена; клик выбирает форму вручную
 * и гасит альт-цикл пресета.
 */

import { useStore } from '../state/useStore';
import { appState } from '../state/appState';
import { getSceneData } from '../data/sceneData';
import { selectTopology } from '../state/presets';

export function TopologyCards() {
  const { dataStatus, activeTopologyId } = useStore(appState);
  if (dataStatus !== 'ready') return null;
  const data = getSceneData();
  if (!data) return null;

  return (
    <div className="topo-grid" role="group" aria-label="Библиотека топологий">
      {data.topologies.items.map((item) => (
        <button
          key={item.id}
          type="button"
          data-topo={item.id}
          className={`topo-card${activeTopologyId === item.id ? ' active' : ''}`}
          onClick={() => selectTopology(item.id)}
        >
          <span className="topo-label">{item.label}</span>
          <span className="topo-sub">{item.sub}</span>
        </button>
      ))}
    </div>
  );
}
