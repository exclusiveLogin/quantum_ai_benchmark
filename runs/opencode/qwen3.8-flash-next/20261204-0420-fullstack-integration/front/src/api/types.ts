// Формы ответов сервера (spec-fullstack B4): одно понятие — одна форма на обеих сторонах.
// Зеркалят back/src/http/controllers/scene.controller.ts и metrics.controller.ts.

import type {
  NodeDatum, TopologyDatum, PresetDatum, AccentDatum, LogTemplate, ChannelDatum, WidgetDatum, ParticleParam,
} from '../domain/types';

/** GET /api/v1/scene — серверный формат (topologies: {base, items}). */
export interface SceneResponse {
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
    physics: Record<string, number>;
    linkStyle: Record<string, unknown>;
    particleStyle: Record<string, number>;
    themes: Record<'dark' | 'light', { inkMultiplier: number; lineAlphaBoost: number; gridAlpha: number; glowAsShadow: boolean; sceneBg: string }>;
    widgets: WidgetDatum[];
    specFacts: Array<{ title: string; desc: string }>;
    logStyle: { animMs: number; scrollTweenMs: number };
  };
  nodes: NodeDatum[];
  presets: PresetDatum[];
  topologies: { base: string; items: TopologyDatum[] };
  accents: AccentDatum[];
  channels: { items: ChannelDatum[]; windowMs: number; trailFade: number };
  logs: { historyLimit: number; pool: LogTemplate[]; levelColors: Record<string, string>; sourceColors: Record<string, string> };
}

/** GET /api/v1/metrics — зеркало back/src/metrics/metrics.service.ts. */
export interface MetricsSnapshot {
  heapUsed: number;
  heapTotal: number;
  cpuPercent: number;
  eventLoopLagMs: number;
  activeSessions: number;
  latencyMs: number;
  updatedAt: string;
}

/** POST /auth/login|refresh — зеркало API.md. */
export interface TokenPair {
  accessToken: string;
  expiresIn: number;
  refreshToken: string;
}

export interface UserDto { id: string; email: string; role: string }

/** POST /scene/commands (202): очередь приняла команду, пишет воркер. */
export interface CommandAck {
  accepted: boolean;
  eventId: string;
  requestId?: string;
}

/** GET /scene/events — последние события журнала (следы записи в панели). */
export interface EventsPage {
  items: Array<{ eventId: string; type: string; occurredAt: string }>;
}
