import type { CSSProperties } from 'react';
import type { NodeRec, SpecRec, TopologyId } from '../domain/types';

interface Props {
  nodes: NodeRec[];
  specs: SpecRec[];
  selected: number[];
  topology: TopologyId;
  onSelect: (i: number) => void;
  onTopology: (id: TopologyId) => void;
  onBlip: () => void;
}

export function Inspector({ nodes, specs, selected, topology, onSelect, onTopology, onBlip }: Props): JSX.Element {
  return (
    <aside className="zone zone--inspector panel">
      <h2 className="zone__title">ИНСПЕКТОР <span>• NODES</span></h2>
      <ul className="nodes">
        {nodes.map((n, i) => (
          <li key={n.id}>
            <button
              type="button"
              className={`node${selected.includes(i) ? ' node--selected' : ''}`}
              data-selected={selected.includes(i) ? 'true' : 'false'}
              aria-pressed={selected.includes(i)}
              style={{ '--node-hue': `${n.hue}` } as CSSProperties}
              onClick={() => { onBlip(); onSelect(i) }}
            >
              <span className="node__id">{n.id}</span>
              <span className="node__name">{n.name}</span>
              <span className="node__meta">{n.channel} • {n.voltage.toFixed(2)} V</span>
            </button>
          </li>
        ))}
      </ul>
      <h2 className="zone__title">СПЕЦИФИКАЦИЯ <span>ЯДРА</span></h2>
      <div className="specs">
        {specs.map((s) => (
          <button
            key={s.id}
            type="button"
            className={`spec${topology === s.id ? ' spec--active' : ''}`}
            onClick={() => { onBlip(); onTopology(s.id) }}
          >
            <span className="spec__label">{s.label}</span>
            <span className="spec__note">{s.note}</span>
          </button>
        ))}
      </div>
    </aside>
  );
}
