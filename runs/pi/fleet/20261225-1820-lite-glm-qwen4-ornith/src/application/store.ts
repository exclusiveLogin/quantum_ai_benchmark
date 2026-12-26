import { createContext, useContext, useSyncExternalStore } from 'react';
import type {
  AccentId,
  AppAction,
  AppData,
  AppState,
  SliderState,
  ThemeId,
} from '../types';
import { startAudio, stopAudio } from './audio';

/**
 * Единый стор UI-состояния (T6, ARCHITECTURE §5.3). Один источник правды для
 * шапки (тема, акцент, uptime), инспектора (выбор узлов, топология) и дока
 * (слайдеры, пресет, звук); сцена и приборы читают те же значения через <App/>.
 * Компоненты пишут ТОЛЬКО действиями dispatch — своего состояния нет.
 *
 * Тема (data-theme) и акцент (data-accent + --accent/--accent-rgb) живут на
 * корне документа: стор синхронизирует <html> и localStorage (UI-CONTRACT §3,
 * §9), компоненты читают только переменные. Звук включается действием
 * sound/toggle — оно всегда вызывается из клика по кнопке «♪ Звук», то есть
 * внутри пользовательского жеста (автозапуска нет, по умолчанию 'off').
 */

export interface Store {
  getState(): AppState;
  dispatch(action: AppAction): void;
  subscribe(fn: () => void): () => void;
  /** Данные приложения — единственный источник значений (узлы, пресеты…). */
  getData(): AppData;
}

export const StoreContext = createContext<Store | null>(null);

/** Хук доступа к стору: бросает, если провайдер не установлен. */
export function useAppStore(): Store {
  const store = useContext(StoreContext);
  if (!store) throw new Error('StoreContext: провайдер не установлен (ожидается <App/>)');
  return store;
}

/** Хук состояния: подписка на стор без своего дублирующего state. */
export function useAppState(): AppState {
  const store = useAppStore();
  return useSyncExternalStore(store.subscribe, store.getState);
}

// ── хром: тема и акцент на корне документа ──────────────────────────────────

/** '#rrggbb' → 'r,g,b' для --accent-rgb; null — строка не распознана. */
function hexToRgbTriple(hex: string): string | null {
  const m = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const h = m[1]!;
  return `${parseInt(h.slice(0, 2), 16)},${parseInt(h.slice(2, 4), 16)},${parseInt(
    h.slice(4, 6),
    16,
  )}`;
}

/** hex акцента состояния: 'auto' → акцент активного пресета, иначе из палитры. */
function accentHexFor(data: AppData, state: AppState): string | null {
  const byPreset = data.presets.find((p) => p.id === state.presetId);
  if (state.accentId === 'auto') return byPreset?.accent ?? data.presets[0]?.accent ?? null;
  const option = data.accents.find((a) => a.id === state.accentId);
  return option?.hex ?? byPreset?.accent ?? null;
}

/**
 * Синхронизация хрома с состоянием: data-theme/data-accent на <html>,
 * --accent/--accent-rgb из данных, выбор темы/акцента — в localStorage.
 */
function syncChrome(data: AppData, state: AppState): void {
  const root = document.documentElement;
  root.setAttribute('data-theme', state.theme);
  root.setAttribute('data-accent', state.accentId);
  const hex = accentHexFor(data, state);
  if (hex) {
    root.style.setProperty('--accent', hex);
    const rgb = hexToRgbTriple(hex);
    if (rgb) root.style.setProperty('--accent-rgb', rgb);
  }
  try {
    localStorage.setItem('theme', state.theme);
    localStorage.setItem('accent', state.accentId);
  } catch {
    /* localStorage может быть недоступен (приватный режим) — тема живёт в сессии */
  }
}

function storedTheme(fallback: ThemeId): ThemeId {
  try {
    const value = localStorage.getItem('theme');
    if (value === 'dark' || value === 'light') return value;
  } catch {
    /* приватный режим — берём тему по умолчанию из данных */
  }
  return fallback;
}

function storedAccent(data: AppData, fallback: AccentId): AccentId {
  try {
    const value = localStorage.getItem('accent');
    if (value && data.accents.some((a) => a.id === value)) return value as AccentId;
  } catch {
    /* приватный режим — берём акцент по умолчанию из данных */
  }
  return fallback;
}

// ── редьюсер (чистая функция; другие действия контрактом не разрешены) ──────

/** Проценты плотности связей на слайдере: 20…100, шаг 5 (UI-CONTRACT §6.4). */
function densityToSlider(density: number): number {
  return Math.round(Math.min(100, Math.max(20, density * 100)) / 5) * 5;
}

function reduce(data: AppData, state: AppState, action: AppAction): AppState {
  switch (action.type) {
    case 'data/loaded':
      return { ...state, dataStatus: 'ready' };
    case 'data/failed':
      return { ...state, dataStatus: 'error' };
    case 'theme/set':
      return { ...state, theme: action.theme };
    case 'accent/set':
      return { ...state, accentId: action.accent };
    case 'preset/apply': {
      const preset = data.presets.find((p) => p.id === action.preset);
      if (!preset) return state;
      // Пресет меняет акцент (если авто), топологию и слайдеры; узлы НЕ выбирает.
      return {
        ...state,
        presetId: preset.id,
        topologyId: preset.topology,
        sliders: {
          ...state.sliders,
          speed: preset.speed,
          linkDensity: densityToSlider(preset.linkDensity),
          pulseHz: preset.pulseHz,
        },
      };
    }
    case 'topology/set':
      return { ...state, topologyId: action.topology };
    case 'focus/toggle': {
      const focus = state.focus.includes(action.node)
        ? state.focus.filter((n) => n !== action.node)
        : [...state.focus, action.node];
      return { ...state, focus };
    }
    case 'focus/clear':
      return state.focus.length === 0 ? state : { ...state, focus: [] };
    case 'slider/set': {
      const sliders: SliderState = { ...state.sliders, [action.key]: action.value };
      return { ...state, sliders };
    }
    case 'sound/toggle':
      return { ...state, sound: state.sound === 'on' ? 'off' : 'on' };
    default:
      return state;
  }
}

// ── стор ─────────────────────────────────────────────────────────────────────

/**
 * Создаёт стор поверх готовых данных (loadAppData). Начальное состояние — из
 * data.json: стартовый пресет задаёт топологию, слайдеры и (через 'auto')
 * акцент; тема/акцент восстанавливаются из localStorage.
 */
export function createStore(data: AppData): Store {
  const preset = data.presets[0]!; // контракт: ровно 4 пресета, первый — стартовый
  const defaultTheme = data.themes[0]; // ['dark', 'light'] — из данных
  const listeners = new Set<() => void>();

  const initial: AppState = {
    dataStatus: 'loading',
    theme: storedTheme(defaultTheme),
    accentId: storedAccent(data, 'auto'),
    presetId: preset.id,
    topologyId: preset.topology,
    focus: [],
    sliders: {
      speed: preset.speed,
      linkDensity: densityToSlider(preset.linkDensity),
      pulseHz: preset.pulseHz,
      particles: data.scene.particleCount.default,
    },
    sound: 'off',
    bootTime: Date.now(),
  };

  let state: AppState = initial;
  syncChrome(data, state);

  const store: Store = {
    getState: () => state,
    dispatch: (action: AppAction) => {
      const prev = state;
      const next = reduce(data, state, action);
      if (next === prev) return;
      state = next;
      // хром и звук — только при фактической смене соответствующих полей
      if (
        prev.theme !== state.theme ||
        prev.accentId !== state.accentId ||
        prev.presetId !== state.presetId
      ) {
        syncChrome(data, state);
      }
      if (prev.sound !== state.sound) {
        if (state.sound === 'on') startAudio();
        else stopAudio();
      }
      listeners.forEach((fn) => fn());
    },
    subscribe: (fn: () => void) => {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    getData: () => data,
  };
  return store;
}
