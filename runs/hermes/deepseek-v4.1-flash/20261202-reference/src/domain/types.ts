export interface NodeRec { id: string; name: string; channel: string; voltage: number; load: number; hue: number }
export interface LogRec { source: string; level: string; message: string; mood: string }
export interface PresetRec {
  id: string; label: string; accent: string; topology: TopologyId; topologyAlt?: TopologyId;
  speed: number; linkDensity: number; pulseHz: number; mood: string;
  /** узлы, которые пресет «выбирает»: они зажигаются в сцене и подпрыгивают в приборах */
}
export interface ChannelRec {
  id: string; label: string; color: string; waveHz: number; amplitude: number; noise: number; kind: string;
}
export interface SpecRec { id: TopologyId; label: string; note: string }
export interface AccentRec { id: string; label: string; hex: string }
export interface CoreCfg {
  name: string; subtitle: string; status: string;
  particleCount: { default: number; min: number; max: number; step: number }; historyLimit: number;
  morphMs: number; cursorRadius: number; cursorForce: number; springStrength: number;
}
export interface LogLine { id: number; t: string; source: string; level: string; code: string; value: string; voltage: number }

export type TopologyId =
  | 'sphere' | 'torus' | 'disc' | 'helix' | 'bundle' | 'bundle-broken'
  | 'fractal-tree' | 'fractal-shell' | 'fractal-snowflake' | 'fractal-tetra'
  | 'shard-field' | 'vortex' | 'lattice-cube' | 'nebula';

export interface Topology {
  positions: Float32Array;
  links: Array<[number, number]>;
  tiltX: number;
  tiltY: number;
  linksPerNode: number;
  lit: Uint8Array;
  broken: boolean;
}
