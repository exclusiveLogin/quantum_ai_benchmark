/**
 * Сцена: свои повороты X/Y/Z, перспектива, морфинг, курсор и ударная волна.
 * Канва не пересоздаётся — параметры читаются каждый кадр из моста.
 */

import { hueRgb, rgbCss, themeInk } from './color';
import { live } from './live';
import type { ClusterFrame, SceneBridge } from './types';
import { buildCloud, keepLink, type Cloud } from './topologies';

const CURSOR_R = 160;
const CURSOR_F = 5200;
const SPRING = 3.4;
const DAMP = 3.7;

function easeInOut(t: number): number {
  const x = Math.min(1, Math.max(0, t));
  return x < 0.5 ? 4 * x * x * x : 1 - ((-2 * x + 2) ** 3) / 2;
}

interface Wave {
  x: number;
  y: number;
  t0: number;
}

export class SceneEngine {
  private raf = 0;

  private cloud: Cloud | null = null;

  private from: Float32Array | null = null;

  private to: Float32Array | null = null;

  private morph = 1;

  private morphDur = 0.85;

  private topology = '';

  private count = 0;

  private yaw = 0.55;

  private pitch = 0.42;

  private ox = new Float32Array(0);

  private oy = new Float32Array(0);

  private vx = new Float32Array(0);

  private vy = new Float32Array(0);

  private pointer = { x: 0, y: 0, inside: false };

  private waves: Wave[] = [];

  private last = 0;

  private time = 0;

  private peaks = new Float32Array(0);

  private readonly canvas: HTMLCanvasElement;

  private readonly getBridge: () => SceneBridge;

  constructor(canvas: HTMLCanvasElement, getBridge: () => SceneBridge) {
    this.canvas = canvas;
    this.getBridge = getBridge;
    this.onMove = this.onMove.bind(this);
    this.onLeave = this.onLeave.bind(this);
    this.onDown = this.onDown.bind(this);
  }

  start(): void {
    this.canvas.addEventListener('pointermove', this.onMove);
    this.canvas.addEventListener('pointerleave', this.onLeave);
    this.canvas.addEventListener('pointerdown', this.onDown);
    this.last = performance.now();
    this.tick = this.tick.bind(this);
    this.raf = requestAnimationFrame(this.tick);
  }

  stop(): void {
    cancelAnimationFrame(this.raf);
    this.canvas.removeEventListener('pointermove', this.onMove);
    this.canvas.removeEventListener('pointerleave', this.onLeave);
    this.canvas.removeEventListener('pointerdown', this.onDown);
  }

  private onMove(e: PointerEvent): void {
    const p = this.local(e);
    this.pointer.x = p.x;
    this.pointer.y = p.y;
    this.pointer.inside = true;
  }

  private onLeave(): void {
    this.pointer.inside = false;
  }

  private onDown(e: PointerEvent): void {
    const p = this.local(e);
    this.pointer.x = p.x;
    this.pointer.y = p.y;
    this.pointer.inside = true;
    this.waves.push({ x: p.x, y: p.y, t0: this.time });
  }

  private local(e: PointerEvent): { x: number; y: number } {
    const r = this.canvas.getBoundingClientRect();
    const sx = r.width > 0 ? this.canvas.width / r.width : 1;
    const sy = r.height > 0 ? this.canvas.height / r.height : 1;
    return { x: (e.clientX - r.left) * sx, y: (e.clientY - r.top) * sy };
  }

  private syncCloud(bridge: SceneBridge): void {
    if (this.cloud && this.topology === bridge.topologyId && this.count === bridge.particleCount) {
      this.morphDur = Math.max(0.2, bridge.morphMs / 1000);
      return;
    }
    const next = buildCloud(bridge.topologyId, bridge.particleCount);
    const resampled = this.resample(next.n);
    this.from = resampled ?? next.xyz.slice();
    this.to = next.xyz;
    this.cloud = next;
    this.morph = resampled ? 0 : 1;
    this.morphDur = Math.max(0.2, bridge.morphMs / 1000);
    this.topology = bridge.topologyId;
    this.count = bridge.particleCount;
    this.resizeDyn(next.n);
  }

  /** Текущая поза, пересчитанная на новое число частиц (морфинг не прыгает). */
  private resample(n: number): Float32Array | null {
    if (!this.cloud || !this.from || !this.to) return null;
    const out = new Float32Array(n * 3);
    const t = easeInOut(this.morph);
    const oldN = this.cloud.n;
    for (let i = 0; i < n; i += 1) {
      const u = n === 1 ? 0 : i / (n - 1);
      const j = Math.min(oldN - 1, Math.round(u * (oldN - 1)));
      const j3 = j * 3;
      const i3 = i * 3;
      out[i3] = this.from[j3] + (this.to[j3] - this.from[j3]) * t;
      out[i3 + 1] = this.from[j3 + 1] + (this.to[j3 + 1] - this.from[j3 + 1]) * t;
      out[i3 + 2] = this.from[j3 + 2] + (this.to[j3 + 2] - this.from[j3 + 2]) * t;
    }
    return out;
  }

  private resizeDyn(n: number): void {
    this.ox = new Float32Array(n);
    this.oy = new Float32Array(n);
    this.vx = new Float32Array(n);
    this.vy = new Float32Array(n);
  }

  private tick(now: number): void {
    const dt = Math.min(0.05, Math.max(0.001, (now - this.last) / 1000));
    this.last = now;
    this.time += dt;
    const bridge = this.getBridge();
    this.syncCloud(bridge);
    if (this.morph < 1) this.morph = Math.min(1, this.morph + dt / this.morphDur);
    this.pitch += (bridge.targetPitch - this.pitch) * (1 - Math.exp(-dt * 2.6));
    this.yaw += bridge.speed * dt * 0.38;
    this.integrate(dt);
    this.draw(bridge);
    this.raf = requestAnimationFrame(this.tick);
  }

  private rest(i: number): [number, number, number] {
    const t = easeInOut(this.morph);
    const f = this.from as Float32Array;
    const to = this.to as Float32Array;
    const i3 = i * 3;
    return [
      f[i3] + (to[i3] - f[i3]) * t,
      f[i3 + 1] + (to[i3 + 1] - f[i3 + 1]) * t,
      f[i3 + 2] + (to[i3 + 2] - f[i3 + 2]) * t,
    ];
  }

  private integrate(dt: number): void {
    const cloud = this.cloud;
    if (!cloud) return;
    const dpr = this.canvas.width / Math.max(1, this.canvas.getBoundingClientRect().width);
    const R = CURSOR_R * dpr;
    const n = cloud.n;
    const proj = this.project.bind(this);
    for (let i = 0; i < n; i += 1) {
      const [x, y, z] = this.rest(i);
      const p = proj(x, y, z);
      p.sx += this.ox[i];
      p.sy += this.oy[i];
      let fx = 0;
      let fy = 0;
      if (this.pointer.inside) {
        const dx = p.sx - this.pointer.x;
        const dy = p.sy - this.pointer.y;
        const dist = Math.hypot(dx, dy);
        if (dist < R && dist > 0.8) {
          const mag = ((1 - dist / R) ** 2) * (CURSOR_F * dpr) / dist;
          fx += (dx / dist) * mag;
          fy += (dy / dist) * mag;
        }
      }
      for (let w = 0; w < this.waves.length; w += 1) {
        const wave = this.waves[w];
        const age = this.time - wave.t0;
        if (age < 0 || age > 1) continue;
        const radius = age * Math.min(this.canvas.width, this.canvas.height) * 0.46;
        const dx = p.sx - wave.x;
        const dy = p.sy - wave.y;
        const dist = Math.hypot(dx, dy) || 0.001;
        const band = Math.abs(dist - radius);
        const width = 34 * dpr;
        if (band < width) {
          const mag = (1 - band / width) * (1 - age) * 900 * dpr;
          fx += (dx / dist) * mag;
          fy += (dy / dist) * mag;
        }
      }
      const ax = -SPRING * this.ox[i] - DAMP * this.vx[i] + fx;
      const ay = -SPRING * this.oy[i] - DAMP * this.vy[i] + fy;
      this.vx[i] += ax * dt;
      this.vy[i] += ay * dt;
      this.ox[i] += this.vx[i] * dt;
      this.oy[i] += this.vy[i] * dt;
    }
    this.waves = this.waves.filter((w) => this.time - w.t0 < 1.05);
  }

  private project(x: number, y: number, z: number): { sx: number; sy: number; zCam: number; xCam: number; yCam: number; persp: number } {
    const cy = Math.cos(this.yaw);
    const sy = Math.sin(this.yaw);
    const x1 = x * cy + z * sy;
    const z1 = -x * sy + z * cy;
    const cp = Math.cos(this.pitch);
    const sp = Math.sin(this.pitch);
    const y2 = y * cp - z1 * sp;
    const z2 = y * sp + z1 * cp;
    const zCam = 4.15 - z2;
    const persp = 3.05 / zCam;
    const w = this.canvas.width;
    const h = this.canvas.height;
    const s = Math.min(w, h) * 0.36;
    return {
      sx: w / 2 + x1 * persp * s,
      sy: h / 2 - y2 * persp * s,
      zCam,
      xCam: x1,
      yCam: y2,
      persp,
    };
  }

  private draw(bridge: SceneBridge): void {
    const cloud = this.cloud;
    const ctx = this.canvas.getContext('2d');
    if (!cloud || !ctx) return;
    this.fit();
    const w = this.canvas.width;
    const h = this.canvas.height;
    const theme = bridge.theme;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = theme === 'dark' ? '#07090e' : '#e7eef6';
    ctx.fillRect(0, 0, w, h);
    const accent = themeInk(bridge.accent, theme);
    const glow = ctx.createRadialGradient(w / 2, h / 2, 10, w / 2, h / 2, Math.max(w, h) * 0.62);
    glow.addColorStop(0, rgbCss(accent, theme === 'dark' ? 0.1 : 0.05));
    glow.addColorStop(1, rgbCss(accent, 0));
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, h);

    const n = cloud.n;
    const nodeCount = Math.max(1, bridge.hues.length);
    const selected = new Set(bridge.selected);
    const hasSel = selected.size > 0;
    const tint = bridge.sceneTint ? themeInk(bridge.sceneTint, theme) : accent;
    const pts: { sx: number; sy: number; zCam: number; xCam: number; yCam: number; persp: number; node: number }[] = [];
    let zMin = Infinity;
    let zMax = -Infinity;
    for (let i = 0; i < n; i += 1) {
      const [x, y, z] = this.rest(i);
      const p = this.project(x, y, z);
      p.sx += this.ox[i];
      p.sy += this.oy[i];
      const node = Math.min(nodeCount - 1, Math.floor((i * nodeCount) / n));
      pts.push({ ...p, node });
      if (p.zCam < zMin) zMin = p.zCam;
      if (p.zCam > zMax) zMax = p.zCam;
    }
    const span = Math.max(1e-4, zMax - zMin);
    const bands = bridge.bandsPerNode;
    const bins = new Float32Array(nodeCount * bands);
    const order = pts.map((_, i) => i).sort((a, b) => pts[b].zCam - pts[a].zCam);

    const linkTotal = cloud.links.length / 2;
    ctx.lineCap = 'round';
    ctx.shadowBlur = 0;
    for (let e = 0; e < linkTotal; e += 1) {
      if (!keepLink(e, linkTotal, bridge.density)) continue;
      const i = cloud.links[e * 2];
      const j = cloud.links[e * 2 + 1];
      const a = pts[i];
      const b = pts[j];
      const kind = cloud.linkKind[e] ?? 0;
      const focus = hasSel && (selected.has(a.node) || selected.has(b.node));
      const phase = e * 0.37;
      const flick = 0.62 + 0.38 * Math.sin(this.time * 0.85 + phase);
      let alpha: number;
      let width: number;
      let color: [number, number, number];
      if (focus) {
        const hue = bridge.hues[selected.has(a.node) ? a.node : b.node] ?? 196;
        color = hueRgb(hue, theme);
        const pulse = 0.5 + 0.5 * Math.sin(this.time * 2.4 + phase);
        alpha = (0.16 + 0.22 * pulse) * (theme === 'light' ? 1.5 : 1);
        width = 1.25;
      } else {
        color = tint;
        alpha = (kind === 4 ? 0.28 + 0.22 * Math.sin(this.time * 7 + phase) : 0.22) * flick;
        if (kind === 3) alpha *= 0.7;
        if (hasSel) alpha *= 0.38;
        if (theme === 'light') alpha = Math.min(0.92, alpha * 2.8);
        width = kind === 2 ? 0.9 : 0.75;
      }
      const g = ctx.createLinearGradient(a.sx, a.sy, b.sx, b.sy);
      g.addColorStop(0, rgbCss(color, alpha));
      g.addColorStop(0.5, rgbCss(color, alpha * 0.08));
      g.addColorStop(1, rgbCss(color, alpha));
      ctx.strokeStyle = g;
      ctx.lineWidth = width;
      ctx.setLineDash(focus ? [6, 7] : []);
      if (focus) {
        ctx.lineDashOffset = -this.time * 22;
        ctx.shadowBlur = theme === 'dark' ? 6 : 0;
        ctx.shadowColor = rgbCss(color, 0.45);
      } else {
        ctx.shadowBlur = 0;
      }
      ctx.beginPath();
      ctx.moveTo(a.sx, a.sy);
      ctx.lineTo(b.sx, b.sy);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.shadowBlur = 0;
    }

    const sums = Array.from({ length: nodeCount }, () => ({
      c: 0, sx: 0, sy: 0, xx: 0, yy: 0, xy: 0,
    }));
    for (let k = 0; k < order.length; k += 1) {
      const i = order[k];
      const p = pts[i];
      const closeness = 1 - (p.zCam - zMin) / span;
      const bin = Math.min(bands - 1, Math.max(0, Math.floor(closeness * bands)));
      bins[p.node * bands + (bands - 1 - bin)] += 1;
      const bucket = sums[p.node];
      bucket.c += 1;
      bucket.sx += p.xCam;
      bucket.sy += p.yCam;
      bucket.xx += p.xCam * p.xCam;
      bucket.yy += p.yCam * p.yCam;
      bucket.xy += p.xCam * p.yCam;
      const sel = selected.has(p.node);
      const pulse = 0.78 + 0.22 * Math.sin(this.time * bridge.pulseHz * Math.PI * 2 + i * 0.2);
      const shade = cloud.shade[i] ?? 1;
      const color = sel ? hueRgb(bridge.hues[p.node] ?? 196, theme) : accent;
      const alpha = (sel ? 0.95 : hasSel ? 0.38 : 0.72) * pulse * (0.45 + shade * 0.55);
      const body = color;
      if (sel) {
        const breath = 1 + 0.08 * Math.sin(this.time * (0.7 + bridge.speed * 0.25) * Math.PI * 2);
        const rad = (7 + closeness * 6) * breath;
        const g = ctx.createRadialGradient(p.sx, p.sy, 0, p.sx, p.sy, rad);
        g.addColorStop(0, rgbCss(body, theme === 'dark' ? 0.42 : 0.28));
        g.addColorStop(1, rgbCss(body, 0));
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(p.sx, p.sy, rad, 0, Math.PI * 2);
        ctx.fill();
      }
      const size = sel ? 2.4 + closeness * 1.4 : 1.15 + closeness * 1.15;
      ctx.fillStyle = rgbCss(body, theme === 'light' ? 1 : Math.min(1, alpha));
      ctx.fillRect(p.sx - size / 2, p.sy - size / 2, size, size);
    }

    this.drawCursor(ctx, accent, theme);
    this.drawWaves(ctx, accent, theme);
    this.publish(bridge, bins, sums, nodeCount, bands);
  }

  private drawCursor(ctx: CanvasRenderingContext2D, accent: [number, number, number], theme: 'dark' | 'light'): void {
    if (!this.pointer.inside) return;
    const dpr = this.canvas.width / Math.max(1, this.canvas.getBoundingClientRect().width);
    const R = CURSOR_R * dpr;
    const g = ctx.createRadialGradient(this.pointer.x, this.pointer.y, R * 0.2, this.pointer.x, this.pointer.y, R);
    g.addColorStop(0, rgbCss(accent, theme === 'dark' ? 0.08 : 0.05));
    g.addColorStop(0.72, rgbCss(accent, theme === 'dark' ? 0.1 : 0.07));
    g.addColorStop(1, rgbCss(accent, 0));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(this.pointer.x, this.pointer.y, R, 0, Math.PI * 2);
    ctx.fill();
  }

  private drawWaves(ctx: CanvasRenderingContext2D, accent: [number, number, number], theme: 'dark' | 'light'): void {
    const dpr = this.canvas.width / Math.max(1, this.canvas.getBoundingClientRect().width);
    for (let i = 0; i < this.waves.length; i += 1) {
      const wave = this.waves[i];
      const age = this.time - wave.t0;
      if (age < 0 || age > 1) continue;
      const radius = age * Math.min(this.canvas.width, this.canvas.height) * 0.46;
      const inner = Math.max(0, radius - 26 * dpr);
      const g = ctx.createRadialGradient(wave.x, wave.y, inner, wave.x, wave.y, radius + 18 * dpr);
      const a = (1 - age) * (theme === 'dark' ? 0.28 : 0.22);
      g.addColorStop(0, rgbCss(accent, 0));
      g.addColorStop(0.55, rgbCss(accent, a));
      g.addColorStop(1, rgbCss(accent, 0));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(wave.x, wave.y, radius + 18 * dpr, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  private publish(
    bridge: SceneBridge,
    bins: Float32Array,
    sums: { c: number; sx: number; sy: number; xx: number; yy: number; xy: number }[],
    nodeCount: number,
    bands: number,
  ): void {
    if (this.peaks.length !== bins.length) this.peaks = new Float32Array(bins.length);
    let maxBin = 1;
    for (let i = 0; i < bins.length; i += 1) if (bins[i] > maxBin) maxBin = bins[i];
    const norm = new Float32Array(bins.length);
    for (let i = 0; i < bins.length; i += 1) {
      norm[i] = bins[i] / maxBin;
      if (norm[i] > this.peaks[i]) this.peaks[i] = norm[i];
      else this.peaks[i] *= 0.985;
    }
    const selected = new Set(bridge.selected);
    let energySum = 0;
    const clusters: ClusterFrame[] = [];
    for (let k = 0; k < nodeCount; k += 1) {
      const s = sums[k];
      const c = Math.max(1, s.c);
      const cx = s.sx / c;
      const cy = s.sy / c;
      const varx = Math.max(0, s.xx / c - cx * cx);
      const vary = Math.max(0, s.yy / c - cy * cy);
      const cov = s.xy / c - cx * cy;
      const tr = varx + vary;
      const det = varx * vary - cov * cov;
      const disc = Math.sqrt(Math.max(0, (tr * tr) / 4 - det));
      const l1 = Math.max(0, tr / 2 + disc);
      const l2 = Math.max(0, tr / 2 - disc);
      const energy = (bridge.loads[k] ?? 0) * (bridge.voltages[k] ?? 0) * s.c;
      energySum += energy;
      clusters.push({
        cx,
        cy,
        angle: 0.5 * Math.atan2(2 * cov, varx - vary),
        major: Math.sqrt(l1),
        minor: Math.sqrt(l2),
        energy,
        count: s.c,
        hue: bridge.hues[k] ?? 196,
        selected: selected.has(k),
      });
    }
    live.frame = {
      bins: norm,
      peaks: this.peaks,
      clusters,
      energySum,
      nodeCount,
      bandCount: nodeCount * bands,
      selectedCount: selected.size,
      time: this.time,
      speed: bridge.speed,
    };
  }

  private fit(): void {
    const r = this.canvas.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(2, Math.floor(r.width * dpr));
    const h = Math.max(2, Math.floor(r.height * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
  }
}
