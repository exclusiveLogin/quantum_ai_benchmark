// Источник данных сцены — единственная точка, откуда UI берёт значения.
// Правило ТЗ: источник отделён от кода. В статичном режиме это встроенный снимок JSON
// (ленивая загрузка динамическим import() с литеральным путём); в режиме с беком
// та же функция читалась бы из API — компоненты не меняются.

import type {
  NodeDatum, TopologyDatum, PresetDatum, AccentDatum, LogTemplate, ChannelDatum, WidgetDatum, ParticleParam,
} from '../domain/types';

export interface SceneData {
  core: {
    project: string;
    subtitle: string;
    statusLabel: string;
    particleCount: ParticleParam;
    morphMs: number;
    sliderRanges: {
      speed: { min: number; max: number; step: number };
      density: { min: number; max: number; step: number };
      pulseHz: { min: number; max: number; step: number };
    };
    camera: { distance: number; fov: number; spinBaseRadPerSec: number };
    physics: ScenePhysics;
    linkStyle: SceneLinkStyle;
    particleStyle: SceneParticleStyle;
    themes: Record<'dark' | 'light', ThemeVisual>;
    widgets: WidgetDatum[];
    specFacts: Array<{ title: string; desc: string }>;
    logStyle: { animMs: number; scrollTweenMs: number };
  };
  nodes: NodeDatum[];
  topologies: TopologyDatum[];
  presets: PresetDatum[];
  accents: AccentDatum[];
  logs: { historyLimit: number; pool: LogTemplate[]; levelColors: Record<string, string>; sourceColors: Record<string, string> };
  channels: { items: ChannelDatum[]; windowMs: number; trailFade: number };
}

export interface ScenePhysics {
  cursorRadiusPx: number; cursorForce: number; springK: number; damping: number;
  waveLifeMs: number; waveSpeedPxPerSec: number; waveWidthPx: number; waveForcePx: number;
}
export interface SceneLinkStyle {
  maxPerNode: number; widthPx: number; flickerSpeed: number; dimOthersAlpha: number; focusFadeBand: number;
  focusLink: { alphaMin: number; alphaMax: number; dashFlow: [number, number]; lineWidthPx: number; glowBlur: number };
}
export interface SceneParticleStyle {
  baseRadiusPx: number; selectedRadiusPx: number; depthNearBoost: number; glowBlurSelected: number; fadeMs: number;
}
export interface ThemeVisual { inkMultiplier: number; lineAlphaBoost: number; gridAlpha: number; glowAsShadow: boolean; sceneBg: string }

/** Загрузка снимка сцены. Литеральные пути — требование канона (динамический import). */
export async function loadSceneData(): Promise<SceneData> {
  const [core, nodesFile, topologiesFile, presetsFile, accentsFile, logsFile, channelsFile] = await Promise.all([
    import('./core.json'),
    import('./nodes.json'),
    import('./topologies.json'),
    import('./presets.json'),
    import('./accents.json'),
    import('./logs.json'),
    import('./channels.json'),
  ]);
  return {
    // JSON-модуль структурно шире интерфейса (dashFlow: number[] → [number, number]) — приводим через unknown
    core: core.default as unknown as SceneData['core'],
    nodes: (nodesFile.default as { nodes: NodeDatum[] }).nodes,
    topologies: (topologiesFile.default as { items: TopologyDatum[] }).items,
    presets: (presetsFile.default as unknown as { items: PresetDatum[] }).items,
    accents: (accentsFile.default as { items: AccentDatum[]; default: string }).items,
    logs: logsFile.default as unknown as SceneData['logs'],
    channels: channelsFile.default as unknown as SceneData['channels'],
  };
}
