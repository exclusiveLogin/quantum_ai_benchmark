/**
 * Инспектор: 8 строк узлов (ID оттенком узла, канал и напряжение справа)
 * + библиотека 14 топологий «СПЕЦИФИКАЦИЯ ЯДРА» (только они, без карточек-спецификаций).
 * Мультивыбор: клик по строке добавляет/снимает узел, пресет узлы не выбирает.
 */
import { useCallback } from 'react';
import { store, useStoreVersion } from '../state/store';
import type { SceneEngine } from '../engine/scene';

export const Inspector = ({ engine }: { engine: SceneEngine }) => {
  useStoreVersion();
  const d = store.data;
  if (!d) return null;

  const onNode = useCallback((i: number) => store.toggleNode(i), []);
  const onTopo = useCallback((id: string) => store.setTopology(id), []);

  return (
    <section className="panel inspector" aria-label="ИНСПЕКТОР">
      <div className="panel-title">ИНСПЕКТОР • NODES</div>
      <div className="inspector-scroll">
        <ul className="node-list">
          {d.nodes.map((n, i) => {
            const sel = store.selected.has(i);
            return (
              <li key={n.id}>
                <button
                  type="button"
                  className="node"
                  data-selected={sel ? 'true' : 'false'}
                  data-node={n.id}
                  style={{ '--node-hex': n.hex } as React.CSSProperties}
                  onClick={() => onNode(i)}
                >
                  <span className="node-id" style={{ color: n.hex }}>{n.id}</span>
                  <span className="node-name">{n.name}</span>
                  <span className="node-meta">{n.channel} • {n.voltage.toFixed(2)} V</span>
                </button>
              </li>
            );
          })}
        </ul>

        <div className="panel-title spec-title">СПЕЦИФИКАЦИЯ ЯДРА</div>
        <div className="topo-grid">
          {d.scene.topologyLibrary.map((t) => {
            const active = engine.topology === t.id;
            return (
              <button
                type="button"
                key={t.id}
                className={`topo-card${active ? ' active' : ''}`}
                data-topo={t.id}
                onClick={() => onTopo(t.id)}
                title={`${t.label} · ${t.family}`}
              >
                <span className="topo-label">{t.label}</span>
                <span className="topo-sub">{t.family} · {t.links}</span>
              </button>
            );
          })}
        </div>

      </div>
    </section>
  );
};
