/**
 * Мультивыбор узлов (T8): единый источник для сцены, инспектора и приборов.
 * Клик по строке — toggle: можно выбрать несколько и снять все. Пресет
 * наполняет выбор своими activeNodes (арбитр ACCEPTANCE: «светятся только
 * выбранные узлы (пресет + клик)», Calm 2 / Storm 6), ручной toggle живёт
 * поверх и может очистить всё. Движок не пересоздаётся — команда через мост.
 */

import { appState } from './appState';
import { sceneBridge } from './sceneBridge';
import { logFeed } from './logFeed';
import { getSceneData } from '../data/sceneData';

/** Клик по строке узла: добавляет или снимает отметку, ведёт фокус и лог. */
export function toggleNode(id: string): void {
  const current = appState.get().selectedIds;
  const had = current.includes(id);
  const next = had ? current.filter((x) => x !== id) : [...current, id];
  // Фокус — последний выбранный узел; снятие фокусного возвращает прежний вид.
  const focusNodeId = had
    ? appState.get().focusNodeId === id
      ? null
      : appState.get().focusNodeId
    : id;
  appState.set({ selectedIds: next, focusNodeId });
  sceneBridge.setActiveNodes(next);
  const node = getSceneData()?.nodes.items.find((n) => n.id === id);
  if (node) logFeed.focus(node, !had);
}

/**
 * Выбор от пресета: заменяет текущий отмеченный набор на activeNodes пресета
 * — число отмеченных совпадает с выбором пресета (Calm 2 / Storm 6).
 */
export function applySelectionFromPreset(ids: string[] | undefined): void {
  const next = [...(ids ?? [])];
  appState.set({ selectedIds: next, focusNodeId: null });
  sceneBridge.setActiveNodes(next);
}
