import type { Particle, SceneSettings, SceneEngineState, Vec3 } from './types';

const GOLDEN_RATIO = (1 + Math.sqrt(5)) / 2;
const GOLDEN_ANGLE = Math.PI * 2 * (1 / GOLDEN_RATIO - 1);

/** Детерминированный ГПСЧ: сцена и приборы на любом устройстве получают одну и ту же форму. */
export function random1(id: number, salt = 0, phase = 0): number {
  const x = Math.sin(id * 127.1 + salt * 311.7 + phase * 17.19) * 43758.5453123;
  return x - Math.floor(x);
}

const v = (x: number, y: number, z: number): Vec3 => [x, y, z];
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/** Непрерывный блок индексов гарантирует несхлопнутые центроиды кластеров. */
export function nodeForParticle(index: number, count: number, nodeCount = 8): number {
  return Math.floor((index * nodeCount) / count) % nodeCount;
}

type BranchSegment = { a: Vec3; b: Vec3 };
const fractalPoints = new Map<string, Vec3[]>();
const snowflakeCache = new Map<string, Vec3[]>();

/** Плоская шестилучевая звезда: 6 лучей через 60° в XY, на каждом — рекурсивные боковые ветви короче. */
function snowflakePoint(index: number, count: number, scale = 1): Vec3 {
  const key = `${count}:${scale}`;
  let points = snowflakeCache.get(key);
  if (!points) {
    const arms = 6;
    const perArm = Math.ceil(count / arms);
    const out: Vec3[] = [];
    const ray = (start: Vec3, angle: number, length: number, depth: number, segs: BranchSegment[]) => {
      const end: Vec3 = [start[0] + Math.cos(angle) * length, start[1] + Math.sin(angle) * length, 0];
      segs.push({ a: start, b: end });
      if (depth >= 3) return;
      const at = (t: number): Vec3 => [start[0] + (end[0] - start[0]) * t, start[1] + (end[1] - start[1]) * t, 0];
      ray(at(0.42), angle - Math.PI / 3, length * 0.55, depth + 1, segs);
      ray(at(0.72), angle + Math.PI / 3, length * 0.4, depth + 1, segs);
    };
    for (let arm = 0; arm < arms; arm++) {
      const segs: BranchSegment[] = [];
      ray(v(0, 0, 0), (arm * Math.PI) / 3, 1.05, 1, segs);
      const lengths = segs.map((segment) => Math.hypot(segment.b[0] - segment.a[0], segment.b[1] - segment.a[1], segment.b[2] - segment.a[2]));
      const total = lengths.reduce((sum, length) => sum + length, 0);
      const cumulative: number[] = [0];
      for (const length of lengths) cumulative.push(cumulative[cumulative.length - 1] + length);
      for (let k = 0; k < perArm; k++) {
        const target = ((k + 0.5) / perArm) * total;
        let lo = 0, hi = cumulative.length - 2;
        while (lo < hi) {
          const mid = (lo + hi + 1) >> 1;
          if (cumulative[mid] <= target) lo = mid; else hi = mid - 1;
        }
        const segment = segs[lo];
        const t = random1(index + 1 + k * 97, 7700 + lo * 17, 713);
        out.push(v((segment.a[0] + (segment.b[0] - segment.a[0]) * t) * scale, (segment.a[1] + (segment.b[1] - segment.a[1]) * t) * scale, 0));
      }
    }
    points = out.slice(0, count);
    snowflakeCache.set(key, points);
  }
  return points[index];
}

/** Рекурсивно разворачивает ветви в нормализованном пространстве и собирает точки вдоль рёбер. */
function fractalTopologyPoint(topology: 'fractal-tree' | 'fractal-tetra', index: number, count: number, scale = 1): Vec3 {
  const key = `${topology}:${count}:${scale}`;
  let points = fractalPoints.get(key);
  if (!points) {
    const segments: BranchSegment[] = [];
    if (topology === 'fractal-tree') {
      const branch = (start: Vec3, angle: number, length: number, depth: number) => {
        const end: Vec3 = [start[0] + Math.sin(angle) * length, start[1] + Math.cos(angle) * length, start[2] + Math.sin(angle * 0.6) * length * 0.12];
        segments.push({ a: start, b: end });
        if (depth >= 5) return;
        const spread = 1.2 + depth * 0.01;
        branch(end, angle - spread, length * 0.72, depth + 1);
        branch(end, angle + spread, length * 0.72, depth + 1);
      };
      branch(v(0, -0.88, 0), 0, 0.7, 1);
    } else {
      // Подразбитый тетраэдр: 4 вершины, рёбра каждого уровня вложенности, точки вдоль рёбер.
      const mid3 = (tetra: Vec3[], i: number, j: number): Vec3 => [(tetra[i][0] + tetra[j][0]) / 2, (tetra[i][1] + tetra[j][1]) / 2, (tetra[i][2] + tetra[j][2]) / 2];
      const sub = (tetra: Vec3[], depth: number) => {
        for (let e = 0; e < 6; e++) {
          const from = tetra[Math.floor(e / 2) % 4], to = tetra[(Math.floor(e / 2) + 1) % 4];
          segments.push({ a: from, b: to });
        }
        if (depth === 0) return;
        const m01 = mid3(tetra, 0, 1), m02 = mid3(tetra, 0, 2), m03 = mid3(tetra, 0, 3), m12 = mid3(tetra, 1, 2), m13 = mid3(tetra, 1, 3), m23 = mid3(tetra, 2, 3);
        sub([tetra[0], m01, m02, m03], depth - 1);
        sub([tetra[1], m01, m12, m13], depth - 1);
        sub([tetra[2], m02, m12, m23], depth - 1);
        sub([tetra[3], m03, m13, m23], depth - 1);
      };
      sub([v(0, 0.95, 0), v(-0.82, -0.32, -0.55), v(0.78, -0.32, -0.42), v(0, 0.18, 0.9)], 3);
    }
      const tetraVerts: Vec3[] | null = topology === 'fractal-tetra'
      ? [v(0, 0.95, 0), v(-0.82, -0.32, -0.55), v(0.78, -0.32, -0.42), v(0, 0.18, 0.9)]
      : null;
    const lengths = segments.map((segment) => Math.hypot(segment.b[0] - segment.a[0], segment.b[1] - segment.a[1], segment.b[2] - segment.a[2]));
    const total = lengths.reduce((sum, length) => sum + length, 0);
    const cumulative: number[] = [0];
    for (const length of lengths) cumulative.push(cumulative[cumulative.length - 1] + length);
    points = Array.from({ length: count }, (_, i) => {
      if (tetraVerts && i % 12 === 0) {
        const vertex = tetraVerts[(i / 12) % 4];
        return v(vertex[0] * scale, vertex[1] * scale, vertex[2] * scale);
      }
      const target = ((i + 0.5) / count) * total;
      let lo = 0, hi = cumulative.length - 2;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (cumulative[mid] <= target) lo = mid; else hi = mid - 1;
      }
      const segment = segments[lo];
      const t = random1(i + 1, 7700 + lo * 17, 713);
      return v((segment.a[0] + (segment.b[0] - segment.a[0]) * t) * scale, (segment.a[1] + (segment.b[1] - segment.a[1]) * t) * scale, (segment.a[2] + (segment.b[2] - segment.a[2]) * t) * scale);
    });
    fractalPoints.set(key, points);
  }
  return points[index];
}

/** Строит целевую форму; каждая топология имеет собственный силуэт и рисунок связей. */
function topologyPointAt(topology: string, i: number, count: number, scale = 1): Vec3 {
  const r1 = random1(i + 1, 11);
  const r2 = random1(i + 1, 29);
  const r3 = random1(i + 1, 47);
  switch (topology) {
    case 'torus': {
      const u = (i * GOLDEN_ANGLE * 7) % (Math.PI * 2);
      const w = (i * GOLDEN_ANGLE * 19 + 0.7) % (Math.PI * 2);
      const R = 0.68;
      const r = 0.22 + 0.035 * Math.sin(i * 0.73);
      return v((R + r * Math.cos(w)) * Math.cos(u), r * Math.sin(w) * 0.82, (R + r * Math.cos(w)) * Math.sin(u));
    }
    case 'disc': {
      const a = i * GOLDEN_ANGLE * 0.38;
      const radius = 0.9 * Math.sqrt((i + 0.35) / count);
      return v(radius * Math.cos(a), 0.035 * Math.sin(i * 0.31) + 0.012 * Math.sin(i * 1.17), radius * Math.sin(a));
    }
    case 'helix': {
      const strand = i % 2;
      const t = Math.floor(i / 2) / Math.max(1, Math.ceil(count / 2) - 1);
      const turns = 5;
      const angle = t * Math.PI * 2 * turns + strand * Math.PI;
      return v(0.34 * Math.cos(angle), lerp(-0.82, 0.82, t), 0.34 * Math.sin(angle));
    }
    case 'bundle':
    case 'bundle-broken': {
      const segments = topology === 'bundle-broken' ? 7 : 5;
      const segment = Math.floor((i / count) * segments);
      const within = (i / count) * segments - segment;
      const axis = lerp(-0.82, 0.82, (i + 0.5) / count);
      const angle = r1 * Math.PI * 2;
      const radius = topology === 'bundle-broken' ? 0.105 + 0.055 * r2 : 0.15 + 0.045 * r2;
      const offset = topology === 'bundle-broken'
        ? v(Math.sin(segment * 1.8) * 0.12, Math.sin(segment * 2.4) * 0.1, Math.cos(segment * 1.4) * 0.12)
        : v(0, 0, 0);
      const spark = topology === 'bundle-broken' && within < 0.055 && i % 7 === 0;
      return v(offset[0] + (spark ? 0.24 : radius) * Math.cos(angle), axis + offset[1], offset[2] + (spark ? 0.24 : radius) * Math.sin(angle));
    }
    case 'fractal-tree': return fractalTopologyPoint('fractal-tree', i, count, scale);
    case 'fractal-shell': {
      const layers = 4;
      const per = Math.ceil(count / layers);
      const layer = Math.min(layers - 1, Math.floor(i / per));
      const within = i % per;
      const radius = 0.86 * Math.pow(0.52, layer);
      const y = 1 - 2 * ((within + 0.5) / per);
      const ring = Math.sqrt(Math.max(0, 1 - y * y));
      const angle = within * GOLDEN_ANGLE;
      return v(radius * ring * Math.cos(angle), radius * y, radius * ring * Math.sin(angle));
    }
    case 'fractal-snowflake': return snowflakePoint(i, count, scale);
    case 'fractal-tetra': return fractalTopologyPoint('fractal-tetra', i, count, scale);
    case 'shard-field': {
      const cluster = Math.floor(i / 40);
      const cx = (random1(cluster + 1, 71) - 0.5) * 1.45;
      const cy = (random1(cluster + 1, 79) - 0.5) * 1.35;
      const cz = (random1(cluster + 1, 83) - 0.5) * 1.3;
      const shard = Math.floor(i / 8) % 12;
      const ax = random1(shard + 1, 89) * 2 - 1;
      const ay = random1(shard + 1, 97) * 2 - 1;
      const az = random1(shard + 1, 101) * 2 - 1;
      const len = Math.hypot(ax, ay, az) || 1;
      const t = random1(i + 1, 103);
      return v(cx + (ax / len) * 0.26 * t, cy + (ay / len) * 0.26 * t, cz + (az / len) * 0.26 * t);
    }
    case 'vortex': {
      const t = i / Math.max(1, count - 1);
      const height = lerp(-0.86, 0.82, t);
      const radius = 0.84 * (1 - 0.76 * t) + 0.055;
      const angle = t * Math.PI * 2 * 5.2 + random1(i + 1, 107) * 0.25;
      return v(radius * Math.cos(angle), height, radius * Math.sin(angle));
    }
    case 'lattice-cube': {
      const n = Math.max(3, Math.ceil(Math.cbrt(count)));
      const ix = i % n;
      const iy = Math.floor(i / n) % n;
      const iz = Math.floor(i / (n * n)) % n;
      const spacing = 1.55 / (n - 1);
      return v(ix * spacing - 0.775, iy * spacing - 0.775, iz * spacing - 0.775);
    }
    case 'nebula': {
      const core = i % 5 !== 0;
      const radius = core ? 0.15 + 0.34 * Math.sqrt(r1) : 0.62 + 0.3 * Math.pow(r2, 0.38);
      const theta = r3 * Math.PI * 2;
      const y = lerp(-1, 1, random1(i + 1, 109));
      const ring = Math.sqrt(Math.max(0, 1 - y * y));
      return v(radius * ring * Math.cos(theta), radius * y, radius * ring * Math.sin(theta));
    }
    case 'sphere':
    default: {
      const y = 1 - 2 * ((i + 0.5) / count);
      const ring = Math.sqrt(Math.max(0, 1 - y * y));
      const angle = (i + 0.5) * GOLDEN_ANGLE;
      return v(0.9 * ring * Math.cos(angle), 0.9 * y, 0.9 * ring * Math.sin(angle));
    }
  }
}

export function topologyPoint(topology: string, i: number, count: number, scale = 1): Vec3 {
  return topologyPointAt(topology, i, count, scale);
}

/** Поворачивает X, затем Y и Z собственными матрицами; перспектива применяется после поворота. */
export function project(point: Vec3, rotation: number, tilt: number, width: number, height: number): { x: number; y: number; z: number; scale: number } {
  const [px, py, pz] = point;
  const cy = Math.cos(rotation), sy = Math.sin(rotation);
  const x1 = cy * px + sy * pz;
  const z1 = -sy * px + cy * pz;
  const cx = Math.cos(tilt), sx = Math.sin(tilt);
  const y2 = cx * py - sx * z1;
  const z2 = sx * py + cx * z1;
  const cz = Math.cos(rotation * 0.17), sz = Math.sin(rotation * 0.17);
  const x3 = cz * x1 - sz * y2;
  const y3 = sz * x1 + cz * y2;
  const z3 = z2;
  const cameraZ = 2.8;
  const scale = cameraZ / (cameraZ - z3);
  const span = Math.min(width, height);
  return { x: width / 2 + x3 * scale * span * 0.36, y: height / 2 + y3 * scale * span * 0.36, z: z2, scale };
}

/** Единый источник геометрии для сцены, эквалайзера и локуса. */
export class SceneEngine {
  state: SceneEngineState;
  particles: Particle[] = [];
  settings: SceneSettings;
  links: Array<{ a: number; b: number; distance: number; phase: number }> = [];
  private morphStart = 0;

  constructor(settings: SceneSettings) {
    this.settings = settings;
    this.state = { topology: 'sphere', particleCount: settings.particleCount, rotation: 0, tilt: 0.22, targetTilt: 0.22, scale: 1, time: 0, wave: null, pointer: { x: 0, y: 0, active: false } };
    this.setTopology('sphere', settings.particleCount, 0);
  }

  setTopology(topology: string, count: number, now: number, tilt = 0.22, scale = 1): void {
    if (topology !== this.state.topology || count !== this.particles.length) {
      const old = new Map(this.particles.map((p) => [p.id, p]));
      this.particles = Array.from({ length: count }, (_, i) => {
        const home = topologyPoint(topology, i, count, scale);
        const previous = old.get(i);
        return { id: i, home, position: previous?.position ?? home, velocity: previous?.velocity ?? v(0, 0, 0), nodeIndex: nodeForParticle(i, count), phase: random1(i + 1, 113) };
      });
      this.state = { ...this.state, topology, particleCount: count, targetTilt: tilt, scale };
      this.morphStart = now;
      this.rebuildLinks();
    }
  }

  /** Соседи считаются по реальной 3D-длине; плотность ровно прореживает каждый соседний пояс. */
  rebuildLinks(): void {
    const { maxLinksPerParticle, linkCutoff } = this.settings;
    const links: Array<{ a: number; b: number; distance: number; phase: number }> = [];
    for (let a = 0; a < this.particles.length; a++) {
      const neighbours: Array<{ b: number; distance: number }> = [];
      for (let b = 0; b < this.particles.length; b++) {
        if (a === b) continue;
        const pa = this.particles[a].home, pb = this.particles[b].home;
        const distance = Math.hypot(pa[0] - pb[0], pa[1] - pb[1], pa[2] - pb[2]);
        if (distance <= linkCutoff) neighbours.push({ b, distance });
      }
      neighbours.sort((x, y) => x.distance - y.distance);
      const linksPerParticle = Math.max(1, Math.round(maxLinksPerParticle * this.settings.linkDensity));
      const stride = Math.max(1, Math.ceil(neighbours.length / linksPerParticle));
      for (let n = 0; n < Math.min(linksPerParticle, neighbours.length); n++) {
        const item = neighbours[Math.min(neighbours.length - 1, n * stride)];
        if (item.distance <= linkCutoff && a < item.b) links.push({ a, b: item.b, distance: item.distance, phase: random1(a + 1, item.b + 1, 127) });
      }
    }
    this.links = links;
  }

  update(dt: number, now: number): void {
    this.state.time += dt;
    this.state.rotation += dt * this.settings.rotationSpeed * 0.36;
    this.state.tilt = lerp(this.state.tilt, this.state.targetTilt, 1 - Math.pow(0.002, dt));
    const elapsed = now - this.morphStart;
    const morphT = Math.min(1, elapsed / Math.max(1, this.settings.morphMs));
    const ease = morphT < 0.5 ? 2 * morphT * morphT : 1 - Math.pow(-2 * morphT + 2, 2) / 2;
    for (const p of this.particles) {
      let [x, y, z] = p.home;
      if (this.state.pointer.active) {
        const dx = p.position[0] - this.state.pointer.x;
        const dy = p.position[1] - this.state.pointer.y;
        const distance = Math.hypot(dx, dy);
        const radius = 0.42;
        if (distance > 0.0001 && distance < radius) {
          const force = Math.pow(1 - distance / radius, 2) * 0.24;
          x += (dx / distance) * force;
          y += (dy / distance) * force;
        }
      }
      if (this.state.wave) {
        const dx = p.home[0] - this.state.wave.x;
        const dy = p.home[1] - this.state.wave.y;
        const distance = Math.hypot(dx, dy);
        const delta = Math.abs(distance - this.state.wave.radius);
        if (delta < 0.16) {
          const push = (1 - delta / 0.16) * this.state.wave.strength * 0.22;
          if (distance > 0.0001) { x += (dx / distance) * push; y += (dy / distance) * push; }
        }
      }
      const target: Vec3 = [lerp(p.position[0], x, ease), lerp(p.position[1], y, ease), lerp(p.position[2], z, ease)];
      const spring = 1 - Math.pow(0.0025, dt);
      p.velocity = v(lerp(p.velocity[0], target[0] - p.position[0], 0.25), lerp(p.velocity[1], target[1] - p.position[1], 0.25), lerp(p.velocity[2], target[2] - p.position[2], 0.25));
      p.velocity = v(p.velocity[0] * 0.82, p.velocity[1] * 0.82, p.velocity[2] * 0.82);
      p.position = v(p.position[0] + p.velocity[0] * spring * 4, p.position[1] + p.velocity[1] * spring * 4, p.position[2] + p.velocity[2] * spring * 4);
    }
    if (this.state.wave) {
      this.state.wave.radius += dt * 1.35;
      this.state.wave.strength = Math.max(0, 1 - this.state.wave.radius / 1.4);
      if (this.state.wave.strength === 0) this.state.wave = null;
    }
  }

  setSettings(settings: SceneSettings): void {
    const densityChanged = settings.linkDensity !== this.settings.linkDensity;
    this.settings = settings;
    if (densityChanged) this.rebuildLinks();
  }

  setPointer(x: number, y: number, active: boolean): void {
    this.state.pointer = { x, y, active };
  }

  pulse(x: number, y: number): void {
    this.state.wave = { x, y, radius: 0.02, strength: 1 };
  }
}
