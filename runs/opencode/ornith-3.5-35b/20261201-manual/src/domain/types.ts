// Domain types for Quantum Neural Core.
// These describe the immutable vocabulary of the product: neural nodes,
// simulation presets, telemetry entries and core specification.

export type NodeStatus = 'online' | 'warning' | 'offline';

export interface NeuralNode {
  /** Short node id, e.g. "NX-01". */
  id: string;
  /** Human readable cortex name, e.g. "Cortex Alpha". */
  name: string;
  /** Channel label, e.g. "QCH-01". */
  channel: string;
  /** Measured voltage in volts. */
  voltage: number;
  /** Live status of the node. */
  status: NodeStatus;
}

export type PresetId = 'neuronal-calm' | 'synaptic-storm' | 'quantum-drift' | 'core-overclock';

export interface SimulationPreset {
  id: PresetId;
  /** Display label, e.g. "Neuronal Calm". */
  label: string;
  /** Rotation speed multiplier (x). */
  rotationSpeed: number;
  /** Bond density in percent (0-100). */
  bondDensity: number;
  /** Pulse frequency in Hz. */
  pulseFrequency: number;
  /** Primary hue used to tint the sphere, CSS color. */
  hue: string;
}

export type TelemetryLevel = 'boot' | 'info' | 'pulse' | 'warn';

export interface TerminalEntry {
  /** Timestamp in [hh:mm:ss.mmm] form. */
  time: string;
  /** Source tag, e.g. "CORE" or "NX-03". */
  source: string;
  /** Severity level. */
  level: TelemetryLevel;
  /** Hex payload, e.g. "0xA1F0". */
  hex: string;
  /** Normalised reading (0-1). */
  value: number;
}

export interface OscilloscopeChannel {
  /** Channel label shown under the scope. */
  label: string;
  /** CSS color of the channel curve. */
  color: string;
}

export interface CoreSpecFeature {
  title: string;
  description: string;
}

export interface CoreSpec {
  title: string;
  subtitle: string;
  features: CoreSpecFeature[];
}
