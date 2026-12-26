/** sceneStore.ts — единое хранилище кадровых данных сцены.

SceneCanvas (рендер сцены) пишет сюда статистику по кластерам каждый кадр:
истории глубины для эквалайзера и моменты облаков для локуса. Telemetry читает
из этого хранилища в своих анимационных циклах канвасов-приборов. Таким образом
сцена и приборы делят одни и те же вычисления без React-перерисовок на каждый кадр.
*/

/** Глубинная история: для каждого узла распределение частиц по 6 бинам глубины. */
export interface DepthHistogram {
  bins: number[];     // 6 бинов: bin 0 — ближе к камере, 5 — дальше
}

/** Статистика кластера узла в экранном пространстве. */
export interface NodeStats {
  centroid: [number, number];  // центр масс частиц узла на экране
  rms: number;                 // среднеквадратичное отклонение (разброс)
  orientation: number;         // угол главной оси эллипса (радианы)
  majorAxis: number;          // полуось эллипса 1σ (большая)
  minorAxis: number;          // полуось эллипса 1σ (меньшая)
  energy: number;             // энергия узла: load × voltage × число частиц кластера
  count: number;              // число частиц в кластере
  hue: number;               // оттенок узла для подсветки
}

/** Кадровый снимок сцены — пишется SceneCanvas, читают приборы. */
export interface SceneSnapshot {
  /** Глубинные гистограммы по узлам [8][6]. */
  depthHistograms: DepthHistogram[];
  /** Статистика по узлам [8]. */
  nodeStats: NodeStats[];
  /** Время с начала сессии (сек). */
  frameTime: number;
  /** Число выбранных узлов. */
  selectedCount: number;
}

/** Единичный экземпляр — переиспользуется каждый кадр (перезапись, не создание). */
export const sceneSnapshot: SceneSnapshot = {
  depthHistograms: Array(8).fill(0).map(() => ({ bins: new Array(6).fill(0) })),
  nodeStats: Array(8).fill(0).map(() => ({
    centroid: [0, 0] as [number, number],
    rms: 0, orientation: 0, majorAxis: 0, minorAxis: 0,
    energy: 0, count: 0, hue: 200,
  })),
  frameTime: 0,
  selectedCount: 0,
};

/** Сбросить снимок перед перезаписью (обнулить массивы без перераспределения памяти). */
export function resetSnapshot(): void {
  for (const h of sceneSnapshot.depthHistograms) {
    for (let i = 0; i < 6; i++) h.bins[i] = 0;
  }
  for (const s of sceneSnapshot.nodeStats) {
    s.centroid = [0, 0];
    s.rms = s.orientation = s.majorAxis = s.minorAxis = s.energy = s.count = 0;
  }
}
