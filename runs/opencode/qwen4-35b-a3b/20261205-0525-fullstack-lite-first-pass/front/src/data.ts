import type { SceneData } from './types';

/**
 * Загрузка снимка данных сцены (режим lite).
 * data.json лежит в корне прогона и копируется в dist на сборке (public/),
 * поэтому путь относительный — сборка открывается из вложенного пути.
 */
export async function loadSceneData(): Promise<SceneData> {
  const res = await fetch('./data.json', { cache: 'no-cache' });
  if (!res.ok) throw new Error(`data.json: HTTP ${res.status}`);
  const data = (await res.json()) as SceneData;
  validateSceneData(data);
  return data;
}

/** Минимальная проверка формы: битый снимок лучше показать ошибкой, чем пустой сценой. */
export function validateSceneData(data: SceneData): void {
  if (!data || !Array.isArray(data.nodes) || data.nodes.length === 0) {
    throw new Error('data.json: нет узлов');
  }
  if (!Array.isArray(data.presets) || data.presets.length === 0) {
    throw new Error('data.json: нет пресетов');
  }
  if (!Array.isArray(data.topologies) || data.topologies.length === 0) {
    throw new Error('data.json: нет топологий');
  }
}