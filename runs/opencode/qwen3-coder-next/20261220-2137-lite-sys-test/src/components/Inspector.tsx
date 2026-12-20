import { useEffect, useRef } from 'react';
import { useSimulation } from '../hooks/useSimulation';

interface NodeProp {
  id: number;
  label: string;
  selected: boolean;
  hue: number;
}

export const Inspector = ({ nodes, onNodeSelect }: { nodes: NodeProp[], onNodeSelect: (index: number) => void }) => {
  const { addLog } = useSimulation();
  const selectedCountRef = useRef(0);

  useEffect(() => {
    const selected = nodes.filter(n => n.selected).length;
    if (selected !== selectedCountRef.current) {
      selectedCountRef.current = selected;
      if (selected === 0) {
        addLog('CORE', 'INFO', 'All nodes deselected', 270);
      } else {
        addLog('CORE', 'INFO', `${selected} node(s) selected`, 270);
      }
    }
  }, [nodes, addLog]);

  return (
    <div className="inspector">
      <h3>Nodes</h3>
      <div className="node-list">
        {nodes.map((node, index) => (
          <div
            key={node.id}
            className={`node ${node.selected ? 'selected' : ''}`}
            style={{ '--accent-color': `hsl(${node.hue}, 100%, 50%)` } as React.CSSProperties}
            onClick={() => onNodeSelect(index)}
          >
            <span className="node-id">{node.label}</span>
            <span className="node-status">{node.selected ? '●' : '○'}</span>
          </div>
        ))}
      </div>
    </div>
  );
};
