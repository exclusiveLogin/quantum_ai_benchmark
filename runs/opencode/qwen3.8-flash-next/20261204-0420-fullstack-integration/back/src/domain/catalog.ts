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
  readonly topologyAlt?: string; // альтернативная топология (тот же пресет, другой морф)
  readonly speed: number;
  readonly linkDensity: number;
  readonly pulseHz: number;
  readonly logMood: string;
  readonly selects: readonly number[]; // узлы, которые пресет выделяет (presetDoesNotSelect — пусто)
}

export const PRESETS: readonly PresetDatum[] = [
  { id: 'neuronal-calm', label: 'Neuronal Calm', accentId: 'cyan',    topologyId: 'sphere', speed: 1.0, linkDensity: 0.55, pulseHz: 1.2, logMood: 'calm', selects: [] },
  { id: 'synaptic-storm', label: 'Synaptic Storm', accentId: 'magenta', topologyId: 'bundle', topologyAlt: 'bundle-broken', speed: 2.4, linkDensity: 0.85, pulseHz: 3.2, logMood: 'warn', selects: [] },
  { id: 'quantum-drift', label: 'Quantum Drift', accentId: 'blue',    topologyId: 'vortex', topologyAlt: 'helix', speed: 1.8, linkDensity: 0.70, pulseHz: 2.2, logMood: 'info', selects: [] },
  { id: 'core-overclock', label: 'Core Overclock', accentId: 'amber', topologyId: 'torus',  speed: 3.0, linkDensity: 1.00, pulseHz: 4.5, logMood: 'pulse', selects: [] },
] as const;

/** Геометрические параметры топологии — морфология сцены (DESIGN.md). */
export interface TopologyParams {
  readonly plane?: string;
  readonly camera: string;
  readonly links: string;
  readonly cutoff: number;
  readonly bridgeCutoff?: number;
  readonly recursionDepth?: number;
  readonly jagged?: boolean;
  readonly tiltX: number;
  readonly zoom: number;
}

export interface TopologyDatum {
  readonly id: string;
  readonly label: string;
  readonly desc: string;
  readonly family: string;
  readonly params: TopologyParams;
}

export const TOPOLOGIES: readonly TopologyDatum[] = [
  { id: 'sphere',            label: 'Fibonacci sphere',   desc: 'particles on a golden-ratio spiral',        family: 'base',   params: { camera: 'slight-tilt', links: 'neighbour-by-radius', cutoff: 0.42, tiltX: -0.18, zoom: 1.0 } },
  { id: 'torus',             label: 'Torus XZ',           desc: 'ring in the XZ plane · major 0.68 minor 0.25', family: 'ring', params: { plane: 'XZ', camera: 'above-ring', links: 'ring-and-cross', cutoff: 0.34, tiltX: -0.95, zoom: 1.05 } },
  { id: 'disc',              label: 'Disc XZ',            desc: 'flat spiral fill · view from near top',     family: 'ring',   params: { plane: 'XZ', camera: 'near-top', links: 'radial-spiral', cutoff: 0.3, tiltX: -1.35, zoom: 1.0 } },
  { id: 'helix',             label: 'Double helix',       desc: 'two strands offset by 180 degrees',         family: 'spiral', params: { camera: 'along-axis', links: 'along-strands', cutoff: 0.3, tiltX: -0.12, zoom: 1.0 } },
  { id: 'bundle',            label: 'Bundle',             desc: 'dense swarm around a shared axis',          family: 'bundle', params: { camera: 'along-axis', links: 'along-axis', cutoff: 0.26, tiltX: -0.1, zoom: 1.1 } },
  { id: 'bundle-broken',     label: 'Broken bundle',      desc: 'segmented zigzag · sparks at the joints',   family: 'bundle', params: { camera: 'across-axis', links: 'segmented-with-sparks', cutoff: 0.24, tiltX: -0.35, zoom: 1.1, jagged: true } },
  { id: 'fractal-tree',      label: 'Fractal tree',       desc: 'recursive branching · depth 5',             family: 'fractal', params: { recursionDepth: 5, camera: 'into-root', links: 'branches', cutoff: 0.26, tiltX: -0.1, zoom: 1.0 } },
  { id: 'fractal-shell',     label: 'Fractal shell',      desc: 'nested spheres · each half the radius',     family: 'fractal', params: { recursionDepth: 4, camera: 'slow-orbit', links: 'layer-surfaces', cutoff: 0.3, tiltX: -0.25, zoom: 1.0 } },
  { id: 'fractal-snowflake', label: 'Fractal snowflake',  desc: 'six-arm recursive star · spins in 3D',      family: 'fractal', params: { recursionDepth: 4, camera: 'near-frontal', links: 'recursive-arms', cutoff: 0.26, tiltX: -0.05, zoom: 1.0 } },
  { id: 'fractal-tetra',     label: 'Sierpinski tetra',   desc: 'recursive tetrahedron subdivision · depth 4', family: 'fractal', params: { recursionDepth: 4, camera: 'isometric', links: 'sub-tetra-edges', cutoff: 0.28, tiltX: -0.5, zoom: 1.0 } },
  { id: 'shard-field',       label: 'Shard field',        desc: 'dense angular clusters · rare bridges',     family: 'cluster', params: { camera: 'low-orbit', links: 'rare-long', cutoff: 0.3, bridgeCutoff: 0.62, tiltX: -0.75, zoom: 1.0 } },
  { id: 'vortex',            label: 'Vortex',             desc: 'spiral funnel narrowing to a throat',       family: 'spiral', params: { camera: 'into-throat', links: 'spiral-funnel', cutoff: 0.3, tiltX: -0.55, zoom: 1.05 } },
  { id: 'lattice-cube',      label: 'Cube lattice',       desc: '3D grid · links strictly axis-aligned',     family: 'lattice', params: { camera: 'isometric', links: 'axis-aligned', cutoff: 0.24, tiltX: -0.615, zoom: 1.0 } },
  { id: 'nebula',            label: 'Nebula',             desc: 'dense core · ragged sparse rim',            family: 'cloud',  params: { camera: 'slow-orbit', links: 'dense-core-sparse-edge', cutoff: 0.32, tiltX: -0.3, zoom: 1.0 } },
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
