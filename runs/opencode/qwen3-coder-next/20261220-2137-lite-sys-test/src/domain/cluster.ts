import { nodes } from '../data/nodes';

export const getNodeCluster = (nodeIndex: number, particleCount: number): number[] => {
  const nodeCount = nodes.length;
  const start = Math.floor((nodeIndex * particleCount) / nodeCount);
  const end = Math.floor(((nodeIndex + 1) * particleCount) / nodeCount);
  return Array.from({ length: end - start }, (_, i) => start + i);
};
