import { useEffect, useRef } from 'react';
import { SceneEngine } from '../engine/engine';
import type { AppData } from '../data/types';

/** Свойства сцены: все параметры приходят сеттерами в один и тот же движок. */
export interface SceneViewProps {
  data: AppData;
  title: string;
  topology: string;
  particles: number;
  speed: number;
  density: number;
  pulseHz: number;
  pulseGain: number;
  accent: string;
  tint: string | null;
  selected: ReadonlySet<number>;
  theme: 'dark' | 'light';
  onEngine: (e: SceneEngine) => void;
  onShock: (x: number, y: number) => void;
}

/**
 * Зона сцены: один canvas и один движок на всё время жизни. Изменения состояния не пересоздают
 * ни canvas, ни движок — только вызывают его сеттеры.
 */
export function SceneView(p: SceneViewProps) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  const eng = useRef<SceneEngine | null>(null);
  const shock = useRef(p.onShock);
  shock.current = p.onShock;

  useEffect(() => {
    if (!ref.current) return;
    const e = new SceneEngine(ref.current, p.data.core.scene, p.data.nodes, p.data.topologies, p.particles);
    e.onShock = (x, y) => shock.current(x, y);
    eng.current = e;
    p.onEngine(e);
    e.start();
    return () => e.destroy();
    // Движок создаётся один раз: дальнейшие изменения идут сеттерами ниже.
  }, []);

  useEffect(() => eng.current?.setTopology(p.topology), [p.topology]);
  useEffect(() => eng.current?.setParticleCount(p.particles), [p.particles]);
  useEffect(() => eng.current?.setSpeed(p.speed), [p.speed]);
  useEffect(() => eng.current?.setDensity(p.density), [p.density]);
  useEffect(() => eng.current?.setPulse(p.pulseHz, p.pulseGain), [p.pulseHz, p.pulseGain]);
  useEffect(() => eng.current?.setAccent(p.accent), [p.accent]);
  useEffect(() => eng.current?.setSceneTint(p.tint), [p.tint]);
  useEffect(() => eng.current?.setSelected(p.selected), [p.selected]);
  useEffect(() => {
    // Переменные темы на :root выставляет родитель в своём эффекте, который идёт после этого;
    // поэтому фон сцены читаем на следующем кадре, когда тема уже применена.
    const id = requestAnimationFrame(() => {
      const bg = getComputedStyle(document.documentElement).getPropertyValue('--scene-bg').trim() || '#05070c';
      eng.current?.setTheme(p.theme, bg);
    });
    return () => cancelAnimationFrame(id);
  }, [p.theme]);

  return (
    <section className="zone scene" data-zone="scene">
      <h2 className="zone-title scene-title">{p.title}</h2>
      <canvas ref={ref} className="scene-canvas" data-testid="scene-canvas" />
    </section>
  );
}
