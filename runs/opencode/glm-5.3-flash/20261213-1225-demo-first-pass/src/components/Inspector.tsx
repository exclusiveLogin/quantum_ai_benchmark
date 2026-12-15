/**
 * Зона инспектора: строки узлов (T8) + библиотека топологий (T7).
 * Оба списка живут в прокручиваемом теле зоны.
 */
import { TopologyCards } from './TopologyCards';
import { NodeRows } from './NodeRows';

export function Inspector() {
  return (
    <section className="panel zone-inspector" aria-label="Инспектор узлов">
      <div className="zone-head">
        ИНСПЕКТОР <span className="sep">•</span> NODES / TOPOLOGIES
      </div>
      <div className="zone-body zone-scroll">
        <NodeRows />
        <TopologyCards />
      </div>
    </section>
  );
}
