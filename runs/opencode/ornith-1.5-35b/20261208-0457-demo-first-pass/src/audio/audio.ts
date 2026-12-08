/** Звуковой модуль: процедурный Web Audio (эмбиент + мягкие клики наведения/нажатия), без файлов.
 *  Включается только по жесту (кнопка) — autoplay policy; по умолчанию выключен. */

declare global {
  interface Window { webkitAudioContext?: typeof AudioContext; }
}
export {};

/** Частота из MIDI-ноты. */
function midiToFreq(m: number): number { return 440 * Math.pow(2, (m - 69) / 12); }

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private running = false;
  private oscillators: OscillatorNode[] = [];

  /** Активация по жесту: создаёт контекст (должно быть в user gesture). */
  toggle(): void {
    if (!this.ctx) {
      this.ctx = new (window.AudioContext || window.webkitAudioContext)();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.12;
      this.master.connect(this.ctx.destination);
    }
    if (this.running) this.stop(); else this.start();
  }

  private start(): void {
    if (!this.ctx || !this.master) return;
    if (this.ctx.state === 'suspended') this.ctx.resume();
    // холодный дрон: A2, C3, E3 + медленное «дыхание» (LFO)
    const freqs = [midiToFreq(45), midiToFreq(52), midiToFreq(59)];
    for (const f of freqs) {
      const osc = this.ctx.createOscillator(); osc.type = 'sine'; osc.frequency.value = f;
      const g = this.ctx.createGain(); g.gain.value = 0.33 / freqs.length;
      const lfo = this.ctx.createOscillator(); lfo.frequency.value = 0.15;
      const lfoG = this.ctx.createGain(); lfoG.gain.value = 0.12;
      lfo.connect(lfoG); lfoG.connect(g.gain);
      osc.connect(g); g.connect(this.master);
      osc.start(); lfo.start();
      this.oscillators.push(osc, lfo);
    }
    this.master.gain.setTargetAtTime(0.12, this.ctx.currentTime, 0.3);
    this.running = true;
  }

  private stop(): void {
    if (!this.ctx) return;
    this.master?.gain.setTargetAtTime(0, this.ctx.currentTime, 0.2);
    const oscs = this.oscillators.splice(0);
    for (const o of oscs) { try { o.stop(this.ctx.currentTime + 0.3); } catch { /* уже стоп */ } }
    this.running = false;
  }

  /** Мягкий клик наведения (короткий высокий щелчок). */
  hover(): void { if (!this.running || !this.ctx) return; this.beep(68, 0.04, 0.05); }
  /** Клик нажатия. */
  press(): void { if (!this.running || !this.ctx) return; this.beep(60, 0.06, 0.08); }

  private beep(note: number, vol: number, dur: number): void {
    if (!this.ctx) return;
    const osc = this.ctx.createOscillator(); osc.type = 'triangle'; osc.frequency.value = midiToFreq(note);
    const g = this.ctx.createGain(); g.gain.value = 0;
    const t = this.ctx.currentTime;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g); g.connect(this.master!);
    osc.start(t); osc.stop(t + dur + 0.02);
  }

  /** Снести всё при выходе (убираю за собой). */
  dispose(): void { this.stop(); this.ctx?.close(); this.ctx = null; }
}
