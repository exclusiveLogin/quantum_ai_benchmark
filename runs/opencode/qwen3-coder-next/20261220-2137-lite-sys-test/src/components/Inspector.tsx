import { useRef, useEffect } from 'react';
import { useScene } from '../state/SceneContext';

/**
 * Node inspector — the node list doubles as the selection matrix. Clicking a
 * row toggles that node. Reads the node table + selection from the scene.
 */
export const Inspector = () => {
  const { nodes, nodeSelection, toggleNode, addLog } = useScene();
  const selectedCountRef = useRef(0);

  useEffect(() => {
    const selected = nodeSelection.length;
    if (selected !== selectedCountRef.current) {
      selectedCountRef.current = selected;
      if (selected === 0) {
        addLog('CORE', 'INFO', 'All nodes deselected', 270);
      } else {
        addLog('CORE', 'INFO', `${selected} node(s) selected`, 270);
      }
    }
  }, [nodeSelection, addLog]);

  return (
    <div className="inspector">
      <h3>Nodes</h3>
      <div className="node-list">
        {nodes.map((node) => {
          const selected = nodeSelection.includes(node.id);
          return (
            <div
              key={node.id}
              className={`node ${selected ? 'selected' : ''}`}
              onClick={() => toggleNode(node.id)}
            >
              <div className="node-left">
                <span className="node-id">{node.channel}</span>
                <span className="node-label">{node.label}</span>
              </div>
              <div className="node-right">
                <span className="node-voltage">{node.voltage.toFixed(2)} V</span>
                <span className="node-status">{selected ? '●' : '○'}</span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
