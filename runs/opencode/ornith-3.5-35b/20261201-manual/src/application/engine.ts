// Simulation engine: the single source of truth for live scene parameters.
// It is a tiny observable store (no framework) so every panel can subscribe
// and react in real time. Sliders and presets mutate it; the canvas reads it.

export interface SimulationParams {
  /** Rotation speed multiplier (x). */
  rotationSpeed: number;
  /** Bond density in percent (0-100). Controls how many connections draw. */
  bondDensity: number;
  /** Pulse frequency in Hz. Drives telemetry and scope cadence. */
  pulseFrequency: number;
}

export type ParamKey = keyof SimulationParams;

export interface EngineEvent {
  kind: 'param' | 'preset';
  params: SimulationParams;
  /** Current sphere accent color (CSS color). */
  accent: string;
}

const DEFAULT_PARAMS: SimulationParams = {
  rotationSpeed: 1.0,
  bondDensity: 55,
  pulseFrequency: 1.2,
};

const DEFAULT_ACCENT = '#00f0ff';

export class Engine {
  private params: SimulationParams;
  private accent: string;
  private listeners = new Set<(e: EngineEvent) => void>();

  constructor(initial: SimulationParams = DEFAULT_PARAMS, accent: string = DEFAULT_ACCENT) {
    this.params = { ...initial };
    this.accent = accent;
  }

  getParams(): SimulationParams {
    return { ...this.params };
  }

  getAccent(): string {
    return this.accent;
  }

  subscribe(fn: (e: EngineEvent) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  setParam(key: ParamKey, value: number): void {
    const next = { ...this.params, [key]: value };
    if (next[key] === this.params[key]) return;
    this.params = next;
    this.emit();
  }

  applyPreset(preset: SimulationParams, accent: string = DEFAULT_ACCENT): void {
    this.params = { ...preset };
    this.accent = accent;
    this.emit();
  }

  setAccent(accent: string): void {
    if (accent === this.accent) return;
    this.accent = accent;
    this.emit();
  }

  private emit(): void {
    for (const fn of this.listeners) fn({ kind: 'param', params: this.params, accent: this.accent });
  }
}

/** Shared engine instance for the whole application. */
export const engine = new Engine();
