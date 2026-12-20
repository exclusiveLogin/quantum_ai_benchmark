import type { SceneEngine } from '../engine/engine';
import type { AppData, PresetData } from '../data/types';

/**
 * Живое состояние для канвасов приборов: их циклы анимации читают его каждый кадр,
 * не вызывая перерисовку React (иначе 60 рендеров в секунду на всё приложение).
 */
export interface LiveState {
  data: AppData;
  engine: SceneEngine | null;
  pulseHz: number;
  density: number;
  preset: PresetData;
  selected: ReadonlySet<number>;
  accent: string;
  theme: 'dark' | 'light';
  startedAt: number;
}

/** Создаёт ссылочный объект живого состояния. */
export function createLive(data: AppData, preset: PresetData): LiveState {
  return {
    data,
    engine: null,
    pulseHz: preset.pulseHz,
    density: preset.linkDensity,
    preset,
    selected: new Set(),
    accent: preset.accent,
    theme: 'dark',
    startedAt: performance.now(),
  };
}
