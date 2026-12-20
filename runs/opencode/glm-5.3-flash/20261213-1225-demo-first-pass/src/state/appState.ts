import { createStore } from './store';
import { sceneBridge } from './sceneBridge';

export type ThemeName = 'dark' | 'light';

/** Жизненный цикл данных сцены: ленивая загрузка через dynamic import(). */
export type DataStatus = 'idle' | 'loading' | 'ready' | 'error';

/** Цвет из данных (accents.json): id, подпись и hex — без хардкода в разметке. */
export interface AccentOption {
  id: string;
  label: string;
  hex: string;
}

/** «Авто» — акцент берётся у активного пресета; ручной выбор перебивает его. */
export type AccentChoice = { kind: 'auto' } | { kind: 'manual'; optionId: string };

/** Параметры сцены из дока; движок получает их через мост, без пересоздания. */
export interface SceneParams {
  speed: number;
  linkDensity: number;
  pulseHz: number;
  particleCount: number;
}

export interface AppStateShape {
  theme: ThemeName;
  /** Жизненный цикл данных сцены (загрузка/готовность/ошибка). */
  dataStatus: DataStatus;
  /** Список акцентов из данных; наполняется при загрузке data.json. */
  accentOptions: AccentOption[];
  accent: AccentChoice;
  /** Параметры сцены для слайдеров дока; заполняются при загрузке данных. */
  sceneParams: SceneParams;
  /** Активный пресет — подсветка кнопки и акцент «Авто»; null после ручных правок. */
  activePresetId: string | null;
  /** Активная топология (T7): источник — данные, пресеты, альт-цикл и карточки. */
  activeTopologyId: string | null;
  /** Мультивыбор узлов (T8): отмеченные строки инспектора = светящиеся кластеры. */
  selectedIds: string[];
  /** Последний выбранный узел: акцент сцены перекрашивается под его цвет. */
  focusNodeId: string | null;
}

/** Дефолтный акцент — циан эталонного пресета Neuronal Calm (стартовая сцена). */
export const DEFAULT_ACCENT = '#00f0ff';

function initialTheme(): ThemeName {
  try {
    return localStorage.getItem('qnc-theme') === 'light' ? 'light' : 'dark';
  } catch {
    // localStorage недоступен (приватный режим) — остаётся тёмная база.
    return 'dark';
  }
}

export const appState = createStore<AppStateShape>({
  theme: initialTheme(),
  dataStatus: 'idle',
  accentOptions: [],
  accent: { kind: 'auto' },
  // Стартовые значения — эталон Neuronal Calm; при загрузке данных
  // перезаписываются точными из presets.json/core.json.
  sceneParams: { speed: 1, linkDensity: 0.55, pulseHz: 1.2, particleCount: 150 },
  activePresetId: null,
  // Топология приходит из данных при загрузке (default) и живёт дальше
  // через пресеты, альт-цикл и карточки инспектора.
  activeTopologyId: null,
  // Мультивыбор пуст до готовности данных; первый пресет-эталон наполняет
  // его своими activeNodes (арбитр ACCEPTANCE: Calm 2 / Storm 6).
  selectedIds: [],
  focusNodeId: null,
});

/** Переключение темы с запоминанием выбора между сессиями. */
export function setTheme(theme: ThemeName): void {
  appState.set({ theme });
  try {
    localStorage.setItem('qnc-theme', theme);
  } catch {
    // Не запоминаем — при следующем старте будет тёмная база.
  }
}

/** Ручной выбор акцента (перебивает пресет) или возврат к «Авто». */
export function setAccent(choice: AccentChoice): void {
  appState.set({ accent: choice });
}

/**
 * Движение слайдера дока: стор для подписи значения и мост движку —
 * немедленно, без пересоздания канваса.
 */
export function updateSceneParams(patch: Partial<SceneParams>): void {
  const next = { ...appState.get().sceneParams, ...patch };
  appState.set({ sceneParams: next });
  if (patch.speed !== undefined) sceneBridge.setSpeed(patch.speed);
  if (patch.linkDensity !== undefined) sceneBridge.setLinkDensity(patch.linkDensity);
  if (patch.pulseHz !== undefined) sceneBridge.setPulseHz(patch.pulseHz);
  if (patch.particleCount !== undefined) sceneBridge.setParticleCount(patch.particleCount);
}

/**
 * Итоговый hex акцента для хрома и сцены: ручной выбор имеет приоритет,
 * «Авто» отдаёт акцент активного пресета (до загрузки данных — дефолт).
 */
export function resolveAccentHex(state: AppStateShape): string {
  const accent = state.accent; // локальная копия: сужение типа живёт в замыкании
  if (accent.kind === 'manual') {
    const option = state.accentOptions.find((o) => o.id === accent.optionId);
    if (option) return option.hex;
  }
  // «Авто»: акцент несёт активный пресет.
  if (state.activePresetId) {
    const preset = sceneBridge.presetAccent(state.activePresetId);
    if (preset) return preset;
  }
  // Пресет ещё не выбран/данные не загружены — стартовый циан эталона.
  return DEFAULT_ACCENT;
}

/** '#rrggbb' → триплет 'r, g, b' для rgba(var(--accent-rgb), a) в CSS. */
export function hexToRgbTriplet(hex: string): string {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!match) return '0, 240, 255';
  const value = parseInt(match[1], 16);
  return `${(value >> 16) & 255}, ${(value >> 8) & 255}, ${value & 255}`;
}
