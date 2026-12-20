/**
 * Строки узлов инспектора (T8): мультивыбор кликом — добавляет и снимает
 * отметку, можно выбрать несколько и снять все. Отметка живёт в атрибуте
 * data-selected, счётчик выбранных показывает одно число для сцены,
 * инспектора и приборов. Цвета, имена и напряжения — из данных.
 */

import { useStore } from '../state/useStore';
import { appState } from '../state/appState';
import { getSceneData } from '../data/sceneData';
import { toggleNode } from '../state/selection';

export function NodeRows() {
  const state = useStore(appState);
  const data = getSceneData();
  if (!data) return null;
  return (
    <div className="node-list">
      <div className="node-count">ВЫБРАНО {state.selectedIds.length}</div>
      {data.nodes.items.map((n) => {
        const selected = state.selectedIds.includes(n.id);
        return (
          <button
            key={n.id}
            type="button"
            className="node-row"
            data-selected={selected}
            onClick={() => toggleNode(n.id)}
          >
            <span
              className="node-swatch"
              style={{ background: n.hue, boxShadow: `0 0 6px ${n.hue}b3` }}
            />
            <span className="node-id">{n.id}</span>
            <span className="node-name">{n.name}</span>
            <span className="node-meta">
              {n.channel} · {n.voltage.toFixed(2)} V
            </span>
          </button>
        );
      })}
    </div>
  );
}
