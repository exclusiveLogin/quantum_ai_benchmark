// src/domain/scene-view.ts — presentation boundary.
// The widgets (equalizer / locus / oscilloscope) depend on THIS interface,
// never on the concrete Simulation class. The provider adapts the engine
// to it, so the domain engine stays ignorant of React/presentation.

export interface ScenePoint {
  x: number;
  y: number;
  z: number;
  nodeIndex: number;
  selected: boolean;
}

/** Snapshot of the live scene, in canvas pixel space, for the telemetry widgets. */
export interface SceneView {
  /** Project the current particle cloud into a width x height canvas. */
  getSnapshot(width: number, height: number): ScenePoint[];
  /** Indices of the currently selected nodes. */
  nodeSelection: number[];
  /** Pulse frequency drives the widget time base. */
  pulseHz: number;
}
