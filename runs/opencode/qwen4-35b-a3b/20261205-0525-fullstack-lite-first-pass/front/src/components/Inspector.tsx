import type { SceneData } from '../types';
import type { SceneAudio } from '../audio';

interface Props {
  data: SceneData;
  selection: Set<number>;
  onToggleNode: (idx: number) => void;
  topologyId: string;
  onTopology: (id: string) => void;
  audio: SceneAudio | null;
}

/**
 * Инспектор: мультивыбор узлов (клик выбирает, повторный снимает; при старте
 * ничего не выбрано) и карточки-кнопки топологий («Спецификация ядра»).
 */
export function Inspector({ data, selection, onToggleNode, topologyId, onTopology, audio }: Props): JSX.Element {
  return (
    <section className="zone zone-inspector" aria-label="Инспектор">
      <h2 className="zone-title">ИНСПЕКТОР • NODES</h2>
      <ul className="node-list" data-testid="node-list">
        {data.nodes.map((node, idx) => {
          const selected = selection.has(idx);
          return (
            <li key={node.id}>
              <button
                className={`node-row${selected ? ' selected' : ''}`}
                data-testid={`node-${node.id}`}
                data-selected={selected}
                aria-pressed={selected}
                onClick={() => onToggleNode(idx)}
                onMouseEnter={() => audio?.hover()}
                style={{ '--node-hue': String(data.nodeHueBase + data.nodeHueStep * idx) } as React.CSSProperties}
              >
                <span className="node-id">{node.id}</span>
                <span className="node-name">{node.name}</span>
                <span className="node-meta">{node.channel} • {node.voltage.toFixed(2)} V</span>
                {selected && <span className="node-mark" aria-hidden="true">◆</span>}
              </button>
            </li>
          );
        })}
      </ul>
      <h2 className="zone-title">СПЕЦИФИКАЦИЯ ЯДРА</h2>
      <div className="spec-cards" data-testid="topology-cards">
        {data.specs.map((s) => (
          <div className="spec-card" key={s.title}>
            <div className="spec-title">{s.title}</div>
            <div className="spec-desc">{s.desc}</div>
          </div>
        ))}
      </div>
      <div className="topology-grid" data-testid="topology-grid">
        {data.topologies.map((t) => (
          <button
            key={t.id}
            className={`topo-card${topologyId === t.id ? ' active' : ''}`}
            data-testid={`topology-${t.id}`}
            data-active={topologyId === t.id}
            onClick={() => { onTopology(t.id); audio?.click(); }}
            onMouseEnter={() => audio?.hover()}
            title={t.label}
          >
            {t.label}
          </button>
        ))}
      </div>
    </section>
  );
}