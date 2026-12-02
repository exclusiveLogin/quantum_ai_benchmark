/** Procedural Web Audio: ambient drone + soft hover/click blips. Created only on an explicit gesture. */
export class QncAudio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private drones: OscillatorNode[] = [];

  get enabled(): boolean { return this.ctx !== null }

  private ensure(): AudioContext {
    if (this.ctx) return this.ctx;
    const Ctor = window.AudioContext;
    const ctx = new Ctor();
    const master = ctx.createGain();
    master.gain.value = 0.0;
    master.connect(ctx.destination);
    [110, 164.8, 220.5].forEach((f, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = i === 1 ? 'triangle' : 'sine';
      osc.frequency.value = f;
      gain.gain.value = 0.07 - i * 0.015;
      const lfo = ctx.createOscillator();
      const lfoGain = ctx.createGain();
      lfo.frequency.value = 0.06 + i * 0.03;
      lfoGain.gain.value = 0.02;
      lfo.connect(lfoGain).connect(gain.gain);
      lfo.start();
      osc.connect(gain).connect(master);
      osc.start();
      this.drones.push(osc, lfo);
    });
    this.ctx = ctx;
    this.master = master;
    return ctx;
  }

  async enable(): Promise<void> {
    const ctx = this.ensure();
    if (ctx.state === 'suspended') await ctx.resume();
    this.master?.gain.linearRampToValueAtTime(0.5, ctx.currentTime + 1.2);
  }

  disable(): void {
    if (!this.ctx || !this.master) return;
    this.master.gain.linearRampToValueAtTime(0, this.ctx.currentTime + 0.25);
    this.ctx.suspend().catch(() => undefined);
  }

  blip(kind: 'hover' | 'click'): void {
    if (!this.ctx || !this.master) return;
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = kind === 'hover' ? 880 : 420;
    gain.gain.value = kind === 'hover' ? 0.05 : 0.12;
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + (kind === 'hover' ? 0.08 : 0.22));
    osc.connect(gain).connect(this.master);
    osc.start();
    osc.stop(ctx.currentTime + 0.25);
  }
}
