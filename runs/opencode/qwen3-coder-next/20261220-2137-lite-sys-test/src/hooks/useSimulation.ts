import { useEffect, useState, useRef, useCallback, useMemo } from 'react';
import { Simulation } from '../domain/simulation';
import type { TopologyId } from '../domain/types';
import { nodes } from '../data/nodes';
import { presets } from '../data/presets';
import { channels } from '../data/channels';
import { logTemplates, LEVELS_PER_MOOD } from '../data/logTemplates';
import { core } from '../data/core';

export interface LogEntry {
  id: string;
  /** Время от старта сессии: ЧЧ:ММ:СС.мсс */
  time: string;
  /** 'CORE' или 'NX-01'..'NX-08' */
  source: string;
  level: string;
  /** Hex-код записи: 0xXXXXXX */
  code: string;
  /** Значение с единицей: 0.958 V */
  value: string;
  message: string;
}

const LOG_HISTORY = 240;

/** ЧЧ:ММ:СС.мсс от старта сессии. */
function sessionClock(elapsedMs: number): string {
  const t = Math.max(0, elapsedMs);
  const ms = String(Math.floor(t % 1000)).padStart(3, '0');
  const s = Math.floor(t / 1000);
  const hh = String(Math.floor(s / 3600)).padStart(2, '0');
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return `${hh}:${mm}:${ss}.${ms}`;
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

  // Часы сессии и тон лога (задаёт пресет).
  const sessionStartRef = useRef(performance.now());
  const moodRef = useRef<string>('calm');

  /** Строка лога: [ЧЧ:ММ:СС.мсс] источник уровень код значение. История 240. */
  const addLog = useCallback((source: string, level: string, message: string) => {
    const elapsed = performance.now() - sessionStartRef.current;
    // Код — живой hex из текста, источника и часа сессии (не константа).
    let h = 0;
    for (let i = 0; i < message.length; i++) h = (h * 31 + message.charCodeAt(i)) >>> 0;
    const nodeIdx = source.startsWith('NX-') ? Math.max(0, parseInt(source.slice(3), 10) - 1) : -1;
    h = (h ^ ((nodeIdx + 3) * 0x9e3779b9) ^ Math.floor(elapsed)) >>> 0;
    const code = `0x${h.toString(16).padStart(6, '0').slice(-6).toUpperCase()}`;
    // Значение связано с данными узлов/каналов, не константа.
    const value =
      nodeIdx >= 0 && nodes[nodeIdx]
        ? `${(nodes[nodeIdx].voltage * (0.88 + 0.24 * Math.random())).toFixed(3)} V`
        : `${(0.5 + 0.45 * Math.sin(elapsed / 1000 * Math.PI * 2)).toFixed(3)} V`;
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;
    setLogs((prev) =>
      [...prev, { id, time: sessionClock(elapsed), source, level, code, value, message }].slice(
        -LOG_HISTORY
      )
    );
  }, []);

  // Create the engine once.
  useEffect(() => {
    simRef.current = new Simulation(particleCount, topology);
    simRef.current.setNodeHues(nodes.map((n) => n.hue));
    setEngineReady(true);
    addLog('CORE', 'BOOT', 'System boot sequence initiated');
    addLog('CORE', 'INFO', `Topology: ${topology}`);
    addLog('CORE', 'INFO', `Particles: ${particleCount}`);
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
      // UPTIME — реальные секунды от старта сессии (тот же старт, что и часы лога).
      setUptime((performance.now() - sessionStartRef.current) / 1000);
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

  const applyPreset = useCallback(
    (preset: typeof presets[0]) => {
      setTopology(preset.topology);
      setRotationSpeed(preset.speed);
      setLinkDensity(preset.linkDensity);
      setPulseHz(preset.pulseHz);
      setAccentColor(preset.accent);
      moodRef.current = preset.logMood;
      addLog('CORE', 'INFO', `Preset applied: ${preset.label}`);
    },
    [addLog]
  );

  const setParticleCount = useCallback((count: number) => {
    simRef.current?.setParticleCount(count);
    setParticleCountState(count);
  }, []);

  // Авто-лог: строка = время · источник (ядро или узел) · уровень · код · значение.
  // Частота — по ползунку импульсов; тон (уровни) — по пресету.
  useEffect(() => {
    if (!engineReady) return;
    let lastLogTime = Date.now();
    const interval = setInterval(() => {
      if (Date.now() - lastLogTime > 1000 / pulseHz) {
        const allowed = LEVELS_PER_MOOD[moodRef.current] || LEVELS_PER_MOOD.calm;
        const pool = logTemplates.filter((t) => allowed.includes(t.level));
        const template = pool[Math.floor(Math.random() * pool.length)] || logTemplates[0];
        const source =
          template.source === 'NODE'
            ? `NX-0${1 + Math.floor(Math.random() * nodes.length)}`
            : 'CORE';
        addLog(source, template.level, template.message);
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
