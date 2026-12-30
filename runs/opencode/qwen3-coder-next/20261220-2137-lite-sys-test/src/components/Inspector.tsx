import { useRef, useEffect } from 'react';
import { useScene } from '../state/SceneContext';

/**
 * Инспектор (DESIGN §Инспектор): 8 строк узлов, строка в ОДНУ линию
 * `QCH-01 · имя · 0.84 V`; ID узла окрашен оттенком этого узла (идентичность),
 * акцент его не меняет. Клик по строке — выбор узла (мультивыбор), без
 * столбца кружков. Заголовок зоны: `ИНСПЕКТОР • NODES`.
 */
export const Inspector = () => {
  const { nodes, nodeSelection, toggleNode, addLog, theme } = useScene();
  const selectedCountRef = useRef(0);

  useEffect(() => {
    const selected = nodeSelection.length;
    if (selected !== selectedCountRef.current) {
      selectedCountRef.current = selected;
      if (selected === 0) {
        addLog('CORE', 'INFO', 'All nodes deselected');
      } else {
        addLog('CORE', 'INFO', `${selected} node(s) selected`);
      }
    }
  }, [nodeSelection, addLog]);

  const light = theme === 'light';

  return (
    <div className="inspector">
      <div className="zone-head">ИНСПЕКТОР • NODES</div>
      <div className="node-list">
        {nodes.map((node) => {
          const selected = nodeSelection.includes(node.id);
          // Идентичность узла — его оттенок из данных; в светлой теме чернила темнее.
          const hueStyle = { color: `hsl(${node.hue}, 85%, ${light ? 34 : 62}%)` };
          return (
            <div
              key={node.id}
              className="node"
              data-selected={selected ? 'true' : 'false'}
              onClick={() => toggleNode(node.id)}
              title={`${node.label} · ${node.channel} · ${(node.voltage * 100).toFixed(0)}% load`}
            >
              <span className="node-id" style={hueStyle}>
                {node.channel}
              </span>
              <span className="node-sep">·</span>
              <span className="node-label">{node.label}</span>
              <span className="node-sep">·</span>
              <span className="node-voltage">{node.voltage.toFixed(2)} V</span>
            </div>
          );
        })}
      </div>
    </div>
  );
};
