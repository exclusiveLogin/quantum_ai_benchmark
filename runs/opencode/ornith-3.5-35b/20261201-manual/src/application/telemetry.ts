// Telemetry service: generates a live terminal log and two-channel scope data.
// Everything is procedural — no static payloads are replayed, so the log keeps
// growing (the product signal that telemetry is alive).

import type { TerminalEntry } from '../domain/types';

/** Format an elapsed millisecond count as [hh:mm:ss.mmm]. */
export function formatTime(ms: number): string {
  const totalMs = Math.floor(ms % 3_600_000);
  const h = Math.floor(totalMs / 3_600_000);
  const m = Math.floor((totalMs % 3_600_000) / 60_000);
  const s = Math.floor((totalMs % 60_000) / 1000);
  const mm = totalMs % 1000;
  const pad = (n: number, w = 2) => String(n).padStart(w, '0');
  return `[${pad(h)}:${pad(m)}:${pad(s)}.${pad(mm, 3)}]`;
}

const SOURCES = ['CORE', 'NX-01', 'NX-02', 'NX-03', 'NX-04', 'NX-05', 'NX-06', 'NX-07', 'NX-08'];

function randomHex(): string {
  const n = Math.floor(Math.random() * 0xffff);
  return `0x${n.toString(16).toUpperCase().padStart(4, '0')}`;
}

/** Build one synthetic terminal entry at elapsed time `ms`. */
export function makeTerminalEntry(ms: number): TerminalEntry {
  const roll = Math.random();
  let level: TerminalEntry['level'];
  if (roll < 0.1) level = 'boot';
  else if (roll < 0.55) level = 'pulse';
  else if (roll < 0.65) level = 'warn';
  else level = 'info';
  return {
    time: formatTime(ms),
    source: SOURCES[Math.floor(Math.random() * SOURCES.length)],
    level,
    hex: randomHex(),
    value: Number(Math.random().toFixed(3)),
  };
}

/**
 * Produce a batch of new terminal entries. `frequency` (Hz) controls how often
 * lines arrive; `count` is how many are appended per tick.
 */
export function generateEntries(ms: number, frequency: number, count = 2): TerminalEntry[] {
  const entries: TerminalEntry[] = [];
  for (let i = 0; i < count; i++) entries.push(makeTerminalEntry(ms + i * 137));
  return entries;
}

/**
 * Two-channel scope sample. CH1 is a pulse train, CH2 is the core energy —
 * both shaped by sine waves so the oscilloscope curve looks organic.
 */
export interface ScopeSample {
  ch1: number;
  ch2: number;
}

export function generateScopeSample(ms: number, frequency: number): ScopeSample {
  const t = ms / 1000;
  const f = Math.max(0.2, frequency);
  const ch1 = Math.sin(t * f * 2 * Math.PI) * 0.6 + Math.sin(t * f * 5 * Math.PI) * 0.25;
  const ch2 = Math.sin(t * f * Math.PI + 1.2) * 0.4 + 0.1;
  return { ch1, ch2 };
}
