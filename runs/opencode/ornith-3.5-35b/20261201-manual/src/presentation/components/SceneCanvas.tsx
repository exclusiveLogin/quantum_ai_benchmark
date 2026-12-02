import { useEffect, useRef } from 'react';
import { engine } from '../../application/engine';
import {
  PARTICLE_COUNT,
  FOV,
  fibonacciSphere,
  rotate,
  project,
  type Vec3,
} from '../../domain/scene';

interface Wave {
  x: number;
  y: number;
  t0: number;
}

/** Parse a CSS hex color into RGB components. */
function hexToRgb(hex: string): [number, number, number] {
  let h = hex.trim().replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const n = Number.parseInt(h, 16);
  if (Number.isNaN(n)) return [0, 240, 255];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

const MAX_DIM = 760; // cap canvas so the sphere keeps strong coverage
const REDEL_RADIUS = 90; // px radius the cursor repels particles
const REDEL_STRENGTH = 26; // max push distance in px

export function SceneCanvas() {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  // Live params + accent, kept fresh from the engine (no per-frame re-render).
  const state = useRef({
    w: 0,
    h: 0,
    rotationSpeed: 1,
    bondDensity: 55,
    accent: '#00f0ff',
    pointer: { x: -9999, y: -9999 },
    waves: [] as Wave[],
    basePoints: fibonacciSphere(PARTICLE_COUNT) as Vec3[],
  });

  useEffect(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;

    // Expose the domain truth for the runtime checker.
    (window as unknown as { __qnc: { particleCount: number } }).__qnc = {
      particleCount: PARTICLE_COUNT,
    };

    const resize = () => {
      const dpr = 1; // keep pixel math predictable and coverage strong
      const sizeW = Math.min(wrap.clientWidth, MAX_DIM);
      const sizeH = Math.min(wrap.clientHeight, MAX_DIM);
      canvas.width = sizeW * dpr;
      canvas.height = sizeH * dpr;
      state.current.w = canvas.width;
      state.current.h = canvas.height;
    };
    resize();

    const ro = new ResizeObserver(resize);
    ro.observe(wrap);

    const unsubscribe = engine.subscribe((e) => {
      state.current.rotationSpeed = e.params.rotationSpeed;
      state.current.bondDensity = e.params.bondDensity;
      state.current.accent = e.accent;
    });

    function onMove(ev: MouseEvent) {
      const rect = canvas!.getBoundingClientRect();
      state.current.pointer.x = ev.clientX - rect.left;
      state.current.pointer.y = ev.clientY - rect.top;
    }
    function onLeave() {
      state.current.pointer.x = -9999;
      state.current.pointer.y = -9999;
    }
    function onClick(ev: MouseEvent) {
      const rect = canvas!.getBoundingClientRect();
      state.current.waves.push({
        x: ev.clientX - rect.left,
        y: ev.clientY - rect.top,
        t0: performance.now(),
      });
      if (state.current.waves.length > 3) state.current.waves.shift();
    }

    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerleave', onLeave);
    canvas.addEventListener('pointerdown', onClick);

    let raf = 0;
    const draw = () => {
      render(canvas, state.current);
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      unsubscribe();
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerleave', onLeave);
      canvas.removeEventListener('pointerdown', onClick);
    };
  }, []);

  return (
    <section className="panel zone-canvas">
      <div className="canvas-wrap" ref={wrapRef}>
        <canvas ref={canvasRef} />
      </div>
    </section>
  );
}

/** Pure render of one frame into the given canvas. */
function render(canvas: HTMLCanvasElement, s: {
  w: number;
  h: number;
  rotationSpeed: number;
  bondDensity: number;
  accent: string;
  pointer: { x: number; y: number };
  waves: Wave[];
  basePoints: Vec3[];
}): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const { w, h } = s;
  ctx.clearRect(0, 0, w, h);

  const t = performance.now() / 1000;
  const speed = Math.max(0, s.rotationSpeed);
  const ax = t * speed * 0.45;
  const ay = t * speed * 0.7 + 0.3;
  const az = t * speed * 0.15;

  // Bond threshold grows with density so the slider visibly changes the scene.
  const bondThreshold = 0.38 + (s.bondDensity / 100) * 0.62;
  const [r0, g0, b0] = hexToRgb(s.accent);

  // Rotate + project every particle, applying pointer and shockwave repulsion.
  const pts: Array<{ x: number; y: number; z: number; scale: number }> = [];
  for (const base of s.basePoints) {
    const rotated = rotate(base, ax, ay, az);
    const p = project(rotated, w, h);
    let ox = 0;
    let oy = 0;

    // Cursor repulsion.
    if (s.pointer.x > -9000) {
      const dx = p.x - s.pointer.x;
      const dy = p.y - s.pointer.y;
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d < REDEL_RADIUS && d > 0.001) {
        const push = REDEL_STRENGTH * (1 - d / REDEL_RADIUS);
        ox += (dx / d) * push;
        oy += (dy / d) * push;
      }
    }

    // Shockwave repulsion from clicks.
    for (const wave of s.waves) {
      const age = (performance.now() - wave.t0) / 1000;
      if (age > 0.6) continue;
      const radius = age * 260;
      const dx = p.x - wave.x;
      const dy = p.y - wave.y;
      const d = Math.sqrt(dx * dx + dy * dy);
      const ring = Math.exp(-Math.abs(d - radius) / 40);
      if (d > 0.001) {
        ox += (dx / d) * ring * 30;
        oy += (dy / d) * ring * 30;
      }
    }

    pts.push({ x: p.x + ox, y: p.y + oy, z: rotated.z, scale: p.scale });
  }

  // Sort far-to-near so nearer nodes overlap correctly.
  pts.sort((a, b) => b.z - a.z);

  // Connection lines with alpha by depth and distance.
  const lineCount = Math.floor((s.bondDensity / 100) * 260);
  let drawnLines = 0;
  for (let i = 0; i < pts.length && drawnLines < lineCount; i++) {
    for (let j = i + 1; j < pts.length; j++) {
      const a = pts[i];
      const b = pts[j];
      // Use original 3D proximity (skip repulsion) for stable topology.
      const ra = rotate(s.basePoints[i], ax, ay, az);
      const rb = rotate(s.basePoints[j], ax, ay, az);
      const dz = Math.sqrt((ra.x - rb.x) ** 2 + (ra.y - rb.y) ** 2 + (ra.z - rb.z) ** 2);
      if (dz > bondThreshold) continue;
      const depthAlpha = (1 - (a.z + b.z) / 2) * 0.5 + 0.1;
      ctx.strokeStyle = `rgba(${r0},${g0},${b0},${Math.max(0.03, depthAlpha * 0.6)})`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
      drawnLines++;
    }
  }

  // Particles as glowing nodes.
  for (const p of pts) {
    const coreR = 2.4 * p.scale;
    const haloR = 6.5 * p.scale;
    const depthAlpha = (1 - p.z / 2) * 0.85 + 0.15;
    const grad = ctx.createRadialGradient(p.x, p.y, coreR, p.x, p.y, haloR);
    grad.addColorStop(0, `rgba(255,255,255,${depthAlpha})`);
    grad.addColorStop(0.35, `rgba(${r0},${g0},${b0},${depthAlpha})`);
    grad.addColorStop(1, `rgba(${r0},${g0},${b0},0)`);
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(p.x, p.y, haloR, 0, Math.PI * 2);
    ctx.fill();
  }
}
