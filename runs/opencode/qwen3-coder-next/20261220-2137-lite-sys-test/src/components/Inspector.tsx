import { useSimulation } from '../hooks/useSimulation';

export const Inspector = () => {
  const { nodes, nodeSelection, handleNodeSelect } = useSimulation();

  return (
    <div className="inspector">
      <h3>Nodes</h3>
      <div className="node-list">
        {nodes.map((node, index) => (
          <div
            key={node.id}
            className={`node ${nodeSelection.includes(index) ? 'selected' : ''}`}
            onClick={() => handleNodeSelect(index)}
          >
            <span className="node-id">{node.id}</span>
            <span className="node-label">{node.label}</span>
            <span className="node-channel">{node.channel}</span>
          </div>
        ))}
      </div>
    </div>
  );
};
