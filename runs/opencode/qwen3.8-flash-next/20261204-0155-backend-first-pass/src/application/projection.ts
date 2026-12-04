// Проекция состояния ядра — единая форма для пути записи (команды) и чтения (запросы).
// Акцент: при `auto` действующий = акцент активного пресета (DOMAIN.md).

import { ACCENTS, PRESETS } from '../domain/catalog';

export interface AccentProjection { mode: 'auto' | 'manual'; effectiveId: string; hex: string }

export function effectiveAccent(accentId: string, activePresetId: string | null): AccentProjection {
  if (accentId !== 'auto') {
    const a = ACCENTS.find((x) => x.id === accentId)!;
    return { mode: 'manual', effectiveId: a.id, hex: a.hex };
  }
  const preset = PRESETS.find((p) => p.id === activePresetId);
  const effId = preset ? preset.accentId : 'cyan';
  const a = ACCENTS.find((x) => x.id === effId)!;
  return { mode: 'auto', effectiveId: a.id, hex: a.hex };
}

export interface CoreProjection {
  id: string; version: number; particleCount: number; speed: number; linkDensity: number;
  pulseHz: number; topologyId: string; activePresetId: string | null;
  accent: AccentProjection; selection: readonly string[]; nodeCount: number;
}

export function buildProjection(s: {
  id: string; version: number; particleCount: number; speed: number; linkDensity: number;
  pulseHz: number; topologyId: string; activePresetId: string | null; accentId: string;
  selection: readonly string[]; nodeCount: number;
}): CoreProjection {
  return {
    id: s.id, version: s.version, particleCount: s.particleCount, speed: s.speed,
    linkDensity: s.linkDensity, pulseHz: s.pulseHz, topologyId: s.topologyId,
    activePresetId: s.activePresetId, accent: effectiveAccent(s.accentId, s.activePresetId),
    selection: [...s.selection], nodeCount: s.nodeCount,
  };
}

export function etagOf(version: number): string {
  return `"${version}"`;
}
