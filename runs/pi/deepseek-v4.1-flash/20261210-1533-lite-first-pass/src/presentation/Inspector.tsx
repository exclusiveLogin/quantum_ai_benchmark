/**
 * Инспектор: строки узлов (мультивыбор), карточки спецификации и библиотека топологий.
 *
 * Мультивыбор — единственный источник выбора узлов: пресет узлы не выбирает, при старте пусто.
 * Карточка топологии — кнопка: клик запускает морфинг сцены и подсвечивает активную форму.
 */

import type { CoreSpecDatum, NodeDatum, TopologyDatum, TopologyId } from '../types';

interface InspectorProps {
  nodes: NodeDatum[];
  selected: number[];
  activeTopology: TopologyId;
  topologies: TopologyDatum[];
  coreSpec: CoreSpecDatum[];
  onToggleNode: (index: number) => void;
  onSelectTopology: (id: TopologyId) => void;
  onHoverSound: () => void;
}

/**
 * Левая зона экрана.
 */
export function Inspector({
  nodes,
  selected,
  activeTopology,
  topologies,
  coreSpec,
  onToggleNode,
  onSelectTopology,
  onHoverSound,
}: InspectorProps): JSX.Element {
  return (
    <aside className="zone inspector">
      <div className="zone__title">
        <span>ИНСПЕКТОР</span>
        <span className="zone__divider">•</span>
        <span className="zone__term">NODES</span>
        <span className="zone__counter">{nodes.length.toString().padStart(2, '0')}</span>
      </div>

      <div className="node-list" data-testid="node-list">
        {nodes.map((node, index) => {
          const isSelected = selected.includes(index);
          return (
            <button
              type="button"
              key={node.id}
              className={isSelected ? 'node node--selected' : 'node'}
              data-node-id={node.id}
              data-node-index={index}
              data-selected={isSelected ? 'true' : 'false'}
              style={{ ['--node-hue' as string]: `hsl(${node.hue} 90% 62%)` }}
              onClick={() => onToggleNode(index)}
              onMouseEnter={onHoverSound}
              aria-pressed={isSelected}
            >
              <span className="node__id">{node.id}</span>
              <span className="node__name">{node.name}</span>
              <span className="node__meta">
                {node.channel} • {node.voltage.toFixed(2)} V
              </span>
              <span className="node__pulse" aria-hidden="true" />
            </button>
          );
        })}
      </div>

      <div className="zone__title zone__title--sub">
        <span>СПЕЦИФИКАЦИЯ ЯДРА</span>
        <span className="zone__divider">•</span>
        <span className="zone__term">SPECS</span>
      </div>

      <div className="spec-cards">
        {coreSpec.map((spec) => (
          <article className="spec-card" key={spec.title}>
            <h3>{spec.title}</h3>
            <p>{spec.term}</p>
            <small>{spec.note}</small>
          </article>
        ))}
      </div>

      <div className="zone__title zone__title--sub">
        <span>ТОПОЛОГИИ</span>
        <span className="zone__divider">•</span>
        <span className="zone__term">LIBRARY</span>
      </div>

      <div className="topology-grid" data-testid="topology-grid">
        {topologies.map((topology) => (
          <button
            type="button"
            key={topology.id}
            className={
              topology.id === activeTopology ? 'topology topology--active' : 'topology'
            }
            data-topology={topology.id}
            title={topology.description}
            onClick={() => onSelectTopology(topology.id)}
            onMouseEnter={onHoverSound}
          >
            <span className="topology__label">{topology.label}</span>
            <span className="topology__family">{topology.family}</span>
          </button>
        ))}
      </div>
    </aside>
  );
}
