/**
 * Процедурный звук (Web Audio): тихий фоновый дрон + короткие отклики на
 * наведение и нажатия. Аудиофайлов нет; включается только по жесту (autoplay policy).
 */
export class SceneAudio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private droneOsc: OscillatorNode[] = [];
  private enabled = false;
  private lastHover = 0;

  /** Включение только по явному клику пользователя. */
  async enable(): Promise<void> {
    if (this.enabled) return;
    if (!this.ctx) {
      this.ctx = new AudioContext();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0;
      this.master.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') await this.ctx.resume();
    this.startDrone();
    this.enabled = true;
    // Плавный вывод дрона.
    this.master?.gain.linearRampToValueAtTime(0.05, this.ctx.currentTime + 1.2);
  }

  disable(): void {
    if (!this.enabled || !this.ctx || !this.master) return;
    this.master.gain.linearRampToValueAtTime(0, this.ctx.currentTime + 0.3);
    const oscs = this.droneOsc;
    this.droneOsc = [];
    setTimeout(() => {
      for (const o of oscs) {
        try { o.stop(); } catch { /* уже остановлен */ }
      }
    }, 400);
    this.enabled = false;
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  /** Тихий фоновый дрон: две расстроенные синусоиды + медленный LFO по фильтру. */
  private startDrone(): void {
    if (!this.ctx || !this.master || this.droneOsc.length > 0) return;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 320;
    filter.Q.value = 2;
    filter.connect(this.master);
    const lfo = this.ctx.createOscillator();
    const lfoGain = this.ctx.createGain();
    lfo.frequency.value = 0.07;
    lfoGain.gain.value = 120;
    lfo.connect(lfoGain).connect(filter.frequency);
    lfo.start();
    this.droneOsc.push(lfo);
    for (const [freq, gain] of [[55, 0.5], [55.7, 0.4], [110.3, 0.18]] as const) {
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = freq;
      const g = this.ctx.createGain();
      g.gain.value = gain;
      osc.connect(g).connect(filter);
      osc.start();
      this.droneOsc.push(osc);
    }
  }

  /** Короткий клик наведения (реже ~120 мс, чтобы не стрекотать). */
  hover(): void {
    if (!this.enabled || !this.ctx) return;
    const now = performance.now();
    if (now - this.lastHover < 120) return;
    this.lastHover = now;
    this.blip(1400, 0.02, 0.03);
  }

  /** Мягкий отклик на нажатие: нисходящий тон. */
  click(): void {
    if (!this.enabled || !this.ctx) return;
    this.blip(880, 0.05, 0.09, 'triangle');
  }

  private blip(freq: number, gain: number, dur: number, type: OscillatorType = 'sine'): void {
    if (!this.ctx || !this.master) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    osc.frequency.exponentialRampToValueAtTime(freq * 0.6, t + dur);
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g).connect(this.master);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }
}