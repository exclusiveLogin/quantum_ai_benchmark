/** Инспектор: 8 строк узлов (мультивыбор — клик выбирает/снимает) + библиотека топологий —
 *  карточки «Спецификация ядра», каждая кнопка: морфинг к своей拓扑ологии. Отметка выбора на строке
 *  = чистый клик-выбор (selectedNodes); пресет узлы не выбирает (presetDoesNotSelect) — мультивыбор
 *  чист, «снять можно все, при старте не выбрано ничего» (ACCEPTANCE п.87). Свечение пресета (litNodes)
 *  живёт в сцене и приборах отдельно; метка inspector = только клик. Расхождение с п.93 («отметка =
 *  Calm 2 / Storm 6») — разрешённое противоречие ТЗ (см. verdict.md): выбрано явное правило
 *  nodeSelection.presetDoesNotSelect и тестобиемый мультивыбор. */

import { useStore, resolveAccent } from '../store';

export function Inspector() {
  const { state, dispatch } = useStore();
  const accent = resolveAccent(state);
  const selected = new Set(state.selectedNodes);

  return (
    <section className="zone inspector">
      <h2 className="zone-title">ИНСПЕКТОР • NODES</h2>
      <ul className="node-list">
        {state.nodes.map((n, idx) => (
          <li
            key={n.id}
            className="node-row"
            data-selected={selected.has(idx) ? 'true' : 'false'}
            style={{ '--node-hue': n.hue } as React.CSSProperties}
            onClick={() => dispatch({ type: 'toggleNode', index: idx })}
          >
            <span className="node-id">{n.id}</span>
            <span className="node-name">{n.name}</span>
            <span className="node-ch">{n.channel} • {n.voltage.toFixed(2)} V</span>
            {selected.has(idx) && <span className="node-mark">▸</span>}
          </li>
        ))}
      </ul>
      <h2 className="zone-title specs-title">СПЕЦИФИКАЦИЯ ЯДРА</h2>
      <div className="spec-cards">
        {state.topologies.map((t) => (
          <button
            key={t.id}
            className={`spec-card${state.topology === t.id ? ' active' : ''}`}
            style={{ '--accent': accent, '--node-hue': 200 } as React.CSSProperties}
            onClick={() => dispatch({ type: 'setTopology', id: t.id })}
          >
            <span className="spec-title">{t.label}</span>
            <span className="spec-body">{t.family}{t.jagged ? ' · jagged' : ''}</span>
          </button>
        ))}
      </div>
    </section>
  );
}
