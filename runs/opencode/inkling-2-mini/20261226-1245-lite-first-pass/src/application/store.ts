/**
 * Единый источник правды прогона (application-слой).
 *
 * Состояние — AppState из domain/types.ts. Значения сцены (пресет по умолчанию,
 * 150 частиц, топология пресета) приходят из пакета данных; компоненты не
 * держит значений сцены. Тема запоминается в localStorage ('qnc:theme').
 * Акцент: ручной выбор перебивает пресет; 'auto' => акцент активного пресета
 * (по hex из данных — id выводится, а не хардкодится).
 */
import type {
  AccentId,
  AppState,
  DataBundle,
  PresetId,
  ThemeId,
  TopologyId,
} from '../domain/types';

const THEME_KEY = 'qnc:theme';

/** Фактический акцент после разрешения 'auto'. */
export interface ResolvedAccent {
  /** Фактический id акцента ('auto' здесь не встречается). */
  id: AccentId;
  /** hex текущего акцента ('#rrggbb'). */
  hex: string;
  /** 'R G B' — для rgb(var(--accent-rgb) / a) в CSS. */
  rgb: string;
}

/** hex '#rrggbb' (или '#rgb') → [r, g, b]. */
export function hexToRgbParts(hex: string): [number, number, number] {
  const h = hex.replace('#', '').trim();
  if (h.length === 3) {
    return [
      parseInt(h[0] + h[0], 16),
      parseInt(h[1] + h[1], 16),
      parseInt(h[2] + h[2], 16),
    ];
  }
  if (h.length === 6) {
    return [
      parseInt(h.slice(0, 2), 16),
      parseInt(h.slice(2, 4), 16),
      parseInt(h.slice(4, 6), 16),
    ];
  }
  return [0, 240, 255];
}

/** 'R G B' строки для --accent-rgb. */
export function rgbString(hex: string): string {
  const [r, g, b] = hexToRgbParts(hex);
  return `${r} ${g} ${b}`;
}

/** Тёмная версия акцента для светлой темы: hex и 'R G B' одним вызовом. */
export function darkenAccent(hex: string, factor = 0.45): { hex: string; rgb: string } {
  const parts = hexToRgbParts(hex).map((v) => Math.round(v * factor));
  return {
    hex: `#${parts.map((v) => v.toString(16).padStart(2, '0')).join('')}`,
    rgb: parts.join(' '),
  };
}

/**
 * Автозатемнение оттенка данных для светлой темы (канон §1): hue сохраняется,
 * светлота уходит вниз — применяем только к действительно светлым цветам.
 */
export function inkHex(hex: string, light: boolean): string {
  if (!light) return hex;
  const [r, g, b] = hexToRgbParts(hex);
  const weighted = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  if (weighted <= 108) return hex;
  return `#${[r, g, b].map((v) => Math.round(v * 0.45).toString(16).padStart(2, '0')).join('')}`;
}

/** Читает сохранённую тему; нет значения/приватный режим — dark. */
function readStoredTheme(): ThemeId {
  try {
    const v = localStorage.getItem(THEME_KEY);
    return v === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

/** Сохраняет тему; приватный режим/ошибка записи — молча игнорируем. */
function writeStoredTheme(theme: ThemeId): void {
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    /* приватный режим браузера */
  }
}

/**
 * Состояние приложения и действия над ним. Компоненты читают состояние через
 * subscribe/useSyncExternalStore, действия — только через store.
 */
export class AppStore {
  private state: AppState;
  private listeners = new Set<() => void>();

  constructor(private readonly bundle: DataBundle) {
    const preset = bundle.presets[0];
    this.state = {
      dataStatus: 'ready',
      offline: false,
      theme: readStoredTheme(),
      accentId: 'auto',
      presetId: preset?.id ?? 'neuronal-calm',
      topologyId: preset?.topology ?? 'sphere',
      particleCount: bundle.particleCountDefault,
      speed: preset?.speed ?? 1,
      linkDensity: preset?.linkDensity ?? 0.55,
      pulseHz: preset?.pulseHz ?? 1.2,
      selection: [],
      soundOn: false,
    };
  }

  getState(): AppState {
    return this.state;
  }

  getBundle(): DataBundle {
    return this.bundle;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private set(patch: Partial<AppState>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of [...this.listeners]) listener();
  }

  /**
   * Разрешает акцент: ручной id перебивает пресет; 'auto' => акцент активного
   * пресета (id выводится по hex из данных, не хардкодится).
   */
  effectiveAccent(): ResolvedAccent {
    const { accentId, presetId } = this.state;
    if (accentId !== 'auto') {
      const acc = this.bundle.accents.find((a) => a.id === accentId);
      if (acc && acc.hex) {
        return { id: acc.id, hex: acc.hex, rgb: rgbString(acc.hex) };
      }
    }
    const preset = this.bundle.presets.find((p) => p.id === presetId) ?? this.bundle.presets[0];
    const hex = preset?.accent || '#00f0ff';
    const acc = this.bundle.accents.find((a) => a.hex === hex);
    return { id: acc?.id ?? 'cyan', hex, rgb: rgbString(hex) };
  }

  setTheme(theme: ThemeId): void {
    writeStoredTheme(theme);
    this.set({ theme });
  }

  setAccent(id: AccentId): void {
    this.set({ accentId: id });
  }

  /**
   * Пресет меняет топологию, темп, плотность, частоту и тон лога СРАЗУ;
   * узлы не выбирает. Акцент в режиме 'auto' следует за пресетом автоматически
   * (через effectiveAccent), ручной выбор не трогаем.
   */
  applyPreset(id: PresetId): void {
    const preset = this.bundle.presets.find((p) => p.id === id);
    if (!preset) return;
    this.set({
      presetId: preset.id,
      topologyId: preset.topology,
      speed: preset.speed,
      linkDensity: preset.linkDensity,
      pulseHz: preset.pulseHz,
    });
  }

  setTopology(id: TopologyId): void {
    this.set({ topologyId: id });
  }

  setParticleCount(n: number): void {
    const { particleCountMin, particleCountMax, particleCountStep } = this.bundle;
    const step = particleCountStep > 0 ? particleCountStep : 10;
    const clamped = Math.min(particleCountMax, Math.max(particleCountMin, n));
    const snapped = Math.round((clamped - particleCountMin) / step) * step + particleCountMin;
    this.set({ particleCount: snapped });
  }

  setSpeed(v: number): void {
    this.set({ speed: v });
  }

  setLinkDensity(v: number): void {
    this.set({ linkDensity: Math.min(1, Math.max(0, v)) });
  }

  setPulseHz(v: number): void {
    this.set({ pulseHz: Math.max(0, v) });
  }

  toggleNode(id: string): void {
    const cur = this.state.selection;
    const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
    this.set({ selection: next });
  }

  clearSelection(): void {
    this.set({ selection: [] });
  }

  toggleSound(): void {
    this.set({ soundOn: !this.state.soundOn });
  }
}
