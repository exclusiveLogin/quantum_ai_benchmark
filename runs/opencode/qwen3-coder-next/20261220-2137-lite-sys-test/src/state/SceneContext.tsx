import React, { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { useSimulation, type LogEntry } from '../hooks/useSimulation';
import type { SceneView } from '../domain/scene-view';
import type { Simulation } from '../domain/simulation';
import type { Node } from '../data/nodes';
import type { Preset } from '../data/presets';
import type { Channel } from '../data/channels';
import type { CoreConfig } from '../data/core';
import type { TopologyId } from '../domain/types';

/** The value exposed by the scene context — every consumer reads from here. */
export interface SceneValue {
  // Controls
  particleCount: number;
  setParticleCount: (n: number) => void;
  topology: TopologyId;
  setTopology: (t: TopologyId) => void;
  rotationSpeed: number;
  setRotationSpeed: (n: number) => void;
  linkDensity: number;
  setLinkDensity: (n: number) => void;
  pulseHz: number;
  setPulseHz: (n: number) => void;
  accentColor: string;
  setAccentColor: (c: string) => void;
  theme: 'dark' | 'light';
  setTheme: (t: 'dark' | 'light') => void;
  // Scene
  nodeSelection: number[];
  toggleNode: (i: number) => void;
  // Engine handle + canvas (owned by the Scene view layer)
  canvasRef: React.RefObject<HTMLCanvasElement>;
  engine: React.RefObject<Simulation | null>;
  // Presentation snapshot (widgets)
  view: SceneView;
  // Telemetry
  logs: LogEntry[];
  currentTime: Date;
  uptime: number;
  terminalRef: React.RefObject<HTMLDivElement>;
  terminalScrolled: boolean;
  handleTerminalScroll: (e: React.UIEvent<HTMLDivElement>) => void;
  // Presets + data
  applyPreset: (p: Preset) => void;
  addLog: (source: string, level: string, message: string, hue: number) => void;
  presets: Preset[];
  nodes: Node[];
  channels: Channel[];
  core: CoreConfig;
}

const SceneContext = createContext<SceneValue | null>(null);

export const SceneProvider = ({ children }: { children: ReactNode }) => {
  // Theme lives in the provider so every panel (header, dock, scene) stays in sync.
  // Declared before useSimulation so the hook receives the current theme value.
  // Apply the stored theme to <html data-theme> synchronously during the first
  // render so a reload with the saved light theme paints the whole UI light
  // immediately (previously only the scene canvas was light on initial load
  // while the CSS theme stayed dark until the first toggle click).
  const [theme, setThemeState] = useState<'dark' | 'light'>(() => {
    const initial: 'dark' | 'light' =
      typeof window !== 'undefined' && localStorage.getItem('qnc-theme') === 'light'
        ? 'light'
        : 'dark';
    if (typeof document !== 'undefined') {
      document.documentElement.dataset.theme = initial;
    }
    return initial;
  });
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);
  const setTheme = (t: 'dark' | 'light') => {
    setThemeState(t);
    if (typeof document !== 'undefined') {
      document.documentElement.dataset.theme = t;
    }
    if (typeof window !== 'undefined') localStorage.setItem('qnc-theme', t === 'light' ? 'light' : 'dark');
  };

  const sim = useSimulation(theme);

  const value: SceneValue = {
    particleCount: sim.particleCount,
    setParticleCount: sim.setParticleCount,
    topology: sim.topology,
    setTopology: sim.setTopology,
    rotationSpeed: sim.rotationSpeed,
    setRotationSpeed: sim.setRotationSpeed,
    linkDensity: sim.linkDensity,
    setLinkDensity: sim.setLinkDensity,
    pulseHz: sim.pulseHz,
    setPulseHz: sim.setPulseHz,
    accentColor: sim.accentColor,
    setAccentColor: sim.setAccentColor,
    theme,
    setTheme,
    nodeSelection: sim.nodeSelection,
    toggleNode: sim.handleNodeSelect,
    canvasRef: sim.canvasRef,
    engine: sim.simRef,
    view: sim.view,
    logs: sim.logs,
    currentTime: sim.currentTime,
    uptime: sim.uptime,
    terminalRef: sim.terminalRef,
    terminalScrolled: sim.terminalScrolled,
    handleTerminalScroll: sim.handleTerminalScroll,
    applyPreset: sim.applyPreset,
    addLog: sim.addLog,
    presets: sim.presets,
    nodes: sim.nodes,
    channels: sim.channels,
    core: sim.core,
  };

  return <SceneContext.Provider value={value}>{children}</SceneContext.Provider>;
};

export const useScene = (): SceneValue => {
  const ctx = useContext(SceneContext);
  if (!ctx) {
    throw new Error('useScene must be used within a SceneProvider');
  }
  return ctx;
};
