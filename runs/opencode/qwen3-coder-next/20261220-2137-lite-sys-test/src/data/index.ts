import { nodes } from './nodes';
import { presets } from './presets';
import { channels } from './channels';
import { specs } from './specs';
import { logTemplates } from './log-templates';
import { core } from './core';

// Eager load data files for lite mode
export const loadData = async () => {
  return {
    nodes,
    presets,
    channels,
    specs,
    logTemplates,
    core,
  };
};
