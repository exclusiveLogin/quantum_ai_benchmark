import type { NodeData, SpecData, TopologyData } from '../data/types';

/** Свойства инспектора. */
export interface InspectorProps {
  title: string;
  specTitle: string;
  hint: string;
  nodes: NodeData[];
  selected: ReadonlySet<number>;
  topologies: TopologyData[];
  topology: string;
  specs: SpecData[];
  onToggleNode: (i: number) => void;
  onTopology: (id: string) => void;
  onSpec: (id: string) => void;
}

/**
 * Инспектор: строки узлов (мультивыбор: клик выбирает, повторный снимает; отметка — data-selected)
 * и «Спецификация ядра» — информационные карточки движка и карточки-кнопки библиотеки топологий.
 */
export function Inspector({ title, specTitle, hint, nodes, selected, topologies, topology, specs, onToggleNode, onTopology, onSpec }: InspectorProps) {
  return (
    <aside className="zone inspector" data-zone="inspector">
      <h2 className="zone-title">{title}</h2>
      <ul className="node-list" title={hint}>
        {nodes.map((n, i) => {
          const sel = selected.has(i);
          return (
            <li key={n.id}>
              <button
                type="button"
                className={`node${sel ? ' is-selected' : ''}`}
                data-selected={sel ? 'true' : 'false'}
                data-node={n.id}
                onClick={() => onToggleNode(i)}
                style={{ ['--node' as string]: n.hue }}
                aria-pressed={sel}
              >
                <span className="node-mark" aria-hidden />
                <span className="node-id">{n.id}</span>
                <span className="node-name">{n.name}</span>
                <span className="node-meta">
                  {n.channel} • {n.voltage.toFixed(2)} V
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      <h2 className="zone-title spec-title">{specTitle}</h2>
      <div className="spec-info">
        {specs.map((s) => (
          <button type="button" key={s.id} className="spec-card info" onClick={() => onSpec(s.id)} data-spec={s.id}>
            <span className="spec-head">{s.title}</span>
            <span className="spec-text">{s.text}</span>
          </button>
        ))}
      </div>
      <div className="topo-list">
        {topologies.map((t) => (
          <button
            type="button"
            key={t.id}
            className={`spec-card topo${t.id === topology ? ' is-active' : ''}`}
            data-topology={t.id}
            data-active={t.id === topology ? 'true' : 'false'}
            onClick={() => onTopology(t.id)}
          >
            <span className="spec-head">{t.label}</span>
            <span className="spec-text">{t.text}</span>
          </button>
        ))}
      </div>
    </aside>
  );
}
