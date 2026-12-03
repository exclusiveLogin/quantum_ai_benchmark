/**
 * Процедурный звук: тихий дрон и короткие щелчки.
 * Контекст создаётся только по жесту, файлов нет.
 */

export class Synth {
  private ctx: AudioContext | null = null;

  private master: GainNode | null = null;

  private drones: OscillatorNode[] = [];

  private lfo: OscillatorNode | null = null;

  private hoverAt = 0;

  enabled = false;

  private ensure(): AudioContext {
    if (!this.ctx) {
      const Ctx = window.AudioContext;
      this.ctx = new Ctx();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.045;
      this.master.connect(this.ctx.destination);
    }
    return this.ctx;
  }

  async toggle(): Promise<boolean> {
    const ctx = this.ensure();
    if (ctx.state === 'suspended') await ctx.resume();
    this.enabled = !this.enabled;
    if (this.enabled) this.startDrone();
    else this.stopDrone();
    if (this.enabled) this.blip(520, 0.04, 0.08);
    return this.enabled;
  }

  click(): void {
    if (!this.enabled) return;
    this.blip(880, 0.03, 0.05);
  }

  hover(): void {
    if (!this.enabled) return;
    const now = performance.now();
    if (now - this.hoverAt < 90) return;
    this.hoverAt = now;
    this.blip(640, 0.012, 0.03);
  }

  private startDrone(): void {
    const ctx = this.ensure();
    if (!this.master) return;
    this.stopDrone();
    const freqs = [55, 82.5, 110];
    freqs.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = i === 2 ? 'triangle' : 'sine';
      osc.frequency.value = freq;
      gain.gain.value = 0.22 / (i + 1);
      osc.connect(gain);
      gain.connect(this.master as GainNode);
      osc.start();
      this.drones.push(osc);
    });
    const lfo = ctx.createOscillator();
    const lfoGain = ctx.createGain();
    lfo.frequency.value = 0.08;
    lfoGain.gain.value = 0.012;
    lfo.connect(lfoGain);
    lfoGain.connect(this.master.gain);
    lfo.start();
    this.lfo = lfo;
  }

  private stopDrone(): void {
    this.drones.forEach((osc) => {
      try {
        osc.stop();
      } catch {
        /* уже остановлен */
      }
      osc.disconnect();
    });
    this.drones = [];
    if (this.lfo) {
      try {
        this.lfo.stop();
      } catch {
        /* уже остановлен */
      }
      this.lfo.disconnect();
      this.lfo = null;
    }
  }

  private blip(freq: number, peak: number, seconds: number): void {
    const ctx = this.ctx;
    const master = this.master;
    if (!ctx || !master) return;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq;
    const t = ctx.currentTime;
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(peak, t + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + seconds);
    osc.connect(gain);
    gain.connect(master);
    osc.start(t);
    osc.stop(t + seconds + 0.02);
  }
}
