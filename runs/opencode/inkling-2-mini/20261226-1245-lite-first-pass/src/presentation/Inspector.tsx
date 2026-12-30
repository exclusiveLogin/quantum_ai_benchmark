/**
 * Инспектор (зона 2): 8 строк узлов (мультивыбор) + карточки «Спецификация ядра».
 *
 * Строки узлов: ID — оттенком этого узла (data.json: hex), имя — --ink,
 * служебное `QCH-0N • 0.84 V` — --ink-dim. Выбранная строка — подложка из
 * оттенка узла (~0.14) + вертикальная метка слева цветом узла + ID ярче.
 * Карточки — по топологиям (заголовок = label из данных, описание мелким кеглем).
 * data-testid и data-selected/data-active — контракт docs/UI-CONTRACT.md §4–5.
 */
import type { NodeRecord, SpecCard, ThemeId, TopologyId } from '../domain/types';
import { inkHex } from '../application/store';
import './Inspector.css';

export interface InspectorProps {
  /** 8 узлов из данных. */
  nodes: NodeRecord[];
  /** 14 карточек «Спецификация ядра» (по топологиям). */
  specs: SpecCard[];
  /** Тема: в светлой оттенки узлов автозатемняются (канон §1). */
  theme?: ThemeId;
  /** id выбранных узлов (мультивыбор). */
  selection: string[];
  /** Текущая топология (активная карточка). */
  topologyId: TopologyId;
  onToggleNode: (id: string) => void;
  onSelectTopology: (id: TopologyId) => void;
}

/** Формат служебной строки узла: `QCH-0N • 0.84 V`. */
function nodeMeta(node: NodeRecord): string {
  return `${node.channel} • ${node.voltage.toFixed(2)} V`;
}

/** hex '#rrggbb' (или '#rgb') → rgba() с прозрачностью. */
function hexToRgba(hex: string, alpha: number): string {
  const h = hex.replace('#', '').trim();
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  if ([r, g, b].some((v) => Number.isNaN(v))) return `rgba(0, 240, 255, ${alpha})`;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function Inspector({
  nodes,
  specs,
  theme,
  selection,
  topologyId,
  onToggleNode,
  onSelectTopology,
}: InspectorProps) {
  const light = theme === 'light';
  return (
    <aside className="inspector" data-testid="inspector">
      <h2 className="inspector__title">ИНСПЕКТОР • NODES</h2>

      <div className="inspector__nodes" data-testid="node-list">
        {nodes.map((node) => {
          const isSelected = selection.includes(node.id);
          return (
            <button
              key={node.id}
              type="button"
              className="inspector__node"
              data-testid={`node-row-${node.id}`}
              data-selected={isSelected ? 'true' : 'false'}
              onClick={() => onToggleNode(node.id)}
              aria-pressed={isSelected}
              style={
                isSelected
                  ? {
                      background: hexToRgba(node.hex, 0.14),
                      boxShadow: `inset 3px 0 0 ${node.hex}`,
                    }
                  : undefined
              }
            >
              <span className="inspector__node-id" style={{ color: inkHex(node.hex, light) }}>
                {node.id}
              </span>
              <span className="inspector__node-name">{node.name}</span>
              <span className="inspector__node-meta">{nodeMeta(node)}</span>
            </button>
          );
        })}
      </div>

      <h2 className="inspector__spec-title">СПЕЦИФИКАЦИЯ ЯДРА</h2>

      <div className="inspector__specs" data-testid="spec-cards">
        {specs.map((spec) => {
          const isActive = spec.topology === topologyId;
          return (
            <button
              key={spec.topology}
              type="button"
              className="inspector__spec-card"
              data-testid={`topology-card-${spec.topology}`}
              data-active={isActive ? 'true' : 'false'}
              onClick={() => onSelectTopology(spec.topology)}
              aria-pressed={isActive}
            >
              <span className="inspector__spec-card-title">{spec.title}</span>
              <span className="inspector__spec-card-desc">{spec.description}</span>
            </button>
          );
        })}
      </div>
    </aside>
  );
}
