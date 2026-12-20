import { useSyncExternalStore } from 'react';
import type { SceneData } from '../types';
import { rgba } from '../scene/engine';
import { useStore } from '../state';
import { synth } from '../audio/synth';

/**
 * Инспектор: 8 строк узлов (мультивыбор кликом, при старте пусто)
 * и «Спецификация ядра» — карточки-топологии (библиотека) + информационные карточки.
 */
export function Inspector({ data }: { data: SceneData }): React.JSX.Element {
  const store = useStore();
  const st = useSyncExternalStore(store.subscribe, store.get);

  return (
    <aside className="inspector-zone panel">
      <div className="zone-title">
        ИНСПЕКТОР <span className="en">• NODES</span>
      </div>
      <div className="inspector-scroll">
        <div className="node-list">
          {data.nodes.map((n, i) => {
            const sel = st.selected.includes(i);
            return (
              <button
                key={n.id}
                className="node-row"
                data-selected={sel ? 'true' : 'false'}
                style={
                  sel
                    ? {
                        background: rgba(n.hue, 0.12),
                        boxShadow: `inset 2px 0 0 ${n.hue}`,
                      }
                    : undefined
                }
                onClick={() => {
                  store.toggleNode(i);
                  synth.press();
                }}
                onMouseEnter={() => synth.hover()}
              >
                <span className="node-id">{n.id}</span>
                <span className="node-name">{n.name}</span>
                <span className="node-meta">
                  {n.channel} • {n.voltage.toFixed(2)} V
                </span>
                <span className="node-mark" style={{ color: n.hue }} />
              </button>
            );
          })}
        </div>
        <div className="spec-block">
          <div className="zone-title" style={{ borderBottom: 'none', padding: '8px 0 6px' }}>
            СПЕЦИФИКАЦИЯ ЯДРА <span className="en">• TOPOLOGY</span>
          </div>
          <div className="spec-cards">
            {data.specs.map((s) => (
              <div className="spec-card" key={s.title}>
                <div className="t">{s.title}</div>
                <div className="d">{s.desc}</div>
              </div>
            ))}
          </div>
          <div className="topo-grid">
            {data.topologies.map((t) => (
              <button
                key={t.id}
                className={`topo-card${st.topologyId === t.id ? ' is-active' : ''}`}
                onClick={() => {
                  store.set({ topologyId: t.id });
                  synth.press();
                }}
                onMouseEnter={() => synth.hover()}
              >
                <span>{t.label}</span>
                <span className="fam">{t.family}</span>
              </button>
            ))}
          </div>
        </div>
      </div>
    </aside>
  );
}
