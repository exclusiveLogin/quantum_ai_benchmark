/**
 * Процедурный звук на Web Audio: тихий фоновый дрон и короткие отклики на наведение/нажатие.
 * Аудиофайлов нет. Контекст создаётся только по явному клику (политика автоплея браузера);
 * по умолчанию звук выключен.
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private drone: OscillatorNode[] = [];
  private lfo: OscillatorNode | null = null;
  private enabled = false;
  private lastBlip = 0;

  /** Включён ли звук сейчас. */
  get on(): boolean {
    return this.enabled;
  }

  /** Включает эмбиент: два расстроенных осциллятора через фильтр с медленным LFO по частоте среза. */
  async enable(): Promise<void> {
    if (this.enabled) return;
    if (!this.ctx) {
      const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new Ctor();
    }
    const ctx = this.ctx;
    await ctx.resume();
    const master = ctx.createGain();
    master.gain.value = 0;
    master.connect(ctx.destination);
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 420;
    filter.Q.value = 4;
    filter.connect(master);
    const lfo = ctx.createOscillator();
    const lfoGain = ctx.createGain();
    lfo.frequency.value = 0.08;
    lfoGain.gain.value = 180;
    lfo.connect(lfoGain).connect(filter.frequency);
    lfo.start();
    this.drone = [55, 82.4, 110.3].map((f, i) => {
      const o = ctx.createOscillator();
      o.type = i === 2 ? 'sine' : 'sawtooth';
      o.frequency.value = f;
      o.detune.value = (i - 1) * 7;
      const g = ctx.createGain();
      g.gain.value = i === 2 ? 0.35 : 0.22;
      o.connect(g).connect(filter);
      o.start();
      return o;
    });
    master.gain.linearRampToValueAtTime(0.05, ctx.currentTime + 1.2);
    this.master = master;
    this.lfo = lfo;
    this.enabled = true;
  }

  /** Выключает звук: плавно гасит дрон и останавливает генераторы. */
  disable(): void {
    if (!this.enabled || !this.ctx || !this.master) return;
    const ctx = this.ctx;
    const master = this.master;
    const oscs = [...this.drone, ...(this.lfo ? [this.lfo] : [])];
    master.gain.cancelScheduledValues(ctx.currentTime);
    master.gain.setValueAtTime(master.gain.value, ctx.currentTime);
    master.gain.linearRampToValueAtTime(0, ctx.currentTime + 0.25);
    window.setTimeout(() => {
      oscs.forEach((o) => o.stop());
      master.disconnect();
    }, 320);
    this.drone = [];
    this.lfo = null;
    this.master = null;
    this.enabled = false;
  }

  /**
   * Короткий мягкий клик: синус с быстрой огибающей. Наведение — выше и тише, нажатие — ниже.
   * @param kind 'hover' | 'press' | 'shock'
   */
  blip(kind: 'hover' | 'press' | 'shock'): void {
    if (!this.enabled || !this.ctx) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    if (kind === 'hover' && now - this.lastBlip < 0.05) return;
    this.lastBlip = now;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'sine';
    o.frequency.value = kind === 'hover' ? 1320 : kind === 'press' ? 660 : 180;
    if (kind === 'shock') o.frequency.exponentialRampToValueAtTime(60, now + 0.4);
    const peak = kind === 'hover' ? 0.012 : kind === 'press' ? 0.03 : 0.06;
    const dur = kind === 'shock' ? 0.45 : 0.07;
    g.gain.setValueAtTime(0, now);
    g.gain.linearRampToValueAtTime(peak, now + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    o.connect(g).connect(ctx.destination);
    o.start(now);
    o.stop(now + dur + 0.02);
  }
}

/** Один звуковой движок на приложение. */
export const sound = new SoundEngine();
