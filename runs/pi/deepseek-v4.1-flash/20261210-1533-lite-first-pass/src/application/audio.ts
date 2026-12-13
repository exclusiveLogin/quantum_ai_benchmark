/**
 * Процедурный звук по жесту.
 *
 * Почему так: канон запрещает аудиофайлы и требует запуск только по клику (autoplay policy).
 * Значит всё синтезируется: тихий эмбиент-дрон из двух расстроенных осцилляторов и мягкие
 * клики интерфейса. Контекст создаётся лениво, при включении.
 */

/** Интерфейс звукового слоя: включение по жесту, выключение, клики интерфейса. */
export interface AudioBus {
  enable(): void;
  disable(): void;
  isEnabled(): boolean;
  click(kind: 'hover' | 'press'): void;
  dispose(): void;
}

/**
 * Создаёт звуковой слой (Web Audio).
 * @returns шину звука; до `enable()` никаких узлов не создаётся
 */
export function createAudioBus(): AudioBus {
  let ctx: AudioContext | null = null;
  let master: GainNode | null = null;
  let drone: OscillatorNode[] = [];
  let enabled = false;

  const ensureContext = (): AudioContext => {
    if (!ctx) {
      const Ctor = window.AudioContext;
      ctx = new Ctor();
      master = ctx.createGain();
      master.gain.value = 0.0001;
      master.connect(ctx.destination);
    }
    return ctx;
  };

  const startDrone = (): void => {
    const context = ensureContext();
    const out = master;
    if (!out || drone.length) return;
    const freqs = [55, 82.5, 110];
    drone = freqs.map((freq, index) => {
      const osc = context.createOscillator();
      const gain = context.createGain();
      osc.type = index === 2 ? 'triangle' : 'sine';
      osc.frequency.value = freq + index * 0.6;
      gain.gain.value = index === 0 ? 0.5 : 0.22;
      const lfo = context.createOscillator();
      const lfoGain = context.createGain();
      lfo.frequency.value = 0.07 + index * 0.03;
      lfoGain.gain.value = 0.12;
      lfo.connect(lfoGain).connect(gain.gain);
      lfo.start();
      osc.connect(gain).connect(out);
      osc.start();
      return osc;
    });
  };

  return {
    enable(): void {
      const context = ensureContext();
      if (!master) return;
      startDrone();
      void context.resume();
      master.gain.cancelScheduledValues(context.currentTime);
      master.gain.linearRampToValueAtTime(0.12, context.currentTime + 0.8);
      enabled = true;
    },
    disable(): void {
      if (!ctx || !master) return;
      master.gain.cancelScheduledValues(ctx.currentTime);
      master.gain.linearRampToValueAtTime(0.0001, ctx.currentTime + 0.35);
      enabled = false;
    },
    isEnabled(): boolean {
      return enabled;
    },
    click(kind): void {
      if (!enabled || !ctx || !master) return;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      const now = ctx.currentTime;
      osc.frequency.setValueAtTime(kind === 'hover' ? 880 : 520, now);
      osc.frequency.exponentialRampToValueAtTime(kind === 'hover' ? 1120 : 320, now + 0.12);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(kind === 'hover' ? 0.03 : 0.06, now + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.16);
      osc.connect(gain).connect(master);
      osc.start(now);
      osc.stop(now + 0.18);
    },
    dispose(): void {
      drone.forEach((osc) => {
        try {
          osc.stop();
        } catch {
          /* осциллятор уже остановлен — повторная остановка не ошибка */
        }
      });
      drone = [];
      void ctx?.close();
      ctx = null;
      master = null;
      enabled = false;
    },
  };
}
