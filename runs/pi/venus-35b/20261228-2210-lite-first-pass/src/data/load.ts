/**
 * Загрузка всех JSON-модулей сцены.
 *
 * Динамические импорты с литеральным путём (требование ТЗ): каждый модуль
 * выносятся в отдельный чанк и подгружаются лениво, до появления данных
 * приложение показывает состояние загрузки. Модули — единственный источник
 * значений: ни одно число сцены не зашито в компоненты.
 */
import type {
  AccentConfig, ChannelData, LogConfig, NodeData, PresetData,
  SceneConfig, SceneData, SpecConfig,
} from '../engine/types';

/** Загружает все модули данных параллельно; бросает на первой же ошибке. */
export async function loadSceneData(): Promise<SceneData> {
  const [nodes, presets, scene, channels, logs, accents, specs] = await Promise.all([
    import('./nodes.json'),
    import('./presets.json'),
    import('./scene.json'),
    import('./channels.json'),
    import('./logs.json'),
    import('./accents.json'),
    import('./specs.json'),
  ]);
  // JSON-модули инференсируются как широкие string-типы; приводим к моделям
  return {
    nodes: nodes.default.list as NodeData[],
    presets: presets.default.list as unknown as PresetData[],
    scene: scene.default as unknown as SceneConfig,
    channels: channels.default.list as unknown as ChannelData[],
    logs: logs.default as unknown as LogConfig,
    accents: accents.default as unknown as AccentConfig,
    specs: specs.default as unknown as SpecConfig,
  };
}
