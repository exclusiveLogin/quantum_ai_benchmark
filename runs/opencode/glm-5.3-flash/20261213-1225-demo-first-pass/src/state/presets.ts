/**
 * Применение пресета-эталона: топология, темп, плотность, частота пульса и
 * тон лога — одним движением; акцент при «Авто» приходит от активного
 * пресета через resolveAccentHex. Число частиц не трогает. Выбор узлов
 * заменяется на activeNodes пресета — арбитр ACCEPTANCE требует «светятся
 * только выбранные узлы (пресет + клик)» и эталон-скриншот Storm с горящими
 * точками сразу после клика; settings.presetDoesNotSelect проигрывает этому.
 * Пресеты с topologyAlt периодически чередуют обе топологии —
 * Storm рвётся в bundle-broken, Drift цикл vortex↔helix.
 */

import { getSceneData } from '../data/sceneData';
import { appState, updateSceneParams } from './appState';
import { sceneBridge } from './sceneBridge';
import { logFeed } from './logFeed';
import { applySelectionFromPreset } from './selection';

/** Период чередования пары топологий пресета. */
const ALT_PERIOD_MS = 9000;

let altTimer: ReturnType<typeof setInterval> | null = null;
let altToggle = false;

/** Ручной выбор топологии (карточки инспектора, T7) гасит цикл пресета. */
export function stopAltCycle(): void {
  if (altTimer !== null) {
    clearInterval(altTimer);
    altTimer = null;
  }
}

function startAltCycle(topology: string, topologyAlt: string | undefined): void {
  stopAltCycle();
  if (!topologyAlt) return;
  altToggle = false;
  altTimer = setInterval(() => {
    altToggle = !altToggle;
    const next = altToggle ? topologyAlt : topology;
    sceneBridge.setTopology(next);
    appState.set({ activeTopologyId: next });
  }, ALT_PERIOD_MS);
}

export function applyPreset(id: string): void {
  const data = getSceneData();
  if (!data) return;
  const preset = data.presets.items.find((p) => p.id === id);
  if (!preset) return;

  sceneBridge.setTopology(preset.topology);
  updateSceneParams({
    speed: preset.speed,
    linkDensity: preset.linkDensity,
    pulseHz: preset.pulseHz,
  });
  logFeed.setMood(preset.logMood);
  appState.set({
    activePresetId: id,
    accent: { kind: 'auto' },
    activeTopologyId: preset.topology,
  });
  // Выбор узлов = выбор пресета (заменяет ручной целиком, не дополнение).
  applySelectionFromPreset(preset.activeNodes);
  startAltCycle(preset.topology, preset.topologyAlt);
}

/** Ручной выбор топологии карточкой инспектора (T7): гасит альт-цикл пресета. */
export function selectTopology(id: string): void {
  stopAltCycle();
  sceneBridge.setTopology(id);
  appState.set({ activeTopologyId: id });
}
