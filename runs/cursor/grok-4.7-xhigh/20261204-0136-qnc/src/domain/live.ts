import type { LiveFrame } from './types';

/** Общий кадр сцены. Приборы читают его из своего rAF, React сюда не пишет. */
export const live: { frame: LiveFrame | null } = { frame: null };
