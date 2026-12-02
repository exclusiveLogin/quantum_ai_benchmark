import { useEffect, useRef } from 'react';
import type { ChannelRec, LogLine, NodeRec } from '../domain/types';
import type { SceneEngine } from '../domain/engine';
import { EnergyLocus, EqualizerSpectrograph } from './Widgets';

interface Props { lines: LogLine[]; channels: ChannelRec[]; pulseHz: number; nodes: NodeRec[]; light: boolean; engine: SceneEngine | null; selected: number[] }

const LEVEL_CLASS: Record<string, string> = {
  BOOT: 'lvl-boot', INFO: 'lvl-info', PULSE: 'lvl-pulse', WARN: 'lvl-warn', DRIFT: 'lvl-drift',
};

export function Telemetry({ lines, channels, pulseHz, nodes, light, engine, selected }: Props): JSX.Element {
  const logRef = useRef<HTMLDivElement>(null);
  const scopeRef = useRef<HTMLCanvasElement>(null);
  const stickRef = useRef(true);
  const tweenRef = useRef<number>(0);

  // держимся за низ, пока пользователь сам не отлистал историю вверх
  useEffect(() => {
    const el = logRef.current;
    if (!el) return;
    const onScroll = (): void => {
      stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 28;
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => el.removeEventListener('scroll', onScroll);
  }, []);

  // новая строка всплывает сама, остальные съезжают плавно (короткий твин, а не прыжок)
  useEffect(() => {
    const el = logRef.current;
    if (!el || !stickRef.current) return;
    cancelAnimationFrame(tweenRef.current);
    const start = el.scrollTop;
    const target = el.scrollHeight - el.clientHeight;
    if (target - start < 1) return;
    const t0 = performance.now();
    const step = (now: number): void => {
      const k = Math.min(1, (now - t0) / 180);
      el.scrollTop = start + (target - start) * (1 - Math.pow(1 - k, 3));
      if (k < 1) tweenRef.current = requestAnimationFrame(step);
    };
    tweenRef.current = requestAnimationFrame(step);
    return () => cancelAnimationFrame(tweenRef.current);
  }, [lines]);

  useEffect(() => {
    const canvas = scopeRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    let raf = 0;
    let t = 0;
    let last = performance.now();

    const draw = (now: number): void => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      t += dt;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const rect = canvas.getBoundingClientRect();
      const w = Math.max(60, Math.round(rect.width));
      const h = Math.max(40, Math.round(rect.height));
      if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
        canvas.width = w * dpr;
        canvas.height = h * dpr;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      }
      ctx.clearRect(0, 0, w, h);
      const grid = getComputedStyle(canvas).getPropertyValue('--scope-grid').trim() || 'rgba(120,160,200,0.14)';
      ctx.strokeStyle = grid;
      ctx.lineWidth = 1;
      for (let x = 0; x <= w; x += w / 8) {
        ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
      }
      for (let y = 0; y <= h; y += h / 4) {
        ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
      }

      // two channels; brightness ramps toward the leading edge — the CRT-style fading trail
      channels.forEach((ch, idx) => {
        const speed = 0.9 + pulseHz * 0.25;
        ctx.lineWidth = 1.6;
        for (let px = 0; px < w; px += 2) {
          const fade = 0.12 + 0.88 * Math.pow(px / w, 1.4);
          ctx.globalAlpha = fade;
          const phase = (px / w) * Math.PI * 2 * ch.waveHz * 2.2 + t * speed * (idx === 0 ? 3.4 : 1.2);
          const noise = Math.sin(phase * 7.7 + px * 0.11) * ch.noise * h * 0.8;
          const y = h / 2 + Math.sin(phase) * ch.amplitude * h * 0.36 + noise;
          ctx.strokeStyle = ch.color;
          ctx.beginPath();
          ctx.moveTo(px, y);
          ctx.lineTo(px + 2, y);
          ctx.stroke();
        }
        ctx.globalAlpha = 1;
      });
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [channels, pulseHz]);

  return (
    <section className="zone zone--telemetry panel">
      <h2 className="zone__title">ТЕЛЕМЕТРИЯ <span>• TERMINAL</span></h2>
      <div className="log" ref={logRef} data-testid="log">
        {lines.map((l) => (
          <div className="log__line" key={l.id} data-line-id={l.id}>
            <span className="log__t">{l.t}</span>
            <span className="log__src">{l.source}</span>
            <span className="log__sep">•</span>
            <span className={`log__lvl ${LEVEL_CLASS[l.level] ?? 'lvl-info'}`}>{l.level}</span>
            <span className="log__sep">•</span>
            <span className="log__code">{l.code}</span>
            <span className="log__msg">{l.value}</span>
            <span className="log__val">· {l.voltage.toFixed(3)} V</span>
          </div>
        ))}
      </div>
      <h2 className="zone__title">ОСЦИЛЛОГРАФ</h2>
      <div className="scope-wrap">
        <canvas id="qnc-scope" className="scope" ref={scopeRef} aria-label="Осциллограф" />
        <div className="scope__legend">
          {channels.map((ch) => (
            <span key={ch.id} style={{ color: ch.color }}>{ch.id} {ch.label}</span>
          ))}
        </div>
      </div>
      <div className="widgets" data-widget-nodes={nodes.length} data-widget-channels={channels.length}>
        <EqualizerSpectrograph nodes={nodes} engine={engine} selected={selected} light={light} />
        <EnergyLocus nodes={nodes} engine={engine} selected={selected} light={light} />
      </div>
    </section>
  );
}
