// Инспектор: список узлов (мультивыбор кликом) и карточки топологий — кнопки морфинга.

import type { CSSProperties } from 'react';
import type { NodeDatum, TopologyDatum } from '../domain/types';

interface Props {
  nodes: NodeDatum[];
  topologies: TopologyDatum[];
  specFacts: Array<{ title: string; desc: string }>;
  selected: number[];
  activeTopology: string;
  onNodeToggle: (index: number) => void;
  onTopologyPick: (id: string) => void;
}

export function Inspector(props: Props): JSX.Element {
  const selectedSet = new Set(props.selected);

  return (
    <aside className="inspector" data-zone="inspector">
      <section className="panel inspector__nodes">
        <h2 className="panel__title">NODES</h2>
        <ul className="node-list">
          {props.nodes.map((node) => {
            const on = selectedSet.has(node.index);
            return (
              <li key={node.id}>
                <button
                  type="button"
                  className={`node${on ? ' node--on' : ''}`}
                  data-node={node.index}
                  data-selected={on ? 'true' : 'false'}
                  onClick={() => props.onNodeToggle(node.index)}
                  style={{ '--node-hue': node.hue } as CSSProperties}
                >
                  <span className="node__mark" aria-hidden="true" />
                  <span className="node__id">{node.id}</span>
                  <span className="node__name">{node.name}</span>
                  <span className="node__val">
                    {node.channel} • {node.voltage.toFixed(2)} V
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </section>

      <section className="panel inspector__topo">
        <h2 className="panel__title">ТОПОЛОГИИ</h2>
        <div className="topo-grid">
          {props.topologies.map((t) => (
            <button
              key={t.id}
              type="button"
              className={`topo-card${props.activeTopology === t.id ? ' topo-card--active' : ''}`}
              data-topology={t.id}
              onClick={() => props.onTopologyPick(t.id)}
              title={t.desc}
            >
              <span className="topo-card__label">{t.label}</span>
              <span className="topo-card__desc">{t.desc}</span>
            </button>
          ))}
        </div>
      </section>

      <section className="panel inspector__spec">
        <h2 className="panel__title">СПЕЦИФИКАЦИЯ ЯДРА</h2>
        {props.specFacts.map((f) => (
          <article key={f.title} className="spec-card">
            <h3>{f.title}</h3>
            <p>{f.desc}</p>
          </article>
        ))}
      </section>
    </aside>
  );
}
