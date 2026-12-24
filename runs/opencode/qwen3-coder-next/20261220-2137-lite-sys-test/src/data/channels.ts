// src/data/channels.ts - каналы
export interface Channel {
  id: string;
  label: string;
  color: string;
}

export const channels: Channel[] = [
  { id: 'CH1', label: 'impulses', color: '#00f0ff' },
  { id: 'CH2', label: 'energy', color: '#ff0055' },
];
