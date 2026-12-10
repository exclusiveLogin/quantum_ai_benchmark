// Движок сцены: частицы, связи, проекция, реакции (курсор/волна), телеметрия-источники.
// Один rAF-цикл шагает его; React-приборы подписываются на store и перерисовываются по шагу.
// Значения домена (узлы/пресеты/каналы) приходят из данных, а не вшиты в движок.

import type {
  NodeData,
  PresetData,
  ChannelData,
  AccentData,
  LogMessage,
  V3,
  Projected,
  ClusterStat,
  LogLine,
  SceneParams,
} from './types'
import { approach, clamp, lerp } from './math'
import { buildTopology, TOPO_BY_ID } from './topology'

/** Простой pub/sub: подписчики (приборы) перерисовываются по шагу движка. */
export class SceneStore {
  private listeners = new Set<() => void>()
  subscribe(fn: () => void): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }
  emit(): void {
    for (const fn of this.listeners) fn()
  }
}

// проекция: камера на расстоянии VIEW_D, фокус в пикселях при глубине 0 ~ 171 px для единичной фигуры
const VIEW_D = 4.2
const FOCAL_PX = 720
const DEPTH_RANGE = 3.0 // диапазон z после поворотов, нормируем яркость/размер по нему

// реакции
const CURSOR_R = 160 // px, радиус влияния курсора
const CURSOR_K = 150 // сила отталкивания (px/с у равновесия ~ K/SPRING)
const CURSOR_SPRING = 6 // возврат к месту
const WAVE_MAX = 1.0 // с, жизнь ударной волны
const WAVE_R = 720 // px, максимальный радиус волны
const WAVE_K = 900 // сила волны

function hueToHex(hue: number): string {
  // hsl -> hex для цвета акцента сцены при фокусе на узле
  const h = ((hue % 360) + 360) % 360 / 360
  const s = 0.9, l = 0.62
  const a = s * Math.min(l, 1 - l)
  const f = (n: number) => {
    const k = (n + h * 12) % 12
    const c = l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))
    return Math.round(clamp(c, 0, 1) * 255).toString(16).padStart(2, '0')
  }
  return `#${f(0)}${f(8)}${f(4)}`
}

export class Engine {
  store = new SceneStore()

  // доменные данные (источник значений)
  nodes: NodeData[]
  presets: PresetData[]
  channels: ChannelData[]
  accents: AccentData[]
  logPool: LogMessage[]

  // живые параметры
  params: SceneParams = { particleCount: 150, speed: 1.0, linkDensity: 0.55, pulseHz: 1.2 }
  presetId = 'neuronal-calm'
  accentChoice = 'auto' // 'auto' | id цвета
  selectedNodes = new Set<number>()
  accentNodeHue: number | null = null // оттенок последнего фокуса (красит сцену)

  // камера
  yaw = 0.3
  tilt = 0.35
  targetTilt = 0.35

  // частицы
  topologyId = 'sphere'
  targets: V3[] = []
  pos: V3[] = []
  disp: { x: number; y: number }[] = [] // смещение курсор/волна (экран)
  proj: Projected[] = []

  // связи
  links: Array<[number, number]> = []
  linkPhase: number[] = []
  linksDirty = true

  // осциллограф и лог
  ch1: number[] = []
  ch2: number[] = []
  scopeLen = 140
  private impulseTimer = 0
  private logTimer = 0
  private logSeq = 0
  private sessionStart = performance.now()
  lines: LogLine[] = []

  // реакции
  cursor: { x: number; y: number } | null = null
  wave: { cx: number; cy: number; age: number } | null = null

  // canvas
  w = 800
  h = 600
  cx = 400
  cy = 300

  // время сцены (публичное — читают приборы и сцена для пульса/мерцания)
  time = 0

  constructor(args: {
    nodes: NodeData[]
    presets: PresetData[]
    channels: ChannelData[]
    accents: AccentData[]
    logPool: LogMessage[]
  }) {
    this.nodes = args.nodes
    this.presets = args.presets
    this.channels = args.channels
    this.accents = args.accents
    this.logPool = args.logPool
    this.rebuildTargets(this.params.particleCount, true)
    // стартовое состояние по первому пресету без выбора узлов (при старте не выбрано ничего)
  }

  // --- настройка ---

  resize(w: number, h: number): void {
    this.w = w
    this.h = h
    this.cx = w / 2
    this.cy = h / 2
  }

  setParticleCount(n: number): void {
    this.params.particleCount = n
    this.rebuildTargets(n, true)
    this.linksDirty = true
  }

  setSpeed(v: number): void {
    this.params.speed = v
  }
  setLinkDensity(v: number): void {
    this.params.linkDensity = v
  }
  setPulseHz(v: number): void {
    this.params.pulseHz = v
  }

  /** Применить пресет: темпы, топология, акцент (если авто) и выделение своих узлов (Calm 2 / Storm 6). */
  applyPreset(id: string): void {
    const p = this.presets.find((x) => x.id === id)
    if (!p) return
    this.presetId = id
    this.params.speed = p.speed
    this.params.linkDensity = p.linkDensity
    this.params.pulseHz = p.pulseHz
    this.setTopology(p.topology)
    if (this.accentChoice === 'auto') this.accentNodeHue = null
    // пресет выделяет свои узлы (замена текущему мультивыбору): Calm 2 / Storm 6 и т.д.
    this.selectedNodes = new Set(p.activeNodes)
  }

  setTopology(id: string): void {
    if (!TOPO_BY_ID.has(id)) return
    this.topologyId = id
    this.targetTilt = TOPO_BY_ID.get(id)!.tilt
    this.rebuildTargets(this.params.particleCount, false)
    this.linksDirty = true
  }

  setAccent(id: string): void {
    this.accentChoice = id
    if (id !== 'auto') this.accentNodeHue = null // ручной выбор перебивает фокус-узел
  }

  /** Клик по строке узла: мультивыбор (toggle). Повторный — снимает. */
  toggleNode(index: number): void {
    if (this.selectedNodes.has(index)) {
      this.selectedNodes.delete(index)
      // если снимем узел, чей hue красил сцену, и других выбранных нет — отдаём акцент режиму «авто»
      if (this.accentNodeHue !== null && this.hueOf(index) === this.accentNodeHue) {
        const arr = Array.from(this.selectedNodes)
        const remaining = arr.length ? arr[arr.length - 1] : null
        this.accentNodeHue = remaining !== null ? this.hueOf(remaining) : null
      }
    } else {
      this.selectedNodes.add(index)
      this.accentNodeHue = this.hueOf(index) // акцент сцены перекрашивается под узел
    }
  }

  private hueOf(index: number): number {
    return this.nodes[index]?.hue ?? 196
  }

  setCursor(pt: { x: number; y: number } | null): void {
    this.cursor = pt
  }

  /** Ударная волна от клика в сцене (экран). */
  shockwave(sx: number, sy: number): void {
    this.wave = { cx: sx, cy: sy, age: 0 }
  }

  // --- подготовка позиций ---

  private rebuildTargets(n: number, snap: boolean): void {
    const t = buildTopology(this.topologyId, n)
    this.targets = t
    if (snap) {
      this.pos = t.map((p) => ({ ...p }))
      this.disp = t.map(() => ({ x: 0, y: 0 }))
    } else {
      // морфинг: pos остаётся на месте и плавно догоняет новые targets
      while (this.pos.length < t.length) this.disp.push({ x: 0, y: 0 })
    }
    this.pos.length = n
    this.disp.length = n
    for (let i = 0; i < n; i++) {
      if (!this.pos[i]) this.pos[i] = { ...t[i] }
      if (!this.disp[i]) this.disp[i] = { x: 0, y: 0 }
    }
  }

  // --- проекция ---

  private project(p: V3): Projected {
    const cy_ = Math.cos(this.yaw)
    const sy_ = Math.sin(this.yaw)
    const x1 = p.x * cy_ - p.z * sy_
    const z1 = p.x * sy_ + p.z * cy_
    const ct = Math.cos(this.tilt)
    const st = Math.sin(this.tilt)
    const y1 = p.y * ct - z1 * st
    const z2 = p.y * st + z1 * ct
    const s = FOCAL_PX / (VIEW_D - z2)
    const depthNorm = clamp((z2 + 1.5) / DEPTH_RANGE, 0, 1)
    return {
      x: this.cx + x1 * s,
      y: this.cy + y1 * s,
      depth: z2,
      scale: s,
      brightness: 1 - 0.62 * depthNorm,
      nodeIndex: 0,
      selected: false,
    }
  }

  /** world-точка на плоскости глубины 0 из экранных координат (для курсора). */
  private screenToWorldPlane(mx: number, my: number): V3 {
    const s0 = FOCAL_PX / VIEW_D
    const x1 = (mx - this.cx) / s0
    const y1 = (my - this.cy) / s0
    const py = y1 * Math.cos(this.tilt)
    const z1 = -y1 * Math.sin(this.tilt)
    const cy_ = Math.cos(this.yaw)
    const sy_ = Math.sin(this.yaw)
    return {
      x: x1 * cy_ + z1 * sy_,
      y: py,
      z: -x1 * sy_ + z1 * cy_,
    }
  }

  // --- связи: пространственная сетка, ≤5 соседей, детерминированно ---

  private buildLinks(): void {
    const n = this.pos.length
    const topo = TOPO_BY_ID.get(this.topologyId)
    const baseThresh = (2.1 * Math.pow(Math.max(8, n), -1 / 3)) * (topo?.linkScale ?? 1)
    const cell = Math.max(0.05, baseThresh)
    const thresh2 = baseThresh * baseThresh
    type CellKey = string
    const grid = new Map<CellKey, number[]>()
    const keyOf = (x: number, y: number, z: number) =>
      `${(x / cell) | 0},${(y / cell) | 0},${(z / cell) | 0}`
    for (let i = 0; i < n; i++) {
      const p = this.pos[i]
      const k = keyOf(p.x, p.y, p.z)
      let arr = grid.get(k)
      if (!arr) grid.set(k, (arr = []))
      arr.push(i)
    }
    const pairs = new Set<string>()
    const cand: Array<{ i: number; d2: number }> = []
    for (let i = 0; i < n; i++) {
      const p = this.pos[i]
      const cx0 = (p.x / cell) | 0
      const cy0 = (p.y / cell) | 0
      const cz0 = (p.z / cell) | 0
      cand.length = 0
      for (let dx = -1; dx <= 1; dx++)
        for (let dy = -1; dy <= 1; dy++)
          for (let dz = -1; dz <= 1; dz++) {
            const arr = grid.get(`${cx0 + dx},${cy0 + dy},${cz0 + dz}`)
            if (!arr) continue
            for (const j of arr) {
              if (j === i) continue
              const q = this.pos[j]
              const d2 = (p.x - q.x) ** 2 + (p.y - q.y) ** 2 + (p.z - q.z) ** 2
              if (d2 < thresh2) cand.push({ i: j, d2 })
            }
          }
      cand.sort((a, b) => a.d2 - b.d2)
      let taken = 0
      for (const c of cand) {
        if (taken >= 5) break
        const a = Math.min(i, c.i)
        const b = Math.max(i, c.i)
        const key = `${a * 100000 + b}`
        if (!pairs.has(key)) {
          pairs.add(key)
          this.links.push([a, b])
          taken++
        }
      }
    }
    this.linkPhase = []
    for (let i = 0; i < this.links.length; i++) this.linkPhase[i] = ((i * 12.9898) % 1)
    this.linksDirty = false
  }

  // --- шаг ---

  step(dt: number): void {
    this.time += dt
    const n = this.pos.length
    if (n === 0) return

    // морфинг позиций к цели + плавный поворот камеры
    const morphK = 1 - Math.exp(-dt / 0.16)
    for (let i = 0; i < n; i++) {
      const p = this.pos[i]
      const t = this.targets[i]
      p.x = approach(p.x, t.x, morphK)
      p.y = approach(p.y, t.y, morphK)
      p.z = approach(p.z, t.z, morphK)
    }
    this.yaw += this.params.speed * 1.15 * dt
    this.tilt = approach(this.tilt, this.targetTilt, 1 - Math.exp(-dt * 3))

    if (this.linksDirty) this.buildLinks()

    // проекция + реакции в экранном пространстве
    const cursorWorld = this.cursor ? this.screenToWorldPlane(this.cursor.x, this.cursor.y) : null
    for (let i = 0; i < n; i++) {
      const pr = this.project(this.pos[i])
      pr.nodeIndex = Math.floor((i * this.nodes.length) / n) // непрерывный блок индексов
      pr.selected = this.selectedNodes.has(pr.nodeIndex)
      this.proj[i] = pr
      const rx = pr.x + this.disp[i].x
      const ry = pr.y + this.disp[i].y

      // курсор: отталкивание (1-d/R)², пружина возврата
      if (this.cursor) {
        const dx = rx - this.cursor.x
        const dy = ry - this.cursor.y
        const d = Math.hypot(dx, dy)
        if (d < CURSOR_R && d > 0.5) {
          const falloff = 1 - d / CURSOR_R
          const push = CURSOR_K * falloff * falloff / (d / CURSOR_R + 0.08)
          this.disp[i].x += ((dx / d) * push - this.disp[i].x * CURSOR_SPRING) * dt
          this.disp[i].y += ((dy / d) * push - this.disp[i].y * CURSOR_SPRING) * dt
        } else {
          this.disp[i].x -= this.disp[i].x * CURSOR_SPRING * dt
          this.disp[i].y -= this.disp[i].y * CURSOR_SPRING * dt
        }
      } else {
        this.disp[i].x -= this.disp[i].x * CURSOR_SPRING * dt
        this.disp[i].y -= this.disp[i].y * CURSOR_SPRING * dt
      }

      // ударная волна: кольцо расходится, частицы в полосе выталкиваются
      if (this.wave) {
        const life = this.wave.age / WAVE_MAX
        if (life >= 1) {
          this.wave = null
        } else {
          const radius = WAVE_R * life
          const bandW = 95
          const dx = rx - this.wave.cx
          const dy = ry - this.wave.cy
          const d = Math.hypot(dx, dy)
          if (d > 0.5 && Math.abs(d - radius) < bandW) {
            const strength = (1 - life) * WAVE_K * (1 - Math.abs(d - radius) / bandW)
            this.disp[i].x += (dx / d) * strength * dt
            this.disp[i].y += (dy / d) * strength * dt
          }
        }
      }
    }
    if (this.wave) this.wave.age += dt

    this.sampleScope(dt)
    this.emitLog(dt)
    this.store.emit()
  }

  // --- осциллограф: CH1 импульсы (частые пики), CH2 энергия ядра (медленная волна) ---

  private sampleScope(dt: number): void {
    const avgLoad = this.nodes.reduce((s, nd) => s + nd.load, 0) / this.nodes.length
    // CH2 — медленная волна от вращения и энергии ядра
    const energy = 0.5 + 0.5 * avgLoad
    const ch2v = 0.5 + 0.42 * Math.sin(this.yaw * 2.0) * energy
    this.ch2.push(clamp(ch2v, 0, 1))
    if (this.ch2.length > this.scopeLen) this.ch2.shift()
    // CH1 — импульсы: пики с частотой ~ pulseHz, иначе тихий фон
    this.impulseTimer += dt
    const interval = 1 / (this.params.pulseHz * 2.2 + 0.4)
    if (this.impulseTimer >= interval) {
      this.impulseTimer = 0
      const amp = this.channels[0]?.amplitude ?? 0.9
      this.ch1.push(Math.random() ** 2 * amp)
    } else {
      this.ch1.push(0.02 + Math.random() * 0.03)
    }
    if (this.ch1.length > this.scopeLen) this.ch1.shift()
  }

  // --- живой лог: строка = время · источник · уровень · код · значение ---

  private emitLog(dt: number): void {
    this.logTimer += dt
    const interval = 1 / (this.params.pulseHz * 0.8 + 0.4)
    if (this.logTimer < interval) return
    this.logTimer = 0
    const preset = this.presets.find((p) => p.id === this.presetId)
    const mood = preset?.logMood ?? 'info'
    const pool = this.logPool.filter((m) => m.moods.includes(mood))
    const pick = pool.length ? pool[(Math.random() * pool.length) | 0] : this.logPool[0]
    let source: string
    let hue: number
    if (pick.source === 'core') {
      source = 'CORE'
      hue = 270
    } else {
      const idx = (Math.random() * this.nodes.length) | 0
      source = this.nodes[idx].id
      hue = this.nodes[idx].hue
    }
    let level = pick.level
    if (mood === 'warn' && Math.random() < 0.35) level = 'WARN'
    const nodeIdx = source === 'CORE' ? 0 : this.nodes.findIndex((nd) => nd.id === source)
    const voltage = this.nodes[nodeIdx >= 0 ? nodeIdx : 0].voltage
    const code =
      '0x' +
      ((Math.random() * 0xffffff) | 0).toString(16).padStart(6, '0').toUpperCase()
    const value = pick.source === 'core' ? `${(voltage * (0.8 + Math.random() * 0.4)).toFixed(3)} V` : `${voltage.toFixed(2)} V`
    this.logSeq++
    this.lines.push({
      id: this.logSeq,
      timeMs: performance.now() - this.sessionStart,
      source,
      level,
      code,
      value,
      hue,
    })
    if (this.lines.length > 240) this.lines.splice(0, this.lines.length - 240)
  }

  // --- источники для приборов ---

  /** Гистограмма распределения частиц по глубине, группами по узлам. bin 0 — ближайшие к камере. */
  depthHistogram(bins: number): number[][] {
    const n = this.nodes.length
    const out: number[][] = Array.from({ length: n }, () => new Array(bins).fill(0))
    if (!this.proj.length) return out
    let lo = -1.6
    let hi = 1.6
    for (const pr of this.proj) {
      const b = clamp(Math.floor(((pr.depth - lo) / (hi - lo)) * bins), 0, bins - 1)
      out[pr.nodeIndex][b]++
    }
    return out
  }

  /** Моменты облака частиц каждого узла: центроид, эллипс 1σ, энергия. */
  clusterStats(): ClusterStat[] {
    const n = this.nodes.length
    const stats: ClusterStat[] = new Array(n)
    const counts = new Array(n).fill(0)
    for (let i = 0; i < n; i++) stats[i] = { nodeIndex: i, cx: 0, cy: 0, rx: 0, ry: 0, angle: 0, energy: 0, count: 0, selected: false }
    // накапливаем экранную статистику по частицам
    const sx = new Array(n).fill(0)
    const sy = new Array(n).fill(0)
    const cxx = new Array(n).fill(0)
    const cyy = new Array(n).fill(0)
    const cxy = new Array(n).fill(0)
    for (const pr of this.proj) {
      const k = pr.nodeIndex
      sx[k] += pr.x
      sy[k] += pr.y
      counts[k]++
    }
    for (const pr of this.proj) {
      const k = pr.nodeIndex
      if (counts[k] === 0) continue
      const mx = sx[k] / counts[k]
      const my = sy[k] / counts[k]
      cxx[k] += (pr.x - mx) ** 2
      cyy[k] += (pr.y - my) ** 2
      cxy[k] += (pr.x - mx) * (pr.y - my)
    }
    let maxE = 0.0001
    const energyArr = new Array(n)
    for (let k = 0; k < n; k++) {
      const nd = this.nodes[k]
      const e = nd.load * nd.voltage * Math.max(1, counts[k])
      energyArr[k] = e
      if (e > maxE) maxE = e
    }
    for (let k = 0; k < n; k++) {
      const cnt = counts[k]
      const cxv = cnt ? sx[k] / cnt : this.cx
      const cyv = cnt ? sy[k] / cnt : this.cy
      // ковариация 2x2 -> собственные значения/векторы (полуоси эллипса 1σ)
      const a = cnt ? cxx[k] / cnt : 0
      const b = cnt ? cxy[k] / cnt : 0
      const d = cnt ? cyy[k] / cnt : 0
      const trace = a + d
      const det = a * d - b * b
      const disc = Math.max(0, trace * trace / 4 - det)
      const srt = Math.sqrt(disc)
      const l1 = trace / 2 + srt
      const l2 = trace / 2 - srt
      const rx = 2 * Math.sqrt(Math.max(0, l1))
      const ry = 2 * Math.sqrt(Math.max(0, l2))
      const angle = cnt ? 0.5 * Math.atan2(2 * b, a - d) : 0
      stats[k] = {
        nodeIndex: k,
        cx: cxv,
        cy: cyv,
        rx,
        ry,
        angle,
        energy: energyArr[k],
        count: cnt,
        selected: this.selectedNodes.has(k),
      }
    }
    return stats
  }

  scope(): { ch1: number[]; ch2: number[] } {
    return { ch1: this.ch1, ch2: this.ch2 }
  }

  /** Цвет акцента сцены: фокус-узел перебивает; иначе ручной выбор или пресет. */
  sceneAccentHex(): string {
    if (this.accentNodeHue !== null) return hueToHex(this.accentNodeHue)
    if (this.accentChoice !== 'auto') {
      const a = this.accents.find((x) => x.id === this.accentChoice)
      if (a?.hex) return a.hex
    }
    return this.presets.find((p) => p.id === this.presetId)?.accent ?? '#00f0ff'
  }

  get selectedCount(): number {
    return this.selectedNodes.size
  }
}
