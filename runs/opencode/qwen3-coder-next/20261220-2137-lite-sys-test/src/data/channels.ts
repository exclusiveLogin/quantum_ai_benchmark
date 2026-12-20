// src/data/channels.ts
export interface ChannelConfig {
  id: string;
  label: string;
  hue: number;
}

export const channels: ChannelConfig[] = [
  { id: 'CH1', label: 'Impulses', hue: 180 },
  { id: 'CH2', label: 'Core Energy', hue: 320 },
];
