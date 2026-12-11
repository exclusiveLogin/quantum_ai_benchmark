// Общие типы домена Quantum Neural Core. Значения приходят из данных (src/data/*),
// а не вшиты в код: это единственный источник значений сцены.

export type LogMood = 'calm' | 'info' | 'pulse' | 'warn'
export type LogLevel = 'BOOT' | 'INFO' | 'PULSE' | 'WARN' | 'DRIFT'

export interface NodeData {
  index: number
  id: string
  name: string
  channel: string
  voltage: number
  load: number
  hue: number
}

export interface PresetData {
  id: string
  label: string
  accent: string
  topology: string
  topologyAlt: string
  speed: number
  linkDensity: number
  pulseHz: number
  logMood: LogMood
  activeNodes: number[]
}

export interface ChannelData {
  id: string
  label: string
  color: string
  kind: 'impulses' | 'energy'
  baseRate: number
  amplitude: number
}

export interface AccentData {
  id: string
  label: string
  hex: string
}

export interface SpecCard {
  id: string
  title: string
  lines: string[]
}

export interface LogMessage {
  id: string
  level: LogLevel
  moods: LogMood[]
  source: 'core' | 'node'
  text: string
}

/** Живые регуляторы сцены (слайдеры дока + пресеты). Параметры, а не константы. */
export interface SceneParams {
  particleCount: number // 60..400, шаг 10, по умолчанию 150
  speed: number // множитель вращения
  linkDensity: number // 0..1
  pulseHz: number // импульсов в секунду
}

export interface V3 {
  x: number
  y: number
  z: number
}

/** Проекция частицы в экранные координаты (без смещения курсора/волны). */
export interface Projected {
  x: number // экран, px
  y: number // экран, px
  depth: number // world z после поворотов; больше — дальше
  scale: number // перспективный масштаб (больше — ближе)
  brightness: number // 0..1, монотонно по глубине
  nodeIndex: number
  selected: boolean
}

export interface ClusterStat {
  nodeIndex: number
  cx: number // центр облака в экранах
  cy: number
  rx: number // полуось X (единый масштаб)
  ry: number // полуось Y
  angle: number // наклон главной оси, рад
  energy: number // нагрузка × напряжение × число частиц кластера
  count: number
  selected: boolean
}

export interface LogLine {
  id: number // стабильный ключ (не индекс!) для анимации без мерцания
  timeMs: number // от начала сессии
  source: string // 'CORE' или 'NX-0N'
  level: LogLevel
  code: string // hex-код
  value: string // значение с единицей, напр. '0.84 V'
  hue: number // оттенок источника (для цвета)
}
