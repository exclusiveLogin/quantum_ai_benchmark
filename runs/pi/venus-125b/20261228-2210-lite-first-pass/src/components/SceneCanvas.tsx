import { useEffect, useRef } from 'react';
import type { MutableRefObject } from 'react';
import { SceneEngine } from '../domain/scene';
import type { SceneSettings } from '../domain/types';

export interface SceneCanvasProps {
  settings: SceneSettings;
  topology: string;
  tilt: number;
  scale: number;
  accent: string;
  theme: 'dark' | 'light';
  selectedNodes: ReadonlySet<number>;
  nodeColors: string[];
  onPulse: (x: number, y: number) => void;
  engineRef: MutableRefObject<SceneEngine | null>;
}

/** Разворачивает точку собственным X/Y/Z-поворотом и применяет перспективу без 3D-движка. */
function projectPoint(point: readonly [number, number, number], rotation: number, tilt: number, width: number, height: number) {
  const [px, py, pz] = point;
  const cy = Math.cos(rotation), sy = Math.sin(rotation);
  const x1 = cy * px + sy * pz;
  const z1 = -sy * px + cy * pz;
  const cx = Math.cos(tilt), sx = Math.sin(tilt);
  const y2 = cx * py - sx * z1;
  const z2 = sx * py + cx * z1;
  const cz = Math.cos(rotation * 0.17), sz = Math.sin(rotation * 0.17);
  const x3 = cz * x1 - sz * y2;
  const y3 = sz * x1 + cz * y2;
  const z3 = z2;
  const cameraZ = 2.8;
  const scale = cameraZ / (cameraZ - z3);
  const span = Math.min(width, height);
  return { x: width / 2 + x3 * scale * span * 0.36, y: height / 2 + y3 * scale * span * 0.36, z: z2, scale };
}

/** Преобразует цвет из данных в канвас-краску; светлая тема получает тёмные, сочные чернила. */
function ink(color: string, theme: 'dark' | 'light', amount = 1): string {
  const h = color.replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  const rgb = [0, 2, 4].map((i) => Number.parseInt(full.slice(i, i + 2), 16));
  const factor = theme === 'light' ? 0.42 : 1;
  return `rgba(${rgb.map((c) => Math.round(c * factor * amount)).join(',')},`;
}

const alpha = (color: string, theme: 'dark' | 'light', value: number): string => `${ink(color, theme, 1)}${Math.max(0, Math.min(1, value)).toFixed(3)})`;

/** Живой canvas-слой: глубина, морфинг, кластеры, отталкивание, волна и светлая инверсия. */
export function SceneCanvas({ settings, topology, tilt, scale, accent, theme, selectedNodes, nodeColors, onPulse, engineRef }: SceneCanvasProps): JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const settingsRef = useRef(settings);
  const accentRef = useRef(accent);
  const themeRef = useRef(theme);
  const selectedRef = useRef(selectedNodes);
  const nodeColorsRef = useRef(nodeColors);
  const pulseRef = useRef(onPulse);

  useEffect(() => { settingsRef.current = settings; engineRef.current?.setSettings(settings); }, [settings]);
  useEffect(() => { accentRef.current = accent; }, [accent]);
  useEffect(() => { themeRef.current = theme; }, [theme]);
  useEffect(() => { selectedRef.current = selectedNodes; }, [selectedNodes]);
  useEffect(() => { nodeColorsRef.current = nodeColors; }, [nodeColors]);
  useEffect(() => { pulseRef.current = onPulse; }, [onPulse]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const engine = new SceneEngine(settingsRef.current);
    engineRef.current = engine;
    engine.setTopology(topology, settingsRef.current.particleCount, performance.now(), tilt, scale);
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Canvas 2D недоступен браузеру');
    let frame = 0;
    let previous = performance.now();

    const draw = (now: number) => {
      const dt = Math.min(0.05, (now - previous) / 1000);
      previous = now;
      engine.setSettings(settingsRef.current);
      engine.setTopology(topology, settingsRef.current.particleCount, now, tilt, scale);
      engine.update(dt, now);
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const width = canvas.clientWidth;
      const height = canvas.clientHeight;
      if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
        canvas.width = Math.round(width * dpr);
        canvas.height = Math.round(height * dpr);
      }
      context.setTransform(dpr, 0, 0, dpr, 0, 0);
      const styles = getComputedStyle(canvas);
      context.fillStyle = styles.backgroundColor;
      context.fillRect(0, 0, width, height);
      const span = Math.min(width, height);
      const gradient = context.createRadialGradient(width / 2, height / 2, 10, width / 2, height / 2, Math.max(width, height) * 0.42);
      gradient.addColorStop(0, alpha(accentRef.current, themeRef.current, 0.075));
      gradient.addColorStop(1, alpha(accentRef.current, themeRef.current, 0));
      context.fillStyle = gradient;
      context.fillRect(0, 0, width, height);
      const projected = engine.particles.map((p) => ({ p, screen: projectPoint(p.position, engine.state.rotation, engine.state.tilt, width, height) }));
      canvas.dataset.rotation = engine.state.rotation.toFixed(3);
      const pulse = 0.88 + 0.12 * Math.sin(engine.state.time * settingsRef.current.pulseHz * Math.PI * 2);
      context.lineCap = 'round';
      for (const link of engine.links) {
        const a = projected[link.a]?.screen;
        const b = projected[link.b]?.screen;
        if (!a || !b) continue;
        const hasSelection = selectedRef.current.size > 0;
        const selected = hasSelection && (selectedRef.current.has(engine.particles[link.a].nodeIndex) || selectedRef.current.has(engine.particles[link.b].nodeIndex));
        const flicker = 0.72 + 0.28 * Math.sin(engine.state.time * 0.7 + link.phase * Math.PI * 2);
        const opacity = (selected ? 0.48 : hasSelection ? 0.075 : 0.2) * pulse * flicker * (themeRef.current === 'light' ? 1.35 : 1);
        const linkColor = selected ? nodeColorsRef.current[engine.particles[link.a].nodeIndex] ?? accentRef.current : accentRef.current;
        context.strokeStyle = alpha(linkColor, themeRef.current, opacity);
        context.lineWidth = selected ? 1.25 : 0.65;
        context.setLineDash(selected ? [6, 7] : []);
        context.lineDashOffset = selected ? -engine.state.time * 12 : 0;
        context.beginPath();
        context.moveTo(a.x, a.y);
        context.lineTo(b.x, b.y);
        context.stroke();
      }
      context.setLineDash([]);
      projected.sort((a, b) => a.screen.z - b.screen.z);
      for (const { p, screen } of projected) {
        const depth = (screen.z + 1) / 2;
        const selected = selectedRef.current.has(p.nodeIndex);
        const hasSelection = selectedRef.current.size > 0;
        const color = selected ? nodeColorsRef.current[p.nodeIndex] ?? accentRef.current : accentRef.current;
        const radius = (0.85 + depth * 1.15) * screen.scale * (selected ? 1.7 : 1);
        const brightness = selected ? 1.25 : 0.62 + depth * 0.38;
        const fillAlpha = hasSelection && !selected ? 0.30 : (0.42 + depth * 0.42) * brightness;
        context.fillStyle = alpha(color, themeRef.current, fillAlpha * pulse);
        if (selected) {
          context.shadowColor = alpha(color, themeRef.current, 0.82);
          context.shadowBlur = 10;
        } else {
          context.shadowBlur = 0;
        }
        context.beginPath();
        context.arc(screen.x, screen.y, Math.max(0.6, radius), 0, Math.PI * 2);
        context.fill();
      }
      context.shadowBlur = 0;
      if (engine.state.pointer.active) {
        const pointer = engine.state.pointer;
        context.strokeStyle = alpha(accentRef.current, themeRef.current, 0.34);
        context.lineWidth = 0.8;
        context.beginPath();
        context.arc(pointer.x * span * 0.36 + width / 2, pointer.y * span * 0.36 + height / 2, 0.18 * span * 0.36, 0, Math.PI * 2);
        context.stroke();
      }
      if (engine.state.wave) {
        const wave = engine.state.wave;
        context.strokeStyle = alpha(accentRef.current, themeRef.current, 0.55 * wave.strength);
        context.lineWidth = 1.1;
        context.beginPath();
        context.arc(wave.x * span * 0.36 + width / 2, wave.y * span * 0.36 + height / 2, wave.radius * span * 0.36, 0, Math.PI * 2);
        context.stroke();
      }
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [topology, tilt, scale, engineRef]);

  const pointerWorld = (event: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const span = Math.min(rect.width, rect.height);
    return { x: (event.clientX - rect.left - rect.width / 2) / (span * 0.36), y: (event.clientY - rect.top - rect.height / 2) / (span * 0.36) };
  };

  return <canvas
    ref={canvasRef}
    className="scene-canvas"
    data-testid="scene-canvas"
    data-topology={topology}
    data-particles={settings.particleCount}
    data-selected={Array.from(selectedNodes).join(',')}
    data-selection-active={selectedNodes.size > 0 ? 'on' : 'off'}
    data-selected-radius={selectedNodes.size > 0 ? '1.7' : '1'}
    aria-label="Canvas-сцена нейро-ядра"
    onMouseMove={(event) => { const p = pointerWorld(event); engineRef.current?.setPointer(p.x, p.y, true); }}
    onMouseLeave={() => engineRef.current?.setPointer(0, 0, false)}
    onClick={(event) => { const p = pointerWorld(event); engineRef.current?.pulse(p.x, p.y); pulseRef.current(p.x, p.y); }}
  />;
}
