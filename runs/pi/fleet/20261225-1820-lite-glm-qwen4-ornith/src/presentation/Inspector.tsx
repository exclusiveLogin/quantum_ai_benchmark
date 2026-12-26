import type { CSSProperties } from 'react';
import { useAppStore, useAppState } from '../application/store';
import { audioClick } from '../application/audio';
import type { NodeIdentity } from '../types';
import './Inspector.css';

/**
 * Inspector.tsx (T6): левая зона — 8 строк узлов (ID оттенком узла, имя,
 * канал + напряжение) с мультивыбором по клику (повторный клик снимает) и
 * библиотека топологий «СПЕЦИФИКАЦИЯ ЯДРА» (14 карточек-кнопок). Состояние
 * только в store: focus/toggle и topology/set; цвета — переменные темы и
 * hex узлов из data.json (в светлой теме — чернила по правилу §3.2).
 * Подписи и testid — UI-CONTRACT §6.2, §6.3, §9.
 */

type Rgb = readonly [number, number, number];

function parseHex(hex: string): Rgb {
  const h = hex.replace('#', '');
  return [
    parseInt(h.slice(0, 2), 16),
    parseInt(h.slice(2, 4), 16),
    parseInt(h.slice(4, 6), 16),
  ];
}

function relLuminance([r, g, b]: Rgb): number {
  const ch = (v: number): number => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
}

/** Автозатемнение чернил светлой темы — детерминированное правило §3.2. */
function inkHex(hex: string): string {
  const rgb = parseHex(hex);
  const L = relLuminance(rgb);
  const k = L > 0.55 ? 0.3 : L > 0.4 ? 0.42 : 0.55;
  const c = (v: number): number => Math.max(0, Math.min(255, Math.round(v * k)));
  return `#${rgb.map((v) => c(v).toString(16).padStart(2, '0')).join('')}`;
}

function rgbTriple(hex: string): string {
  return parseHex(hex).join(',');
}

/** Переменные строки узла: оттенок, его тройка RGB и чернила светлой темы. */
function nodeVars(node: NodeIdentity): CSSProperties {
  return {
    '--node-color': node.hex,
    '--node-rgb': rgbTriple(node.hex),
    '--node-ink': inkHex(node.hex),
  } as CSSProperties;
}

export default function Inspector(): JSX.Element {
  const store = useAppStore();
  const state = useAppState();
  const data = store.getData();

  const toggle = (node: NodeIdentity): void => {
    audioClick('press');
    store.dispatch({ type: 'focus/toggle', node: node.id });
  };

  return (
    <section className="zone zone--inspector" data-testid="inspector">
      <div className="inspector">
        <div className="inspector-scroll">
          <div className="inspector-block">
            <div className="zone-title">ИНСПЕКТОР • NODES</div>
            <div className="node-list" data-testid="node-list">
              {data.nodes.map((node) => {
                const selected = state.focus.includes(node.id);
                return (
                  <button
                    key={node.id}
                    type="button"
                    className="node"
                    data-testid="node-row"
                    data-node-id={node.id}
                    data-selected={selected ? 'true' : 'false'}
                    style={nodeVars(node)}
                    onMouseEnter={() => audioClick('hover')}
                    onClick={() => toggle(node)}
                  >
                    <span className="node-id">{node.id}</span>
                    <span className="node-name">{node.label}</span>
                    <span className="node-meta">
                      {node.channel} • {node.voltage.toFixed(2)} V
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="inspector-block" data-testid="spec-block">
            <div className="zone-title">СПЕЦИФИКАЦИЯ ЯДРА</div>
            <div className="topology-list">
              {data.topologies.map((topology) => {
                const active = topology.id === state.topologyId;
                return (
                  <button
                    key={topology.id}
                    type="button"
                    className={`topology-card${active ? ' is-active' : ''}`}
                    data-testid="topology-card"
                    data-topology-id={topology.id}
                    aria-pressed={active}
                    onMouseEnter={() => audioClick('hover')}
                    onClick={() => {
                      audioClick('press');
                      store.dispatch({ type: 'topology/set', topology: topology.id });
                    }}
                  >
                    <span className="card-title">{topology.label}</span>
                    <span className="card-body">{topology.caption}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
