import { useMemo } from 'react';

interface NodeData { id: string; name: string; channel: string; voltage: number; load: number; hue: number }
interface TopologyDef { id: string; label: string; family: string }

interface InspectorProps {
  nodes: NodeData[];
  selectedNodes: Set<string>;
  toggleNode: (id: string) => void;
  clearSelection: () => void;
  topologies: TopologyDef[];
  activeTopology: string;
  setActiveTopology: (id: string) => void;
}

/** Инспектор: список узлов + карточки топологий. */
export default function Inspector({ nodes, selectedNodes, toggleNode, clearSelection, topologies, activeTopology, setActiveTopology }: InspectorProps) {
  // hue для каждого узла — его идентичность (196 + 24·idx), акцент не меняет.
  const nodeHue = (idx: number) => Math.round(196 + 24 * idx);

  return (
    <aside className="qnc-inspector">
      <h2 className="qnc-zone-title">ИНСПЕКТОР • NODES</h2>

      {/* Список узлов — мультивыбор по клику на строку */}
      <ul className="qnc-node-list" role="listbox">
        {nodes.map((node, idx) => {
          const hue = node.hue ?? nodeHue(idx);
          const selected = selectedNodes.has(node.id);
          return (
            <li
              key={node.id}
              className={`qnc-node-row ${selected ? 'qnc-node-row--selected' : ''}`}
              onClick={() => toggleNode(node.id)}
              data-selected={selected || undefined}
            >
              <span className="qnc-node-id"  style={{ color: `hsl(${hue},85%,70%)` }}>{node.id}</span>
              <span className="qnc-node-name">{node.name}</span>
              <span className="qnc-node-channel">{node.channel} • {node.voltage.toFixed(2)} V</span>
            </li>
          );
        })}
      </ul>

      {/* Кнопка "снять все" */}
      <button
        className="qnc-clear-btn"
        onClick={clearSelection}
        disabled={selectedNodes.size === 0}
      >
        Снять все ({selectedNodes.size})
      </button>

      {/* Карточки «Спецификация ядра» — кнопки топологий */}
      <h3 className="qnc-spec-title">СПЕЦИФИКАЦИЯ ЯДРА</h3>
      <div className="qnc-topology-grid">
        {topologies.map(t => (
          <TopologyCard key={t.id} topology={t} isActive={activeTopology === t.id} onClick={() => setActiveTopology(t.id)} />
        ))}
      </div>

      {/* Живой счётчик выбранных — чтобы было видно число */}
      <div className="qnc-selection-counter">
        выбрано: {selectedNodes.size} / {nodes.length}
      </div>
    </aside>
  );
}

/** Карточка топологии — кнопка с морфингом; активная — data-active="true".
    Описание — одна короткая фраза по морфологии из MATH.md §6 (без дубля заголовка). */
function TopologyCard({ topology, isActive, onClick }: { topology: TopologyDef; isActive: boolean; onClick: () => void }) {
  const desc = useMemo(() => {
    const map: Record<string, string> = {
      sphere: 'частицы на спирали золотого сечения',
      torus: 'кольцо-бублик в плоскости XZ',
      disc: 'плоский диск, спиральное заполнение',
      helix: 'две нити со сдвигом фазы 180°',
      bundle: 'плотный рой вдоль общей оси',
      'bundle-broken': 'пучок, порванный на сегменты',
      vortex: 'воронка, сходящаяся к горловине',
      'fractal-tree': 'дерево: ствол и 4 порядка ветвей',
      'fractal-shell': 'вложенные сферы: каждая вдвое меньше',
      'fractal-snowflake': 'шестилистая звезда с ветвями',
      'fractal-tetra': 'тетраэдр Серпинского, 4 уровня',
      'shard-field': '9 сгустков + редкие длинные связи',
      'lattice-cube': 'решётка с рёбрами по осям',
      nebula: 'плотное ядро, рыхлый рваный край',
    };
    return map[topology.id] ?? topology.label;
  }, [topology]);

  // Цвет карточки — по семье топологии.
  const familyColor: Record<string, string> = {
    base: '#00f0ff', ring: '#ffb86c', spiral: '#7fdbca',
    bundle: '#d50093', fractal: '#a29bfe', cluster: '#fd79a3',
    lattice: '#81ecec', cloud: '#74b9ff',
  };

  return (
    <button
      className="qnc-topology-card"
      data-active={isActive || undefined}
      title={desc}
      onClick={onClick}
    >
      <span className="qnc-topology-label">{topology.label}</span>
      <span className="qnc-topology-desc">{desc}</span>
      <span
        className="qnc-topology-marker"
        style={{ background: familyColor[topology.family] ?? '#888' }}
      />
    </button>
  );
}
