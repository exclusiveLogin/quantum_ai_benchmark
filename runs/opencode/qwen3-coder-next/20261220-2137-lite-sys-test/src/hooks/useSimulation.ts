import { useEffect, useState, useRef, useCallback } from 'react';
import { Simulation } from '../domain/simulation';
import { nodes } from '../data/nodes';
import { presets } from '../data/presets';
import { channels } from '../data/channels';
import { core } from '../data/core';

interface LogEntry {
  id: string;
  timestamp: string;
  source: string;
  level: string;
  message: string;
  hue: number;
}

interface SimulationEngine {
  update: () => void;
  draw: (ctx: CanvasRenderingContext2D, width: number, height: number) => void;
  setParams: (params: any) => void;
  setNodeSelection: (selection: number[]) => void;
  setCursor: (x: number, y: number) => void;
}

export const useSimulation = (containerRef: React.RefObject<HTMLDivElement>) => {
  const [particleCount, setParticleCount] = useState(150);
  const [topology, setTopology] = useState('sphere');
  const [rotationSpeed, setRotationSpeed] = useState(1.0);
  const [linkDensity, setLinkDensity] = useState(0.55);
  const [pulseHz, setPulseHz] = useState(1.2);
  const [accentColor, setAccentColor] = useState('#00f0ff');
  const [nodeSelection, setNodeSelection] = useState<number[]>([]);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [currentTime, setCurrentTime] = useState(new Date());
  const [uptime, setUptime] = useState(0);

  const simRef = useRef<Simulation | null>(null);
  const requestRef = useRef<number>();
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const addLog = useCallback((source: string, level: string, message: string, hue: number) => {
    const id = `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
    const timestamp = new Date().toISOString().replace('T', ' ').substr(0, 12);
    setLogs((prev) => {
      const newLogs = [...prev, { id, timestamp, source, level, message, hue }];
      return newLogs.slice(-240); // Limit history
    });
  }, []);

  useEffect(() => {
    // Initialize simulation
    simRef.current = new Simulation(particleCount, topology);

    // Initial log entry
    addLog('CORE', 'INFO', 'System initialized', 270);
    addLog('CORE', 'INFO', `Topology: ${topology}`, 270);
    addLog('CORE', 'INFO', `Particles: ${particleCount}`, 270);

    // Start animation loop
    const animate = (time: number) => {
      if (simRef.current) {
        simRef.current.update();
        if (canvasRef.current) {
          const ctx = canvasRef.current.getContext('2d');
          if (ctx) {
            simRef.current.draw(ctx, canvasRef.current.width, canvasRef.current.height);
          }
        }
      }
      setCurrentTime(new Date());
      setUptime((prev) => prev + 0.05);
      requestRef.current = requestAnimationFrame(animate);
    };

    requestRef.current = requestAnimationFrame(animate);

    return () => {
      if (requestRef.current) {
        cancelAnimationFrame(requestRef.current);
      }
    };
  }, [particleCount, topology, addLog]);

  const handleNodeSelect = useCallback((index: number) => {
    setNodeSelection((prev) => {
      if (prev.includes(index)) {
        return prev.filter((i) => i !== index);
      }
      return [...prev, index];
    });
  }, []);

  const applyPreset = useCallback((preset: typeof presets[0]) => {
    setTopology(preset.topology);
    setRotationSpeed(preset.speed);
    setLinkDensity(preset.linkDensity);
    setPulseHz(preset.pulseHz);
    setAccentColor(preset.accent);
    
    addLog('CORE', 'INFO', `Preset applied: ${preset.label}`, 270);
  }, [addLog]);

  return {
    particleCount,
    setParticleCount,
    topology,
    setTopology,
    rotationSpeed,
    setRotationSpeed,
    linkDensity,
    setLinkDensity,
    pulseHz,
    setPulseHz,
    accentColor,
    setAccentColor,
    nodeSelection,
    handleNodeSelect,
    logs,
    currentTime,
    uptime,
    applyPreset,
    canvasRef,
    addLog,
    simRef,
    nodes,
    presets,
    channels,
    core,
  };
};
