import type { ChannelRec, LogLine, LogRec, NodeRec } from '../domain/types';

const pad = (v: number, n = 2): string => String(Math.floor(v)).padStart(n, '0');

export function stamp(ms: number): string {
  const h = ms / 3600000, m = (ms / 60000) % 60, s = (ms / 1000) % 60;
  return `[${pad(h)}:${pad(m)}:${pad(s)}.${pad(ms % 1000, 3)}]`;
}

function pick<T>(arr: T[], seed: number): T {
  return arr[Math.abs(Math.floor(seed)) % arr.length];
}

/** One telemetry line, built from the JSON tables: node voltage, channel value, mood-filtered text. */
export function makeLine(
  nodes: NodeRec[], logs: LogRec[], channels: ChannelRec[], mood: string, ms: number, id: number,
): LogLine {
  const pool = logs.filter((l) => l.mood === mood || l.mood === 'any');
  const rec = pool.length > 0 ? pick(pool, ms / 137 + nodes.length) : logs[0];
  const node = pick(nodes, ms / 91);
  const ch = pick(channels, ms / 173);
  const jitter = Math.sin(ms / 311) * ch.noise;
  const value = (ch.amplitude * (0.65 + 0.35 * Math.sin(ms / 900 * ch.waveHz * 6)) + jitter + node.load * 0.2);
  const code = (0x100000 + Math.floor(Math.abs(Math.sin(ms / 77)) * 0xf00000)).toString(16).toUpperCase();
  return {
    id,
    t: stamp(ms),
    source: rec.source === 'NODE' ? node.id : 'CORE',
    level: rec.level,
    code: `0x${code}`,
    value: rec.message,
    voltage: value,
  };
}

export function lineText(l: LogLine): string {
  return `${l.t} ${l.source} • ${l.level} • ${l.code} · ${l.voltage.toFixed(3)} V`;
}
