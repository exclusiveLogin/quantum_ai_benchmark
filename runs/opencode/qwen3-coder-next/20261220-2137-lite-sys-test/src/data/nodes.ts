// src/data/nodes.ts - полный список узлов с данными
export interface Node {
  id: number;
  label: string;
  channel: string;
  voltage: number;
  load: number;
  hue: number;
}

export const nodes: Node[] = [
  { id: 0, label: 'Cortex Alpha', channel: 'QCH-01', voltage: 0.84, load: 0.41, hue: 180 },
  { id: 1, label: 'Cortex Beta', channel: 'QCH-02', voltage: 0.77, load: 0.35, hue: 200 },
  { id: 2, label: 'Synapse Ring', channel: 'QCH-03', voltage: 1.12, load: 0.72, hue: 220 },
  { id: 3, label: 'Axon Bridge', channel: 'QCH-04', voltage: 0.65, load: 0.28, hue: 240 },
  { id: 4, label: 'Dendrite Halo', channel: 'QCH-05', voltage: 0.93, load: 0.55, hue: 260 },
  { id: 5, label: 'Myelin Lattice', channel: 'QCH-06', voltage: 0.58, load: 0.22, hue: 280 },
  { id: 6, label: 'Quantum Gate', channel: 'QCH-07', voltage: 1.26, load: 0.88, hue: 300 },
  { id: 7, label: 'Coherence Pool', channel: 'QCH-08', voltage: 0.71, load: 0.33, hue: 320 },
];
