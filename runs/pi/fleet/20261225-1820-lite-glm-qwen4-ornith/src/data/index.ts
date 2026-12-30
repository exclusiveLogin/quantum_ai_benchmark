import type {
  AccentOption,
  AppData,
  LogMessage,
  NodeIdentity,
  Preset,
  SceneConfig,
  Topology,
  WidgetConfig,
} from '../types';

/**
 * Загрузчик данных сцены. Пять JSON-слоёв тянется динамическим import() с
 * литеральным путём (Vite может их кэшировать и разбить на отдельные чанки),
 * результат кэшируется. Акценты и параметр сцены — конфигурация из
 * spec/settings.json, вынесена в константы.
 */

const PROJECT = 'Quantum Neural Core';
const THEMES: ['dark', 'light'] = ['dark', 'light'];

/** Палитра акцентов — порядок и hex из settings.json; 'auto' резолвится в акцент пресета. */
const ACCENTS: AccentOption[] = [
  { id: 'auto', label: 'Авто (по пресету)', hex: '' },
  { id: 'cyan', label: 'Циан', hex: '#00f0ff' },
  { id: 'magenta', label: 'Магента', hex: '#ff0055' },
  { id: 'blue', label: 'Синий', hex: '#0066ff' },
  { id: 'amber', label: 'Янтарь', hex: '#ff8a00' },
  { id: 'green', label: 'Зелень', hex: '#3ddc84' },
  { id: 'violet', label: 'Фиолет', hex: '#a06cff' },
];

/** Параметры сцены — значения из settings.json, не константа в коде сцены. */
const SCENE: SceneConfig = {
  particleCount: { default: 150, min: 60, max: 400, step: 10 },
  morphMs: 850,
  maxPerNode: 5,
  cutoff: 0.42,
  linkWidth: 0.8,
  focusLink: { alpha: [0.15, 0.42], pulse: true, dashFlow: [6, 7], lineWidth: 1.25 },
  waveMs: 1000,
  logHistoryLimit: 240,
};

/** Композит для двери lite: собирает пять слоёв в единый AppData (проект + темы дописывает). */
export function buildComposite(
  data: Omit<AppData, 'project' | 'themes'>,
): AppData {
  return {
    project: PROJECT,
    ...data,
    themes: THEMES,
  };
}

/** Кэш результата загрузки. */
let cached: Promise<AppData> | null = null;

/**
 * Загружает 5 JSON (улы, пресеты, топологии, приборы, пул лога) и собирает
 * композит. При ошибке import/парсинга — бросает, store ставит 'error'.
 * Литералы из JSON приведены к типам контракта: формы совпадают, а строковые
 * литералы (id/level/…) в JSON инферятся как `string`.
 */
export async function loadAppData(): Promise<AppData> {
  if (cached) return cached;
  cached = (async () => {
    const [nodesJson, presetsJson, topologiesJson, widgetsJson, logJson] =
      await Promise.all([
        import('./nodes.json'),
        import('./presets.json'),
        import('./topologies.json'),
        import('./widgets.json'),
        import('./log-messages.json'),
      ]);
    return buildComposite({
      nodes: nodesJson.default as NodeIdentity[],
      presets: presetsJson.default as Preset[],
      topologies: topologiesJson.default as Topology[],
      accents: ACCENTS,
      logMessages: logJson.default as LogMessage[],
      widgets: widgetsJson.default as WidgetConfig[],
      scene: SCENE,
    });
  })();
  return cached;
}
