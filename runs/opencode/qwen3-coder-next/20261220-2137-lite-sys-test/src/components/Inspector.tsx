import { useRef, useEffect } from 'react';
import { useSimulation } from '../hooks/useSimulation';

interface NodeProp {
  id: number;
  label: string;
  selected: boolean;
  hue: number;
  channel: string;
  voltage: number;
  count: number; // number of particles in this node's cluster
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
            onClick={() => onNodeSelect(index)}
            style={{
              '--accent': `hsl(${node.hue}, 100%, 50%)`,
            } as React.CSSProperties}
          >
            <div className="node-left">
              <span className="node-id">{node.label}</span>
              <span className="node-label">{node.label}</span>
            </div>
            <div className="node-right">
              <span className="node-channel">{node.channel}</span>
              <span className="node-voltage">{node.voltage.toFixed(2)} V</span>
              <span className="node-status">{node.selected ? '●' : '○'}</span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};
