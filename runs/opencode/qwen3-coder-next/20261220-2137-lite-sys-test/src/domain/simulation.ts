import {
  generateTopology,
  rotateX,
  rotateY,
  rotateZ,
  generateLinks,
  TOPOLOGY_CONFIGS,
  nodeHue,
  NODE_COUNT,
} from './engine';
import type { SimulationParams, Particle, Link, TopologyId } from './types';
import { core } from '../data/core';

const MAX_LINKS_PER_NODE = 5;
const LINK_CUTOFF_DEFAULT = 0.42;
const MORPH_MS = core.morphMs; // ~0.85 s ease-in-out per spec

// Scene projection constants (shared by update physics + draw).
const SCENE_RADIUS = 0.30; // base radius in px for |coord| = 1
const FOV = 2.4;

// Cursor / shockwave interaction (screen pixels, damped spring back).
const CURSOR_RADIUS_PX = 160;
const WAVE_SPEED_PX = 620;
const WAVE_LIFE_S = 1.0;
const SPRING_W0 = 11;
const SPRING_ZETA = 0.72;
const OFFSET_LIMIT_PX = 240;

/** ease-in-out for the topology morph (~0.85 s). */
function easeInOut(t: number): number {
  return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
}

function cloneParticles(ps: Particle[]): Particle[] {
  return ps.map((p) => ({ ...p }));
}

/**
 * Scene engine. Owns the particle cloud, its rotation + perspective camera,
 * the topology morph, cursor repulsion and the shockwave. The engine never
 * recreates itself on param change — setters mutate state in place so selection
 * and sliders stay live.
 */
export class Simulation {
  private particles: Particle[];
  private fromParticles: Particle[] | null = null;
  private toParticles: Particle[];
  private morphStart = 0;
  private morphing = false;

  private params: SimulationParams;
  private links: Link[] = [];
  private frameCount = 0;
  private waves: Wave[] = [];

  // Screen-pixel offset (per particle index) from cursor repulsion + shockwave.
  // Physics is integrated in update(); draw() adds the offset after projection,
  // so the base geometry (and the instrument snapshot) stays untouched.
  private offX: number[] = [];
  private offY: number[] = [];
  private velX: number[] = [];
  private velY: number[] = [];
  private cursorActive = false;

  // Engine clock (seconds) for waves + pulse + frame-rate independent physics.
  private time = 0;
  private lastNow = 0;

  // Camera: current rotation (radians) + per-topology target it eases toward.
  private camRotX = 0;
  private camRotY = 0;
  private camRotZ = 0;
  private camTargetX = 0;
  private camTargetZ = 0;

  // Node hues (from data) so a selected cluster lights in its node's colour.
  private nodeHues: number[] = [];

  constructor(particleCount = 150, topology: string = 'sphere') {
    const id = (topology || 'sphere') as TopologyId;
    this.toParticles = generateTopology(id, particleCount);
    this.particles = cloneParticles(this.toParticles);

    this.params = {
      particleCount,
      topology: id,
      rotationSpeed: 1.0,
      linkDensity: 0.55,
      pulseHz: 1.2,
      cursorX: 0,
      cursorY: 0,
      cursorDistance: 1000,
      nodeSelection: [],
      selectedOnlyGlow: true,
    };

    for (let i = 0; i < NODE_COUNT; i++) this.nodeHues[i] = nodeHue(i);

    this.applyCamera(id);
    this.links = generateLinks(this.particles, this.linkCutoff(), MAX_LINKS_PER_NODE);
    this.resetOffsets();
  }

  /**
   * Proximity radius for links. Default is 0.42, but at low particle counts
   * (e.g. 60 on the unit sphere) the nearest neighbours sit farther apart than
   * that and the net would vanish, so the cutoff grows just enough to keep a
   * sparse local net. Long chords through the scene never appear: the radius
   * scales with the mean spacing (~1/sqrt(n / 4π)).
   */
  private linkCutoff(): number {
    const spacing = Math.sqrt((4 * Math.PI) / Math.max(1, this.params.particleCount));
    return Math.max(LINK_CUTOFF_DEFAULT, 1.5 * spacing);
  }

  /** Set the per-node hues from the data layer (keeps selection colour in sync). */
  setNodeHues(hues: number[]): void {
    this.nodeHues = hues.slice(0, NODE_COUNT);
  }

  private nodeHueOf(index: number): number {
    return this.nodeHues[index] ?? nodeHue(index);
  }

  private applyCamera(id: TopologyId): void {
    const cfg = (TOPOLOGY_CONFIGS as Record<TopologyId, { cameraTiltX?: number; cameraTiltY?: number }>)[id] || {};
    this.camTargetX = cfg.cameraTiltX ?? 0;
    this.camTargetZ = 0;
  }

  private resetOffsets(): void {
    this.offX = new Array(this.particles.length).fill(0);
    this.offY = new Array(this.particles.length).fill(0);
    this.velX = new Array(this.particles.length).fill(0);
    this.velY = new Array(this.particles.length).fill(0);
  }

  /** Start a smooth morph to another topology (~MORPH_MS, ease-in-out). */
  morphTo(topology: TopologyId): void {
    if (this.params.topology === topology) return;
    const from = cloneParticles(this.particles);
    const to = generateTopology(topology, this.params.particleCount);
    this.fromParticles = from;
    this.toParticles = to;
    this.params.topology = topology;
    this.applyCamera(topology);
    this.morphStart = performance.now();
    this.morphing = true;
    // Links must describe the DESTINATION figure, not the shape we leave:
    // building them from `to` makes the net match the topology as soon as the
    // morph settles (previously links were built from the old shape and never
    // rebuilt, so a switched figure looked wrong while a count change, which
    // rebuilds synchronously, looked right).
    this.links = generateLinks(to, this.linkCutoff(), MAX_LINKS_PER_NODE);
    this.resetOffsets();
  }

  /**
   * One physics step. `width`/`height` are the canvas buffer size in px — the
   * cursor and waves live in the same pixel space as the projection, so both
   * the reticle and the pushes land exactly under the pointer / click.
   */
  update(width: number = 600, height: number = 450): void {
    this.frameCount++;
    const now = performance.now();
    if (this.lastNow === 0) this.lastNow = now;
    const dt = Math.min(0.05, Math.max(0.0001, (now - this.lastNow) / 1000));
    this.lastNow = now;
    this.time += dt;

    // Advance the morph: interpolate base coordinates from -> to.
    if (this.morphing && this.fromParticles) {
      const t = Math.min(1, (now - this.morphStart) / MORPH_MS);
      const e = easeInOut(t);
      const from = this.fromParticles;
      const to = this.toParticles;
      for (let i = 0; i < this.particles.length; i++) {
        const p = this.particles[i];
        p.baseX = from[i].baseX + (to[i].baseX - from[i].baseX) * e;
        p.baseY = from[i].baseY + (to[i].baseY - from[i].baseY) * e;
        p.baseZ = from[i].baseZ + (to[i].baseZ - from[i].baseZ) * e;
      }
      if (t >= 1) {
        this.morphing = false;
        this.fromParticles = null;
      }
    }

    // Camera: continuous self-spin around Y + ease toward the topology tilt.
    const tiltK = Math.min(1, dt * 2.4);
    this.camRotY += this.params.rotationSpeed * dt * 0.55;
    this.camRotX += (this.camTargetX - this.camRotX) * tiltK;
    this.camRotZ += (this.camTargetZ - this.camRotZ) * tiltK;

    const pulse = 0.5 + 0.5 * Math.sin(this.time * this.params.pulseHz * Math.PI * 2);
    const cx = width / 2;
    const cy = height / 2;
    const R = Math.min(width, height) * SCENE_RADIUS;
    const breathe = 1 + 0.03 * pulse;
    const cursorX = this.params.cursorX;
    const cursorY = this.params.cursorY;

    // Rotate + project every particle, then apply cursor / wave forces in
    // screen pixels and integrate the damped-spring offset.
    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];

      const rx = rotateX(p.baseX, p.baseY, p.baseZ, this.camRotX);
      const ry = rotateY(rx.x, rx.y, rx.z, this.camRotY);
      const rz = rotateZ(ry.x, ry.y, ry.z, this.camRotZ);

      p.x = rz.x * breathe;
      p.y = rz.y * breathe;
      p.z = rz.z;

      // Базовый калибр покоя (1–2 px); выбранная кластерная точка рисуется крупнее
      // и ярче в draw() (×1.6–1.8, свечение, оттенок узла).
      p.size = 1.7;
      p.alpha = 0.85;

      const persp = FOV / Math.max(0.1, FOV - p.z);
      const sx = cx + p.x * R * persp;
      const sy = cy + p.y * R * persp;

      // Cursor repulsion: quadratic falloff to zero at the influence radius.
      if (this.cursorActive) {
        const dx = sx - cursorX;
        const dy = sy - cursorY;
        const d = Math.hypot(dx, dy);
        if (d < CURSOR_RADIUS_PX && d > 0.5) {
          const fall = (1 - d / CURSOR_RADIUS_PX) ** 2;
          const a = 5200 * fall;
          this.velX[i] += (dx / d) * a * dt;
          this.velY[i] += (dy / d) * a * dt;
        }
      }

      // Shockwaves: an expanding ring pushes particles it reaches outward
      // from the click centre; fades out over ~1 s.
      for (const wv of this.waves) {
        const age = this.time - wv.t0;
        if (age < 0 || age > WAVE_LIFE_S) continue;
        const radius = 24 + age * WAVE_SPEED_PX;
        const dx = sx - wv.x;
        const dy = sy - wv.y;
        const d = Math.hypot(dx, dy) || 1;
        const band = 1 - Math.min(1, Math.abs(d - radius) / 70);
        if (band > 0) {
          const push = band * (1 - age / WAVE_LIFE_S) * 7000;
          this.velX[i] += (dx / d) * push * dt;
          this.velY[i] += (dy / d) * push * dt;
        }
      }

      // Damped spring back to the anchor: soft oscillation that dies out.
      this.velX[i] += (-this.offX[i] * SPRING_W0 * SPRING_W0 - 2 * SPRING_ZETA * SPRING_W0 * this.velX[i]) * dt;
      this.velY[i] += (-this.offY[i] * SPRING_W0 * SPRING_W0 - 2 * SPRING_ZETA * SPRING_W0 * this.velY[i]) * dt;
      this.offX[i] = Math.max(-OFFSET_LIMIT_PX, Math.min(OFFSET_LIMIT_PX, this.offX[i] + this.velX[i] * dt));
      this.offY[i] = Math.max(-OFFSET_LIMIT_PX, Math.min(OFFSET_LIMIT_PX, this.offY[i] + this.velY[i] * dt));
    }

    // Retire expired waves.
    if (this.waves.length) {
      this.waves = this.waves.filter((wv) => this.time - wv.t0 <= WAVE_LIFE_S);
    }
  }

  /** Darken a #rrggbb colour toward black. factor=1 keeps it, 0.5 halves each channel. */
  private shade(hex: string, factor: number): string {
    const hex2 = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    return `#${hex2(r * factor)}${hex2(g * factor)}${hex2(b * factor)}`;
  }

  draw(ctx: CanvasRenderingContext2D, width: number, height: number, accentColor: string, isLight: boolean = false): void {
    const cx = width / 2;
    const cy = height / 2;
    const R = Math.min(width, height) * SCENE_RADIUS;

    // Background follows the active theme (светлый — той же семьи, что панели).
    ctx.fillStyle = isLight ? '#f7f9fc' : '#0a0e15';
    ctx.fillRect(0, 0, width, height);

    // Чернила светлой темы — тёмные и сочные (DESIGN): оттенок данных сохраняется,
    // светлота уходит вниз множителем ≈0.42 (канон ≈0.30–0.60).
    const accent = isLight ? this.shade(accentColor, 0.42) : accentColor;

    const project = (x: number, y: number, z: number) => {
      const persp = FOV / Math.max(0.1, FOV - z);
      return { sx: cx + x * R * persp, sy: cy + y * R * persp, persp };
    };

    // Links: short, gradient-transparent (brighter near endpoints, quieter in
    // mid-flight), each with its own slow flicker phase. Density thins links
    // uniformly using each link's stable seed so the figure is never skewed.
    // Rest links are accent-coloured; links touching a selected node take that
    // node's identity hue, pulse softly and flow as a dashed current.
    const hasSel = this.params.nodeSelection.length > 0;
    const focusInk = (hue: number, a: number) =>
      `hsla(${hue}, ${isLight ? 85 : 100}%, ${isLight ? 38 : 66}%, ${a})`;
    const density = Math.max(0, Math.min(1, this.params.linkDensity));
    const midFactor = isLight ? 0.55 : 0.12;
    ctx.setLineDash([]);
    ctx.lineDashOffset = 0;
    this.links.forEach((link) => {
      if (link.seed >= density) return;
      const pa = this.particles[link.a];
      const pb = this.particles[link.b];
      const A = project(pa.x, pa.y, pa.z);
      const B = project(pb.x, pb.y, pb.z);
      if (A.persp <= 0.1 || B.persp <= 0.1) return;
      const ax = A.sx + this.offX[link.a];
      const ay = A.sy + this.offY[link.a];
      const bx = B.sx + this.offX[link.b];
      const by = B.sy + this.offY[link.b];

      const selA = this.params.nodeSelection.includes(pa.nodeIndex);
      const selB = this.params.nodeSelection.includes(pb.nodeIndex);
      const isFocus = selA || selB;
      const hue = selA ? this.nodeHueOf(pa.nodeIndex) : this.nodeHueOf(pb.nodeIndex);

      const flick = 0.72 + 0.28 * Math.sin(this.time * (0.5 + link.seed * 1.3) + link.phase);
      let endA: number;
      if (isFocus) {
        endA = (isLight ? 0.22 : 0.15) * (1 + 0.27 * (0.5 + 0.5 * Math.sin(this.time * 2.1 + link.seed * 9))) * flick;
      } else {
        // Невыбранные связи притухают (α≈0.3 от покоя), когда есть выбор узла.
        endA = (isLight ? 0.55 : 0.42) * flick * (hasSel ? 0.3 : 1);
      }
      const c = (a: number) => (isFocus ? focusInk(hue, a) : withAlpha(accent, a));

      const grad = ctx.createLinearGradient(ax, ay, bx, by);
      grad.addColorStop(0, c(endA));
      grad.addColorStop(0.5, c(endA * midFactor));
      grad.addColorStop(1, c(endA));
      // Середина связи в светлой теме остаётся видимой (штрих не растворяется).
      ctx.strokeStyle = grad;
      ctx.lineWidth = isFocus ? 1.25 : 0.8;
      ctx.globalAlpha = 1;
      if (isFocus) {
        ctx.setLineDash([6, 7]);
        ctx.lineDashOffset = -this.time * 26;
        ctx.shadowBlur = isLight ? 0 : 5;
        ctx.shadowColor = focusInk(hue, 0.5);
      } else {
        ctx.setLineDash([]);
        ctx.lineDashOffset = 0;
        ctx.shadowBlur = 0;
      }

      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx, by);
      ctx.stroke();
    });

    ctx.setLineDash([]);
    ctx.lineDashOffset = 0;
    ctx.globalAlpha = 1;
    ctx.shadowBlur = 0;

    // Particles: the rest scene is painted in the current accent (never the
    // node hue); a selected node's cluster switches to its identity hue, becomes
    // noticeably larger (×1.6–1.8), brighter, with the soft glow. No outline
    // rings anywhere. When a selection exists the rest fades (α≈0.3).
    this.particles.forEach((p, i) => {
      const pr = project(p.x, p.y, p.z);
      const sx = pr.sx + this.offX[i];
      const sy = pr.sy + this.offY[i];
      const selected = this.params.nodeSelection.includes(p.nodeIndex);
      const hue = this.nodeHueOf(p.nodeIndex);
      if (selected) {
        // Выбранный кластер: оттенок узла, крупнее (×1.7±0.08, канон ×1.6–1.8),
        // ярче, мягкое свечение; в светлой теме свечение — тёмная тень.
        const breathe = 1.7 + 0.08 * Math.sin(this.time * 3.1 + i);
        const r = p.size * breathe * pr.persp;
        const ink = `hsla(${hue}, ${isLight ? 85 : 100}%, ${isLight ? 34 : 66}%, ${Math.min(1, pr.persp)})`;
        ctx.fillStyle = ink;
        ctx.shadowBlur = isLight ? 7 : 10;
        ctx.shadowColor = `hsla(${hue}, ${isLight ? 85 : 100}%, ${isLight ? 28 : 66}%, ${isLight ? 0.5 : 0.75})`;
        ctx.beginPath();
        ctx.arc(sx, sy, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.shadowBlur = 0;
      } else {
        const dim = hasSel ? 0.3 : isLight ? 0.9 : 0.85;
        const alpha = Math.min(1, dim * pr.persp);
        ctx.shadowBlur = 0;
        ctx.fillStyle = withAlpha(accent, alpha);
        const r = p.spark ? Math.max(p.size * 1.8, 3.0 * pr.persp) : p.size * pr.persp;
        if (r < 0.2) return;
        ctx.beginPath();
        ctx.arc(sx, sy, r, 0, Math.PI * 2);
        ctx.fill();
      }
    });

    ctx.shadowBlur = 0;

    // Shockwave rings: expanding from the exact click pixel, fading over ~1 s.
    for (const wv of this.waves) {
      const age = this.time - wv.t0;
      if (age < 0 || age > WAVE_LIFE_S) continue;
      const radius = 24 + age * WAVE_SPEED_PX;
      ctx.strokeStyle = accent;
      ctx.lineWidth = 2.5;
      ctx.globalAlpha = Math.max(0, 0.85 * (1 - age / WAVE_LIFE_S));
      ctx.shadowBlur = 4;
      ctx.shadowColor = accent;
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.arc(wv.x, wv.y, radius, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.shadowBlur = 0;
    ctx.globalAlpha = 1;

    // Cursor hint reticle: drawn at the exact pointer pixel (1:1 with the DOM
    // pointer, no projection) so it stays glued to the cursor at any canvas
    // size or resize. Glow keeps it legible over the particle cloud.
    if (this.cursorActive) {
      ctx.shadowBlur = 6;
      ctx.shadowColor = accent;
      ctx.strokeStyle = accent;
      ctx.lineWidth = 2;
      ctx.globalAlpha = 0.85;
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.arc(this.params.cursorX, this.params.cursorY, 26, 0, Math.PI * 2);
      ctx.stroke();
      ctx.shadowBlur = 0;
      ctx.globalAlpha = 1;
    }
  }

  /**
   * Project every particle into the given canvas space for the telemetry
   * widgets. Returns screen x/y (px in that canvas), camera depth z and the
   * node index + selection flag, so the equalizer (depth layers) and locus
   * (cluster moments) read the real scene geometry.
   */
  projectedPoints(cw: number, ch: number): { x: number; y: number; z: number; nodeIndex: number; selected: boolean }[] {
    const cx = cw / 2;
    const cy = ch / 2;
    const R = Math.min(cw, ch) * SCENE_RADIUS;
    const out: { x: number; y: number; z: number; nodeIndex: number; selected: boolean }[] = [];
    for (const p of this.particles) {
      const persp = FOV / Math.max(0.1, FOV - p.z);
      out.push({
        x: cx + p.x * R * persp,
        y: cy + p.y * R * persp,
        z: p.z,
        nodeIndex: p.nodeIndex,
        selected: this.params.nodeSelection.includes(p.nodeIndex),
      });
    }
    return out;
  }

  setTopology(topology: TopologyId): void {
    this.morphTo(topology);
  }

  setRotationSpeed(speed: number): void {
    this.params.rotationSpeed = speed;
  }

  setLinkDensity(density: number): void {
    this.params.linkDensity = density;
  }

  setPulseHz(hz: number): void {
    this.params.pulseHz = hz;
  }

  setParticleCount(count: number): void {
    if (this.params.particleCount === count) return;
    this.params.particleCount = count;
    this.morphing = false;
    this.fromParticles = null;
    this.toParticles = generateTopology(this.params.topology, count);
    this.particles = cloneParticles(this.toParticles);
    this.links = generateLinks(this.particles, this.linkCutoff(), MAX_LINKS_PER_NODE);
    this.resetOffsets();
  }

  setActiveNodes(selection: number[]): void {
    this.params.nodeSelection = selection;
  }

  /** Cursor position in canvas pixels; `active` toggles the reticle + repulsion. */
  setCursor(x: number, y: number, active: boolean = true): void {
    this.params.cursorX = x;
    this.params.cursorY = y;
    this.params.cursorDistance = active ? 0 : 1000;
    this.cursorActive = active;
  }

  /** Shockwave starting at a canvas pixel (from a scene click). */
  triggerWave(centerX: number, centerY: number): void {
    this.waves.push({ x: centerX, y: centerY, t0: this.time });
    if (this.waves.length > 4) this.waves.shift();
  }

  getRotation(): { x: number; y: number; z: number } {
    return { x: this.camRotX, y: this.camRotY, z: this.camRotZ };
  }
}

/** Alpha-composite a hex colour to a given alpha. */
function withAlpha(hex: string, alpha: number): string {
  const h = hex.replace('#', '');
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

interface Wave {
  x: number;
  y: number;
  t0: number;
}
