// src/domain/simulation.ts - updated with draw method
import { generateTopology, rotateX, rotateY, rotateZ, project, morph } from './engine';
import { SimulationState, SimulationParams, Particle, Link, TopologyId } from './types';
import { core } from '../data/core';

const MAX_LINKS_PER_NODE = 5;
const LINK_CUTOFF_DEFAULT = 0.42;

export class Simulation {
  private state: SimulationState;
  private params: SimulationParams;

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
      links: [],
      params: this.params,
      frameCount: 0,
      rotationX: 0.2,
      rotationY: 0.2,
      rotationZ: 0,
    };

    this.initLinks();
  }

  private initLinks(): void {
    const { particles, params } = this.state;
    const links: Link[] = [];
    const cutoff = LINK_CUTOFF_DEFAULT * params.linkDensity;

    for (let i = 0; i < particles.length; i++) {
      const p = particles[i];
      const neighbors: { index: number; dist: number }[] = [];

      for (let j = i + 1; j < particles.length; j++) {
        const other = particles[j];
        const dx = p.baseX - other.baseX;
        const dy = p.baseY - other.baseY;
        const dz = p.baseZ - other.baseZ;
        const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);

        if (dist < cutoff) {
          neighbors.push({ index: j, dist });
        }
      }

      neighbors.sort((a, b) => a.dist - b.dist);
      const selected = neighbors.slice(0, MAX_LINKS_PER_NODE);

      for (const neighbor of selected) {
        links.push({
          id: links.length,
          a: i,
          b: neighbor.index,
          length: neighbor.dist,
          alpha: 0.3 + Math.random() * 0.5,
          phase: Math.random() * Math.PI * 2,
          flickerOffset: Math.random(),
        });
      }
    }

    this.state.links = links;
  }

  update(): void {
    this.state.frameCount++;
    const { particles, params } = this.state;

    // Update rotation
    const rotationSpeed = params.rotationSpeed * 0.02;
    this.state.rotationX += rotationSpeed * 0.5;
    this.state.rotationY += rotationSpeed;

    // Pulse effect
    const pulse = Math.sin(this.state.frameCount * (params.pulseHz * 0.05)) * 0.1;

    // Update particles
    for (let i = 0; i < particles.length; i++) {
      const p = particles[i];

      // Rotate base position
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
      p.size = isSelected ? 5 + pulse * 5 : 3;
    }

    // Update links
    for (let i = 0; i < this.state.links.length; i++) {
      const link = this.state.links[i];
      link.alpha = (0.2 + Math.sin(this.state.frameCount * 0.1 + link.flickerOffset) * 0.1) * params.linkDensity;
      link.phase = this.state.frameCount * 0.05;
    }
  }

  draw(ctx: CanvasRenderingContext2D, width: number, height: number, accentColor: string): void {
    const { particles, links } = this.state;
    const cx = width / 2;
    const cy = height / 2;
    const fov = 400;

    // Clear canvas with subtle trail effect
    ctx.fillStyle = 'rgba(10, 10, 15, 0.2)';
    ctx.fillRect(0, 0, width, height);

    // Draw connections first (behind particles)
    ctx.lineWidth = 0.8;
    for (const link of links) {
      const pa = particles[link.a];
      const pb = particles[link.b];

      const projA = project(pa.x, pa.y, pa.z, fov, -200);
      const projB = project(pb.x, pb.y, pb.z, fov, -200);

      if (projA.scale > 0.1 && projB.scale > 0.1) {
        const x1 = cx + projA.x;
        const y1 = cy + projA.y;
        const x2 = cx + projB.x;
        const y2 = cy + projB.y;

        ctx.strokeStyle = accentColor;
        ctx.globalAlpha = link.alpha * 0.5;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;

    // Draw particles
    for (const p of particles) {
      const proj = project(p.x, p.y, p.z, fov, -200);
      if (proj.scale > 0.1) {
        const x = cx + proj.x;
        const y = cy + proj.y;
        const size = p.size * proj.scale;

        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(x, y, size, 0, Math.PI * 2);
        ctx.fill();

        // Glow for selected particles
        if (this.state.params.nodeSelection.includes(p.nodeIndex)) {
          ctx.fillStyle = accentColor;
          ctx.globalAlpha = 0.3;
          ctx.beginPath();
          ctx.arc(x, y, size * 2, 0, Math.PI * 2);
          ctx.fill();
          ctx.globalAlpha = 1;
        }
      }
    }
  }

  setParams(newParams: Partial<SimulationParams>): void {
    const oldTopology = this.params.topology;
    this.params = { ...this.params, ...newParams };

    if (newParams.topology && newParams.topology !== oldTopology) {
      this.state.particles = generateTopology(newParams.topology, this.params.particleCount);
      this.initLinks();
    }
  }

  setTopology(topology: TopologyId): void {
    if (this.params.topology !== topology) {
      this.params.topology = topology;
      this.state.particles = generateTopology(topology, this.params.particleCount);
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

  setCursor(x: number, y: number, distance: number): void {
    this.params.cursorX = x;
    this.params.cursorY = y;
    this.params.cursorDistance = distance;
  }

  getRotation(): { x: number; y: number; z: number } {
    return {
      x: this.state.rotationX,
      y: this.state.rotationY,
      z: this.state.rotationZ,
    };
  }
}
