/** Процедурный Web Audio: фоновый дрон и отклики создаются на жесте, аудиофайлов нет. */
export class ProceduralAudio {
  private context: AudioContext | null = null;
  private master: GainNode | null = null;
  private drones: OscillatorNode[] = [];
  enabled = false;

  toggle(): boolean {
    if (this.enabled) this.stop();
    else this.start();
    return this.enabled;
  }

  private ensure(): { context: AudioContext; master: GainNode } {
    if (!this.context) {
      const AudioCtor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtor) throw new Error('Web Audio недоступен браузеру');
      this.context = new AudioCtor();
      this.master = this.context.createGain();
      this.master.gain.value = 0;
      this.master.connect(this.context.destination);
    }
    return { context: this.context, master: this.master! };
  }

  private start(): void {
    const { context, master } = this.ensure();
    void context.resume();
    master.gain.linearRampToValueAtTime(0.045, context.currentTime + 0.35);
    this.drones = [72, 108.5].map((frequency, index) => {
      const oscillator = context.createOscillator();
      oscillator.type = index === 0 ? 'sine' : 'triangle';
      oscillator.frequency.value = frequency;
      const gain = context.createGain();
      gain.gain.value = index === 0 ? 0.65 : 0.22;
      oscillator.connect(gain);
      gain.connect(master);
      oscillator.start();
      return oscillator;
    });
    this.enabled = true;
    this.click();
  }

  /** Короткий отклик на осмысленное действие; фоновый дрон при этом не перезапускается. */
  playAction(): void {
    if (this.enabled) this.click();
  }

  private click(): void {
    if (!this.context || !this.master) return;
    const context = this.context;
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = 'sine';
    oscillator.frequency.value = 660;
    gain.gain.setValueAtTime(0.07, context.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + 0.12);
    oscillator.connect(gain);
    gain.connect(this.master);
    oscillator.start();
    oscillator.stop(context.currentTime + 0.13);
  }

  private stop(): void {
    if (!this.context || !this.master) return;
    const context = this.context;
    this.master.gain.linearRampToValueAtTime(0, context.currentTime + 0.2);
    const drones = this.drones;
    this.drones = [];
    this.enabled = false;
    for (const drone of drones) { drone.stop(this.context.currentTime + 0.25); drone.disconnect(); }
    this.master.disconnect();
    this.master = null;
    void context.close();
    this.context = null;
  }
}
