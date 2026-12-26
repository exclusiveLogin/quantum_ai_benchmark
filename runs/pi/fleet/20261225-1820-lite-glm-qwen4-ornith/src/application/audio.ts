/**
 * Процедурный Web Audio (T6, ARCHITECTURE §5.4): дрон-эмбиент + мягкие отклики
 * на hover/press. Без аудиофайлов — только осцилляторы, фильтр и огибающие.
 * Граф создаётся ТОЛЬКО по жесту пользователя (кнопка «♪ Звук» → store
 * sound/toggle); по умолчанию звук выключен, автозапуска нет.
 */

interface AudioGraph {
  ctx: AudioContext;
  bus: GainNode;
  sources: OscillatorNode[];
}

/** Единственный живой граф звука; null — звук выключен. */
let graph: AudioGraph | null = null;

/** Звук включён? (создан по жесту и не закрыт). */
export function isAudioOn(): boolean {
  return graph !== null && graph.ctx.state !== 'closed';
}

/** Дрон: три детюненных голоса через низкий фильтр, медленное «дыхание». */
function buildDrone(ctx: AudioContext, bus: GainNode): OscillatorNode[] {
  const sources: OscillatorNode[] = [];

  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = 620;
  filter.Q.value = 0.8;
  filter.connect(bus);

  const bed = ctx.createGain(); // сумма голосов дрона
  bed.gain.value = 0.32;
  bed.connect(filter);

  const voices: Array<[number, OscillatorType, number]> = [
    [55.0, 'sine', 0.5],
    [110.6, 'sine', 0.34],
    [164.4, 'triangle', 0.18],
  ];
  for (const [freq, type, level] of voices) {
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.value = freq;
    osc.detune.value = Math.round((freq % 7) * 4); // лёгкая расстройка голосов
    const voice = ctx.createGain();
    voice.gain.value = level;
    osc.connect(voice);
    voice.connect(bed);
    osc.start();
    sources.push(osc);
  }

  // дыхание фильтра: медленный LFO на частоте среза
  const lfoFilter = ctx.createOscillator();
  lfoFilter.type = 'sine';
  lfoFilter.frequency.value = 0.11;
  const lfoFilterDepth = ctx.createGain();
  lfoFilterDepth.gain.value = 180;
  lfoFilter.connect(lfoFilterDepth);
  lfoFilterDepth.connect(filter.frequency);
  lfoFilter.start();
  sources.push(lfoFilter);

  // дыхание громкости дрона: ещё более медленный LFO на сумме голосов
  const lfoBed = ctx.createOscillator();
  lfoBed.type = 'sine';
  lfoBed.frequency.value = 0.07;
  const lfoBedDepth = ctx.createGain();
  lfoBedDepth.gain.value = 0.07;
  lfoBed.connect(lfoBedDepth);
  lfoBedDepth.connect(bed.gain);
  lfoBed.start();
  sources.push(lfoBed);

  return sources;
}

/** Включает эмбиент; повторный вызов без stopAudio — не создаёт второй граф. */
export function startAudio(): void {
  if (graph) return;
  const ctx = new AudioContext();
  if (ctx.state === 'suspended') void ctx.resume();

  const bus = ctx.createGain(); // мастер: мягкое нарастание при включении
  bus.gain.setValueAtTime(0.0001, ctx.currentTime);
  bus.gain.exponentialRampToValueAtTime(0.055, ctx.currentTime + 1.1);
  bus.connect(ctx.destination);

  const sources = buildDrone(ctx, bus);
  graph = { ctx, bus, sources };
}

/** Полный стоп: спад мастера, остановка и закрытие всех узлов графа. */
export function stopAudio(): void {
  const g = graph;
  if (!g) return;
  graph = null;
  const t = g.ctx.currentTime;
  g.bus.gain.cancelScheduledValues(t);
  g.bus.gain.setValueAtTime(Math.max(0.0001, g.bus.gain.value), t);
  g.bus.gain.exponentialRampToValueAtTime(0.0001, t + 0.25);
  for (const src of g.sources) {
    try {
      src.stop(t + 0.3);
    } catch {
      /* источник уже остановлен */
    }
  }
  window.setTimeout(() => {
    for (const src of g.sources) src.disconnect();
    void g.ctx.close();
  }, 350);
}

/** Мягкий короткий отклик UI: hover — тише и выше, press — плотнее. */
export function audioClick(kind: 'hover' | 'press'): void {
  const g = graph;
  if (!g || g.ctx.state === 'closed') return;
  const ctx = g.ctx;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  const t = ctx.currentTime;

  osc.type = 'sine';
  osc.frequency.setValueAtTime(kind === 'press' ? 740 : 1320, t);
  if (kind === 'hover') osc.frequency.exponentialRampToValueAtTime(1180, t + 0.08);
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.exponentialRampToValueAtTime(kind === 'press' ? 0.12 : 0.05, t + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + (kind === 'press' ? 0.14 : 0.09));

  osc.connect(gain);
  gain.connect(g.bus);
  osc.start(t);
  osc.stop(t + 0.2);
  osc.onended = () => {
    osc.disconnect();
    gain.disconnect();
  };
}
