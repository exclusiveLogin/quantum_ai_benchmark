// src/data/nodes.ts
export interface NodeData {
  id: string;
  label: string;
  channel: string;
  hue: number;
  voltage: number;
}

export const nodes: NodeData[] = [
  { id: 'NX-01', label: 'Cortex Alpha', channel: 'QCH-01', hue: 195, voltage: 0.84 },
  { id: 'NX-02', label: 'Hippocampus Beta', channel: 'QCH-02', hue: 210, voltage: 0.76 },
  { id: 'NX-03', label: 'Thalamus Gamma', channel: 'QCH-03', hue: 180, voltage: 0.92 },
  { id: 'NX-04', label: 'Frontal Lobe Delta', channel: 'QCH-04', hue: 225, voltage: 0.68 },
  { id: 'NX-05', label: 'Parietal Lobe Epsilon', channel: 'QCH-05', hue: 165, voltage: 0.79 },
  { id: 'NX-06', label: 'Occipital Lobe Zeta', channel: 'QCH-06', hue: 255, voltage: 0.88 },
  { id: 'NX-07', label: 'Temporal Lobe Eta', channel: 'QCH-07', hue: 200, voltage: 0.71 },
  { id: 'NX-08', label: 'Coherence Pool', channel: 'QCH-08', hue: 175, voltage: 0.95 },
];
