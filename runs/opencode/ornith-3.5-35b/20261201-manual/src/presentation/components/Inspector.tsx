import { useState } from 'react';
import { useAppContext } from '../context';
import type { NodeStatus } from '../../domain/types';

const STATUS_CLASS: Record<NodeStatus, string> = {
  online: 'status-online',
  warning: 'status-warning',
  offline: 'status-offline',
};

export function Inspector() {
  const { data } = useAppContext();
  const [selected, setSelected] = useState<string | null>(null);

  if (!data) return null;

  return (
    <section className="panel zone-inspector">
      <h2 className="panel-title">Инспектор · Nodes</h2>
      <div className="panel-body">
        <div className="node-list">
          {data.nodes.map((node) => (
            <button
              key={node.id}
              className="node"
              onClick={() => setSelected(node.id)}
              aria-pressed={selected === node.id}
              title={`${node.name} — ${node.channel}`}
            >
              <span className="node-id">{node.id}</span>
              <span>
                <p className="node-name">{node.name}</p>
                <span className="node-channel">
                  <span className={STATUS_CLASS[node.status]} />
                  {node.channel} · {node.voltage.toFixed(2)} V
                </span>
              </span>
            </button>
          ))}
        </div>

        <div className="spec-list">
          <h2 className="panel-title" style={{ padding: '0' }}>Спецификация ядра</h2>
          {data.coreSpec.features.map((f) => (
            <div key={f.title} className="spec-item">
              <h4>{f.title}</h4>
              <p>{f.description}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
