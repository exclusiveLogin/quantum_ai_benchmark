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
  private wave: Wave | null = null;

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
    this.links = this.buildLinks();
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

  private buildLinks(): Link[] {
    return generateLinks(this.particles, LINK_CUTOFF_DEFAULT, MAX_LINKS_PER_NODE);
  }

  /** Start a smooth morph to another topology (~MORPH_MS, ease-in-out). */
  morphTo(topology: TopologyId): void {
    if (this.params.topology === topology) return;
    this.fromParticles = cloneParticles(this.particles);
    this.toParticles = generateTopology(topology, this.params.particleCount);
    this.params.topology = topology;
    this.applyCamera(topology);
    this.morphStart = performance.now();
    this.morphing = true;
    this.links = this.buildLinks();
  }

  update(): void {
    this.frameCount++;
    const now = performance.now();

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
    this.camRotY += this.params.rotationSpeed * 0.012;
    this.camRotX += (this.camTargetX - this.camRotX) * 0.045;
    this.camRotZ += (this.camTargetZ - this.camRotZ) * 0.045;

    const pulse = 0.5 + 0.5 * Math.sin(now * 0.001 * this.params.pulseHz * Math.PI * 2);
    const cursorR = 0.34;
    const cursorForce = 0.07;

    for (const p of this.particles) {
      let bx = p.baseX;
      let by = p.baseY;
      const bz = p.baseZ;

      // Cursor repulsion on the base plane (quadratic falloff), soft spring back.
      if (this.params.cursorDistance < 1000) {
        const dx = bx - this.params.cursorX;
        const dy = by - this.params.cursorY;
        const d = Math.sqrt(dx * dx + dy * dy) || 1e-6;
        if (d < cursorR) {
          const f = (cursorForce * (1 - d / cursorR) ** 2) / (d + 0.05);
          bx += (dx / d) * f;
          by += (dy / d) * f;
        }
      }

      // Own X/Y/Z rotation.
      const rx = rotateX(bx, by, bz, this.camRotX);
      const ry = rotateY(rx.x, rx.y, rx.z, this.camRotY);
      const rz = rotateZ(ry.x, ry.y, ry.z, this.camRotZ);

      // Breathing pulse on the radius.
      const breathe = 1 + 0.03 * pulse;
      p.x = rz.x * breathe;
      p.y = rz.y * breathe;
      p.z = rz.z;

      const selected = this.params.nodeSelection.includes(p.nodeIndex);
      p.size = selected ? 2.6 + pulse * 2.2 : 1.7;
      p.alpha = selected ? 1 : 0.68;
    }

    // Advance the shockwave.
    if (this.wave) {
      this.wave.radius += this.wave.speed;
      this.wave.intensity = Math.max(0, 1 - this.wave.radius / 2.4);
      if (this.wave.intensity <= 0) this.wave = null;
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
    const R = Math.min(width, height) * 0.30; // base radius in px for |coord| = 1
    const FOV = 2.4;

    // Background follows the active theme.
    ctx.fillStyle = isLight ? '#f5f5fa' : '#0a0a0f';
    ctx.fillRect(0, 0, width, height);

    // On a light field the accent and node hues must be darkened to stay legible.
    const accent = isLight ? this.shade(accentColor, 0.5) : accentColor;
    const L = isLight ? 0.5 : 1;

    const project = (x: number, y: number, z: number) => {
      const persp = FOV / (FOV - z);
      return { sx: cx + x * R * persp, sy: cy + y * R * persp, persp };
    };

    // Links: short, gradient-transparent (brighter near endpoints, fades mid-flight),
    // each with its own slow flicker phase.
    ctx.setLineDash([]);
    this.links.forEach((link) => {
      const pa = this.particles[link.a];
      const pb = this.particles[link.b];
      const A = project(pa.x, pa.y, pa.z);
      const B = project(pb.x, pb.y, pb.z);
      if (A.persp <= 0.1 || B.persp <= 0.1) return;

      const selA = this.params.nodeSelection.includes(pa.nodeIndex);
      const selB = this.params.nodeSelection.includes(pb.nodeIndex);
      const isFocus = selA || selB;

      const flick = 0.8 + Math.sin(this.frameCount * 0.05 + link.phase) * 0.2;
      const endA = isFocus ? 0.55 * flick : 0.42 * flick;
      const midA = isFocus ? 0.16 * flick : 0.07 * flick;

      const grad = ctx.createLinearGradient(A.sx, A.sy, B.sx, B.sy);
      grad.addColorStop(0, withAlpha(accent, endA));
      grad.addColorStop(0.5, withAlpha(accent, midA));
      grad.addColorStop(1, withAlpha(accent, endA));
      ctx.strokeStyle = grad;
      ctx.lineWidth = isFocus ? 1.3 : 0.7;
      ctx.globalAlpha = 1;
      ctx.shadowBlur = isFocus ? 4 : 0;
      ctx.shadowColor = accent;
      if (isFocus) ctx.setLineDash([4, 4]);
      else ctx.setLineDash([]);

      ctx.beginPath();
      ctx.moveTo(A.sx, A.sy);
      ctx.lineTo(B.sx, B.sy);
      ctx.stroke();
    });

    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
    ctx.shadowBlur = 0;

    // Particles: soft glow ONLY for selected nodes; no outline rings anywhere.
    this.particles.forEach((p) => {
      const pr = project(p.x, p.y, p.z);
      const selected = this.params.nodeSelection.includes(p.nodeIndex);
      const hue = this.nodeHueOf(p.nodeIndex);
      const size = p.size * pr.persp;
      if (size < 0.2) return;
      const alpha = Math.min(1, p.alpha * pr.persp);

      if (selected) {
        ctx.fillStyle = `hsla(${hue}, 100%, ${Math.round(68 * L)}%, ${alpha})`;
        ctx.shadowBlur = 8;
        ctx.shadowColor = `hsla(${hue}, 100%, ${Math.round(68 * L)}%, 0.7)`;
      } else {
        ctx.fillStyle = `hsla(${hue}, 62%, ${Math.round(46 * L)}%, ${alpha * 0.55})`;
        ctx.shadowBlur = 0;
      }
      ctx.beginPath();
      ctx.arc(pr.sx, pr.sy, size, 0, Math.PI * 2);
      ctx.fill();
    });

    ctx.shadowBlur = 0;

    // Cursor hint ring (stays on the common accent). Visible reticle that tracks
    // the pointer during movement; glow keeps it legible over the particle cloud.
    if (this.params.cursorDistance < 1000) {
      const cp = project(this.params.cursorX, this.params.cursorY, 0);
      ctx.shadowBlur = 6;
      ctx.shadowColor = accent;
      ctx.strokeStyle = accent;
      ctx.lineWidth = 2;
      ctx.globalAlpha = 0.85;
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.arc(cp.sx, cp.sy, 24 * cp.persp, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.shadowBlur = 0;
    ctx.globalAlpha = 1;

    // Shockwave ring (stays on the common accent).
    if (this.wave) {
      const wp = project(this.wave.centerX, this.wave.centerY, 0);
      ctx.strokeStyle = accent;
      ctx.lineWidth = 3;
      ctx.globalAlpha = this.wave.intensity;
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.arc(wp.sx, wp.sy, this.wave.radius * R, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.globalAlpha = 1;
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
    const R = Math.min(cw, ch) * 0.30;
    const FOV = 2.4;
    const out: { x: number; y: number; z: number; nodeIndex: number; selected: boolean }[] = [];
    for (const p of this.particles) {
      const persp = FOV / (FOV - p.z);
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
    this.links = this.buildLinks();
  }

  setActiveNodes(selection: number[]): void {
    this.params.nodeSelection = selection;
  }

  setCursor(x: number, y: number, distance: number = 1000): void {
    this.params.cursorX = x;
    this.params.cursorY = y;
    this.params.cursorDistance = distance;
  }

  triggerWave(centerX: number, centerY: number): void {
    this.wave = { centerX, centerY, radius: 0, speed: 0.06, intensity: 1.0 };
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
  centerX: number;
  centerY: number;
  radius: number;
  speed: number;
  intensity: number;
}
