import { useEffect, useRef, useState } from 'react';
import { engine } from '../../application/engine';
import { generateEntries, generateScopeSample } from '../../application/telemetry';
import type { TerminalEntry } from '../../domain/types';

const MAX_LINES = 64;
const LEVEL_CLASS: Record<TerminalEntry['level'], string> = {
  boot: 'term-boot',
  info: 'term-info',
  pulse: 'term-pulse',
  warn: 'term-warn',
};

export function Telemetry() {
  const [entries, setEntries] = useState<TerminalEntry[]>([]);
  const state = useRef({
    frequency: 1.2,
    samples: [] as number[],
    ch2: [] as number[],
    w: 0,
    h: 0,
    scopeCanvas: null as HTMLCanvasElement | null,
  });

  // Live terminal log: append new hex lines on a cadence set by pulseFrequency.
  useEffect(() => {
    const unsubscribe = engine.subscribe((e) => {
      state.current.frequency = e.params.pulseFrequency;
    });

    const start = Date.now();
    const id = setInterval(() => {
      const ms = Date.now() - start;
      const perTick = 1 + Math.round(state.current.frequency);
      setEntries((prev) => {
        const next = generateEntries(ms, state.current.frequency, perTick);
        return [...next, ...prev].slice(0, MAX_LINES);
      });
    }, 350);

    return () => {
      clearInterval(id);
      unsubscribe();
    };
  }, []);

  // Oscilloscope: push samples on cadence, draw every frame with a fading trail.
  useEffect(() => {
    const canvas = state.current.scopeCanvas;
    if (!canvas) return;

    const resize = () => {
      const dpr = 1;
      canvas.width = Math.max(1, canvas.clientWidth * dpr);
      canvas.height = Math.max(1, 80 * dpr);
      state.current.w = canvas.width;
      state.current.h = canvas.height;
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(canvas.parentElement!);

    const start = Date.now();
    const sampleId = setInterval(() => {
      const ms = Date.now() - start;
      const s = generateScopeSample(ms, state.current.frequency);
      state.current.samples.push(s.ch1);
      state.current.ch2.push(s.ch2);
      if (state.current.samples.length > 240) state.current.samples.shift();
      if (state.current.ch2.length > 240) state.current.ch2.shift();
    }, 90);

    let raf = 0;
    const draw = () => {
      renderScope(canvas, state.current);
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);

    return () => {
      cancelAnimationFrame(raf);
      clearInterval(sampleId);
      ro.disconnect();
    };
  }, []);

  return (
    <section className="panel zone-telemetry">
      <h2 className="panel-title">Телеметрия · Terminal</h2>
      <div className="telemetry-layout">
        <div className="terminal" aria-label="Терминал телеметрии">
          {entries.map((e, i) => (
            <div key={i} className={`term-line ${LEVEL_CLASS[e.level]}`}>
              {e.time} {e.source} · {e.level.toUpperCase()} · {e.hex} · {e.value.toFixed(3)}
            </div>
          ))}
        </div>
        <div className="scope-wrap">
          <h2 className="panel-title" style={{ padding: '0', marginBottom: '4px' }}>Осциллограф</h2>
          <canvas className="scope-canvas" ref={(el) => { state.current.scopeCanvas = el; }} />
          <div className="scope-legend">
            <span style={{ color: 'var(--cyan)' }}>CH1 · импульсы</span>
            <span style={{ color: 'var(--magenta)' }}>CH2 · энергия ядра</span>
          </div>
        </div>
      </div>
    </section>
  );
}

/** Draw two Bezier channels with a fading trail onto the scope canvas. */
function renderScope(canvas: HTMLCanvasElement, s: {
  w: number;
  h: number;
  samples: number[];
  ch2: number[];
}): void {
  const c = canvas.getContext('2d')!;

  const { w, h } = s;
  c.clearRect(0, 0, w, h);

  // Grid.
  c.strokeStyle = 'rgba(0,240,255,0.08)';
  c.lineWidth = 1;
  for (let gx = 0; gx <= w; gx += w / 12) {
    c.beginPath();
    c.moveTo(gx, 0);
    c.lineTo(gx, h);
    c.stroke();
  }
  for (let gy = 0; gy <= h; gy += h / 4) {
    c.beginPath();
    c.moveTo(0, gy);
    c.lineTo(w, gy);
    c.stroke();
  }

  const mid = h / 2;
  const amp = h * 0.36;

  function curve(values: number[], color: string) {
    if (values.length < 2) return;
    const n = values.length;
    c.strokeStyle = color;
    c.lineWidth = 2;
    c.beginPath();
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1)) * w;
      const y = mid - values[i] * amp;
      if (i === 0) c.moveTo(x, y);
      else {
        const px = ((i - 1) / (n - 1)) * w;
        const py = mid - values[i - 1] * amp;
        const cx = (px + x) / 2;
        c.quadraticCurveTo(cx, py, x, y);
      }
    }
    c.stroke();
  }

  curve(s.samples, 'rgba(0,240,255,0.9)');
  curve(s.ch2, 'rgba(255,0,85,0.8)');
}
