/**
 * Процедурный звук (Web Audio): тихий эмбиент-дрон + короткие отклики на действия.
 * Контекст создаётся ТОЛЬКО по явному клику (autoplay policy), аудиофайлов нет — всё синтез.
 */
export class SoundSynth {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private drone: { stop: () => void } | null = null;
  private enabled = false;

  get isOn(): boolean {
    return this.enabled;
  }

  /** Включение — только внутри жеста пользователя. */
  async enable(): Promise<void> {
    if (this.enabled) return;
    try {
      if (!this.ctx) {
        this.ctx = new AudioContext();
        this.master = this.ctx.createGain();
        this.master.gain.value = 0.6;
        this.master.connect(this.ctx.destination);
      }
      if (this.ctx.state === 'suspended') await this.ctx.resume();
      this.startDrone();
      this.enabled = true;
    } catch {
      // нет Web Audio — звук молчит, интерфейс живёт
    }
  }

  disable(): void {
    if (!this.enabled) return;
    this.drone?.stop();
    this.drone = null;
    this.enabled = false;
    if (this.ctx && this.ctx.state === 'running') void this.ctx.suspend();
  }

  private startDrone(): void {
    const ctx = this.ctx;
    const master = this.master;
    if (!ctx || !master) return;
    // два расстроенных синуса + октава: «дышащий» эмбиент через медленный LFO на громкости
    const gain = ctx.createGain();
    gain.gain.value = 0.05;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 420;
    filter.connect(gain);
    gain.connect(master);
    const oscs: OscillatorNode[] = [];
    const mk = (freq: number, g: number): void => {
      const o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.value = freq;
      const og = ctx.createGain();
      og.gain.value = g;
      o.connect(og);
      og.connect(filter);
      o.start();
      oscs.push(o);
    };
    mk(55, 0.8);
    mk(55.4, 0.6);
    mk(110.7, 0.25);
    const lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.value = 0.11;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 0.02;
    lfo.connect(lfoGain);
    lfoGain.connect(gain.gain);
    lfo.start();
    oscs.push(lfo);
    this.drone = {
      stop: () => {
        for (const o of oscs) {
          try {
            o.stop();
          } catch {
            // уже остановлен
          }
        }
        gain.disconnect();
      },
    };
  }

  private blip(freq: number, durMs: number, peak: number): void {
    if (!this.enabled || !this.ctx || !this.master) return;
    const ctx = this.ctx;
    const t0 = ctx.currentTime;
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.value = freq;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(peak, t0 + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + durMs / 1000);
    o.connect(g);
    g.connect(this.master);
    o.start(t0);
    o.stop(t0 + durMs / 1000 + 0.02);
  }

  /** Мягкий клик наведения. */
  hover(): void {
    this.blip(1350, 55, 0.016);
  }

  /** Клик/нажатие. */
  press(): void {
    this.blip(520, 90, 0.045);
  }

  /** Всплеск пульса (редко, тихо). */
  pulse(): void {
    this.blip(300, 140, 0.02);
  }
}

/** Единственный экземпляр на страницу: один AudioContext на демо. */
export const synth = new SoundSynth();
