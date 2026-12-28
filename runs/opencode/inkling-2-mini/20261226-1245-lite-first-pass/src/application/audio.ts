/**
 * Процедурный Web Audio: тихий дрон + короткие отклики.
 *
 * Включается только жестом пользователя (клик по ♪ Звук), по умолчанию ВЫКЛ.
 * Аудиофайлов нет — всё синтезируется (oscillator + envelope). Singleton:
 * единственный владелец аудио в application-слое.
 */

/** Процедурный звук прогона: дрон + отклики. Без внешних файлов. */
class SoundEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private droneNodes: OscillatorNode[] = [];
  private running = false;

  get isOn(): boolean {
    return this.running;
  }

  /** Запускает звук. Вызывать только из обработчика жеста пользователя. */
  start(): void {
    if (this.running) return;
    const AC =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    const ctx = new AC();
    this.ctx = ctx;

    const master = ctx.createGain();
    master.gain.value = 0.16;
    master.connect(ctx.destination);
    this.master = master;

    // Тихий дрон: низкая синусоида + тихий треугольный гармоник, с медленной
    // пульсацией громкости (LFO). Медленнее любой сцены — фон, не звук эффектов.
    const droneGain = ctx.createGain();
    droneGain.gain.value = 0.05;

    const low = ctx.createOscillator();
    low.type = 'sine';
    low.frequency.value = 55;

    const high = ctx.createOscillator();
    high.type = 'triangle';
    high.frequency.value = 110.5;
    const highGain = ctx.createGain();
    highGain.gain.value = 0.32;
    high.connect(highGain).connect(droneGain);

    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.18;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 0.018;
    lfo.connect(lfoGain).connect(droneGain.gain);

    low.connect(droneGain);
    droneGain.connect(master);

    low.start();
    high.start();
    lfo.start();

    this.droneNodes = [low, high, lfo];
    this.running = true;
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {
        /* жест не дал разрешения — звук останется выключенным */
      });
    }
  }

  /** Останавливает звук и освобождает узлы. */
  stop(): void {
    if (!this.running) return;
    const ctx = this.ctx;
    for (const node of this.droneNodes) {
      try {
        node.stop();
      } catch {
        /* уже остановлен */
      }
    }
    this.master?.disconnect();
    if (ctx) {
      ctx.close().catch(() => {
        /* контекст уже закрыт */
      });
    }
    this.ctx = null;
    this.master = null;
    this.droneNodes = [];
    this.running = false;
  }

  /** Переключает звук; возвращает новый фактический статус. */
  toggle(): boolean {
    if (this.running) {
      this.stop();
      return false;
    }
    this.start();
    return this.running;
  }

  /** Короткий отклик (клик пресета/топологии/узла/акцента). Молчит, если выкл. */
  blip(frequency = 660, duration = 0.07, volume = 0.1): void {
    if (!this.running || !this.ctx || !this.master) return;
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.value = frequency;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(volume, ctx.currentTime + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + duration);
    osc.connect(gain).connect(this.master);
    osc.start();
    osc.stop(ctx.currentTime + duration + 0.02);
  }
}

/** Единственный экземпляр аудио-движка прогона. */
export const soundEngine = new SoundEngine();
