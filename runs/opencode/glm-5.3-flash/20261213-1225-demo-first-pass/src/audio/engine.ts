/**
 * Процедурный звук (T9): Web Audio без аудиофайлов. Контекст создаётся
 * только жестом пользователя (клик по кнопке «ЗВУК» в шапке), по умолчанию
 * звук выключен, повторный клик выключает. Дрон — эмбиент-основа из трёх
 * детюненных осцилляторов через фильтр с медленным LFO; клики наведения и
 * нажатия — короткие огибающие на синусах.
 */

interface AudioStats {
  toggles: number;
  clicks: number;
  hovers: number;
}

const state = {
  ctx: null as AudioContext | null,
  master: null as GainNode | null,
  droneGain: null as GainNode | null,
  on: false,
  stats: { toggles: 0, clicks: 0, hovers: 0 } as AudioStats,
};

/** Дрон: голоса → общий фильтр с «дыханием» LFO → выход через свой гейн. */
function buildDrone(ctx: AudioContext, master: GainNode): void {
  const droneGain = ctx.createGain();
  droneGain.gain.value = 0;

  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = 320;
  filter.Q.value = 0.7;

  const lfo = ctx.createOscillator();
  lfo.type = 'sine';
  lfo.frequency.value = 0.06;
  const lfoDepth = ctx.createGain();
  lfoDepth.gain.value = 90;
  lfo.connect(lfoDepth);
  lfoDepth.connect(filter.frequency);
  lfo.start();

  const voices: Array<[OscillatorType, number, number]> = [
    ['sine', 54, 1],
    ['sine', 81.5, 0.55],
    ['triangle', 162.2, 0.12],
  ];
  for (const [type, freq, level] of voices) {
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.value = freq;
    const g = ctx.createGain();
    g.gain.value = level;
    osc.connect(g);
    g.connect(filter);
    osc.start();
  }
  filter.connect(droneGain);
  droneGain.connect(master);
  state.droneGain = droneGain;
}

/** Короткий процедурный блик: синус с экспоненциальным затуханием. */
function blip(
  ctx: AudioContext,
  master: GainNode,
  freq: number,
  glideTo: number,
  level: number,
  decaySec: number,
): void {
  const osc = ctx.createOscillator();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(freq, ctx.currentTime);
  if (glideTo !== freq) {
    osc.frequency.exponentialRampToValueAtTime(glideTo, ctx.currentTime + decaySec);
  }
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, ctx.currentTime);
  g.gain.exponentialRampToValueAtTime(level, ctx.currentTime + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + decaySec);
  osc.connect(g);
  g.connect(master);
  osc.start();
  osc.stop(ctx.currentTime + decaySec + 0.02);
}

export const audioEngine = {
  enabled(): boolean {
    return state.on;
  },
  /** Контекст создаётся только по жесту — до первого включения его нет. */
  contextCreated(): boolean {
    return state.ctx !== null;
  },
  stats(): AudioStats {
    return { ...state.stats };
  },
  /** Явный жест: включает (создаёт контекст при первом разе) или выключает. */
  toggle(force?: boolean): boolean {
    const next = force ?? !state.on;
    if (next === state.on) return next;
    state.stats.toggles += 1;
    state.on = next;
    if (next) {
      if (!state.ctx) {
        state.ctx = new AudioContext();
        const master = state.ctx.createGain();
        master.gain.value = 0.9;
        master.connect(state.ctx.destination);
        state.master = master;
        buildDrone(state.ctx, master);
      }
      void state.ctx.resume();
      // Плавный подъём дрона: без щелчка на включении.
      const g = state.droneGain!.gain;
      g.cancelScheduledValues(state.ctx.currentTime);
      g.setValueAtTime(g.value, state.ctx.currentTime);
      g.linearRampToValueAtTime(0.055, state.ctx.currentTime + 1.2);
    } else {
      if (state.ctx && state.droneGain) {
        const g = state.droneGain.gain;
        g.cancelScheduledValues(state.ctx.currentTime);
        g.setValueAtTime(g.value, state.ctx.currentTime);
        // Плавный спуск: без щелчка на выключении.
        g.linearRampToValueAtTime(0, state.ctx.currentTime + 0.4);
      }
      void state.ctx?.suspend();
    }
    return next;
  },
  /** Мягкий клик нажатия: двойной тон с падением высоты. */
  click(): void {
    if (!state.on || !state.ctx || !state.master) return;
    state.stats.clicks += 1;
    blip(state.ctx, state.master, 660, 520, 0.05, 0.12);
    blip(state.ctx, state.master, 990, 780, 0.03, 0.09);
  },
  /** Мягкий клик наведения: тихий короткий чирп вверх. */
  hover(): void {
    if (!state.on || !state.ctx || !state.master) return;
    state.stats.hovers += 1;
    blip(state.ctx, state.master, 1320, 1560, 0.014, 0.05);
  },
};
