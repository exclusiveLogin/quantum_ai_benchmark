// Источник данных сцены — единственная точка, откуда UI берёт значения (spec-lite B/E).
// Онлайн: GET /api/v1/scene. Офлайн (сервер недоступен — сетевой сбой или 5xx прокси): статический
// ./data.json рядом с артефактом (тот же формат), с явной пометкой offline; для file:// — data.js.
// Битый ответ сервера (200 + мусор) — состояние ошибки, а не тихий переход на снимок (B3).

import type { ApiClient } from '../api/client';
import { NetworkError } from '../api/client';
import type { SceneResponse } from '../api/types';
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
  topologies: TopologyDatum[]; // UI работает с плоским списком; серверная форма {base, items} раскрывается здесь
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

export interface SceneResult { data: SceneData; offline: boolean }

/** Серверный/снимочный формат → форма UI (единственное место маппинга). */
function toSceneData(r: SceneResponse): SceneData {
  return {
    // JSON шире интерфейса структурно (dashFlow: number[] → [number, number]) — приводим через unknown
    core: r.core as unknown as SceneData['core'],
    nodes: r.nodes,
    topologies: r.topologies.items,
    presets: r.presets,
    accents: r.accents,
    logs: r.logs,
    channels: r.channels,
  };
}

/** Офлайн-источник: статический ./data.json рядом с артефактом; для file:// — data.js (window.__QNC_DATA__). */
async function loadSnapshot(): Promise<SceneData> {
  try {
    const res = await fetch('./data.json', { cache: 'no-store' });
    if (!res.ok) throw new Error(`data.json -> HTTP ${res.status}`);
    return toSceneData((await res.json()) as SceneResponse);
  } catch (e) {
    // file:// не умеет fetch локальных файлов — там данные приходят скриптом data.js
    const injected = (window as unknown as { __QNC_DATA__?: unknown }).__QNC_DATA__;
    if (injected && typeof injected === 'object') return toSceneData(injected as SceneResponse);
    throw new Error(`офлайн-данные недоступны: ./data.json не найден (${e instanceof Error ? e.message : String(e)})`);
  }
}

/**
 * Загрузка сцены. Возвращает данные и признак офлайна.
 * NetworkError — сервер не ответил вовсе → data.json, offline=true (E).
 * Прочие ошибки (битый JSON, 5xx в теле) — бросаем: UI покажет состояние ошибки (B3).
 */
export async function loadSceneData(client: ApiClient): Promise<SceneResult> {
  try {
    const scene = await client.scene();
    return { data: toSceneData(scene), offline: false };
  } catch (e) {
    if (e instanceof NetworkError) return { data: await loadSnapshot(), offline: true };
    throw e;
  }
}

/** Только офлайн-данные (data.json) — стартовый путь, когда сервера нет с самого начала. */
export async function loadSceneSnapshot(): Promise<SceneData> {
  return await loadSnapshot();
}
