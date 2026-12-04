// Конфигурация сцены (канон ../spec/): ядро, каналы, лог. Числа перенесены из ТЗ без изменений.
// Это данные домена отображения — слой чистый; UI получает их через GET /api/v1/scene.

export const SCENE_CORE = {
  project: 'Quantum Neural Core',
  subtitle: 'монитор нейро-ядра и телеметрии',
  statusLabel: 'CORE ONLINE',

  particleCount: { default: 150, min: 60, max: 400, step: 10 },
  morphMs: 850,
  sliderRanges: {
    speed: { min: 0.2, max: 3.0, step: 0.05 },
    density: { min: 0.05, max: 1.0, step: 0.05 },
    pulseHz: { min: 0.2, max: 4.5, step: 0.1 },
  },

  camera: { distance: 2.6, fov: 1.35, spinBaseRadPerSec: 0.42 },
  physics: {
    cursorRadiusPx: 160,
    cursorForce: 5200,
    springK: 3.4,
    damping: 0.86,
    waveLifeMs: 1000,
    waveSpeedPxPerSec: 900,
    waveWidthPx: 90,
    waveForcePx: 26,
  },
  linkStyle: {
    maxPerNode: 5,
    widthPx: 0.8,
    flickerSpeed: 0.35,
    dimOthersAlpha: 0.37,
    focusFadeBand: 0.12,
    focusLink: { alphaMin: 0.15, alphaMax: 0.42, dashFlow: [6, 7], lineWidthPx: 1.25, glowBlur: 6 },
  },
  particleStyle: {
    baseRadiusPx: 1.35,
    selectedRadiusPx: 2.4,
    depthNearBoost: 1.9,
    glowBlurSelected: 14,
    fadeMs: 260,
  },
  themes: {
    dark: { inkMultiplier: 1.0, lineAlphaBoost: 1.0, gridAlpha: 0.16, glowAsShadow: false, sceneBg: '#07090e' },
    light: { inkMultiplier: 0.42, lineAlphaBoost: 2.0, gridAlpha: 0.34, glowAsShadow: true, sceneBg: '#eef2f7' },
  },
  logStyle: { animMs: 240, scrollTweenMs: 180, onlyNewItemAnimates: true },
  widgets: [
    { id: 'eq-spectrograph', label: 'ЭКВАЛАЙЗЕР-СПЕКТРОГРАФ', kind: 'equalizer', barsPerNode: 6, peakHoldDecay: 0.94, captionTemplate: '{nodes} NODES · {bands} BANDS · SEL {sel}', axisCaption: 'EQ · БЛИЖЕ → ДАЛЬШЕ' },
    { id: 'energy-locus', label: 'ЛОКУС РАСПРЕДЕЛЕНИЯ ЭНЕРГИИ', kind: 'locus', uniformScale: true, captionTemplate: '{nodes} NODES · LOCUS · ΣE {sum}' },
    { id: 'core-load', label: 'НАГРУЗКА ЯДРА', kind: 'load-gauge', segmentsFrom: 'nodes', captionTemplate: '{nodes} NODES · 2 CH' },
    { id: 'freq-spectrum', label: 'СПЕКТР ЧАСТОТ', kind: 'spectrum', barsPerNode: 3, drivenByPulseHz: true, captionTemplate: '{nodes} NODES · 2 CH' },
  ],
  specFacts: [
    { title: 'Fibonacci sphere', desc: 'particles on a golden-ratio spiral' },
    { title: 'Canvas 2D', desc: 'custom X/Y/Z matrices and perspective' },
    { title: 'dual-channel scope', desc: 'oscilloscope with fading beam trail' },
  ],
} as const;

export const SCENE_CHANNELS = {
  items: [
    { id: 'ch1', label: 'CH1 импульсы', color: '#00f0ff', kind: 'spikes', baseHzFactor: 1.0, amplitude: 0.78, jitter: 0.22, decayMs: 260 },
    { id: 'ch2', label: 'CH2 энергия ядра', color: '#ff2d7a', kind: 'slow-wave', baseHzFactor: 0.18, amplitude: 0.52, jitter: 0.06, decayMs: 900 },
  ],
  windowMs: 4200,
  trailFade: 0.12,
} as const;

export const SCENE_LOGS = {
  historyLimit: 240,
  pool: [
    { id: 'boot-core', level: 'BOOT', text: 'CORE LATTICE SYNC', source: 'core', valueFrom: 'core.load', moods: ['calm', 'info', 'warn', 'pulse'] },
    { id: 'info-coherence', level: 'INFO', text: 'COHERENCE LOCK', source: 'node', valueFrom: 'node.voltage', moods: ['calm', 'info'] },
    { id: 'info-field', level: 'INFO', text: 'FIELD FLUX STABLE', source: 'core', valueFrom: 'channel.ch2', moods: ['calm', 'info'] },
    { id: 'pulse-node', level: 'PULSE', text: 'NODE PULSE', source: 'node', valueFrom: 'node.voltage', moods: ['calm', 'info', 'warn', 'pulse'] },
    { id: 'pulse-gate', level: 'PULSE', text: 'GATE EMIT', source: 'node', valueFrom: 'channel.ch1', moods: ['info', 'pulse'] },
    { id: 'pulse-drain', level: 'PULSE', text: 'COHERENCE DRAIN', source: 'core', valueFrom: 'core.load', moods: ['pulse'] },
    { id: 'drift-band', level: 'DRIFT', text: 'PHASE DRIFT DETECTED', source: 'node', valueFrom: 'node.voltage', moods: ['info'] },
    { id: 'drift-lane', level: 'DRIFT', text: 'LANE REBEND', source: 'core', valueFrom: 'channel.ch2', moods: ['info'] },
    { id: 'warn-overload', level: 'WARN', text: 'CHANNEL OVERLOAD', source: 'node', valueFrom: 'node.voltage', moods: ['warn', 'pulse'] },
    { id: 'warn-decoher', level: 'WARN', text: 'DECOHERENCE SPIKE', source: 'core', valueFrom: 'core.load', moods: ['warn'] },
    { id: 'warn-thermal', level: 'WARN', text: 'THERMAL ENVELOPE', source: 'node', valueFrom: 'channel.ch1', moods: ['warn', 'pulse'] },
    { id: 'info-realign', level: 'INFO', text: 'TOPOLOGY REALIGN', source: 'core', valueFrom: 'core.load', moods: ['calm', 'info', 'warn', 'pulse'] },
  ],
  levelColors: { BOOT: '#a06cff', INFO: '#8ea3b8', PULSE: '#00f0ff', DRIFT: '#7fd4ff', WARN: '#ff2d7a' },
  sourceColors: { core: '#a06cff', node: '#00f0ff' },
} as const;
