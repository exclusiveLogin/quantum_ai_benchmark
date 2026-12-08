/** Глобальное состояние приложения: данные, тема, акцент, пресет, топология, слайдеры, выбор узлов.
 *  Выбор/пресет/топология — единый источник, прокидывается в движок сцены, инспектор и приборы. */

import { createContext, useContext } from 'react';
import type { ReactNode } from 'react';
import type { NodeData, PresetData, TopologyData, ChannelData, AccentData, SpecData, CoreData } from './engine/types';

export interface Sliders { speed: number; linkDensity: number; pulseHz: number; particleCount: number; }

export interface AppState {
  loaded: boolean;
  core?: CoreData;
  nodes: NodeData[];
  presets: PresetData[];
  topologies: TopologyData[];
  channels: ChannelData[];
  accents: AccentData[];
  specs: SpecData[];
  theme: 'dark' | 'light';
  /** «auto» или id акцента (ручной выбор перебивает пресет, пока не вернут к авто). */
  accentMode: string;
  activePreset: string;
  topology: string;
  sliders: Sliders;
  selectedNodes: number[];
}

export type Action =
  | { type: 'loaded'; payload: Omit<AppState, 'loaded'> }
  | { type: 'setTheme'; theme: 'dark' | 'light' }
  | { type: 'setPreset'; id: string }
  | { type: 'setTopology'; id: string }
  | { type: 'setSlider'; name: keyof Sliders; value: number }
  | { type: 'toggleNode'; index: number }
  | { type: 'clearSelection' }
  | { type: 'setAccent'; mode: string };

export const initialState = (d: Omit<AppState, 'loaded'>): AppState => ({ loaded: true, ...d });

/** Акцент сейчас: «auto» → цвет активного пресета; иначе — выбранный цвет. */
export function resolveAccent(state: AppState): string {
  if (state.accentMode === 'auto') return state.presets.find((p) => p.id === state.activePreset)?.accent ?? '#00f0ff';
  return state.accents.find((a) => a.id === state.accentMode)?.hex ?? '#00f0ff';
}

export function reducer(state: AppState, action: Action): AppState {
  switch (action.type) {
    case 'loaded':
      return initialState(action.payload);
    case 'setTheme':
      return { ...state, theme: action.theme };
    case 'setPreset': {
      const p = state.presets.find((x) => x.id === action.id);
      if (!p) return state;
      // пресет не выбирает узлы; «auto» акцент возвращается за пресетом
      return { ...state, activePreset: p.id, topology: p.topology, accentMode: 'auto',
        sliders: { ...state.sliders, speed: p.speed, linkDensity: p.linkDensity, pulseHz: p.pulseHz } };
    }
    case 'setTopology':
      return { ...state, topology: action.id };
    case 'setSlider':
      return { ...state, sliders: { ...state.sliders, [action.name]: action.value } };
    case 'toggleNode': {
      const has = state.selectedNodes.includes(action.index);
      return { ...state, selectedNodes: has
        ? state.selectedNodes.filter((n) => n !== action.index)
        : [...state.selectedNodes, action.index] };
    }
    case 'clearSelection':
      return { ...state, selectedNodes: [] };
    case 'setAccent':
      return { ...state, accentMode: action.mode };
    default:
      return state;
  }
}

const StoreContext = createContext<{ state: AppState; dispatch: React.Dispatch<Action> } | null>(null);

export function StoreProvider({ state, dispatch, children }: {
  state: AppState; dispatch: React.Dispatch<Action>; children: ReactNode;
}) {
  return <StoreContext.Provider value={{ state, dispatch }}>{children}</StoreContext.Provider>;
}

/** Хук к состоянию и диспатчу. */
export function useStore(): { state: AppState; dispatch: React.Dispatch<Action> } {
  const ctx = useContext(StoreContext);
  if (!ctx) throw new Error('useStore вне StoreProvider');
  return ctx;
}
