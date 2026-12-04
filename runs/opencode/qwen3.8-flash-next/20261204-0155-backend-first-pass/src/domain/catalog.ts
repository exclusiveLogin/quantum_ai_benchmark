// Справочник домена: узлы, пресеты, топологии, акценты. Числа и имена взяты из ТЗ без изменений
// (8 узлов, 4 пресета, 14 топологий, 7 акцентов). Это данные домена — слой чистый.

export interface NodeDatum {
  readonly index: number;
  readonly id: string;      // NX-01..NX-08
  readonly name: string;
  readonly channel: string; // QCH-01..QCH-08
  readonly voltage: number; // В, 0..1.5 — базовое напряжение узла
  readonly load: number;    // 0..1 — базовая нагрузка
  readonly hue: number;     // оттенок — идентичность узла, акцент его не меняет
}

export const NODES: readonly NodeDatum[] = [
  { index: 0, id: 'NX-01', name: 'Cortex Alpha',   channel: 'QCH-01', voltage: 0.84, load: 0.41, hue: 196 },
  { index: 1, id: 'NX-02', name: 'Cortex Beta',    channel: 'QCH-02', voltage: 0.77, load: 0.35, hue: 220 },
  { index: 2, id: 'NX-03', name: 'Synapse Ring',   channel: 'QCH-03', voltage: 1.12, load: 0.72, hue: 244 },
  { index: 3, id: 'NX-04', name: 'Axon Bridge',    channel: 'QCH-04', voltage: 0.65, load: 0.28, hue: 268 },
  { index: 4, id: 'NX-05', name: 'Dendrite Halo',  channel: 'QCH-05', voltage: 0.93, load: 0.55, hue: 292 },
  { index: 5, id: 'NX-06', name: 'Myelin Lattice', channel: 'QCH-06', voltage: 0.58, load: 0.22, hue: 316 },
  { index: 6, id: 'NX-07', name: 'Quantum Gate',   channel: 'QCH-07', voltage: 1.26, load: 0.88, hue: 340 },
  { index: 7, id: 'NX-08', name: 'Coherence Pool', channel: 'QCH-08', voltage: 0.71, load: 0.33, hue: 4 },
] as const;

export interface PresetDatum {
  readonly id: string;
  readonly label: string;
  readonly accentId: string;   // акцент пресета (hex — из справочника акцентов)
  readonly topologyId: string;
  readonly speed: number;
  readonly linkDensity: number;
  readonly pulseHz: number;
  readonly logMood: string;
}

export const PRESETS: readonly PresetDatum[] = [
  { id: 'neuronal-calm', label: 'Neuronal Calm', accentId: 'cyan',    topologyId: 'sphere', speed: 1.0, linkDensity: 0.55, pulseHz: 1.2, logMood: 'calm' },
  { id: 'synaptic-storm', label: 'Synaptic Storm', accentId: 'magenta', topologyId: 'bundle', speed: 2.4, linkDensity: 0.85, pulseHz: 3.2, logMood: 'warn' },
  { id: 'quantum-drift', label: 'Quantum Drift', accentId: 'blue',    topologyId: 'vortex', speed: 1.8, linkDensity: 0.70, pulseHz: 2.2, logMood: 'info' },
  { id: 'core-overclock', label: 'Core Overclock', accentId: 'amber', topologyId: 'torus',  speed: 3.0, linkDensity: 1.00, pulseHz: 4.5, logMood: 'pulse' },
] as const;

export interface TopologyDatum {
  readonly id: string;
  readonly label: string;
  readonly desc: string;
  readonly family: string;
}

export const TOPOLOGIES: readonly TopologyDatum[] = [
  { id: 'sphere',            label: 'Fibonacci sphere',   desc: 'particles on a golden-ratio spiral',        family: 'base' },
  { id: 'torus',             label: 'Torus XZ',           desc: 'ring in the XZ plane',                      family: 'ring' },
  { id: 'disc',              label: 'Disc XZ',            desc: 'flat spiral fill',                          family: 'ring' },
  { id: 'helix',             label: 'Double helix',       desc: 'two strands offset by 180 degrees',         family: 'spiral' },
  { id: 'bundle',            label: 'Bundle',             desc: 'dense swarm around a shared axis',          family: 'bundle' },
  { id: 'bundle-broken',     label: 'Broken bundle',      desc: 'segmented zigzag',                          family: 'bundle' },
  { id: 'fractal-tree',      label: 'Fractal tree',       desc: 'recursive branching',                       family: 'fractal' },
  { id: 'fractal-shell',     label: 'Fractal shell',      desc: 'nested spheres',                            family: 'fractal' },
  { id: 'fractal-snowflake', label: 'Fractal snowflake',  desc: 'six-arm recursive star',                    family: 'fractal' },
  { id: 'fractal-tetra',     label: 'Sierpinski tetra',   desc: 'recursive tetrahedron subdivision',         family: 'fractal' },
  { id: 'shard-field',       label: 'Shard field',        desc: 'dense angular clusters',                    family: 'cluster' },
  { id: 'vortex',            label: 'Vortex',             desc: 'spiral funnel narrowing to a throat',       family: 'spiral' },
  { id: 'lattice-cube',      label: 'Cube lattice',       desc: '3D grid, axis-aligned links',               family: 'lattice' },
  { id: 'nebula',            label: 'Nebula',             desc: 'dense core, ragged sparse rim',             family: 'cloud' },
] as const;

export interface AccentDatum {
  readonly id: string; // auto — действующий акцент идёт за пресетом
  readonly label: string;
  readonly hex: string; // для auto — пустой: значение выводится из активного пресета
}

export const ACCENTS: readonly AccentDatum[] = [
  { id: 'auto',    label: 'Авто (по пресету)', hex: '' },
  { id: 'cyan',    label: 'Циан',              hex: '#00f0ff' },
  { id: 'magenta', label: 'Магента',           hex: '#ff0055' },
  { id: 'blue',    label: 'Синий',             hex: '#0066ff' },
  { id: 'amber',   label: 'Янтарь',            hex: '#ff8a00' },
  { id: 'green',   label: 'Зелень',            hex: '#3ddc84' },
  { id: 'violet',  label: 'Фиолет',            hex: '#a06cff' },
] as const;

export const TELEMETRY_HISTORY = 240;

export const PARTICLE_COUNT_RULE = { default: 150, min: 60, max: 400, step: 10 } as const;
export const SPEED_RULE = { min: 0.2, max: 3 } as const;
export const LINK_DENSITY_RULE = { min: 0.05, max: 1 } as const;
export const PULSE_HZ_RULE = { min: 0.2, max: 6 } as const;
