// Библиотека топологий (режимов). 14 форм — морфология из MATH.md §6 / DESIGN.md.
// Каждая генерирует точки в НЕПРЕРЫВНОМ порядке обхода, чтобы непрерывные блоки
// индексов (k = i·N/particleCount) давали пространственно связные кластеры узлов.
// Формы детерминированы (seeded PRNG), а не случайным шумом: фракталы — настоящей рекурсией.

import type { V3 } from './types'
import { gaussian, normalizeToUnit } from './math'

export interface TopoSpec {
  id: string
  label: string
  family: string
  tilt: number // целевой наклон камеры, рад
  linkScale: number // множитель порога связей (плотность рисунка)
}

export const TOPOLOGIES: TopoSpec[] = [
  { id: 'sphere', label: 'Fibonacci sphere', family: 'base', tilt: 0.35, linkScale: 1.0 },
  { id: 'torus', label: 'Torus', family: 'ring', tilt: 1.0, linkScale: 1.05 },
  { id: 'disc', label: 'Disc', family: 'ring', tilt: 1.35, linkScale: 0.95 },
  { id: 'helix', label: 'Double helix', family: 'spiral', tilt: 0.55, linkScale: 1.0 },
  { id: 'bundle', label: 'Bundle', family: 'bundle', tilt: 0.2, linkScale: 1.25 },
  { id: 'bundle-broken', label: 'Broken bundle', family: 'bundle', tilt: 0.5, linkScale: 1.2 },
  { id: 'fractal-tree', label: 'Fractal tree', family: 'fractal', tilt: 0.5, linkScale: 1.1 },
  { id: 'fractal-shell', label: 'Fractal shell', family: 'fractal', tilt: 0.7, linkScale: 0.9 },
  { id: 'fractal-snowflake', label: 'Fractal snowflake', family: 'fractal', tilt: 0.25, linkScale: 1.0 },
  { id: 'fractal-tetra', label: 'Sierpinski tetra', family: 'fractal', tilt: 0.785, linkScale: 0.95 },
  { id: 'shard-field', label: 'Shard field', family: 'cluster', tilt: 0.6, linkScale: 1.1 },
  { id: 'vortex', label: 'Vortex', family: 'spiral', tilt: 0.9, linkScale: 1.0 },
  { id: 'lattice-cube', label: 'Cube lattice', family: 'lattice', tilt: 0.785, linkScale: 1.0 },
  { id: 'nebula', label: 'Nebula', family: 'cloud', tilt: 0.6, linkScale: 1.05 },
]

export const TOPO_BY_ID = new Map(TOPOLOGIES.map((t) => [t.id, t]))

// --- детерминированный PRNG (mulberry32) из сидa "id:i" ---
function hashStr(s: string): number {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}
function rng(id: string, i: number): () => number {
  let a = hashStr(`${id}:${i}`) >>> 0
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

type Gen = (n: number, id: string) => V3[]

const goldenAngle = Math.PI * (3 - Math.sqrt(5))

// 1. сфера — база
const sphere: Gen = (n) => {
  const out: V3[] = new Array(n)
  for (let i = 0; i < n; i++) {
    const t = (i + 0.5) / n
    const y = 1 - t * 2
    const r = Math.sqrt(Math.max(0, 1 - y * y))
    out[i] = { x: Math.cos(-goldenAngle * i) * r, y, z: Math.sin(-goldenAngle * i) * r }
  }
  return out
}

// 2. тор в плоскости XZ (при вращении вокруг Y не схлопывается в ленту)
const torus: Gen = (n) => {
  const out: V3[] = []
  const R = 0.72
  const r = 0.28
  const nu = Math.max(4, Math.round(Math.sqrt(n * 1.6)))
  const nv = Math.max(3, Math.ceil(n / nu))
  for (let a = 0; a < nu; a++) {
    const u = (a / nu) * Math.PI * 2
    for (let b = 0; b < nv && out.length < n; b++) {
      const v = (b / nv) * Math.PI * 2
      const cr = R + r * Math.cos(v)
      out.push({ x: cr * Math.cos(u), y: r * Math.sin(v), z: cr * Math.sin(u) })
    }
  }
  return normalizeToUnit(out).slice(0, n)
}

// 3. плоский диск в XZ, спиральное заполнение (виден почти сверху)
const disc: Gen = (n) => {
  const out: V3[] = new Array(n)
  for (let i = 0; i < n; i++) {
    const rr = Math.sqrt((i + 0.5) / n)
    const th = goldenAngle * i
    out[i] = { x: rr * Math.cos(th), y: gaussian() * 0.02, z: rr * Math.sin(th) }
  }
  return out
}

// 4. двойная спираль: две нити со сдвигом 180°
const helix: Gen = (n) => {
  const out: V3[] = new Array(n)
  const turns = 5
  for (let i = 0; i < n; i++) {
    const strand = i % 2
    const t = i / n
    const rad = (t * turns + strand * 0.5) * Math.PI * 2
    const R = 0.55
    out[i] = { x: Math.cos(rad) * R, y: (t - 0.5) * 2 + gaussian() * 0.03, z: Math.sin(rad) * R }
  }
  return out
}

// 5. пучок: плотный рой вокруг общей вертикальной оси
const bundle: Gen = (n) => {
  const out: V3[] = new Array(n)
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1 || 1)
    const y = (t - 0.5) * 2
    const ang = i * 2.39996323
    const rad = 0.26 + 0.1 * gaussian()
    out[i] = { x: Math.cos(ang) * rad, y, z: Math.sin(ang) * rad }
  }
  return out
}

// 6. ломаный пучок: сегменты со смещёнными осями (зигзаг), искры на стыках
const bundleBroken: Gen = (n) => {
  const out: V3[] = new Array(n)
  const segs = 4
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1 || 1)
    const seg = Math.min(segs - 1, Math.floor(t * segs))
    const y = (t - 0.5) * 2
    const off = (seg % 2 === 0 ? 1 : -1) * 0.28 // зигзаг оси по X
    const ang = i * 2.39996323
    const rad = 0.24 + 0.1 * gaussian()
    // на стыках — «искры»: точки чуть дальше от оси
    const seam = Math.abs((t * segs) - Math.round(t * segs))
    const burst = seam < 0.06 ? 0.22 : 0
    out[i] = { x: Math.cos(ang) * rad + off + gaussian() * burst, y, z: Math.sin(ang) * rad }
  }
  return out
}

// 7. фрактальное дерево: рекурсивное ветвление, точки вдоль рёбер
interface Seg { a: V3; b: V3 }
function treeSegments(depth: number): Seg[] {
  const segs: Seg[] = []
  const branch = (a: V3, dir: V3, length: number, d: number) => {
    const b = { x: a.x + dir.x * length, y: a.y + dir.y * length, z: a.z + dir.z * length }
    segs.push({ a, b })
    if (d <= 0) return
    const spread = 0.62
    const lenK = 0.72
    branch(b, { x: dir.x * Math.cos(spread) - dir.y * Math.sin(spread), y: dir.y * Math.cos(spread) + dir.x * Math.sin(spread), z: dir.z }, length * lenK, d - 1)
    branch(b, { x: dir.x * Math.cos(-spread) - dir.y * Math.sin(-spread), y: dir.y * Math.cos(-spread) + dir.x * Math.sin(-spread), z: dir.z }, length * lenK, d - 1)
  }
  branch({ x: 0, y: -1.05, z: 0 }, { x: 0, y: 1, z: 0 }, 0.55, depth)
  return segs
}
const fractalTree: Gen = (n, id) => {
  const segs = treeSegments(5)
  const total = segs.reduce((s, seg) => s + Math.max(0.0001, Math.hypot(seg.b.x - seg.a.x, seg.b.y - seg.a.y, seg.b.z - seg.a.z)), 0)
  const out: V3[] = new Array(n)
  for (let i = 0; i < n; i++) {
    // взвешенный выбор ребра по длине, детерминированно по индексу
    const r = rng(id, i)() * total
    let acc = 0
    let seg = segs[0]
    for (const s of segs) {
      const len = Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y, s.b.z - s.a.z)
      acc += len
      if (r <= acc) {
        seg = s
        break
      }
    }
    const t = rng(id, i + 1000)()
    out[i] = {
      x: seg.a.x + (seg.b.x - seg.a.x) * t + gaussian() * 0.012,
      y: seg.a.y + (seg.b.y - seg.a.y) * t + gaussian() * 0.012,
      z: seg.a.z + (seg.b.z - seg.a.z) * t + gaussian() * 0.012,
    }
  }
  return out
}

// 8. фрактальная оболочка: вложенные сферы убывающего радиуса
const fractalShell: Gen = (n, id) => {
  const depth = 4
  const out: V3[] = new Array(n)
  for (let i = 0; i < n; i++) {
    const shellFrac = i / n // 0 — внешняя, 1 — внутренняя
    const k = Math.min(depth - 1, Math.floor(shellFrac * depth))
    const radius = Math.pow(0.5, k)
    const local = (k + rng(id, i)()) / depth
    const y = 1 - local * 2
    const rr = Math.sqrt(Math.max(0, 1 - y * y)) * radius
    out[i] = { x: Math.cos(-goldenAngle * i) * rr, y: y * radius, z: Math.sin(-goldenAngle * i) * rr }
  }
  return out
}

// 9. фрактальная снежинка: плоская рекурсивная шестилучевая звезда
function snowflakePoints(depth: number): V3[] {
  const pts: V3[] = []
  const push = (a: V3, b: V3, d: number) => {
    pts.push(a)
    if (d <= 0) return
    const m1: V3 = { x: a.x + (b.x - a.x) / 3, y: a.y + (b.y - a.y) / 3, z: 0 }
    const m2: V3 = { x: a.x + (b.x - a.x) * 2 / 3, y: a.y + (b.y - a.y) * 2 / 3, z: 0 }
    const mid: V3 = { x: (m1.x + m2.x) / 2, y: (m1.y + m2.y) / 2, z: 0 }
    const h = ((b.x - a.x) * 0.5 - (b.y - a.y) * 0.29) // пик «домика»
    push(a, m1, d - 1)
    push({ x: m1.x, y: m1.y, z: 0 }, { x: mid.x + h * 0.18, y: mid.y + h * 0.18, z: 0 }, d - 1)
    push(mid, b, d - 1)
  }
  for (let arm = 0; arm < 6; arm++) {
    const ang = (arm / 6) * Math.PI * 2
    push({ x: 0, y: 0, z: 0 }, { x: Math.cos(ang), y: Math.sin(ang), z: 0 }, depth)
  }
  return pts
}
const fractalSnowflake: Gen = (n, id) => {
  const base = snowflakePoints(3)
  const out: V3[] = new Array(n)
  for (let i = 0; i < n; i++) {
    const p = base[Math.floor(rng(id, i)() * base.length)]
    // звезда вращается в 3D: кладём плоскость в XZ с лёгким наклоном по Y
    out[i] = { x: p.x * 0.95 + gaussian() * 0.01, y: gaussian() * 0.06, z: p.y * 0.95 + gaussian() * 0.01 }
  }
  return normalizeToUnit(out)
}

// 10. тетраэдр Серпинского: рекурсивное деление, вершины-частицы
function tetraCorners(depth: number): V3[] {
  const v: V3[] = [
    { x: 0, y: 1, z: 0 },
    { x: 0.943, y: -0.333, z: 0 },
    { x: -0.471, y: -0.333, z: 0.816 },
    { x: -0.471, y: -0.333, z: -0.816 },
  ]
  const mid = (a: V3, b: V3): V3 => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2 })
  let levels: V3[][] = [v]
  for (let d = 0; d < depth; d++) {
    const next: V3[][] = []
    for (const tri of levels) {
      const m01 = mid(tri[0], tri[1])
      const m12 = mid(tri[1], tri[2])
      const m02 = mid(tri[0], tri[2])
      next.push([tri[0], m01, m02])
      next.push([m01, tri[1], m12])
      next.push([m02, m12, tri[2]])
      next.push([m01, m12, m02])
    }
    levels = next
  }
  // вершины всех deepest-тетраэдров — рекурсивные точки
  const pts: V3[] = []
  for (const tri of levels) for (const p of tri) pts.push(p)
  return pts
}
const fractalTetra: Gen = (n, id) => {
  const corners = tetraCorners(4)
  const out: V3[] = new Array(n)
  for (let i = 0; i < n; i++) {
    const c = corners[Math.floor(rng(id, i)() * corners.length)]
    out[i] = { x: c.x + gaussian() * 0.02, y: c.y + gaussian() * 0.02, z: c.z + gaussian() * 0.02 }
  }
  return normalizeToUnit(out)
}

// 11. поле осколков: несколько плотных кластеров с резкими гранями
const shardField: Gen = (n, id) => {
  const centers: V3[] = [
    { x: 0.62, y: 0.4, z: -0.2 },
    { x: -0.55, y: -0.3, z: 0.45 },
    { x: 0.1, y: -0.6, z: -0.55 },
    { x: -0.3, y: 0.62, z: -0.4 },
    { x: 0.45, y: 0.05, z: 0.6 },
  ]
  const out: V3[] = new Array(n)
  const per = Math.ceil(n / centers.length)
  for (let i = 0; i < n; i++) {
    const c = centers[Math.floor(i / per)] // непрерывные блоки → кластер связен
    const jitter = 0.14
    out[i] = { x: c.x + gaussian() * jitter, y: c.y + gaussian() * jitter, z: c.z + gaussian() * jitter }
  }
  return normalizeToUnit(out)
}

// 12. воронка: спираль с сужением и закруткой к горловине
const vortex: Gen = (n) => {
  const out: V3[] = new Array(n)
  const turns = 6
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1 || 1)
    const y = (t - 0.5) * 2
    const r = 1 - 0.82 * t * t
    const ang = t * turns * Math.PI * 2
    out[i] = { x: Math.cos(ang) * r + gaussian() * 0.03, y, z: Math.sin(ang) * r + gaussian() * 0.03 }
  }
  return out
}

// 13. кубическая решётка: 3D-сетка, связи строго по осям (row-major → связно)
const latticeCube: Gen = (n) => {
  const k = Math.max(3, Math.ceil(Math.cbrt(n)))
  const out: V3[] = []
  for (let iz = 0; iz < k && out.length < n; iz++)
    for (let iy = 0; iy < k && out.length < n; iy++)
      for (let ix = 0; ix < k && out.length < n; ix++) {
        const g = (x: number) => (x / (k - 1)) * 2 - 1
        out.push({ x: g(ix), y: g(iy), z: g(iz) })
      }
  return out.slice(0, n)
}

// 14. туманность: плотное ядро + разреженная рваная периферия
const nebula: Gen = (n, id) => {
  const out: V3[] = new Array(n)
  for (let i = 0; i < n; i++) {
    const core = i / n < 0.45
    if (core) {
      out[i] = { x: gaussian() * 0.26, y: gaussian() * 0.26, z: gaussian() * 0.26 }
    } else {
      const rad = 0.5 + 0.5 * Math.pow(rng(id, i)(), 0.6)
      const th = rng(id, i)() * Math.PI * 2
      const ph = Math.acos(2 * rng(id, i + 500)() - 1)
      out[i] = {
        x: rad * Math.sin(ph) * Math.cos(th) + gaussian() * 0.05,
        y: rad * Math.cos(ph) + gaussian() * 0.05,
        z: rad * Math.sin(ph) * Math.sin(th) + gaussian() * 0.05,
      }
    }
  }
  return normalizeToUnit(out)
}

const GENERATORS: Record<string, Gen> = {
  sphere: sphere,
  torus: torus,
  disc: disc,
  helix: helix,
  bundle: bundle,
  'bundle-broken': bundleBroken,
  'fractal-tree': fractalTree,
  'fractal-shell': fractalShell,
  'fractal-snowflake': fractalSnowflake,
  'fractal-tetra': fractalTetra,
  'shard-field': shardField,
  vortex: vortex,
  'lattice-cube': latticeCube,
  nebula: nebula,
}

/** Построить целевые позиции для топологии. Порядок точек непрерывный (связные кластеры). */
export function buildTopology(id: string, n: number): V3[] {
  const gen = GENERATORS[id] ?? GENERATORS.sphere
  return gen(n, id)
}
