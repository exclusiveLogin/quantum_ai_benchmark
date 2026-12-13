/**
 * Загрузчик данных сцены.
 *
 * Почему динамический import() с литеральными путями: данные весят немного, но грузятся лениво —
 * экран успевает показать состояние загрузки, а сборка разбивает JSON на отдельные чанки.
 * Литеральные пути обязательны: Vite не умеет анализировать вычисленные имена модулей.
 */

import type {
  AccentDatum,
  ChannelDatum,
  CoreSpecDatum,
  DataBundle,
  LogMessageDatum,
  NodeDatum,
  PresetDatum,
  SceneSettings,
  TopologyDatum,
} from '../types';

/**
 * Читает все файлы данных сцены параллельно.
 * @returns собранный набор данных приложения
 * @throws если хотя бы один JSON не загрузился — вызывающий обязан показать состояние ошибки
 */
export async function loadSceneData(): Promise<DataBundle> {
  const [nodes, presets, topologies, accents, channels, logMessages, coreSpec, scene] =
    await Promise.all([
      import('./nodes.json'),
      import('./presets.json'),
      import('./topologies.json'),
      import('./accents.json'),
      import('./channels.json'),
      import('./log-messages.json'),
      import('./core-spec.json'),
      import('./scene.json'),
    ]);

  return {
    nodes: nodes.default as NodeDatum[],
    presets: presets.default as PresetDatum[],
    topologies: topologies.default as TopologyDatum[],
    accents: accents.default as AccentDatum[],
    channels: channels.default as ChannelDatum[],
    logMessages: logMessages.default as LogMessageDatum[],
    coreSpec: coreSpec.default as CoreSpecDatum[],
    settings: scene.default as SceneSettings,
  };
}
