// Процедурный звук на Web Audio: эмбиент + мягкие клики наведения/нажатия. Аудиофайлов нет.
// Запуск только по явному клику (autoplay policy): контекст создаётся в enable().

type Ctor = typeof AudioContext;

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private ambientNodes: Array<OscillatorNode | AudioBufferSourceNode> = [];
  enabled = false;

  /** Включить звук. Вызывать из обработчика пользовательского жеста. */
  async enable(): Promise<void> {
    if (this.enabled) return;
    const Ctx: Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext: Ctor }).webkitAudioContext;
    this.ctx = new Ctx();
    await this.ctx.resume().catch(() => undefined);

    this.master = this.ctx.createGain();
    this.master.gain.value = 0.0001;
    this.master.connect(this.ctx.destination);
    this.startAmbient();
    // плавный вход эмбиента, чтобы не щёлкало
    this.master.gain.linearRampToValueAtTime(0.5, this.ctx.currentTime + 1.2);
    this.enabled = true;
  }

  disable(): void {
    if (!this.ctx || !this.master) return;
    const ctx = this.ctx;
    this.master.gain.cancelScheduledValues(ctx.currentTime);
    this.master.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.15);
    const toStop = this.ambientNodes;
    window.setTimeout(() => {
      for (const node of toStop) {
        try { node.stop(); } catch { /* уже остановлен */ }
        node.disconnect();
      }
      void ctx.close().catch(() => undefined);
    }, 500);
    this.ambientNodes = [];
    this.ctx = null;
    this.master = null;
    this.enabled = false;
  }

  /** Мягкий клик нажатия — короткий синус с быстрым спадом. */
  click(freq = 880, level = 0.16): void {
    if (!this.ctx || !this.master) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(level, t);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.09);
    osc.connect(gain).connect(this.master);
    osc.start(t);
    osc.stop(t + 0.12);
  }

  /** Ещё более тихий отклик наведения. */
  hover(): void {
    this.click(1320, 0.05);
  }

  private startAmbient(): void {
    if (!this.ctx || !this.master) return;
    const ctx = this.ctx;

    // два расстроенных низких осциллятора + медленный фильтр-дрейф: «гул ядра»
    for (const [freq, detune, level] of [[55, 0, 0.14], [82.5, 7, 0.09]] as const) {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.value = freq;
      osc.detune.value = detune;
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 320;
      filter.Q.value = 4;

      // LFO медленно водит частоту среза — эмбиент «дышит»
      const lfo = ctx.createOscillator();
      lfo.frequency.value = 0.07 + freq * 0.0005;
      const lfoGain = ctx.createGain();
      lfoGain.gain.value = 140;
      lfo.connect(lfoGain).connect(filter.frequency);

      const gain = ctx.createGain();
      gain.gain.value = level;
      osc.connect(filter).connect(gain).connect(this.master);
      osc.start();
      lfo.start();
      this.ambientNodes.push(osc, lfo);
    }

    // отфильтрованный шум: «шипение поля»
    const seconds = 2;
    const buffer = ctx.createBuffer(1, ctx.sampleRate * seconds, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i += 1) data[i] = (Math.random() * 2 - 1) * 0.5;
    const noise = ctx.createBufferSource();
    noise.buffer = buffer;
    noise.loop = true;
    const bandpass = ctx.createBiquadFilter();
    bandpass.type = 'bandpass';
    bandpass.frequency.value = 2400;
    bandpass.Q.value = 1.2;
    const gain = ctx.createGain();
    gain.gain.value = 0.018;
    noise.connect(bandpass).connect(gain).connect(this.master);
    noise.start();
    this.ambientNodes.push(noise);
  }
}
