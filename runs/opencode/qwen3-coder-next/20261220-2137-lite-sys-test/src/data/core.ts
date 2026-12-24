// src/data/core.ts
export interface CoreConfig {
  particleCount: {
    default: number;
    min: number;
    max: number;
    step: number;
  };
  topologyDefault: string;
  morphMs: number;
  accent: {
    options: { id: string; label: string; hex: string }[];
    default: string;
  };
}

export const core: CoreConfig = {
  particleCount: {
    default: 150,
    min: 60,
    max: 400,
    step: 10,
  },
  topologyDefault: 'sphere',
  morphMs: 850,
  accent: {
    options: [
      { id: 'auto', label: 'Авто (по пресету)', hex: '' },
      { id: 'cyan', label: 'Циан', hex: '#00f0ff' },
      { id: 'magenta', label: 'Магента', hex: '#ff0055' },
      { id: 'blue', label: 'Синий', hex: '#0066ff' },
      { id: 'amber', label: 'Янтарь', hex: '#ff8a00' },
      { id: 'green', label: 'Зелень', hex: '#3ddc84' },
      { id: 'violet', label: 'Фиолет', hex: '#a06cff' },
    ],
    default: 'auto',
  },
};
