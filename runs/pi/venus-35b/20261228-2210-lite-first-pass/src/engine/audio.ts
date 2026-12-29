/**
 * Процедурный Web Audio (spec/MATH.md §4): никакого аудиофайла.
 *
 * Тихий фоновый дрон (два расстроенных пилы через lowpass) + короткие
 * отклики-блипы на действия. Включается только по жесту (кнопка в доке),
 * по умолчанию выключен.
 */
export class ProceduralAudio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private droneGain: GainNode | null = null;
  private droneFilter: BiquadFilterNode | null = null;
  private lfo: OscillatorNode | null = null;
  private lfoGain: GainNode | null = null;
  private droneOscs: OscillatorNode[] = [];
  enabled = false;

  /** Запустить звук; возвращает false, если AudioContext не доступен. */
  enable(): boolean {
    try {
      if (!this.ctx) {
        const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        this.ctx = new Ctor();
        this.master = this.ctx.createGain();
        this.master.gain.value = 0;
        this.master.connect(this.ctx.destination);

        this.droneGain = this.ctx.createGain();
        this.droneGain.gain.value = 0.055;
        const filter = this.ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.value = 260;
        filter.Q.value = 0.8;

        for (const f of [55, 55.6, 110.4]) {
          const osc = this.ctx.createOscillator();
          osc.type = 'sawtooth';
          osc.frequency.value = f;
          const g = this.ctx.createGain();
          g.gain.value = f > 100 ? 0.35 : 1;
          osc.connect(g);
          g.connect(filter);
          osc.start();
          this.droneOscs.push(osc);
        }
        filter.connect(this.droneGain);
        this.droneGain.connect(this.master);
        this.droneFilter = filter;

        // медленная ЛФГ «дышит» громкостью дрона
        this.lfo = this.ctx.createOscillator();
        this.lfo.frequency.value = 0.13;
        this.lfoGain = this.ctx.createGain();
        this.lfoGain.gain.value = 0.02;
        this.lfo.connect(this.lfoGain);
        this.lfoGain.connect(this.droneGain.gain);
        this.lfo.start();
      }
      void this.ctx.resume();
      const t = this.ctx.currentTime;
      this.master!.gain.cancelScheduledValues(t);
      this.master!.gain.setTargetAtTime(0.5, t, 0.4);
      this.enabled = true;
      return true;
    } catch {
      this.enabled = false;
      return false;
    }
  }

  /** Плавно погасить и приостановить контекст. */
  disable(): void {
    if (!this.ctx || !this.master) {
      this.enabled = false;
      return;
    }
    const t = this.ctx.currentTime;
    this.master.gain.cancelScheduledValues(t);
    this.master.gain.setTargetAtTime(0, t, 0.25);
    this.enabled = false;
  }

  /** Короткий отклик на действие; freq задаёт высоту, dur — длительность. */
  blip(freq = 880, dur = 0.07, gain = 0.16, type: OscillatorType = 'sine'): void {
    if (!this.enabled || !this.ctx || !this.master) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = type;
    osc.frequency.value = freq;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    osc.connect(g);
    g.connect(this.master);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  /** Темп дрона следует частоте импульсов (zhou-медленный LFO). */
  setTempo(pulseHz: number): void {
    if (!this.lfo) return;
    this.lfo.frequency.value = Math.max(0.05, pulseHz * 0.09);
    if (this.droneFilter) this.droneFilter.frequency.value = 220 + pulseHz * 60;
  }
}
