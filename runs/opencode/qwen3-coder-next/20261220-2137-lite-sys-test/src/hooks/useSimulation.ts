import { useEffect, useState, useRef, useCallback } from 'react';
import { Simulation } from '../domain/simulation';
import { nodes } from '../data/nodes';
import { presets } from '../data/presets';
import { channels } from '../data/channels';
import { logTemplates } from '../data/logTemplates';
import { core } from '../data/core';

interface LogEntry {
  id: string;
  timestamp: string;
  source: string;
  level: string;
  message: string;
  hue: number;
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
  const [engineReady, setEngineReady] = useState(false);

  const simRef = useRef<Simulation | null>(null);
  const requestRef = useRef<number>();
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const addLog = useCallback((source: string, level: string, message: string, hue: number) => {
    const id = `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
    const timestamp = new Date().toISOString().replace('T', ' ').substr(0, 12);
    setLogs((prev) => {
      const newLogs = [...prev, { id, timestamp, source, level, message, hue }];
      return newLogs.slice(-240);
    });
  }, []);

  useEffect(() => {
    // Initialize simulation once
    simRef.current = new Simulation(particleCount, topology);
    setEngineReady(true);

    // Initial log entry
    addLog('CORE', 'INFO', 'System initialized', 270);
    addLog('CORE', 'INFO', `Topology: ${topology}`, 270);
    addLog('CORE', 'INFO', `Particles: ${particleCount}`, 270);
  }, []);

  // Apply parameter changes to existing engine
  useEffect(() => {
    if (!engineReady || !simRef.current) return;
    simRef.current.setTopology(topology);
    simRef.current.setRotationSpeed(rotationSpeed);
    simRef.current.setLinkDensity(linkDensity);
    simRef.current.setPulseHz(pulseHz);
    simRef.current.setActiveNodes(nodeSelection);
  }, [topology, rotationSpeed, linkDensity, pulseHz, nodeSelection, engineReady]);

  // Animation loop - uses canvasRef from ref prop
  useEffect(() => {
    if (!engineReady || !canvasRef.current || !simRef.current) return;

    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const animate = (time: number) => {
      simRef.current?.update();
      simRef.current?.draw(ctx, canvas.width, canvas.height, accentColor);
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
  }, [engineReady, accentColor]);

  const handleNodeSelect = useCallback((index: number) => {
    setNodeSelection((prev) => {
      if (prev.includes(index)) {
        return prev.filter((i) => i !== index);
      }
      return [...prev, index];
    });
  }, []);

  // Auto-scroll terminal to bottom when logs change
  const terminalRef = useRef<HTMLDivElement>(null);
  const [terminalScrolled, setTerminalScrolled] = useState(false);

  useEffect(() => {
    if (terminalRef.current && !terminalScrolled) {
      terminalRef.current.scrollTop = terminalRef.current.scrollHeight;
    }
  }, [logs, terminalScrolled]);

  const handleTerminalScroll = useCallback((e: React.UIEvent<HTMLDivElement>) => {
    const element = e.currentTarget;
    const threshold = 50;
    const isAtBottom = element.scrollHeight - element.scrollTop - element.clientHeight < threshold;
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

  const setParticleCountInternal = useCallback((count: number) => {
    if (simRef.current) {
      simRef.current.setParticleCount(count);
    }
    setParticleCount(count);
  }, []);

  // Auto-log generator based on pulseHz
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

  return {
    particleCount,
    setParticleCount: setParticleCountInternal,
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
    simRef,
    terminalRef,
    terminalScrolled,
    handleTerminalScroll,
    nodes,
    presets,
    channels,
    core,
  };
};
