import type { Engine } from '../scene/engine'

interface Props {
  engine: Engine
  topoCards: { id: string; label: string; desc: string }[]
}

/**
 * Инспектор: 8 строк узлов с мультивыбором (клик выбирает, повторный — снимает; при старте пусто)
 * и карточки «Спецификация ядра» — это кнопки топологий (клик = плавный морфинг). Выбранные узлы
 * видны здесь (метка у строки) и совпадают с подсветкой в сцене и приборами.
 */
export function Inspector({ engine, topoCards }: Props): JSX.Element {
  const nodes = engine.nodes
  return (
    <section className="zone area-inspector">
      <div className="inspector-body">
        <div className="zone-head"><span className="dot" /><span><b>ИНСПЕКТОР</b> • NODES</span></div>
        <div className="node-list scroll">
          {nodes.map((nd, i) => {
            const pressed = engine.selectedNodes.has(i)
            return (
              <div
                key={nd.id}
                className="node-row"
                role="button"
                tabIndex={0}
                aria-pressed={pressed}
                onClick={() => engine.toggleNode(i)}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); engine.toggleNode(i) } }}
              >
                <span className="mark-dot" />
                <span className="node-id">{nd.id}</span>
                <span className="node-name">{nd.name}</span>
                <span className="node-meta">{nd.channel} · {nd.voltage.toFixed(2)} V</span>
              </div>
            )
          })}
        </div>
        <div className="spec-cards scroll">
          <div className="cap">СПЕЦИФИКАЦИЯ ЯДРА • TOPOLOGIES</div>
          {topoCards.map((c) => {
            const active = engine.topologyId === c.id
            return (
              <button
                key={c.id}
                className="topo-card"
                aria-pressed={active}
                onClick={() => engine.setTopology(c.id)}
              >
                <div className="t-label"><span className="swatch" />{c.label}</div>
                <div className="t-desc">{c.desc}</div>
              </button>
            )
          })}
        </div>
      </div>
    </section>
  )
}
