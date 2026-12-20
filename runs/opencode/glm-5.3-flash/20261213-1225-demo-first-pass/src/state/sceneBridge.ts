/**
 * Мост «зоны UI ↔ движок сцены». Движок живёт в SceneView, а команды к нему
 * приходят из дока и инспектора; пульсы ядра слушает телеметрия. До монтирова
 * команды тихо игнорируются — зоны не знают, готов ли канвас.
 */

import type { SceneEngineHandle, FrameStats, SceneProbe } from '../engine/sceneEngine';
import { getSceneData } from '../data/sceneData';

type PulseListener = (pulseIndex: number) => void;

let engine: SceneEngineHandle | null = null;
let stats: FrameStats | null = null;
const pulseListeners = new Set<PulseListener>();
/** Последний выбор узлов: движок монтируется позже данных — переносим в mount. */
let lastActiveNodes: string[] = [];
/** Последний акцент сцены (resolved или цвет фокусного узла) — для проб. */
let lastAccentHex: string | null = null;
/** Последняя тема оформления: движок монтируется позже — догоняем в mount. */
let lastTheme: 'dark' | 'light' = 'dark';

function emitPulse(pulseIndex: number): void {
  for (const listener of pulseListeners) listener(pulseIndex);
}

export const sceneBridge = {
  /** Акцент пресета по id — для «Авто» в шапке; null вне данных. */
  presetAccent(id: string): string | null {
    const preset = getSceneData()?.presets.items.find((p) => p.id === id);
    return preset ? preset.accent : null;
  },
  /** SceneView вызывает при монтировании/размонтировании движка. */
  mount(handle: SceneEngineHandle): void {
    engine = handle;
    stats = handle.getFrameStats();
    handle.onPulse = emitPulse;
    // Выбор, пришедший до монтирования (стартовый пресет), догоняет движок.
    if (lastActiveNodes.length) handle.setActiveNodes(lastActiveNodes);
    // Тема из localStorage или шапки догоняет движок тем же движением.
    handle.setTheme(lastTheme);
  },
  unmount(): void {
    engine = null;
    stats = null;
  },
  /** Снимок телеметрии кадра для приборов; null до монтирования движка. */
  frameStats(): FrameStats | null {
    return stats;
  },
  setTopology(id: string): void {
    engine?.setTopology(id);
  },
  setParticleCount(n: number): void {
    engine?.setParticleCount(n);
  },
  setLinkDensity(density: number): void {
    engine?.setLinkDensity(density);
  },
  setSpeed(speed: number): void {
    engine?.setSpeed(speed);
  },
  setPulseHz(hz: number): void {
    engine?.setPulseHz(hz);
  },
  setActiveNodes(ids: string[]): void {
    lastActiveNodes = ids;
    engine?.setActiveNodes(ids);
  },
  /** Последний выбор узлов и акцент сцены — для проб приёмки. */
  activeNodes(): string[] {
    return [...lastActiveNodes];
  },
  accent(): string | null {
    return lastAccentHex;
  },
  setAccent(hex: string): void {
    lastAccentHex = hex;
    engine?.setAccent(hex);
  },
  setTheme(theme: 'dark' | 'light'): void {
    lastTheme = theme;
    engine?.setTheme(theme);
  },
  /** Тема и проба светлой темы — для приёмки (T9). */
  theme(): 'dark' | 'light' {
    return lastTheme;
  },
  probe(): SceneProbe | null {
    return engine?.probe() ?? null;
  },
  /** Телеметрия подписывается на пульсы ядра; снимается вызовом возвращёнки. */
  onPulse(listener: PulseListener): () => void {
    pulseListeners.add(listener);
    return () => pulseListeners.delete(listener);
  },
};

// Хук для проб приёмки (Playwright читает телеметрию кадра из страницы).
if (typeof window !== 'undefined') {
  (window as unknown as { __sceneBridge?: typeof sceneBridge }).__sceneBridge = sceneBridge;
}
