/**
 * Слой домена.
 *
 * Хранит предметные константы ядра и описания пяти зон интерфейса.
 * Слой ни от чего не зависит: на него опираются приложение и представление.
 */

export const CORE_NAME = 'Quantum Neural Core';
export const CORE_VERSION = '0.1.0';

export type ZoneId = 'header' | 'inspector' | 'canvas' | 'telemetry' | 'dock';

export interface ZoneDescriptor {
  /** Идентификатор зоны; совпадает с именем области в GRID-раскладке. */
  readonly id: ZoneId;
  /** Человекочитаемое имя зоны. */
  readonly title: string;
  /** Короткая подпись о назначении зоны. */
  readonly hint: string;
}

export const ZONES: Readonly<Record<ZoneId, ZoneDescriptor>> = {
  header: {
    id: 'header',
    title: 'Шапка',
    hint: 'Идентификация ядра и версия сборки',
  },
  inspector: {
    id: 'inspector',
    title: 'Инспектор',
    hint: 'Ключевые параметры состояния ядра',
  },
  canvas: {
    id: 'canvas',
    title: 'Полотно',
    hint: 'Здесь будет развёрнута сцена ядра',
  },
  telemetry: {
    id: 'telemetry',
    title: 'Телеметрия',
    hint: 'Показания среды исполнения',
  },
  dock: {
    id: 'dock',
    title: 'Док',
    hint: 'Этапы сборки ядра',
  },
};

export interface CoreMetric {
  readonly label: string;
  readonly value: string;
}

/** Витринные показатели ядра: статичный список каркасной стадии. */
export const CORE_METRICS: readonly CoreMetric[] = [
  { label: 'Кубиты', value: '128' },
  { label: 'Когерентность', value: '0.94' },
  { label: 'Глубина схемы', value: '36' },
  { label: 'Температура контура', value: '12 мК' },
];

export interface StageStep {
  readonly code: string;
  readonly title: string;
}

/** Этапы работ: используются доком как статичная карта программы. */
export const STAGE_STEPS: readonly StageStep[] = [
  { code: 'S0', title: 'Каркас и сетка' },
  { code: 'S1', title: 'Данные ядра' },
  { code: 'S2', title: 'Сцена на полотне' },
  { code: 'S3', title: 'Телеметрия и осциллограф' },
  { code: 'S4', title: 'Управление сценой' },
  { code: 'S5', title: 'Звуковой слой' },
  { code: 'S6', title: 'Спецификации и фокус' },
];
