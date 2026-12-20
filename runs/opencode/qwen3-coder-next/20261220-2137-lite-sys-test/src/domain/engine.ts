// src/domain/engine.ts
import { SimulationState, SimulationParams, Particle, Link, TopologyId } from './types';

// Fibonacci sphere generation
export const generateFibonacciSphere = (count: number, radius: number): Particle[] => {
  const particles: Particle[] = [];
  const phi = Math.PI * (3 - Math.sqrt(5)); // Golden angle

  for (let i = 0; i < count; i++) {
    const y = 1 - (i / (count - 1)) * 2; // y goes from 1 to -1
    const radiusAtY = Math.sqrt(1 - y * y); // Radius at y
    const theta = phi * i; // Golden angle increment

    const x = Math.cos(theta) * radiusAtY;
    const z = Math.sin(theta) * radiusAtY;

    particles.push({
      id: i,
      x: x * radius,
      y: y * radius,
      z: z * radius,
      vx: 0,
      vy: 0,
      vz: 0,
      baseX: x * radius,
      baseY: y * radius,
      baseZ: z * radius,
      color: '#ffffff',
      nodeIndex: 0,
      size: 3,
    });
  }

  return particles;
};

// Torus generation
export const generateTorus = (count: number, majorRadius: number, minorRadius: number): Particle[] => {
  const particles: Particle[] = [];
  
  for (let i = 0; i < count; i++) {
    const u = (i / count) * Math.PI * 2;
    const v = (Math.sqrt(i) / Math.sqrt(count)) * Math.PI * 2;
    
    const x = (majorRadius + minorRadius * Math.cos(v)) * Math.cos(u);
    const y = (majorRadius + minorRadius * Math.cos(v)) * Math.sin(u);
    const z = minorRadius * Math.sin(v);

    particles.push({
      id: i,
      x: x,
      y: y,
      z: z,
      vx: 0,
      vy: 0,
      vz: 0,
      baseX: x,
      baseY: y,
      baseZ: z,
      color: '#ffffff',
      nodeIndex: 0,
      size: 3,
    });
  }

  return particles;
};

// Disc generation
export const generateDisc = (count: number, radius: number): Particle[] => {
  const particles: Particle[] = [];
  const goldenRatio = (1 + Math.sqrt(5)) / 2;

  for (let i = 0; i < count; i++) {
    const r = radius * Math.sqrt(i / count);
    const theta = (Math.PI * 2 * i) / (goldenRatio * goldenRatio);

    const x = r * Math.cos(theta);
    const z = r * Math.sin(theta);
    const y = 0;

    particles.push({
      id: i,
      x: x,
      y: y,
      z: z,
      vx: 0,
      vy: 0,
      vz: 0,
      baseX: x,
      baseY: y,
      baseZ: z,
      color: '#ffffff',
      nodeIndex: 0,
      size: 3,
    });
  }

  return particles;
};

// Vortex generation
export const generateVortex = (count: number, height: number, maxRadius: number): Particle[] => {
  const particles: Particle[] = [];
  
  for (let i = 0; i < count; i++) {
    const t = i / count;
    const angle = t * Math.PI * 8;
    const radius = maxRadius * (1 - t);
    const y = (t - 0.5) * height;

    const x = radius * Math.cos(angle);
    const z = radius * Math.sin(angle);

    particles.push({
      id: i,
      x: x,
      y: y,
      z: z,
      vx: 0,
      vy: 0,
      vz: 0,
      baseX: x,
      baseY: y,
      baseZ: z,
      color: '#ffffff',
      nodeIndex: 0,
      size: 3,
    });
  }

  return particles;
};

// Bundle generation
export const generateBundle = (count: number, length: number, spread: number): Particle[] => {
  const particles: Particle[] = [];
  const nodesCount = 8;
  
  for (let i = 0; i < count; i++) {
    const nodeIndex = Math.floor(i * nodesCount / count);
    const offset = (nodeIndex / nodesCount - 0.5) * spread;
    
    const y = (i / count - 0.5) * length;
    const r = Math.sqrt(i / count) * spread * 0.5;
    const theta = (i * 2 * Math.PI) / (count / nodesCount) + nodeIndex;
    
    const x = offset + r * Math.cos(theta);
    const z = r * Math.sin(theta);

    particles.push({
      id: i,
      x: x,
      y: y,
      z: z,
      vx: 0,
      vy: 0,
      vz: 0,
      baseX: x,
      baseY: y,
      baseZ: z,
      color: '#ffffff',
      nodeIndex,
      size: 3,
    });
  }

  return particles;
};

// Default generator
export const generateTopology = (type: TopologyId, count: number): Particle[] => {
  switch (type) {
    case 'sphere':
      return generateFibonacciSphere(count, 100);
    case 'torus':
      return generateTorus(count, 80, 30);
    case 'disc':
      return generateDisc(count, 90);
    case 'vortex':
      return generateVortex(count, 150, 100);
    case 'bundle':
    case 'bundle-broken':
      return generateBundle(count, 140, 40);
    default:
      return generateFibonacciSphere(count, 100);
  }
};

// Perspective projection
export const project = (x: number, y: number, z: number, fov: number, cameraZ: number) => {
  const scale = fov / (fov + z - cameraZ);
  return {
    x: x * scale,
    y: y * scale,
    scale,
  };
};

// 3D rotation matrices
export const rotateX = (x: number, y: number, z: number, angle: number) => {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return {
    x: x,
    y: y * cos - z * sin,
    z: y * sin + z * cos,
  };
};

export const rotateY = (x: number, y: number, z: number, angle: number) => {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return {
    x: x * cos + z * sin,
    y: y,
    z: -x * sin + z * cos,
  };
};

export const rotateZ = (x: number, y: number, z: number, angle: number) => {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return {
    x: x * cos - y * sin,
    y: x * sin + y * cos,
    z: z,
  };
};

// Morph between two positions
export const morph = (start: number, end: number, t: number) => {
  const eased = 1 - Math.pow(1 - t, 3); // ease-in-out
  return start + (end - start) * eased;
};
