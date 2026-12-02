// Data loader: reads every demo payload from src/data/*.json via dynamic
// import() with LITERAL paths so Vite bundles them at build time. Variable
// path imports would be left unresolved and silently return [] at runtime.
//
// loadAll() is async so the UI can show a real Skeleton until payloads arrive.

import type { NeuralNode } from '../domain/types';
import type { SimulationPreset, CoreSpec } from '../domain/types';

interface JsonModule<T> {
  default: T;
}

export interface LoadedData {
  nodes: NeuralNode[];
  presets: SimulationPreset[];
  coreSpec: CoreSpec;
  signals: string[];
}

/** Dynamically import each JSON payload with a literal path and type it. */
export async function loadAll(): Promise<LoadedData> {
  const nodesMod = await import('../data/nodes.json');
  const presetsMod = await import('../data/presets.json');
  const coreSpecMod = await import('../data/coreSpec.json');
  const signalsMod = await import('../data/signals.json');

  return {
    nodes: (nodesMod as JsonModule<NeuralNode[]>).default,
    presets: (presetsMod as JsonModule<SimulationPreset[]>).default,
    coreSpec: (coreSpecMod as JsonModule<CoreSpec>).default,
    signals: (signalsMod as JsonModule<string[]>).default,
  };
}
