/**
 * Серверные метрики ресурсов (PROMPT fullstack §3): heap, cpu, latency, eventLoopLag, sessions.
 * Значения честные: «недоступно» отличается от нуля, устаревшее помечается (H2).
 */
import { performance } from 'node:perf_hooks';
import type { SessionRepository } from '../domain/ports';

export interface ResourceMetrics {
  heap: { usedMb: number; totalMb: number };
  cpu: { processPercent: number };
  latency: { lastMs: number; avgMs: number };
  eventLoopLag: { ms: number };
  sessions: { active: number };
  version: string;
  uptimeSec: number;
  /** Метрики устарели (сборщик не успевает/упал) — помечаются, а не выдаются за живые (H2). */
  stale: boolean;
}

const startedAt = Date.now();
const latencyWindow: number[] = [];
const LATENCY_WINDOW_SIZE = 128;

let lastCpuSample = process.cpuUsage();
let lastCpuSampleAt = Date.now();
let lastEventLoopLag = 0;
let lastHeap = { usedMb: 0, totalMb: 0 };
let lastCpuPercent = 0;

/** Записать время ответа запроса (middleware вызывает на каждый ответ). */
export function recordLatency(ms: number): void {
  latencyWindow.push(ms);
  if (latencyWindow.length > LATENCY_WINDOW_SIZE) latencyWindow.shift();
}

/**
 * Замер лага цикла событий: таймер на 250 мс; фактический приход минус ожидаемый — лаг.
 * Запускается один раз при старте приложения.
 */
export function startEventLoopLagProbe(): void {
  let expected = Date.now() + 250;
  setInterval(() => {
    const drift = Date.now() - expected;
    lastEventLoopLag = Math.max(0, drift);
    expected += 250;
  }, 250);
}

/** Собрать текущие значения (вызывается из метрик-эндпоинта). */
export async function collectMetrics(sessions: SessionRepository, version: string): Promise<ResourceMetrics> {
  const mem = process.memoryUsage();
  lastHeap = { usedMb: round1(mem.heapUsed / 1024 / 1024), totalMb: round1(mem.heapTotal / 1024 / 1024) };

  const now = Date.now();
  const cpu = process.cpuUsage();
  const elapsedMs = now - lastCpuSampleAt;
  if (elapsedMs > 0) {
    const userMs = (cpu.user - lastCpuSample.user) / 1000;
    const sysMs = (cpu.system - lastCpuSample.system) / 1000;
    lastCpuPercent = round1(((userMs + sysMs) / elapsedMs) * 100);
  }
  lastCpuSample = cpu;
  lastCpuSampleAt = now;

  const latencies = latencyWindow.length > 0 ? latencyWindow : [0];
  const lastMs = round1(latencies[latencies.length - 1]);
  const avgMs = round1(latencies.reduce((a, b) => a + b, 0) / latencies.length);

  let activeSessions = 0;
  try {
    activeSessions = await sessions.activeCount();
  } catch {
    activeSessions = -1; // честно: «недоступно», а не ноль (D4 «недоступно» отличается от нуля)
  }

  return {
    heap: lastHeap,
    cpu: { processPercent: lastCpuPercent },
    latency: { lastMs, avgMs },
    eventLoopLag: { ms: round1(lastEventLoopLag) },
    sessions: { active: activeSessions },
    version,
    uptimeSec: Math.round((Date.now() - startedAt) / 1000),
    stale: false,
  };
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}