import { useEffect, useState, useRef, useCallback, useMemo } from 'react';
import { Simulation } from '../domain/simulation';
import type { TopologyId } from '../domain/types';
import { nodes } from '../data/nodes';
import { presets } from '../data/presets';
import { channels } from '../data/channels';
import { logTemplates } from '../data/logTemplates';
import { core } from '../data/core';

export interface LogEntry {
  id: string;
  timestamp: string;
  source: string;
  level: string;
  message: string;
  hue: number;
}

/**
 * The scene engine hook. Owns the single Simulation instance, the animation
 * loop and the canvas, and lifts every control + the SceneView snapshot into
 * React state. This is the single source of truth the SceneContext exposes.
 */
export const useSimulation = (theme: 'dark' | 'light') => {
  const [particleCount, setParticleCountState] = useState(150);
  const [topology, setTopology] = useState<TopologyId>('sphere');
  const [rotationSpeed, setRotationSpeed] = useState(1.0);
  const [linkDensity, setLinkDensity] = useState(0.55);
  const [pulseHz, setPulseHz] = useState(1.2);
  const [accentColor, setAccentColor] = useState('#00f0ff');
  const [nodeSelection, setNodeSelection] = useState<number[]>([]);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [currentTime, setCurrentTime] = useState(new Date());
  const [uptime, setUptime] = useState(0);
  const [engineReady, setEngineReady] = useState(false);

  const simRef = useRef<Simulation | null>(null);
  const requestRef = useRef<number>();
  const canvasRef = useRef<HTMLCanvasElement>(null);

  // Latest values the rAF loop reads each frame. Reading these refs (instead of
  // closure variables) keeps the loop correct across accent/theme/size changes
  // without restarting it.
  const accentRef = useRef(accentColor);
  accentRef.current = accentColor;
  const themeRef = useRef<'dark' | 'light'>(theme);
  themeRef.current = theme;
  const sizeRef = useRef({ w: 600, h: 450 });

  const addLog = useCallback((source: string, level: string, message: string, hue: number) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;
    const timestamp = new Date().toISOString().replace('T', ' ').slice(0, 12);
    setLogs((prev) => [...prev, { id, timestamp, source, level, message, hue }].slice(-240));
  }, []);

  // Create the engine once.
  useEffect(() => {
    simRef.current = new Simulation(particleCount, topology);
    simRef.current.setNodeHues(nodes.map((n) => n.hue));
    setEngineReady(true);
    addLog('CORE', 'INFO', 'System initialized', 270);
    addLog('CORE', 'INFO', `Topology: ${topology}`, 270);
    addLog('CORE', 'INFO', `Particles: ${particleCount}`, 270);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Push control changes into the live engine (never recreate it).
  useEffect(() => {
    const sim = simRef.current;
    if (!engineReady || !sim) return;
    sim.setTopology(topology);
    sim.setRotationSpeed(rotationSpeed);
    sim.setLinkDensity(linkDensity);
    sim.setPulseHz(pulseHz);
    sim.setActiveNodes(nodeSelection);
  }, [topology, rotationSpeed, linkDensity, pulseHz, nodeSelection, engineReady]);

  // Animation loop. Reads accent/theme/size from refs so it never needs to be
  // torn down and rebuilt when those change.
  useEffect(() => {
    const canvas = canvasRef.current;
    const sim = simRef.current;
    if (!engineReady || !canvas || !sim) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    sizeRef.current = { w: canvas.clientWidth || 600, h: canvas.clientHeight || 450 };

    const animate = () => {
      // The ResizeObserver keeps the buffer equal to the rendered CSS box; read
      // it each frame so physics + draw share the same px space after resizes.
      if (canvas.width > 0 && canvas.height > 0) {
        sizeRef.current = { w: canvas.width, h: canvas.height };
      }
      sim.update(sizeRef.current.w, sizeRef.current.h);
      sim.draw(
        ctx,
        sizeRef.current.w,
        sizeRef.current.h,
        accentRef.current,
        themeRef.current === 'light'
      );
      setCurrentTime(new Date());
      setUptime((prev) => prev + 0.05);
      requestRef.current = requestAnimationFrame(animate);
    };
    requestRef.current = requestAnimationFrame(animate);
    return () => {
      if (requestRef.current) cancelAnimationFrame(requestRef.current);
    };
  }, [engineReady]);

  const handleNodeSelect = useCallback((index: number) => {
    setNodeSelection((prev) =>
      prev.includes(index) ? prev.filter((i) => i !== index) : [...prev, index]
    );
  }, []);

  // Auto-scroll terminal to bottom when new logs arrive.
  const terminalRef = useRef<HTMLDivElement>(null);
  const [terminalScrolled, setTerminalScrolled] = useState(false);
  useEffect(() => {
    if (terminalRef.current && !terminalScrolled) {
      terminalRef.current.scrollTop = terminalRef.current.scrollHeight;
    }
  }, [logs, terminalScrolled]);

  const handleTerminalScroll = useCallback((e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    const isAtBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 50;
    setTerminalScrolled(!isAtBottom);
  }, []);

  const applyPreset = useCallback((preset: typeof presets[0]) => {
    setTopology(preset.topology);
    setRotationSpeed(preset.speed);
    setLinkDensity(preset.linkDensity);
    setPulseHz(preset.pulseHz);
    setAccentColor(preset.accent);
    addLog('CORE', 'INFO', `Preset applied: ${preset.label}`, 270);
  }, [addLog]);

  const setParticleCount = useCallback((count: number) => {
    simRef.current?.setParticleCount(count);
    setParticleCountState(count);
  }, []);

  // Auto-log generator paced by pulseHz.
  useEffect(() => {
    if (!engineReady) return;
    let lastLogTime = Date.now();
    const interval = setInterval(() => {
      if (Date.now() - lastLogTime > 1000 / pulseHz) {
        const template = logTemplates[Math.floor(Math.random() * logTemplates.length)];
        addLog(template.source, template.level, template.message, template.hue);
        lastLogTime = Date.now();
      }
    }, 100);
    return () => clearInterval(interval);
  }, [engineReady, pulseHz, addLog]);

  // Presentation-facing snapshot of the scene (widgets read this, not the engine).
  // getSnapshot is stable (reads the stable engine ref), so the widgets' rAF
  // loops don't restart on every render.
  const getSnapshot = useCallback(
    (width: number, height: number) => simRef.current?.projectedPoints(width, height) ?? [],
    []
  );
  const view = useMemo(
    () => ({ getSnapshot, nodeSelection, pulseHz }),
    [getSnapshot, nodeSelection, pulseHz]
  );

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
    addLog,
    engineReady,
    canvasRef,
    terminalRef,
    terminalScrolled,
    handleTerminalScroll,
    view,
    simRef,
    nodes,
    presets,
    channels,
    core,
  };
};
