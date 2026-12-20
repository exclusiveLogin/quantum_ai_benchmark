// src/domain/simulation.ts - updated with draw method and cursor/wave reactions
import { generateTopology, rotateX, rotateY, rotateZ, project, generateLinks, morph, TOPOLOGY_CONFIGS, TopologyId } from './engine';
import { core } from '../data/core';

const MAX_LINKS_PER_NODE = 5;
const LINK_CUTOFF_DEFAULT = 0.42;

export class Simulation {
  private state: SimulationState;
  private params: SimulationParams;
  private wave: Wave | null = null;

  constructor(particleCount: number = 150, topology: string = 'sphere') {
    this.params = {
      particleCount,
      topology: topology as any,
      rotationSpeed: 1.0,
      linkDensity: 0.55,
      pulseHz: 1.2,
      cursorX: 0,
      cursorY: 0,
      cursorDistance: 1000,
      nodeSelection: [],
      selectedOnlyGlow: true,
    };

    const particles = generateTopology(this.params.topology, this.params.particleCount);
    this.state = {
      particles,
      links: generateLinks(particles, LINK_CUTOFF_DEFAULT, MAX_LINKS_PER_NODE),
      params: this.params,
      frameCount: 0,
      rotationX: TOPOLOGY_CONFIGS[topology as any]?.cameraTiltX || 0,
      rotationY: 0,
      rotationZ: 0,
      wave: null,
    };
  }

  update(): void {
    const { particles, links, params } = this.state;
    const { pulseHz, linkDensity } = params;

    // Update rotation
    this.state.rotationY += params.rotationSpeed * 0.02;
    this.state.rotationX += params.rotationSpeed * 0.01;
    this.state.rotationZ += params.rotationSpeed * 0.005;
    this.state.frameCount++;

    // Apply cursor repulsion
    const cursorInfluenceRadius = 160;
    const cursorForce = 5200;

    particles.forEach((p) => {
      const dx = p.x - params.cursorX;
      const dy = p.y - params.cursorY;
      const dist = Math.sqrt(dx * dx + dy * dy);

      if (dist < cursorInfluenceRadius) {
        const force = cursorForce / (dist + 1);
        const spring = 3.4;
        p.x -= (dx / dist) * force * spring;
        p.y -= (dy / dist) * force * spring;
      }

      // Apply pulse
      const pulse = Math.sin(this.state.frameCount * 0.1 * pulseHz) * 0.2;
      p.size = (params.nodeSelection.includes(p.nodeIndex) ? 5 : 2) + pulse * 2;

      // Alpha based on depth (z coordinate)
      p.alpha = 0.4 + 0.6 * (1 - p.z / 2);
    });

    // Apply wave if active
    if (this.wave) {
      this.wave.radius += this.wave.speed;
      this.wave.intensity *= 0.96;

      particles.forEach((p) => {
        const dx = p.x - this.wave!.centerX;
        const dy = p.y - this.wave!.centerY;
        const dist = Math.sqrt(dx * dx + dy * dy);
        const waveDist = Math.abs(dist - this.wave!.radius);

        if (waveDist < this.wave!.width) {
          const force = this.wave!.intensity * (1 - waveDist / this.wave!.width);
          p.x += (dx / dist) * force * 10;
          p.y += (dy / dist) * force * 10;
        }
      });

      if (this.wave.intensity < 0.01) {
        this.wave = null;
      }
    }

    // Update links with density decimation
    this.state.links = generateLinks(particles, LINK_CUTOFF_DEFAULT * (1.8 - linkDensity), Math.floor(MAX_LINKS_PER_NODE * (0.4 + linkDensity * 0.6)));

    // Update particle positions with rotation
    particles.forEach((p) => {
      let rx = p.baseX;
      let ry = p.baseY;
      let rz = p.baseZ;

      const rotatedX = rotateX(rx, ry, rz, this.state.rotationX);
      const rotatedY = rotateY(rotatedX.x, rotatedX.y, rotatedX.z, this.state.rotationY);
      const rotatedZ = rotateZ(rotatedY.x, rotatedY.y, rotatedY.z, this.state.rotationZ);

      // Apply pulse and cursor influence
      const cursorDist = Math.sqrt((rotatedZ.x - params.cursorX) ** 2 + (rotatedZ.y - params.cursorY) ** 2);
      const cursorInfluence = Math.max(0, 1 - cursorDist / params.cursorDistance);
      const displacement = cursorInfluence * 20 * (1 - p.baseX / 200);

      p.x = rotatedZ.x + displacement;
      p.y = rotatedZ.y + displacement;
      p.z = rotatedZ.z;

      // Color based on node selection
      const isSelected = params.nodeSelection.includes(p.nodeIndex);
      p.color = isSelected ? `hsla(${180 + p.nodeIndex * 20}, 100%, 70%, 1)` : `hsla(${180 + p.nodeIndex * 20}, 60%, 50%, 1)`;
      p.size = isSelected ? 5 + pulseHz : 3;
    });
  }

  draw(ctx: CanvasRenderingContext2D, width: number, height: number, accentColor: string): void {
    const { particles, links, params } = this.state;

    // Clear canvas
    ctx.fillStyle = '#0a0a0f';
    ctx.fillRect(0, 0, width, height);

    // Center and scale - much farther away
    const cx = width / 2;
    const cy = height / 2;
    const scale = Math.min(width, height) * 0.25; // Much smaller scale
    const fov = 1000;
    const viewDistance = 6; // Much farther away

    // Draw connections first (background layer)
    links.forEach((link) => {
      const pa = particles[link.a];
      const pb = particles[link.b];

      // Project and draw
      const projA = project(pa.x * scale, pa.y * scale, pa.z * scale, fov, viewDistance);
      const projB = project(pb.x * scale, pb.y * scale, pb.z * scale, fov, viewDistance);

      // Check if either particle is selected
      const isSelected = params.nodeSelection.includes(pa.nodeIndex) || params.nodeSelection.includes(pb.nodeIndex);

      if (isSelected) {
        // Focused link: soft, pulsing, with glow
        const pulse = Math.sin(this.state.frameCount * 0.1 * params.pulseHz + link.phase) * 0.2;
        const alpha = 0.2 + pulse * 0.2;
        ctx.strokeStyle = accentColor;
        ctx.lineWidth = 1.25;
        ctx.globalAlpha = alpha;
        ctx.shadowBlur = 4;
        ctx.shadowColor = accentColor;
      } else {
        // Normal link: thin, flickering, gradient transparency
        const flicker = 0.8 + Math.sin(this.state.frameCount * 0.05 + link.phase) * 0.2;
        const alpha = 0.15 * flicker;
        ctx.strokeStyle = accentColor;
        ctx.lineWidth = 0.8;
        ctx.globalAlpha = alpha;
        ctx.shadowBlur = 0;
      }

      if (projA.scale > 0.1 && projB.scale > 0.1) {
        ctx.beginPath();
        ctx.moveTo(cx + projA.x, cy + projA.y);
        ctx.lineTo(cx + projB.x, cy + projB.y);
        ctx.stroke();
      }
    });

    ctx.globalAlpha = 1;
    ctx.shadowBlur = 0;

    // Draw particles
    particles.forEach((p) => {
      const proj = project(p.x * scale, p.y * scale, p.z * scale, fov, viewDistance);

      if (proj.scale > 0.1) {
        const x = cx + proj.x;
        const y = cy + proj.y;
        const size = p.size * proj.scale;
        const alpha = Math.min(1, p.alpha * proj.scale);

        // Check if this particle's node is selected
        const isSelected = params.nodeSelection.includes(p.nodeIndex);

        if (isSelected) {
          // Selected: glow and brighter
          ctx.fillStyle = `hsla(${180 + p.nodeIndex * 20}, 100%, 70%, ${alpha})`;
          ctx.shadowBlur = 8;
          ctx.shadowColor = `hsla(${180 + p.nodeIndex * 20}, 100%, 70%, 0.8)`;
        } else {
          // Normal: dimmed
          ctx.fillStyle = `hsla(${180 + p.nodeIndex * 20}, 60%, 40%, ${alpha * 0.5})`;
          ctx.shadowBlur = 0;
        }

        ctx.beginPath();
        ctx.arc(x, y, size, 0, Math.PI * 2);
        ctx.fill();
      }
    });

    ctx.shadowBlur = 0;

    // Draw cursor ring if active
    if (params.cursorDistance < 1000) {
      ctx.strokeStyle = accentColor;
      ctx.lineWidth = 2;
      ctx.globalAlpha = 0.5;
      const cursorProj = project(params.cursorX * scale, params.cursorY * scale, 0, fov, viewDistance);
      ctx.beginPath();
      ctx.arc(cx + cursorProj.x, cy + cursorProj.y, 20 * cursorProj.scale, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Draw wave if active
    if (this.wave) {
      ctx.strokeStyle = accentColor;
      ctx.lineWidth = 3;
      ctx.globalAlpha = this.wave.intensity;
      const waveProj = project(this.wave.centerX * scale, this.wave.centerY * scale, 0, fov, viewDistance);
      ctx.beginPath();
      ctx.arc(cx + waveProj.x, cy + waveProj.y, this.wave.radius * scale, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.globalAlpha = 1;
  }

  setParams(newParams: Partial<SimulationParams>): void {
    const oldTopology = this.params.topology;
    this.params = { ...this.params, ...newParams };

    if (newParams.topology && newParams.topology !== oldTopology) {
      this.state.particles = generateTopology(newParams.topology as TopologyId, this.params.particleCount);
      this.initLinks();
    }
  }

  initLinks(): void {
    this.state.links = generateLinks(this.state.particles, LINK_CUTOFF_DEFAULT, MAX_LINKS_PER_NODE);
  }

  setTopology(topology: TopologyId): void {
    if (this.params.topology !== topology) {
      this.params.topology = topology;
      this.state.particles = generateTopology(topology, this.params.particleCount);
      const config = TOPOLOGY_CONFIGS as Record<TopologyId, any>;
      this.state.rotationX = config[topology]?.cameraTiltX || 0;
      this.state.rotationZ = config[topology]?.cameraTiltY || 0;
      this.initLinks();
    }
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
    if (this.params.particleCount !== count) {
      this.params.particleCount = count;
      this.state.particles = generateTopology(this.params.topology, count);
      this.initLinks();
    }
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
    this.wave = {
      centerX,
      centerY,
      radius: 0,
      width: 30,
      speed: 8,
      intensity: 1.0,
    };
  }

  getRotation(): { x: number; y: number; z: number } {
    return {
      x: this.state.rotationX,
      y: this.state.rotationY,
      z: this.state.rotationZ,
    };
  }
}

interface SimulationState {
  particles: Particle[];
  links: Link[];
  params: SimulationParams;
  frameCount: number;
  rotationX: number;
  rotationY: number;
  rotationZ: number;
  wave: Wave | null;
}

interface SimulationParams {
  particleCount: number;
  topology: any;
  rotationSpeed: number;
  linkDensity: number;
  pulseHz: number;
  cursorX: number;
  cursorY: number;
  cursorDistance: number;
  nodeSelection: number[];
  selectedOnlyGlow: boolean;
}

interface Wave {
  centerX: number;
  centerY: number;
  radius: number;
  width: number;
  speed: number;
  intensity: number;
}

interface Particle {
  baseX: number;
  baseY: number;
  baseZ: number;
  x: number;
  y: number;
  z: number;
  nodeIndex: number;
  hue: number;
  size: number;
  alpha: number;
  color?: string;
  waveOffset: number;
  waveSpeed: number;
}

interface Link {
  a: number;
  b: number;
  baseDist: number;
  phase: number;
  flicker: number;
}
