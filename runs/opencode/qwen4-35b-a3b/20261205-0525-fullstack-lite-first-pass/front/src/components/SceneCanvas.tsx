import { useEffect, useRef } from 'react';
import type { SceneData } from '../types';
import type { SceneEngine } from '../scene/engine';
import type { SceneAudio } from '../audio';

interface Props {
  engineRef: React.MutableRefObject<SceneEngine | null>;
  data: SceneData;
  audio: SceneAudio | null;
  onFps: (fps: number) => void;
}

/**
 * Canvas сцены: единственный rAF-цикл, который двигает движок и рисует кадр.
 * Реакции: курсор — отталкивание с кольцом-подсказкой; клик — ударная волна.
 */
export function SceneCanvas({ engineRef, data, audio, onFps }: Props): JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    const engine = engineRef.current;
    if (!canvas || !wrap || !engine) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const resize = () => {
      const rect = wrap.getBoundingClientRect();
      canvas.width = Math.max(1, Math.round(rect.width * dpr));
      canvas.height = Math.max(1, Math.round(rect.height * dpr));
      canvas.style.width = `${rect.width}px`;
      canvas.style.height = `${rect.height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      engine.resize(rect.width, rect.height);
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(wrap);

    let raf = 0;
    let last = performance.now();
    let fpsAccum = 0;
    let fpsCount = 0;
    const loop = (now: number) => {
      const dt = (now - last) / 1000;
      last = now;
      engine.frame(dt, ctx);
      fpsAccum += dt;
      fpsCount++;
      if (fpsAccum >= 1) {
        onFps(Math.round(fpsCount / fpsAccum));
        fpsAccum = 0;
        fpsCount = 0;
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);

    const toLocal = (e: MouseEvent) => {
      const rect = canvas.getBoundingClientRect();
      return { x: e.clientX - rect.left, y: e.clientY - rect.top };
    };
    const onMove = (e: MouseEvent) => {
      const { x, y } = toLocal(e);
      engine.setCursor(x, y);
      audio?.hover();
    };
    const onLeave = () => engine.setCursor(null);
    const onClick = (e: MouseEvent) => {
      const { x, y } = toLocal(e);
      engine.click(x, y);
      audio?.click();
    };
    canvas.addEventListener('mousemove', onMove);
    canvas.addEventListener('mouseleave', onLeave);
    canvas.addEventListener('click', onClick);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      canvas.removeEventListener('mousemove', onMove);
      canvas.removeEventListener('mouseleave', onLeave);
      canvas.removeEventListener('click', onClick);
    };
  }, [engineRef, data, audio, onFps]);

  return (
    <section className="zone zone-scene" aria-label="Сцена">
      <div className="scene-wrap" ref={wrapRef}>
        <canvas ref={canvasRef} data-testid="scene-canvas" />
      </div>
    </section>
  );
}