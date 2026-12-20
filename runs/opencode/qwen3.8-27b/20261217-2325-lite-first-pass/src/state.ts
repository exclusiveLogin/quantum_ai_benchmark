import { createContext, useContext } from 'react';
import type { SceneData } from './types';

export type ThemeName = 'dark' | 'light';

/**
 * Состояние интерфейса. Один стор на прогон: React-компоненты читают через useSyncExternalStore,
 * движок сцены — подпиской без ре-рендеров (сцена обновляется каждый кадр, а не по тикам React).
 */
export interface UiState {
  theme: ThemeName;
  accentId: string;   // 'auto' | id акцента
  presetId: string;
  topologyId: string;
  speed: number;        // множитель скорости вращения
  linkDensity: number;  // 0..1
  pulseHz: number;
  particleCount: number;
  selected: number[];   // мультивыбор узлов (индексы); при старте пусто
  soundOn: boolean;
}

type Listener = () => void;

export class UiStore {
  private state: UiState;
  private listeners = new Set<Listener>();

  constructor(data: SceneData) {
    const preset = data.presets[0];
    const saved =
      typeof localStorage !== 'undefined' ? localStorage.getItem('qnc-theme') : null;
    this.state = {
      theme: saved === 'light' || saved === 'dark' ? saved : 'dark',
      accentId: 'auto',
      presetId: preset.id,
      topologyId: data.core.scene.topologyDefault,
      speed: preset.speed,
      linkDensity: preset.linkDensity,
      pulseHz: preset.pulseHz,
      particleCount: data.core.scene.particleCount.default,
      selected: [],
      soundOn: false,
    };
  }

  get = (): UiState => this.state;

  subscribe = (fn: Listener): (() => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };

  set = (patch: Partial<UiState>): void => {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((l) => l());
  };

  /**
   * Пресет меняет топологию, темп, плотность, частоту и тон лога, а также акцент —
   * но только если стоит «авто». Узлы пресет НЕ выбирает (мультивыбор — только клик в инспекторе).
   */
  applyPreset(data: SceneData, presetId: string): void {
    const p = data.presets.find((x) => x.id === presetId);
    if (!p) return;
    this.set({
      presetId: p.id,
      topologyId: p.topology,
      speed: p.speed,
      linkDensity: p.linkDensity,
      pulseHz: p.pulseHz,
    });
  }

  toggleNode(i: number): void {
    const s = this.state.selected;
    this.set({ selected: s.includes(i) ? s.filter((x) => x !== i) : [...s, i] });
  }

  /** Актуальный цвет акцента: ручной выбор перебивает пресет, «авто» идёт за пресетом. */
  accentColor(data: SceneData): string {
    const s = this.state;
    if (s.accentId !== 'auto') {
      const a = data.accents.find((x) => x.id === s.accentId);
      if (a && a.hex) return a.hex;
    }
    const p = data.presets.find((x) => x.id === s.presetId);
    return p ? p.accent : '#00f0ff';
  }

  toggleTheme(): void {
    const next: ThemeName = this.state.theme === 'dark' ? 'light' : 'dark';
    try {
      localStorage.setItem('qnc-theme', next);
    } catch {
      // приватный режим — тема живёт до перезагрузки
    }
    this.set({ theme: next });
  }
}

const StoreCtx = createContext<UiStore | null>(null);
export const StoreProvider = StoreCtx.Provider;

/** Хук: подписка на состояние стора (React). */
export function useStore(): UiStore {
  const s = useContext(StoreCtx);
  if (!s) throw new Error('useStore вне StoreProvider');
  return s;
}
