import { useEffect, useRef } from 'react';
import type { MutableRefObject } from 'react';
import { SceneEngine, project } from '../domain/scene';
import type { NodeDatum } from '../domain/types';

export interface WidgetCanvasProps {
  engineRef: MutableRefObject<SceneEngine | null>;
  mode: 'equalizer' | 'locus';
  nodes: NodeDatum[];
  accent: string;
  theme: 'dark' | 'light';
  selectedNodes: ReadonlySet<number>;
  bandsPerNode: number;
}

function rgba(hex: string, alpha: number, light: boolean): string {
  const h = hex.replace('#', '');
  const rgb = [0, 2, 4].map((i) => Number.parseInt(h.slice(i, i + 2), 16));
  const factor = light ? 0.42 : 1;
  return `rgba(${rgb.map((c) => Math.round(c * factor)).join(',')},${alpha.toFixed(3)})`;
}

/** Приборы берут ту же геометрию, что и сцена: глубина для полос и моменты облака для локуса. */
export function WidgetCanvas({ engineRef, mode, nodes, accent, theme, selectedNodes, bandsPerNode }: WidgetCanvasProps): JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const accentRef = useRef(accent);
  const themeRef = useRef(theme);
  const selectedRef = useRef(selectedNodes);
  const peaksRef = useRef<number[]>([]);
  useEffect(() => { accentRef.current = accent; }, [accent]);
  useEffect(() => { themeRef.current = theme; }, [theme]);
  useEffect(() => { selectedRef.current = selectedNodes; }, [selectedNodes]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Canvas 2D недоступен браузеру');
    let frame = 0;
    let last = performance.now();
    const draw = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const engine = engineRef.current;
      if (!engine) { frame = requestAnimationFrame(draw); return; }
      const width = canvas.clientWidth, height = canvas.clientHeight;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
        canvas.width = Math.round(width * dpr); canvas.height = Math.round(height * dpr);
      }
      context.setTransform(dpr, 0, 0, dpr, 0, 0);
      context.fillStyle = getComputedStyle(canvas).backgroundColor;
      context.fillRect(0, 0, width, height);
      const light = themeRef.current === 'light';
      context.strokeStyle = light ? 'rgba(35,65,88,0.34)' : 'rgba(150,183,207,0.16)';
      context.lineWidth = 0.5;
      for (let x = 0; x <= width; x += Math.max(28, width / 6)) { context.beginPath(); context.moveTo(x, 0); context.lineTo(x, height); context.stroke(); }
      for (let y = 0; y <= height; y += Math.max(22, height / 3)) { context.beginPath(); context.moveTo(0, y); context.lineTo(width, y); context.stroke(); }
      if (mode === 'equalizer') {
        const bands = nodes.length * bandsPerNode;
        if (peaksRef.current.length !== bands) peaksRef.current = Array.from({ length: bands }, () => 0);
        const depth = Array.from({ length: bands }, () => 0);
        for (const p of engine.particles) {
          const projected = project(p.position, engine.state.rotation, engine.state.tilt, width, height);
          const bin = Math.max(0, bandsPerNode - 1 - Math.floor(((projected.z + 1) / 2) * bandsPerNode));
          depth[p.nodeIndex * bandsPerNode + bin] += 1;
        }
        for (let i = 0; i < bands; i++) {
          const target = Math.min(1, depth[i] / Math.max(4, engine.particles.length / nodes.length / bandsPerNode));
          peaksRef.current[i] = Math.max(target, peaksRef.current[i] - dt * 0.42);
          const x = 5 + (i / bands) * (width - 10);
          const w = Math.max(2, (width - 10) / bands - 1.5);
          const nodeIndex = Math.floor(i / bandsPerNode);
          const selected = selectedRef.current.has(nodeIndex);
          const hasSelection = selectedRef.current.size > 0;
          const value = peaksRef.current[i] * (selected ? 1.18 : hasSelection ? 0.82 : 1);
          const breath = selected ? 0.85 + 0.15 * Math.sin(engine.state.time * engine.settings.rotationSpeed * 4) : 1;
          const barHeight = Math.min(height - 10, Math.max(1, value * (height - 12) * breath));
          context.fillStyle = rgba(nodes[nodeIndex].hex, selected ? 0.98 : hasSelection ? 0.36 : 0.68, light);
          context.fillRect(x, height - 4 - barHeight, w, barHeight);
          if (selected) {
            context.fillStyle = rgba(nodes[nodeIndex].hex, 0.38, light);
            context.fillRect(x, height - 8 - barHeight, w, 4);
          }
        }
      } else {
        const points = nodes.map((node, nodeIndex) => {
          const pointsOfNode = engine.particles.filter((p) => p.nodeIndex === nodeIndex).map((p) => p.position);
          const count = Math.max(1, pointsOfNode.length);
          const center: [number, number, number] = [0, 0, 0];
          for (const p of pointsOfNode) for (let i = 0; i < 3; i++) center[i] += p[i] / count;
          const covariance = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
          for (const p of pointsOfNode) for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) covariance[a][b] += (p[a] - center[a]) * (p[b] - center[b]) / count;
          const energy = node.load * node.voltage * count;
          const baseRadius = Math.sqrt(energy) * Math.min(width, height) * 0.09;
          return { node, nodeIndex, center, radius: baseRadius, energy, covariance, count };
        });
        for (const point of points) {
          const c = project(point.center, engine.state.rotation, engine.state.tilt, width, height);
          const selected = selectedRef.current.has(point.nodeIndex);
          const hasSelection = selectedRef.current.size > 0;
          const radius = point.radius * c.scale * (selected ? 1.35 : hasSelection ? 0.82 : 1);
          context.fillStyle = rgba(point.node.hex, selected ? 0.98 : hasSelection ? 0.38 : 0.70, light);
          if (selected) { context.shadowColor = rgba(point.node.hex, 0.84, light); context.shadowBlur = 12; }
          context.beginPath();
          context.ellipse(c.x, c.y, Math.max(2, radius), Math.max(2, radius * 0.78), engine.state.rotation * 0.17, 0, Math.PI * 2);
          context.fill();
          context.shadowBlur = 0;
        }
        const totalEnergy = points.reduce((sum, p) => sum + p.energy, 0);
        context.fillStyle = rgba(accentRef.current, 0.95, light);
        context.font = '9px monospace';
        context.fillText(`${nodes.length} NODES · LOCUS · ΣE ${totalEnergy.toFixed(2)}`, 7, 13);
      }
      if (mode === 'equalizer') {
        const selected = selectedRef.current.size;
        context.fillStyle = rgba(accentRef.current, 0.95, light);
        context.font = '9px monospace';
        context.fillText(`${nodes.length} NODES · ${nodes.length * bandsPerNode} BANDS · SEL ${selected}`, 6, 12);
      }
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [engineRef, mode, nodes, bandsPerNode]);

  return <canvas
    ref={canvasRef}
    className={mode === 'equalizer' ? 'eq-canvas' : 'locus-canvas'}
    data-testid={mode === 'equalizer' ? 'equalizer-canvas' : 'locus-canvas'}
    data-accent={accent}
    data-selected={Array.from(selectedNodes).sort((a, b) => a - b).join(',')}
    data-color-mode="node"
    data-selection-active={selectedNodes.size > 0 ? 'on' : 'off'}
    aria-label={mode === 'equalizer' ? 'Эквалайзер-спектрограф' : 'Локус распределения энергии'}
  />;
}
